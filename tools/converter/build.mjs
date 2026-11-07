import { cp, mkdir, copyFile } from 'node:fs/promises';
import { build, context } from 'esbuild';

await mkdir('dist/assets', { recursive: true });
await cp('public', 'dist', { recursive: true });
await copyFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'dist/assets/pdf.worker.min.mjs');
for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
  await cp(`node_modules/pdfjs-dist/${directory}`, `dist/assets/${directory}`, { recursive: true });
}
await mkdir('dist/licenses', { recursive: true });
for (const [pkg, file] of [['pdfjs-dist', 'LICENSE'], ['pptxgenjs', 'LICENSE'], ['jszip', 'LICENSE.markdown']]) {
  await copyFile(`node_modules/${pkg}/${file}`, `dist/licenses/${pkg}.txt`);
}

const options = {
  entryPoints: ['src/app.js'], outfile: 'dist/app.js', bundle: true,
  format: 'esm', platform: 'browser', target: 'es2022', minify: true,
};
if (process.argv.includes('--serve')) {
  const ctx = await context(options);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: 'dist', host: '127.0.0.1', port: 4173 });
  console.log(`PDF Converter: http://127.0.0.1:${port}`);
} else {
  await build(options);
  console.log('Built PDF Converter in dist/');
}
