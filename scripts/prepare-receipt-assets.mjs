import { cp, mkdir, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const root=resolve(import.meta.dirname,'..'),from=p=>resolve(root,'node_modules',p),to=p=>resolve(root,'public',p);
await mkdir(to('receipt-ocr'),{recursive:true});
await copyFile(from('tesseract.js/dist/worker.min.js'),to('receipt-ocr/worker.min.js'));
for(const base of ['tesseract-core-lstm','tesseract-core-simd-lstm']){
  for(const suffix of ['.wasm.js','.wasm']) await copyFile(from(`tesseract.js-core/${base}${suffix}`),to(`receipt-ocr/${base}${suffix}`));
}
for(const lang of ['eng','chi_tra'])await copyFile(from(`@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`),to(`receipt-ocr/${lang}.traineddata.gz`));
await cp(from('pdfjs-dist/cmaps'),to('receipt-pdf/cmaps'),{recursive:true});
await cp(from('pdfjs-dist/standard_fonts'),to('receipt-pdf/standard_fonts'),{recursive:true});
await copyFile(from('tesseract.js/LICENSE.md'),to('receipt-ocr/LICENSE-tesseract.txt'));
console.log('Prepared local PDF fonts and Chinese/English OCR assets.');
await copyFile(from('tesseract.js-core/LICENSE'),to('receipt-ocr/LICENSE-core.txt'));
