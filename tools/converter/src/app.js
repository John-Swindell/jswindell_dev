import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import PptxGenJS from 'pptxgenjs';
import { AUTHOR, addExportMetadata } from './metadata.js';

GlobalWorkerOptions.workerSrc = './assets/pdf.worker.min.mjs';
const input = document.querySelector('#pdf-file');
const dropzone = document.querySelector('#dropzone');
const convert = document.querySelector('#convert');
const clear = document.querySelector('#clear');
const status = document.querySelector('#status');
const progress = document.querySelector('#progress');
const download = document.querySelector('#download');
let selectedFile = null;
let outputUrl = null;
let busy = false;

function report(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

function releaseDownload() {
  if (outputUrl) URL.revokeObjectURL(outputUrl);
  outputUrl = null;
  download.removeAttribute('href');
  download.hidden = true;
}

function reset() {
  selectedFile = null;
  input.value = '';
  releaseDownload();
  convert.disabled = true;
  clear.hidden = true;
  progress.hidden = true;
  document.querySelector('#file-label').textContent = 'Choose a PDF or drop it here';
  document.querySelector('#file-detail').textContent = 'Up to 40 MB and 100 pages';
}

function selectFile(file) {
  if (busy || !file) return;
  reset();
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    report('Choose a PDF file to continue.', true);
    return;
  }
  if (file.size === 0 || file.size > 40 * 1024 * 1024) {
    report('Choose a non-empty PDF smaller than 40 MB.', true);
    return;
  }
  selectedFile = file;
  document.querySelector('#file-label').textContent = file.name;
  document.querySelector('#file-detail').textContent = `${(file.size / 1024 / 1024).toFixed(1)} MB · PDF selected`;
  convert.disabled = false;
  clear.hidden = false;
  report('Ready to convert. Your PDF stays on this device.');
}

input.addEventListener('change', () => selectFile(input.files[0]));
clear.addEventListener('click', () => {
  reset();
  report('File cleared. Choose another PDF whenever you’re ready.');
  input.focus();
});
for (const name of ['dragenter', 'dragover']) {
  dropzone.addEventListener(name, event => {
    event.preventDefault();
    if (!busy) dropzone.classList.add('dragging');
  });
}
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragging'));
dropzone.addEventListener('drop', event => {
  event.preventDefault();
  dropzone.classList.remove('dragging');
  if (event.dataTransfer.files.length !== 1) {
    if (!busy) report('Choose one PDF at a time.', true);
    return;
  }
  selectFile(event.dataTransfer.files[0]);
});
window.addEventListener('dragover', event => event.preventDefault());
window.addEventListener('drop', event => event.preventDefault());
window.addEventListener('pagehide', () => { if (!busy) reset(); });

document.querySelector('#converter').addEventListener('submit', async event => {
  event.preventDefault();
  if (!selectedFile || busy) return;
  const file = selectedFile;
  busy = true;
  convert.disabled = true;
  input.disabled = true;
  clear.disabled = true;
  dropzone.classList.add('busy');
  releaseDownload();
  progress.hidden = false;
  progress.value = 0;
  report('Opening PDF…');
  let task;
  const canvas = document.createElement('canvas');
  try {
    task = getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      cMapUrl: './assets/cmaps/', cMapPacked: true,
      standardFontDataUrl: './assets/standard_fonts/', wasmUrl: './assets/wasm/',
      isEvalSupported: false, enableXfa: true,
    });
    const pdf = await task.promise;
    if (pdf.numPages > 100) throw new Error('This PDF has more than 100 pages. Split it into smaller PDFs first.');
    const pptx = new PptxGenJS();
    pptx.author = AUTHOR;
    pptx.company = AUTHOR;
    pptx.subject = 'PDF export';
    pptx.title = file.name.replace(/\.pdf$/i, '');
    pptx.revision = '1';
    let slideWidth;
    let slideHeight;
    let imageBytes = 0;
    for (let index = 1; index <= pdf.numPages; index++) {
      report(`Rendering page ${index} of ${pdf.numPages}…`);
      const page = await pdf.getPage(index);
      const original = page.getViewport({ scale: 1 });
      if (!Number.isFinite(original.width + original.height) || original.width <= 0 || original.height <= 0) {
        throw new Error(`Page ${index} has an invalid size.`);
      }
      if (index === 1) {
        const size = 10 / Math.max(original.width, original.height);
        slideWidth = original.width * size;
        slideHeight = original.height * size;
        pptx.defineLayout({ name: 'PDF', width: slideWidth, height: slideHeight });
        pptx.layout = 'PDF';
      }
      // Bound canvas and deck memory so large PDFs fail cleanly in a single browser tab.
      const viewport = page.getViewport({ scale: Math.min(3, 2200 / Math.max(original.width, original.height)) });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
      const image = canvas.toDataURL('image/png');
      imageBytes += image.length;
      if (imageBytes > 128 * 1024 * 1024) throw new Error('These pages need too much browser memory. Split the PDF into smaller files and try again.');
      const scale = Math.min(slideWidth / original.width, slideHeight / original.height);
      const width = original.width * scale;
      const height = original.height * scale;
      const slide = pptx.addSlide();
      slide.background = { color: 'FFFFFF' };
      slide.addImage({ data: image, x: (slideWidth - width) / 2, y: (slideHeight - height) / 2, w: width, h: height, altText: `Page ${index}` });
      page.cleanup();
      progress.value = Math.round(index / pdf.numPages * 85);
    }
    report('Packaging PowerPoint and setting metadata…');
    const data = await addExportMetadata(await pptx.write({ outputType: 'arraybuffer' }));
    outputUrl = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }));
    download.href = outputUrl;
    download.download = `${file.name.replace(/\.pdf$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'presentation'}.pptx`;
    download.hidden = false;
    progress.value = 100;
    report(`${pdf.numPages} ${pdf.numPages === 1 ? 'slide' : 'slides'} ready. Download your PowerPoint below.`);
    download.focus();
  } catch (error) {
    progress.hidden = true;
    if (error.name === 'PasswordException') {
      report('This PDF is password-protected. Save an unlocked copy and try again.', true);
    } else if (error.name === 'InvalidPDFException' || error.name === 'UnknownErrorException') {
      report('This file could not be read as a PDF. Try opening and saving it again in your PDF viewer.', true);
    } else {
      report(error.message || 'Conversion failed. Try a smaller PDF in a recent browser.', true);
    }
  } finally {
    try { await task?.destroy(); } catch { /* The original error is already shown. */ }
    canvas.width = canvas.height = 0;
    busy = false;
    input.disabled = false;
    clear.disabled = false;
    convert.disabled = !selectedFile;
    dropzone.classList.remove('busy');
  }
});

report('Choose a PDF to get started.');
