// OM Reader——App 內顯示 PDF（pdf.js，站內託管於 vendor/pdfjs/）。
// iPhone 的頁面內嵌只會顯示第一頁（測試頁實測），所以自己逐頁畫在 canvas 上：先放好每頁的位置，捲到附近才畫。
// 縮放交給系統的雙指縮放（learn 也是這樣，不另做縮放選單）。pdf.js 只在第一次用到時才載入。
'use strict';

let pdfjsReady = null;
function loadPdfJs() {
  if (!pdfjsReady) {
    pdfjsReady = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/pdfjs/pdf.min.js';
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js'; resolve(window.pdfjsLib); };
      s.onerror = () => { pdfjsReady = null; reject(new Error('pdf.js 沒有載入')); };
      document.head.append(s);
    });
  }
  return pdfjsReady;
}

// 記憶體：畫過的頁滑遠了就釋放（高度留著，位置不會跳），滑回來再畫。離開這一頁時連 pdf.js 的背景程式一起關掉；
// 按上一頁回來時畫面從返回快取還原，再從留著的檔案重新開啟。開著的 PDF 記在 PDF_OPEN，
// 換畫面（setView／restoreView）和上鎖時呼叫 pdfSweep：已經不在畫面上的就關掉。
const PDF_NEAR = '800px 0px', PDF_FAR = '1600px 0px';   // 靠近到這個範圍就畫；超出遠的那個範圍才釋放，來回小滑不會一直重畫
const PDF_OPEN = new Set();
function pdfSweep() {
  for (const p of [...PDF_OPEN]) if (!p.box.isConnected) p.close();
  document.querySelectorAll('.pdf-pages').forEach((b) => { if (b.pdf) b.pdf.resume(); });
}
LOCK_HOOKS.push(() => { for (const p of [...PDF_OPEN]) p.close(); });

// 把 PDF（ArrayBuffer 或 Blob）畫進 container；回傳 { pages }
async function pdfInto(container, data) {
  const lib = await loadPdfJs();
  const file = data instanceof Blob ? data : new Blob([data]);   // 讀進 pdf.js 的那份會被背景程式拿走，所以留原檔，回來時再讀一次
  let task = null, doc = null;
  const open = () => {
    if (!doc) {
      const mine = doc = (async () => {
        const buf = new Uint8Array(await file.arrayBuffer());
        if (doc !== mine) throw new Error('已經離開這一頁');
        task = lib.getDocument({ data: buf, isEvalSupported: false,
          cMapUrl: 'vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: 'vendor/pdfjs/standard_fonts/' });
        return task.promise;
      })();
    }
    return doc;
  };
  const box = h('div', { class: 'pdf-pages' });
  const slots = [];
  const width = () => Math.max(200, box.clientWidth || container.clientWidth || 360);
  const draw = async (c) => {
    if (c.pdfJob) return;
    const job = c.pdfJob = {};
    try {
      const page = await (await open()).getPage(Number(c.dataset.page));
      if (c.pdfJob !== job) return;   // 等的時候已經滑遠或離開
      job.page = page;
      const vp1 = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const vp = page.getViewport({ scale: (width() * dpr) / vp1.width });
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      c.style.aspectRatio = `${vp1.width} / ${vp1.height}`;
      job.render = page.render({ canvasContext: c.getContext('2d'), viewport: vp });
      await job.render.promise;
    } catch (e) { if (c.pdfJob === job) c.pdfJob = null; }   // 沒畫成：下次滑到再試
  };
  const release = (c) => {
    const job = c.pdfJob;
    c.pdfJob = null;
    if (job && job.render) job.render.cancel();
    if (job && job.page) job.page.cleanup();
    c.width = c.height = 0;   // iPhone 要把畫布縮成 0 才會馬上還記憶體
  };
  const near = new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting) draw(x.target); }), { rootMargin: PDF_NEAR });
  const far = new IntersectionObserver((es) => es.forEach((x) => { if (!x.isIntersecting) release(x.target); }), { rootMargin: PDF_FAR });
  const view = {
    box,
    resume() {
      if (PDF_OPEN.has(view)) return;
      PDF_OPEN.add(view);
      slots.forEach((c) => { near.observe(c); far.observe(c); });
    },
    close() {
      PDF_OPEN.delete(view);
      near.disconnect(); far.disconnect();
      slots.forEach(release);
      const t = task;
      task = doc = null;
      if (t) t.destroy().catch(() => {});
    },
  };
  let pages, base;
  try {
    const d = await open();
    pages = d.numPages;
    base = (await d.getPage(1)).getViewport({ scale: 1 });
  } catch (e) { view.close(); throw e; }
  for (let n = 1; n <= pages; n++) {
    const c = h('canvas', { class: 'pdf-page', 'data-page': String(n), 'aria-label': `第 ${n} 頁`, width: '0', height: '0' });
    c.style.aspectRatio = `${base.width} / ${base.height}`;   // 先用第一頁的比例佔位，畫的時候換成該頁的
    slots.push(c);
  }
  box.append(...slots);
  box.pdf = view;
  container.replaceChildren(h('p', { class: 'muted pdf-count' }, `共 ${pages} 頁・雙指可放大`), box);
  if (box.isConnected) pdfSweep(); else view.close();   // 載完時人已經離開：先關，回來再開；同一頁換成另一份時，舊的也在這裡關掉
  return { pages };
}
