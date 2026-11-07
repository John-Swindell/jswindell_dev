import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import JSZip from 'jszip';

async function fixture(count = 3) {
  const pdf = await PDFDocument.create();
  pdf.setAuthor('Original PDF author - must not be copied');
  pdf.setTitle('Original hidden title - must not be copied');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < count; index++) {
    const page = pdf.addPage(index % 2 ? [405, 720] : [720, 405]);
    const { width, height } = page.getSize();
    page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(.96, .94, .9) });
    page.drawRectangle({ x: 0, y: 0, width: 36, height: 36, color: rgb(.8, .1, .1) });
    page.drawRectangle({ x: width - 36, y: height - 36, width: 36, height: 36, color: rgb(.1, .2, .8) });
    page.drawText(`Page ${index + 1}`, { x: 48, y: height - 90, size: 30, font });
    page.drawText('PDF to PowerPoint conversion check', { x: 48, y: height - 125, size: 14, font });
    if (index === 2) page.setRotation(degrees(90));
  }
  return Buffer.from(await pdf.save());
}

test('browser conversion preserves pages, sets metadata, and keeps files local', { timeout: 120000 }, async () => {
  const root = resolve('dist');
  const headers = Object.fromEntries((await readFile('dist/_headers', 'utf8')).split('\n')
    .filter(line => line.startsWith('  ')).map(line => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }));
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
  const server = createServer(async (request, response) => {
    try {
      const path = resolve(root, `.${new URL(request.url, 'http://localhost').pathname.replace(/\/$/, '/index.html')}`);
      if (!path.startsWith(root + sep)) { response.writeHead(403).end(); return; }
      response.writeHead(200, { ...headers, 'Content-Type': mime[extname(path)] || 'application/octet-stream' });
      response.end(await readFile(path));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 1040 } });
    const page = await context.newPage();
    const errors = [];
    const requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('request', request => requests.push({ url: request.url(), method: request.method() }));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(origin);
    await page.getByText('Choose a PDF to get started.', { exact: true }).waitFor();
    assert.equal(await page.locator('#convert').isDisabled(), true);
    await mkdir('.test-output', { recursive: true });
    await page.screenshot({ path: '.test-output/desktop.png', fullPage: true });

    const pdf = await fixture();
    await writeFile('.test-output/source.pdf', pdf);
    await page.locator('#pdf-file').setInputFiles({ name: 'sample & review.pdf', mimeType: 'application/pdf', buffer: pdf });
    await page.locator('#convert').click();
    await page.locator('#download').waitFor({ state: 'visible', timeout: 60000 });
    assert.match(await page.locator('#status').innerText(), /3 slides ready/);
    await page.screenshot({ path: '.test-output/complete.png', fullPage: true });
    const downloading = page.waitForEvent('download');
    await page.locator('#download').click();
    const download = await downloading;
    assert.equal(download.suggestedFilename(), 'sample & review.pptx');
    await download.saveAs('.test-output/converted.pptx');
    const zip = await JSZip.loadAsync(await readFile('.test-output/converted.pptx'));
    assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length, 3);
    const core = await zip.file('docProps/core.xml').async('string');
    assert.match(core, /<dc:creator>Walnut Exporter<\/dc:creator>/);
    assert.match(core, /<cp:lastModifiedBy>Walnut Exporter<\/cp:lastModifiedBy>/);
    assert.match(core, /sample &amp; review/);
    assert.doesNotMatch(core, /Original PDF|Original hidden/);
    assert.match(await zip.file('customXml/item1.xml').async('string'), /x:xmptk="3.1-701"/);
    assert.match(await zip.file('docProps/custom.xml').async('string'), /name="XMP Toolkit".*3.1-701/s);
    assert.match(await zip.file('ppt/_rels/presentation.xml.rels').async('string'), /relationships\/customXml/);
    assert.match(await zip.file('docProps/app.xml').async('string'), /<Application>Walnut Exporter<\/Application>/);
    const presentation = await zip.file('ppt/presentation.xml').async('string');
    assert.match(presentation, /cx="9144000" cy="5143500"/);
    for (const entry of zip.file(/^ppt\/media\/.+\.png$/)) {
      const bytes = await entry.async('nodebuffer');
      assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
      assert.ok(bytes.readUInt32BE(16) <= 2200 && bytes.readUInt32BE(20) <= 2200);
      await writeFile(`.test-output/${entry.name.split('/').pop()}`, bytes);
    }
    const xml = await Promise.all(zip.file(/\.xml$|\.rels$/).map(entry => entry.async('string')));
    assert.equal(await page.evaluate(parts => parts.every(part => !new DOMParser().parseFromString(part, 'application/xml').querySelector('parsererror')), xml), true);
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);

    await page.locator('#clear').click();
    assert.equal(await page.locator('#download').isVisible(), false);
    assert.equal(await page.locator('#pdf-file').inputValue(), '');
    assert.equal(await page.locator('#convert').isDisabled(), true);

    await page.locator('#pdf-file').setInputFiles({ name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') });
    await page.locator('#convert').click();
    await page.getByText(/could not be read as a PDF/).waitFor();
    assert.equal(await page.locator('#download').isVisible(), false);
    await page.locator('#pdf-file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('text') });
    await page.getByText('Choose a PDF file to continue.', { exact: true }).waitFor();
    assert.equal(await page.locator('#convert').isDisabled(), true);
    await page.locator('#pdf-file').setInputFiles({ name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
    await page.getByText('Choose a non-empty PDF smaller than 40 MB.', { exact: true }).waitFor();
    await page.locator('#pdf-file').setInputFiles({ name: 'many.pdf', mimeType: 'application/pdf', buffer: await fixture(101) });
    await page.locator('#convert').click();
    await page.getByText(/more than 100 pages/).waitFor();

    // A second conversion verifies worker cleanup and recovery after rejected files.
    await page.locator('#pdf-file').setInputFiles({ name: 'single.pdf', mimeType: 'application/pdf', buffer: await fixture(1) });
    await page.locator('#convert').click();
    await page.getByText('1 slide ready. Download your PowerPoint below.', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('Choose a PDF to get started.', { exact: true }).waitFor();
    assert.equal(await page.locator('#convert').isDisabled(), true);
    assert.equal(await page.locator('#download').isVisible(), false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: '.test-output/mobile.png', fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    assert.equal(requests.every(request => request.url.startsWith(origin + '/') && request.method === 'GET'), true, JSON.stringify(requests));
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
