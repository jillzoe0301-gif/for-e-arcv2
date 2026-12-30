import { compactReceiptText, parseReceiptPage, type ReceiptDraft, type ReceiptWord } from './receiptImport';

export async function readReceiptPdf(file: File, progress: (message: string) => void, signal: AbortSignal) {
  if (!/\.pdf$/i.test(file.name)) throw new Error('請選擇 PDF 檔案。');
  if (file.size > 40 * 1024 * 1024) throw new Error('PDF 超過 40 MB，請分包上傳。');
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, useSystemFonts: true, cMapUrl: '/receipt-pdf/cmaps/', cMapPacked: true, standardFontDataUrl: '/receipt-pdf/standard_fonts/' });
  let ocr: import('tesseract.js').Worker | undefined;
  const receipts: ReceiptDraft[] = [], skipped: number[] = [], unreadable: number[] = [];
  let transactionTotal: number | null = null;
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 150) throw new Error('單次最多 150 頁，請分包上傳。');
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      if (signal.aborted) throw new Error('已取消辨識。');
      progress(`正在讀取第 ${pageNo} / ${pdf.numPages} 頁`);
      const page = await pdf.getPage(pageNo), viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items = content.items.filter((i): i is import('pdfjs-dist/types/src/display/api').TextItem => 'str' in i);
      let words: ReceiptWord[] = items.map(i => {
        const point = pdfjs.Util.transform(viewport.transform, i.transform);
        return { text: i.str, x: point[4] / viewport.width, y: point[5] / viewport.height };
      });
      let text = words.sort((a,b) => Math.abs(a.y-b.y)<.003 ? a.x-b.x : a.y-b.y).map(w => w.text).join(' ');
      const annotations = await page.getAnnotations();
      text += ' ' + annotations.map(a => a.contentsObj?.str ?? '').join(' ');
      let method: 'text' | 'ocr' = 'text';
      if (text.trim().length < 40) {
        method = 'ocr';
        progress(`第 ${pageNo} 頁為掃描頁，正在辨識（首次需下載辨識資料）`);
        try {
          if (!ocr) {
            const { createWorker } = await import('tesseract.js');
            ocr = await createWorker('chi_tra+eng', 1, { workerPath: '/receipt-ocr/worker.min.js', corePath: '/receipt-ocr', langPath: '/receipt-ocr' });
          }
          const view = page.getViewport({ scale: Math.min(3, 2200 / viewport.width) });
          const canvas = document.createElement('canvas'); canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
          await page.render({ canvasContext: canvas.getContext('2d')!, canvas, viewport: view }).promise;
          await ocr.setParameters({ tessedit_pageseg_mode: '3' as import('tesseract.js').PSM, tessedit_char_whitelist: '' });
          const result = await ocr.recognize(canvas, {}, { text: true, blocks: true });
          text = result.data.text;
          words = (result.data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words.map(w => ({ text: w.text, x: w.bbox.x0 / canvas.width, y: w.bbox.y0 / canvas.height })))));
          if (/自行收納款項|外字第/.test(compactReceiptText(text))) {
            // Table grid lines can obscure the amount in whole-page OCR. Re-read the
            // numeric cell independently; all scanned results still require review.
            await ocr.setParameters({ tessedit_pageseg_mode: '6' as import('tesseract.js').PSM, tessedit_char_whitelist: '0123456789,' });
            const cell = await ocr.recognize(canvas, { rectangle: { left: Math.round(canvas.width * .46), top: Math.round(canvas.height * .18), width: Math.round(canvas.width * .105), height: Math.round(canvas.height * .09) } });
            const amount = cell.data.text.replace(/[\s,]/g, '');
            if (/^\d{1,8}$/.test(amount) && cell.data.confidence >= 60) {
              words = words.filter(w => !(w.x > .44 && w.x < .57 && w.y > .18 && w.y < .27));
              words.push({ text: amount, x: .49, y: .225 });
            }
            await ocr.setParameters({ tessedit_pageseg_mode: '3' as import('tesseract.js').PSM, tessedit_char_whitelist: '' });
          }
          canvas.width = canvas.height = 0;
        } catch { unreadable.push(pageNo); page.cleanup(); continue; }
      }
      const receipt = parseReceiptPage(words, text, file.name, pageNo, method);
      // Scanned dates can lose a digit while retaining a high OCR confidence. Require
      // an explicit date entry for scanned receipts; native PDF dates remain automatic.
      if (receipt && method === 'ocr') receipt.paymentDate = '';
      if (receipt) receipts.push(receipt);
      else {
        skipped.push(pageNo);
        const total = compactReceiptText(text).match(/交易金額[:：](?:新臺幣)?(?:NT\$)?([\d,]+)/);
        if (total) transactionTotal = Number(total[1].replace(/,/g, ''));
      }
      page.cleanup();
    }
    return { receipts, skipped, unreadable, transactionTotal, pages: pdf.numPages };
  } finally { await ocr?.terminate(); await task.destroy(); }
}
