// OM Reader——閱讀：Markdown 渲染、搜尋、區塊名稱、看過、各個閱讀畫面（首頁、分類、清單、課程、文章、搜尋）。
'use strict';

/* ════════ Markdown 渲染 ════════ */
if (typeof window.markdownit !== 'function' || !window.DOMPurify) {
  document.body.textContent = '程式沒有載入完整。請把 App 從多工畫面關掉再打開；還是不行就在有網路時打開一次。';
  throw new Error('vendor scripts missing');
}
const md = window.markdownit({ html: true, linkify: true, breaks: true, typographer: false });
const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp']);
const defaultImage = md.renderer.rules.image;
md.renderer.rules.image = (tokens, idx, opts, env, self) => {
  const tok = tokens[idx];
  const src = tok.attrGet('src') || '';
  if (src.startsWith('om:')) {
    const alt = self.renderInlineAsText(tok.children, opts, env);
    return `<img data-om="${md.utils.escapeHtml(decodeURIComponent(src.slice(3)))}" alt="${md.utils.escapeHtml(alt)}">`;
  }
  return defaultImage(tokens, idx, opts, env, self);
};
function splitFrontmatter(text) {
  const m = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(text);
  return m ? { fm: m[1], body: text.slice(m[0].length) } : { fm: '', body: text };
}
// 把 [[...]] 與 ![[...]] 換成一般 markdown（程式碼區塊內不動）
function convertWikilinks(body, srcPath, fn) {
  if (fn) body = body.replace(/[ \t]+[—–][ \t]+(?=\[\[raw\/)/g, ' ');
  const parts = body.split(/(^[ \t]*(?:```|~~~)[\s\S]*?^[ \t]*(?:```|~~~)[^\n]*$|`[^`\n]*`)/m);
  return parts.map((seg, i) => {
    if (i % 2 === 1) return seg;
    return seg.replace(/(!?)\[\[([^\]|#^]*)((?:[#^][^\]|]*)?)(?:\|([^\]]*))?\]\]/g, (all, bang, target, anchor, alias) => {
      const d = resolveLink(target, srcPath);
      const label = (alias || target + (anchor || '')).replace(/[[\]]/g, '');
      if (!d) return `<span class="wl-missing">${md.utils.escapeHtml(label || target)}</span>`;
      const ext = extOf(d.p);
      if (bang && IMG_EXT.has(ext)) return `![${label.replace(/[[\]]/g, '')}](om:${encodeURIComponent(d.p)})`;
      if (bang && (ext === 'mp4' || ext === 'mov')) return `<video data-om="${md.utils.escapeHtml(d.p)}" controls playsinline preload="metadata"></video>`;
      if (fn && d.l === 'raw' && !bang) {   // 概念頁、人物頁：引用 raw 的地方改成上標編號註腳
        if (!fn.map.has(d.p)) fn.map.set(d.p, fn.map.size + 1);
        return `<sup class="fn"><a href="${pageHref(d.p)}">${fn.map.get(d.p)}</a></sup>`;
      }
      const title = d.t || basename(d.p).replace(/\.md$/, '');
      return `[${(alias || title).replace(/[[\]]/g, '')}](${pageHref(d.p)})`;
    });
  }).join('');
}
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    const href = node.getAttribute('href') || '';
    if (/^https?:/i.test(href)) { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
  }
});
// 逐字稿：每行開頭的 [hh:mm:ss] 獨立成段、時間戳另起一行；摘要裡的時間點可以點，跳到逐字稿那一段
const TS_LINE = /^\[(\d{2}):(\d{2}):(\d{2})\]\s*/gm;
function tsSec(a, b, c) { return (+a) * 3600 + (+b) * 60 + (+c); }
function formatTranscript(body) {
  if ((body.match(TS_LINE) || []).length < 5) return body;
  return body.replace(TS_LINE, (m, a, b, c) => `\n\n<span class="ts" data-ts="${tsSec(a, b, c)}">${a}:${b}:${c}</span>\n`);
}
function renderMarkdown(body, srcPath, fn) {
  const html = md.render(convertWikilinks(formatTranscript(body), srcPath, fn));
  const frag = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base'],
    ADD_TAGS: ['video'], ADD_ATTR: ['controls', 'playsinline', 'preload', 'target', 'data-ts'],
  });
  const wrap = h('div', { class: 'md' });
  wrap.append(frag);
  // 摘要裡的「[00:03:18]」：有逐字稿段落時變成可點的跳轉
  const stamps = [...wrap.querySelectorAll('.ts[data-ts]')];
  if (stamps.length) {
    const walker = document.createTreeWalker(wrap, NodeFilter.SHOW_TEXT);
    const hits = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\[\d{2}:\d{2}:\d{2}\]/.test(n.nodeValue)) hits.push(n);
    for (const n of hits) {
      const frag2 = document.createDocumentFragment();
      n.nodeValue.split(/(\[\d{2}:\d{2}:\d{2}\])/).forEach((part, k) => {
        if (!(k % 2)) { if (part) frag2.append(part); return; }
        const [a, b, c] = part.slice(1, -1).split(':');
        const sec = tsSec(a, b, c);
        frag2.append(h('button', { type: 'button', class: 'ts-jump', onclick: () => {
          const target = stamps.find((x) => +x.dataset.ts >= sec) || stamps[stamps.length - 1];
          target.scrollIntoView({ block: 'center' });
          target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 1600);
        } }, part.slice(1, -1)));
      });
      n.replaceWith(frag2);
    }
  }
  // 圖片點了全螢幕
  wrap.querySelectorAll('img').forEach((im) => im.addEventListener('click', () => zoomImage(im)));
  wrap.querySelectorAll('table').forEach((t) => { const w = h('div', { class: 'table-wrap' }); t.replaceWith(w); w.append(t); });
  return wrap;
}
// 圖片與影片：捲到附近才解密（長頁不必一次解完所有圖）
async function hydrateOne(el, bucket) {
  const d = CAT && CAT.byPath.get(el.getAttribute('data-om'));
  if (!d || !d.f) return;
  const b = await mediaBlob(d);
  if (!b) { if (el.tagName === 'IMG') el.alt = (el.alt || '') + '（圖片尚未同步）'; return; }
  const url = URL.createObjectURL(new Blob([b], { type: mimeOf(d.f) }));
  bucket.push(url);
  el.src = url;
}
function hydrateMedia(root) {
  const bucket = blobUrls;
  const els = [...root.querySelectorAll('[data-om]')];
  if (!('IntersectionObserver' in window)) { els.forEach((el) => hydrateOne(el, bucket)); return; }
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); hydrateOne(en.target, bucket); }
  }, { rootMargin: '1200px 0px' });
  els.forEach((el) => io.observe(el));
}
function zoomImage(im) {
  if (!im.src) return;
  const big = h('img', { src: im.src, alt: im.alt || '' });
  const box = h('div', { class: 'zoom', role: 'dialog', 'aria-label': '圖片' },
    h('button', { type: 'button', class: 'btn zoom-close', onclick: () => box.remove() }, '關閉'), h('div', { class: 'zoom-scroll' }, big));
  document.body.append(box);
}
// 頁內大綱：三個以上 ## / ### 才出現；點了捲到該處（hash 給路由用，不用 #id 錨點）
function outline(mdRoot) {
  const hs = [...mdRoot.querySelectorAll('h2, h3')];
  if (hs.length < 3) return null;
  const list = h('ol', { class: 'toc-list' });
  hs.forEach((x) => {
    list.append(h('li', { class: x.tagName === 'H3' ? 'sub' : null },
      h('button', { type: 'button', class: 'toc-link', onclick: () => x.scrollIntoView({ block: 'start' }) }, x.textContent)));
  });
  return h('details', { class: 'toc' }, h('summary', null, `目錄（${hs.length}）`), list);
}
function releaseBlobUrls() { while (blobUrls.length) URL.revokeObjectURL(blobUrls.pop()); }

/* ════════ 搜尋 ════════ */
const CJK_RE = /[㐀-䶿一-鿿豈-﫿぀-ヿ가-힯]+/g;
const WORD_RE = /[a-z0-9][a-z0-9_\-.]*[a-z0-9]|[a-z0-9]/g;
function queryTokens(q) {
  const t = q.toLowerCase();
  const out = new Set();
  for (const run of t.match(CJK_RE) || []) {
    if (run.length === 1) out.add(run);
    else for (let i = 0; i < run.length - 1; i++) out.add(run.slice(i, i + 2));
  }
  for (const w of t.match(WORD_RE) || []) if (w.length >= 2) out.add(w);
  return [...out];
}
function fnv1a(s) {  // 與 build.py 的 index_shard_of() 同算法（UTF-16 碼元）
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
let INDEX_META = null;   // { baseDocs: string[], delta: {docs, stale, idx}, staleSet }
async function indexMeta() {
  if (INDEX_META) return INDEX_META;
  const b = await fileBlob('index/base.json.gz');
  const d = await fileBlob('index/delta.json.gz');
  if (!b) return null;
  const base = await gunzipJSON(b);
  const delta = d ? await gunzipJSON(d) : { docs: [], stale: [], idx: {} };
  INDEX_META = { baseDocs: base.docs.map((x) => x[0]), shards: base.shards, delta, staleSet: new Set(delta.stale) };
  return INDEX_META;
}
async function indexShard(k) {
  if (indexCache.has(k)) return indexCache.get(k);
  const b = await fileBlob(`index/b-${String(k).padStart(2, '0')}.json.gz`);
  const obj = b ? await gunzipJSON(b) : {};
  indexCache.set(k, obj);
  return obj;
}
function decodePostings(s) {
  const out = [];
  let prev = 0;
  for (const part of s.split(',')) { prev += parseInt(part, 36); out.push(prev); }
  return out;
}
// 回傳命中的文件路徑集合：基底索引（剔除之後改過或刪掉的）＋ delta 索引
async function search(q) {
  const fq = findQuery(q);
  // 每組（或）各自取聯集，組和組之間取交集；有一個詞查不了索引（單一個字），那一組就留給逐篇驗證
  const groups = fq.groups.map((g) => g.map((w) => queryTokens(w).filter((t) => t.length > 1))).filter((g) => g.every((x) => x.length));
  const toks = groups.flat(2);
  if (!toks.length) return { paths: [], toks };
  const im = await indexMeta();
  if (!im) return { paths: [], toks };
  const docsWith = async (t) => {
    const hit = new Set();
    const shardObj = await indexShard(fnv1a(t) % im.shards);
    if (shardObj[t]) for (const i of decodePostings(shardObj[t])) {
      const p = im.baseDocs[i];
      if (!im.staleSet.has(p)) hit.add(p);
    }
    if (im.delta.idx[t]) for (const i of decodePostings(im.delta.idx[t])) hit.add(im.delta.docs[i]);
    return hit;
  };
  const both = (a, b) => (a ? new Set([...a].filter((p) => b.has(p))) : b);
  let acc = null;
  for (const g of groups) {
    const any = new Set();
    for (const ts of g) {
      let one = null;
      for (const t of ts) { one = both(one, await docsWith(t)); if (!one.size) break; }
      for (const p of one) any.add(p);
    }
    acc = both(acc, any);
    if (!acc.size) break;
  }
  return { paths: [...(acc || [])], toks };
}
// 摘要：先去掉 markdown 記號，再取第一個詞附近的一段，所有查詢詞都標記；fq＝findQuery 的結果
function plainText(text) {
  return splitFrontmatter(text).body
    .replace(/!\[\[[^\]]*\]\]/g, '').replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '').replace(/[*_`~]{1,3}/g, '').replace(/\s+/g, ' ');
}
function snippet(text, fq) {
  const body = plainText(text), terms = fq.words;
  const low = body.toLowerCase();
  if (!fq.has(low)) return null;
  const hits = terms.map((t) => low.indexOf(t)).filter((i) => i >= 0);
  const i = Math.min(...hits);
  const start = Math.max(0, i - 30);
  const piece = (start > 0 ? '…' : '') + body.slice(start, i + 90) + (i + 90 < body.length ? '…' : '');
  const esc = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return piece.split(new RegExp(`(${esc})`, 'ig')).map((part, k) => (k % 2 ? h('mark', null, part) : part));
}

/* ════════ 區塊名稱 ════════ */
// 區塊名稱與排序來自資料包（catalog.ui），公開的程式殼裡不寫內容結構
const laneLabel = (l) => (CAT && CAT.ui && CAT.ui.lane_labels && CAT.ui.lane_labels[l]) || '';
const laneName = (l) => laneLabel(l) || l;   // 區塊以中文名顯示；資料包沒給中文名的用資料夾名
const laneFull = (l) => (laneName(l) !== l ? `${laneName(l)}・${l}` : l);   // 需要對照資料夾時兩個都寫，資料夾名放後面
const laneOrder = () => (CAT && CAT.ui && CAT.ui.lane_order) || [];
function docMeta(d, noLane) {   // noLane：整頁都是同一個區塊時，不重複寫區塊名
  const bits = noLane ? [] : [laneName(d.l)];
  if (d.ar) bits.push(d.ar);
  if (d.d && !docTitle(d).includes(String(d.d).slice(0, 10))) bits.push(String(d.d).slice(0, 10));
  if (d.a) bits.push(d.a);
  if (d.unrev) bits.push('未審');
  if (d.on) bits.push(`出現在〈${d.on}〉${d.on_n > 1 ? `等 ${d.on_n} 篇` : ''}`);   // 附件：檔名不改，標出用在哪篇筆記
  return bits.join('　');
}
function docTitle(d) { return d.t || basename(d.p); }
// 只有領域地圖上色：顏色由資料包指定（catalog.ui.area_dyes，依領域頁路徑）。
// 其他地方一律中性色，重點色用紫。
function dyeOf(area) { return area && CAT && CAT.ui && CAT.ui.area_dyes ? CAT.ui.area_dyes[area] : null; }
// 六色的固定順序（暖到冷，最後是石灰褐）；領域地圖照這個順序排
const DYE_ORDER = ['madder', 'persimmon', 'apricot', 'moss', 'indigo', 'mulberry', 'stone'];
const dyeRank = (dye) => { const i = DYE_ORDER.indexOf(dye); return i < 0 ? DYE_ORDER.length : i; };
function areaColor(el, d, area) {
  const dye = dyeOf(area || (d && d.ar));
  if (dye) { el.style.setProperty('--fam', `var(--dye-${dye})`); el.style.setProperty('--fam-ink', `var(--ink-${dye})`); el.classList.add('has-area'); }
  return el;
}
// 領域 chip：方點＋名稱，有 MOC 頁就可點（顏色一定和名稱一起出現，不單靠顏色）
function areaChip(area) {
  const page = CAT && CAT.ui && CAT.ui.area_pages && CAT.ui.area_pages[area];
  const el = page ? h('a', { class: 'tag area-tag', href: pageHref(page) }, h('span', { class: 'dot' }), area)
    : h('span', { class: 'tag area-tag' }, h('span', { class: 'dot' }), area);
  return areaColor(el, null, area);
}
let restoreOnOpen = null;   // 從「繼續看／看過」點進去時，回到上次讀到的位置
function itemLink(d, extra, opts) {
  const meta = docMeta(d, opts && opts.noLane);
  const kind = typeof docKindOf === 'function' ? docKindOf(d.p) : null;   // 逐字稿、講義…：標在標題旁
  const a = h('a', { class: 'item', href: pageHref(d.p) + (opts && opts.q ? '?q=' + encodeURIComponent(opts.q) : '') },
    h('span', { class: 't' }, docTitle(d), kind ? h('span', { class: 'kind-tag' }, kind.label) : null), meta ? h('span', { class: 'm' }, meta) : null, extra || null);
  if (opts && opts.resume) a.addEventListener('click', () => { restoreOnOpen = d.p; });
  return h('li', null, areaColor(a, d));
}
function listOf(items, emptyText) {
  const ul = h('ul', { class: 'list' }, items);
  if (!items.length) ul.append(h('li', { class: 'empty' }, emptyText || '沒有內容'));
  return ul;
}
function secTitle(text, linkHref, linkText) {
  return h('div', { class: 'sec-title' }, h('span', null, text), linkHref ? h('a', { href: linkHref }, linkText) : null);
}
function laneCounts(cat) {
  const counts = new Map();
  for (const d of cat.docs) if (d.s != null || /\.(pdf|html?|mp4)$/i.test(d.p)) counts.set(d.l, (counts.get(d.l) || 0) + 1);
  return counts;
}

/* ════════ 看過（存在 kv、加密） ════════ */
// 每筆 { p, at（毫秒）, y（這台的捲動位置）, f（讀到全文的幾分之幾，換裝置用）}；清除寫成 { p, at, deleted: true }，
// 和其他手機、平板經由雲端硬碟「OM App/閱讀/」同步（records.js readsSync）
const HIST_MAX = 100;
async function getHistoryAll() {
  const rec = await kvGet('history');
  if (!rec || !KEY) return [];
  try { const x = JSON.parse(td.decode(await open_(rec))); return Array.isArray(x) ? x : []; } catch (e) { return []; }
}
async function getHistory() { return (await getHistoryAll()).filter((x) => !x.deleted); }
// 依時間新到舊；留最近 100 頁，刪除標記只留比第 100 頁還新的（更舊的就算被帶回來也排不進前 100 頁）
function histTrim(list) {
  list.sort((a, b) => b.at - a.at);
  const live = list.filter((x) => !x.deleted).slice(0, HIST_MAX);
  const floor = live.length >= HIST_MAX ? live[live.length - 1].at : -Infinity;
  const keep = new Set(live);
  return list.filter((x) => keep.has(x) || (x.deleted && x.at >= floor)).slice(0, HIST_MAX * 3);
}
async function setHistory(list, touch = true) {
  await kvSet('history', await seal(te.encode(JSON.stringify(histTrim(list)))));
  if (touch && typeof recTouch === 'function') recTouch('reads');
}
async function pushHistory(p) {
  const old = await getHistoryAll();
  const prev = old.find((x) => x.p === p && !x.deleted);
  const list = old.filter((x) => x.p !== p);
  list.unshift({ p, at: Date.now(), y: prev ? prev.y || 0 : 0, f: prev ? prev.f || 0 : 0 });
  await setHistory(list);
}
async function savePos(p, y) {
  const list = await getHistoryAll();
  const e = list.find((x) => x.p === p && !x.deleted);
  if (!e || Math.abs((e.y || 0) - y) < 200) return;
  const span = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  e.y = Math.round(y);
  e.f = Math.round(Math.min(1, y / span) * 1000) / 1000;
  e.at = Date.now();   // 讀到的位置也要同步：位置變了就算一次新的紀錄
  await setHistory(list);
}
async function clearHistory() {
  const now = Date.now();
  await setHistory((await getHistoryAll()).map((x) => ({ p: x.p, at: x.deleted ? x.at : now, deleted: true })));
}

/* ════════ 畫面 ════════ */
// 每個畫面一個 AbortController：畫面換掉時，掛在播放器或 window 上的監聽一併拿掉
let viewAbort = new AbortController();
function setView(...kids) {
  if (typeof playerRelease === 'function') playerRelease();   // 借進頁面的播放畫面先還回底部
  viewAbort.abort();
  viewAbort = new AbortController();
  view.replaceChildren(...kids.filter((k) => k != null));
  if (typeof pdfSweep === 'function') pdfSweep();   // 離開的 PDF 關掉背景程式、釋放畫過的頁
  window.scrollTo(0, 0);
}
// 返回快取：文章、清單、搜尋、分類離開時把整個畫面（含展開筆數、篩選、捲動位置）留著，回來直接還原
const viewCache = new Map();
let curHash = null;
let routeMoved = false;   // 這次換了頁（不是同一頁重畫）
let navAgain = false;   // 這次是返回（或切回分頁），不是點連結進來的：app.js 的 route 設定
const CACHEABLE = /^#\/(p|l|s|c)\/|^#\/browse/;
function stashView() {
  if (typeof playerRelease === 'function') playerRelease();
  if (curHash && curHash.startsWith('#/p/') && KEY) savePos(dec(curHash.slice(4).split('?')[0]), window.scrollY).catch(() => {});
  if (curHash && CACHEABLE.test(curHash) && !/^#\/s\/https?%3A/i.test(curHash) && view.childNodes.length) {   // 網址清理的結果不留（設定改了要重算）
    viewCache.delete(curHash);
    viewCache.set(curHash, { nodes: [...view.childNodes], scroll: window.scrollY, urls: blobUrls });
    blobUrls = [];
    while (viewCache.size > 8) {
      const [k, v] = viewCache.entries().next().value;
      v.urls.forEach((u) => URL.revokeObjectURL(u));
      viewCache.delete(k);
    }
  } else releaseBlobUrls();
}
function restoreView(hash) {
  const c = viewCache.get(hash);
  if (!c) return false;
  viewCache.delete(hash);
  view.replaceChildren(...c.nodes);
  blobUrls = c.urls;
  if (typeof pdfSweep === 'function') pdfSweep();   // 離開的關掉，回來的重新開
  requestAnimationFrame(() => window.scrollTo(0, c.scroll));
  return true;
}
function clearViewCache() {
  for (const v of viewCache.values()) v.urls.forEach((u) => URL.revokeObjectURL(u));
  viewCache.clear();
}
function emptyState() {
  setView(h('h1', null, '還沒有資料'),
    h('p', null, '先到設定填入資料 repo 與唯讀 token，再按「檢查更新」。第一次全部下載約 300 MB，建議在 Wi-Fi 下進行；流量有限時可以先只下載文字。'),
    h('a', { class: 'btn primary', href: '#/settings' }, '前往設定'));
}

/* ── 首頁：接著看、常用文件、一張以前的卡片、新筆記、領域地圖。程式、設定和說明文件的更新不列 ── */
// 一列：有圖示的圖示上領域色；沒有圖示的左邊是一段領域色條（和其他清單一樣）。右邊標題與一行說明
function homeRow(href, icon, title, meta, area, onclick) {
  return h('li', null, areaColor(h('a', { class: icon ? 'hm-row' : 'hm-row hm-bar', href, onclick: onclick || null },
    icon ? h('span', { class: 'hm-ic' }, svgIcon(icon)) : null,
    h('span', { class: 'hm-tx' }, h('span', { class: 't' }, title), h('span', { class: 'm' }, meta))), null, area));
}
// 筆記、講次、練習合在一起；每一種至少留一列。上到一半的課和練習排最前面（最常點開），筆記在後，各自最近的在前
async function homeResume(cat, pinned) {
  const rows = (await seenRows(cat)).filter((r) => !r.done && !pinned.has(r.p)).sort((a, b) => b.at - a.at);
  const pick = new Set(['lesson', 'practice', 'note'].map((k) => rows.find((r) => r.k === k)).filter(Boolean));
  for (const r of rows) { if (pick.size >= 4) break; pick.add(r); }
  return [...pick].sort((a, b) => (a.k === 'note') - (b.k === 'note') || b.at - a.at).map((r) => r.home());
}
// 是內容（原始筆記、個人、wiki），不是程式、報告、說明文件
const isContent = (d) => /^(raw|self|wiki)(\/|$)/.test(d.l) && !isAux(d);
// 新筆記：只列內容，不列程式、報告、沒填日期的範本和 ui.recent_exclude 的區塊；首頁列最新四則，「全部」（#/new）列全部
function freshDocs(cat) {
  const skip = new Set((cat.ui && cat.ui.recent_exclude) || []);
  return cat.docs.filter((d) => isContent(d) && !skip.has(d.l) && /^\d{4}-/.test(d.d || '') && d.p.endsWith('.md'))
    .sort((a, b) => String(b.d).localeCompare(String(a.d)));
}
async function viewNew() {
  const cat = await catalog();
  if (!cat) return emptyState();
  const docs = freshDocs(cat), list = listOf([]);
  list.replaceChildren();
  const more = h('button', { class: 'btn more', type: 'button', onclick: () => add() }, '再多 100 則');
  const add = () => {
    const n = list.childElementCount;
    list.append(...docs.slice(n, n + 100).map((d) => itemLink(d)));
    more.hidden = list.childElementCount >= docs.length;
  };
  add();
  setView(h('h1', null, '新筆記'), h('p', { class: 'page-sub' }, `${docs.length.toLocaleString()} 則・新到舊`), list, more);
}
async function viewHome() {
  const cat = await catalog();
  if (!cat) return emptyState();
  const ui = cat.ui || {};
  const kids = [h('h1', { class: 'vh' }, '首頁'), h('div', { id: 'update-slot' }, updateInfo ? updateBanner() : null)];
  const sec = (title, href, text, ...body) => kids.push(h('section', null, secTitle(title, href, text), ...body));
  const list = (rows) => h('ul', { class: 'hm-list' }, rows);
  const st = (await kvGet('state')) || {};
  if (st.files) {
    const have = await idbFileCount();
    const missing = st.files - (st.pendingMedia || 0) - have;
    if (missing > 0) kids.push(h('p', { class: 'note' }, `${DEV_KIND} 上少了 ${missing} 個檔（可能被系統清掉了）。到「同步」按「檢查更新」就會補回來。`));
  }
  const pins = (ui.home_docs || []).map((x) => [x, cat.byPath.get(x.p)]).filter(([, d]) => d);
  const resume = await homeResume(cat, new Set(pins.map(([, d]) => d.p))).catch(() => []);
  if (resume.length) sec('接著看', '#/history', '全部', list(resume));
  // 常用文件：資料包 ui.home_docs 指定；影片收藏也放這裡
  const videos = typeof videosCached === 'function' ? await videosCached().catch(() => null) : null;
  const links = pins.map(([x, d]) => [pageHref(d.p), x.t || docTitle(d)]);
  if (videos && videos.items.length) links.push(['#/videos', '影片收藏']);
  if (links.length) kids.push(h('nav', { class: 'hm-links', 'aria-label': '常用文件' }, links.map(([u, t]) => h('a', { class: 'filter', href: u }, t))));
  // 每天換一張以前寫下的卡片（只挑核可過的）；同一天打開都是同一張
  const cards = cat.docs.filter((d) => d.k === 'card' && !d.unrev && d.t).sort((a, b) => (a.p < b.p ? -1 : 1));
  if (cards.length) {
    const now = new Date(), day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    const d = cards[(day * 61) % cards.length];   // 一次跳 61 張，相鄰兩天不會是同一批
    sec(`今天的${laneName(d.l)}`, '#/l/' + enc(d.l), '全部', areaColor(h('a', { class: 'hm-card', href: pageHref(d.p) },
      h('span', { class: 't' }, docTitle(d)), h('span', { class: 'm' }, [d.ar, String(d.d || '').slice(0, 10)].filter(Boolean).join('・'))), d));
  }
  const fresh = freshDocs(cat).slice(0, 4);
  if (fresh.length) sec('新筆記', '#/new', '全部', list(fresh.map((d) =>
    homeRow(pageHref(d.p), null, docTitle(d), [d.ar, `${Number(d.d.slice(5, 7))}/${Number(d.d.slice(8, 10))}`, d.l === 'raw' ? '' : laneName(d.l)].filter(Boolean).join('・'), d.ar))));
  // 領域地圖：讀 catalog.ui.home_map 指定的頁面裡「### 名稱 → [[頁面]] 說明」的行
  const idx = ui.home_map ? cat.byPath.get(ui.home_map) : null;
  const tiles = [];
  for (const line of ((idx && await docText(idx)) || '').split('\n')) {
    const m = /^###\s+(.+?)\s*→\s*\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*(.*)$/.exec(line);
    const d = m && resolveLink(m[2], idx.p);
    if (d) tiles.push([dyeRank(dyeOf(d.ar)), areaColor(h('a', { class: 'area-link', href: pageHref(d.p), title: m[3].replace(/^[●○⊡]\s*/, '') || null }, m[1].trim()), d)]);
  }
  tiles.sort((a, b) => a[0] - b[0]);   // 同色的維持頁面裡原本的先後
  sec('領域地圖', '#/browse', '全部分類', tiles.length ? h('div', { class: 'areas' }, tiles.map((t) => t[1])) : null);
  if (st.syncedAt) kids.push(h('p', { class: 'muted more' }, `資料更新於 ${new Date(st.syncedAt).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })}`));
  setView(h('div', { class: 'home' }, kids));
}

async function viewBrowse() {
  const cat = await catalog();
  if (!cat) return emptyState();
  const counts = laneCounts(cat);
  const order = laneOrder();
  const byOrder = (a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || laneName(a).localeCompare(laneName(b));
  };
  // 分組＝repo 原本的資料夾（catalog.ui.lane_groups，建置時從實際路徑算出；不另立分類系統）
  const groupList = ((cat.ui && cat.ui.lane_groups) || [{ name: '全部', lanes: [...counts.keys()] }]);
  const nText = cat.docs.filter((d) => d.s != null).length;
  const nFiles = cat.docs.filter((d) => d.f).length;
  const kids = [h('h1', null, '分類'), h('p', { class: 'page-sub' }, `${nText.toLocaleString()} 則文字・${nFiles.toLocaleString()} 個圖片與附件`)];
  for (const g of groupList) {
    const lanes = g.lanes.filter((l) => counts.has(l)).sort(byOrder);
    if (!lanes.length) continue;
    const rows = listOf(lanes.map((l) => h('li', null, h('a', { class: 'item', href: '#/l/' + enc(l) },
      h('span', { class: 't' }, laneName(l)), h('span', { class: 'm' }, `${laneName(l) !== l ? l + '・' : ''}${counts.get(l).toLocaleString()} 則`)))));
    if (g.name === '/') kids.push(h('details', { class: 'aux' }, h('summary', null, `/（repo 根目錄下的資料夾，${lanes.length} 個）`), rows));
    else kids.push(secTitle(g.name), rows);
  }
  setView(...kids);
}

// 看過：筆記（這支手機的閱讀紀錄）＋講次（學習紀錄的「最近開過」）＋練習（練習進度），合在一起依日期排。
// 從首頁「繼續看」「繼續上課」的「全部」進來；?k=note｜lesson｜practice 只看一種。
async function seenRows(cat) {
  const toMs = (s) => { const t = typeof recTime === 'function' ? recTime(s) / 1000 : Date.parse(s); return Number.isFinite(t) ? t : 0; };
  const hm = (at) => new Date(at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
  const rows = [];
  for (const x of await getHistory()) {
    const d = cat.byPath.get(x.p);
    if (d) rows.push({ k: 'note', at: x.at, li: () => itemLink(d, h('span', { class: 'm' }, hm(x.at)), { resume: true }), p: d.p,
      home: () => homeRow(pageHref(d.p), 'note', docTitle(d), [d.ar, d.a && !docTitle(d).includes(d.a) ? d.a : ''].filter(Boolean).join('・') || laneName(d.l), d.ar, () => { restoreOnOpen = d.p; }) });
  }
  if (typeof lrec === 'function') {
    await lrec();
    const ci = await courseIndex().catch(() => null);
    if (ci) {
      for (const [id, r] of Object.entries(LREC.recent)) {
        const x = ci.lessonById.get(id);
        if (!x) continue;
        const at = toMs(r.at);
        rows.push({ k: 'lesson', at, li: () => {
          const p = lessonProgress(x.lesson);
          const state = p ? (p.completed ? '・已看完' : `・看到 ${clock(p.t_s)}${p.pct != null ? `（${p.pct}%）` : ''}`) : '';
          return h('li', null, areaColor(h('a', { class: 'item', href: '#/lesson/' + encodeURIComponent(x.lesson.id) },
            h('span', { class: 't' }, `${x.lesson.order ? x.lesson.order + '　' : ''}${x.lesson.lesson_title || x.lesson.title}`),
            h('span', { class: 'm' }, `講次・${x.course.title}・${hm(at)}${state}`)), null, x.course.category));
        }, done: (lessonProgress(x.lesson) || {}).completed, home: () => {
          const p = lessonProgress(x.lesson);
          return homeRow('#/lesson/' + encodeURIComponent(x.lesson.id), 'course', `${x.lesson.order ? x.lesson.order + '　' : ''}${x.lesson.lesson_title || x.lesson.title}`,
            [x.course.title, p ? `看到 ${clock(p.t_s)}` : ''].filter(Boolean).join('・'), x.course.category);
        } });
      }
    }
    const pd = typeof practiceData === 'function' ? await practiceData().catch(() => null) : null;
    if (pd) {
      for (const [id, r] of Object.entries(LREC.practice_progress)) {
        const it = pd.byId.get(id);
        if (!it) continue;
        const at = toMs(r.at);
        rows.push({ k: 'practice', at, li: () => h('li', null, h('a', { class: 'item', href: '#/practice/item/' + encodeURIComponent(id) },
          h('span', { class: 't' }, it.title),
          h('span', { class: 'm' }, `練習・${[it.style, it.teacher].filter(Boolean).join('・')}・${hm(at)}`))),
          home: () => homeRow('#/practice/item/' + encodeURIComponent(id), 'mat', it.title, [it.style, it.teacher].filter(Boolean).join('・')) });
      }
    }
  }
  return rows;
}
let histGone = false;   // 剛清除、還能復原
LOCK_HOOKS.push(() => { histGone = false; });
async function viewHistory(qs) {
  const cat = await catalog();
  if (!cat) return emptyState();
  const want = new URLSearchParams(qs || '').get('k') || 'all';
  const rows = (await seenRows(cat)).filter((r) => !(histGone && r.k === 'note'));
  rows.sort((a, b) => b.at - a.at);
  const KINDS = [['all', '全部'], ['note', '筆記'], ['lesson', '講次'], ['practice', '練習']];
  const count = (k) => (k === 'all' ? rows.length : rows.filter((r) => r.k === k).length);
  const chips = h('div', { class: 'filter-row' }, KINDS.filter(([k]) => k === 'all' || count(k)).map(([k, name]) =>
    h('button', { type: 'button', class: 'filter', 'aria-pressed': String(k === want), onclick: () => {
      const q = k === 'all' ? '' : 'k=' + k;
      history.replaceState(history.state, '', location.pathname + location.search + '#/history' + (q ? '?' + q : ''));
      viewHistory(q);
    } }, `${name} ${count(k)}`)));
  const shown = rows.filter((r) => want === 'all' || r.k === want).slice(0, 200);
  const dayKey = (t) => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const today = dayKey(Date.now());
  const label = (k) => (k === today ? '今天' : k === today - 86400000 ? '昨天' : new Date(k).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric', weekday: 'short' }));
  const groups = new Map();
  for (const r of shown) { const k = dayKey(r.at); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const kids = [h('h1', null, '看過'), chips];
  if (!shown.length) kids.push(h('p', { class: 'empty-box' }, '還沒有看過任何東西。'));
  for (const [k, xs] of groups) kids.push(secTitle(label(k)), listOf(xs.map((r) => r.li())));
  if ((want === 'all' || want === 'note') && rows.some((r) => r.k === 'note')) {
    const clear = h('button', { type: 'button', class: 'btn quiet' }, '清除筆記的閱讀紀錄');
    clear.addEventListener('click', () => {
      const show = () => { if (location.hash.startsWith('#/history')) viewHistory(qs); };
      histGone = true; show();
      dyToast('已清除', () => { histGone = false; show(); }, async () => { histGone = false; await clearHistory(); show(); });
    });
    kids.push(h('div', { class: 'row' }, clear));
  }
  setView(...kids);
}

const isAux = (d) => /^_/.test(basename(d.p)) || basename(d.p) === 'index.md' || /\.(json|jsonl)$/.test(d.p);
// 分類裡有子資料夾的區塊：照 repo 原本的資料夾樹呈現（self/resources、2026-11-06 推到全部區塊）。
// 每個資料夾收合、標出共幾則，展開才畫；上方篩選框即時篩標題與檔名（符合的照資料夾分組列出）、全部展開／收合。
// 日記照舊用年份篩選（它的子資料夾就是年份）
const laneBase = (lane) => (CAT.docs.some((d) => d.l === lane && d.p.startsWith('vault/' + lane + '/')) ? 'vault/' + lane + '/' : lane + '/');
const readable = (d) => d.s != null || /\.(pdf|html?|mp4)$/i.test(d.p);
function laneHasFolders(cat, lane) {
  const base = laneBase(lane);
  return cat.docs.some((d) => d.l === lane && readable(d) && d.p.startsWith(base) && d.p.slice(base.length).includes('/'));
}
function viewLaneTree(cat, lane) {
  const base = laneBase(lane);
  const cmpDoc = (a, b) => docTitle(a).localeCompare(docTitle(b), 'zh-Hant', { numeric: true });
  const cmpName = (a, b) => (a.startsWith('_') - b.startsWith('_')) || a.localeCompare(b, 'zh-Hant', { numeric: true });
  const root = { name: '', files: [], dirs: new Map(), n: 0 };
  const docs = cat.docs.filter((d) => d.l === lane && readable(d) && d.p.startsWith(base));
  for (const d of docs) {
    const parts = d.p.slice(base.length).split('/');
    let node = root;
    node.n++;
    for (const part of parts.slice(0, -1)) {
      if (!node.dirs.has(part)) node.dirs.set(part, { name: part, files: [], dirs: new Map(), n: 0 });
      node = node.dirs.get(part);
      node.n++;
    }
    node.files.push(d);
  }
  const folderEl = (node) => {
    const ic = svgIcon('folder'); ic.classList.add('folder-ic');
    const det = h('details', { class: 'folder' }, h('summary', null, ic, h('span', { class: 'folder-name' }, node.name), h('span', { class: 'folder-n' }, `${node.n.toLocaleString()} 則`)));
    det._fill = () => { if (det.childNodes.length === 1) det.append(nodeBody(node)); };   // 展開才畫下一層
    det.addEventListener('toggle', () => { if (det.open) det._fill(); });
    return det;
  };
  // 樹裡的檔案列：每列底下的區塊名（就是這一頁的標題）重複，拿掉；剩下的日期、作者照留
  const fileRow = (d) => itemLink(d, null, { noLane: true });
  const nodeBody = (node) => {
    const box = h('div', { class: 'folder-body' });   // 資料夾在前、檔案在後（同檔案總管）
    for (const k of [...node.dirs.keys()].sort(cmpName)) box.append(folderEl(node.dirs.get(k)));
    if (node.files.length) box.append(listOf(node.files.slice().sort(cmpDoc).map(fileRow)));
    return box;
  };
  const topFolders = [...root.dirs.keys()].sort(cmpName).map((k) => folderEl(root.dirs.get(k)));
  const tree = h('div', { class: 'folder-tree' });
  const showTree = () => {
    tree.replaceChildren(...topFolders, ...(root.files.length ? [secTitle(`這一層的檔案（${root.files.length}）`), listOf(root.files.slice().sort(cmpDoc).map(fileRow))] : []));
  };
  showTree();
  // 篩選：每個詞都要出現在標題或檔名；結果依所在資料夾分組
  const q = h('input', { type: 'search', class: 'csearch', enterkeyhint: 'search', placeholder: `篩選 ${laneName(lane)} 的標題與檔名`, 'aria-label': '篩選這個區塊' });
  let typing;
  q.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => {
    const fq = findQuery(q.value);
    if (!fq.any) { showTree(); return; }
    const hit = docs.filter((d) => { const x = (docTitle(d) + ' ' + d.p.slice(base.length)).toLowerCase(); return fq.hits(x); });
    const byDir = new Map();
    for (const d of hit.sort(cmpDoc)) { const rel = d.p.slice(base.length); const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '（這一層）'; if (!byDir.has(dir)) byDir.set(dir, []); byDir.get(dir).push(d); }
    tree.replaceChildren(h('p', { class: 'muted' }, hit.length ? `符合 ${hit.length} 則` : '沒有符合的檔。'),
      ...[...byDir.keys()].sort(cmpName).flatMap((dir) => [secTitle(dir.split('/').join(' ／ ')), listOf(byDir.get(dir).map(fileRow))]));
  }, 150); });
  const openAll = (v) => {
    if (q.value) { q.value = ''; showTree(); }
    if (!v) { tree.querySelectorAll('details.folder[open]').forEach((d) => { d.open = false; }); return; }
    const deep = (d) => { d._fill(); d.open = true; d.querySelectorAll(':scope > .folder-body > details.folder').forEach(deep); };   // 當場畫出下一層再往下開
    tree.querySelectorAll(':scope > details.folder').forEach(deep);
  };
  const tools = h('div', { class: 'row folder-tools' },
    h('button', { type: 'button', class: 'btn', onclick: () => openAll(true) }, '全部展開'),
    h('button', { type: 'button', class: 'btn', onclick: () => openAll(false) }, '全部收合'),
    lane === 'self/resources' ? h('a', { class: 'btn', href: '#/courses' }, svgIcon('course'), '改用課程方式看') : null);
  setView(h('div', { class: 'doc-head' }, h('h1', null, laneName(lane))),
    h('p', { class: 'page-sub' }, `${root.dirs.size} 個資料夾・${docs.length.toLocaleString()} 則`),
    findBox(q), tools, tree,
    h('p', { class: 'muted more' }, h('a', { href: '#/l/' + enc(lane) + '?all=1' }, '改看全部檔案清單（不分資料夾）')));
}
async function viewLane(arg) {
  const [lane, qs] = arg.split('?');
  const params = new URLSearchParams(qs || '');
  const cat = await catalog();
  if (!cat) return emptyState();
  const ui = cat.ui || {};
  if (!params.has('all') && lane !== ui.journal_lane && laneHasFolders(cat, lane)) return viewLaneTree(cat, lane);
  const all = cat.docs.filter((d) => d.l === lane && (d.s != null || /\.(pdf|html?|mp4)$/i.test(d.p)));
  let docs = all.filter((d) => !isAux(d));
  const aux = all.filter(isAux);
  const pinned = (ui.pinned || []).map((p) => cat.byPath.get(p)).filter((d) => d && d.l === lane);
  const order = lane === 'wiki/MOC' && (ui.moc_order || []).length ? new Map(ui.moc_order.map((p, i) => [p, i])) : null;
  const dated = !order && docs.filter((d) => d.d).length >= docs.length * 0.6;
  if (order) docs.sort((a, b) => (order.get(a.p) ?? 999) - (order.get(b.p) ?? 999) || docTitle(a).localeCompare(docTitle(b), 'zh-Hant'));
  else if (dated) docs.sort((a, b) => String(b.d || '').localeCompare(String(a.d || '')) || a.p.localeCompare(b.p));
  else docs.sort((a, b) => docTitle(a).localeCompare(docTitle(b), 'zh-Hant'));
  docs = pinned.concat(docs.filter((d) => !pinned.includes(d)));
  // 概念頁、人物頁、論點卡：可換排序、可依領域分。
  // 引用的來源＝這頁連出去的 raw 與 self 筆記（不算其他 wiki 頁與附件）；被連到＝有幾頁連進來（不算領域地圖 MOC 與各區的 index）
  const RICH = ['wiki/concepts', 'wiki/people', 'self/cards'].includes(lane);
  const lk = RICH ? await links() : null;
  const isSrc = (p) => p.startsWith('vault/') && !p.startsWith('vault/wiki/') && !p.startsWith('vault/attachments/');
  const isBack = (p) => !/^vault\/wiki\/MOC\//.test(p) && basename(p) !== 'index.md';
  const nSrc = (d) => (lk.out.get(d.p) || []).filter(isSrc).length;
  const nBack = (d) => (lk.back.get(d.p) || []).filter(isBack).length;
  // 人物頁的領域：連到他、或他連出去的概念頁屬於哪些領域（人物頁本身不歸領域）
  const personAreas = new Map();
  if (lane === 'wiki/people') for (const d of docs) {
    const set = new Set();
    for (const p of [...(lk.out.get(d.p) || []), ...(lk.back.get(d.p) || [])]) { const c = cat.byPath.get(p); if (c && c.l === 'wiki/concepts' && c.ar) set.add(c.ar); }
    personAreas.set(d.p, [...set]);
  }
  const areasOf = (d) => (lane === 'wiki/people' ? personAreas.get(d.p) || [] : d.areas && d.areas.length ? d.areas : d.ar ? [d.ar] : []);
  const SORTS = !RICH ? [] : [['', dated ? '新到舊' : '依名稱'], ...(dated ? [['old', '舊到新'], ['name', '依名稱']] : []),
    ['src', '引用的來源多到少'], ['back', '被連到多到少'], ['mod', '最近更新'], ['len', '篇幅長到短']];
  const sortKey = 'om-lane-sort:' + lane;
  const store = (v) => { try { if (v === undefined) return localStorage.getItem(sortKey) || ''; if (v) localStorage.setItem(sortKey, v); else localStorage.removeItem(sortKey); } catch (e) { return ''; } return v; };
  const head = h('div', { class: 'doc-head' }, h('h1', null, laneName(lane)));
  const sub = h('p', { class: 'page-sub' });
  const list = h('ul', { class: 'list tall' });
  const more = h('button', { class: 'btn more', type: 'button' }, '再多 100 則');
  const filters = h('div', { class: 'filter-row' });
  const state = { year: params.get('y'), written: lane === ui.journal_lane, area: null, sort: SORTS.some(([k]) => k === store()) ? store() : '', unrev: false, tm: false };
  // 排序：缺值的排最後，同值照預設順序
  const sorted = (xs) => {
    const k = state.sort;
    if (!k) return xs;
    const val = k === 'old' ? (d) => d.d || null : k === 'name' ? (d) => docTitle(d) : k === 'src' ? nSrc : k === 'back' ? nBack : k === 'mod' ? (d) => d.m || null : (d) => d.n;
    const asc = k === 'old' || k === 'name';
    return xs.map((d, i) => [d, val(d), i]).sort((a, b) => {
      if (a[1] == null || b[1] == null) return a[1] == null && b[1] == null ? a[2] - b[2] : a[1] == null ? 1 : -1;
      const c = typeof a[1] === 'string' ? a[1].localeCompare(b[1], 'zh-Hant', { numeric: true }) : a[1] - b[1];
      return (asc ? c : -c) || a[2] - b[2];
    }).map((x) => x[0]);
  };
  const sortLabel = () => (SORTS.find(([k]) => k === state.sort) || [0, order ? '依領域地圖' : dated ? '新到舊' : '依名稱'])[1];
  // 依目前的排序，在每列說明後面補上排序依據的數字
  const why = (d) => (state.sort === 'src' ? `引用 ${nSrc(d)} 篇來源` : state.sort === 'back' ? `被 ${nBack(d)} 頁連到` : state.sort === 'mod' ? (d.m ? `${d.m} 更新` : '') : state.sort === 'len' ? `${Math.max(1, Math.round(d.n / 1000))} KB` : '');
  let pool = docs, shown = 0;
  const apply = () => {
    pool = sorted(docs.filter((d) => (!state.year || String(d.d || '').startsWith(state.year))
      && (!state.written || lane !== ui.journal_lane || d.w) && (!state.area || (state.area === '-' ? !areasOf(d).length : areasOf(d).includes(state.area)))
      && (!state.unrev || d.unrev) && (!state.tm || d.tm)));
    list.replaceChildren(); shown = 0; add();
    sub.textContent = `${laneName(lane) !== lane ? lane + '・' : ''}${pool.length.toLocaleString()} 則${SORTS.length ? '' : '・' + sortLabel()}`;
  };
  const add = () => {
    for (const d of pool.slice(shown, shown + 100)) {
      const li = itemLink(d, null, { noLane: true });
      const w = why(d), m = li.querySelector('.m');
      if (w && m) m.textContent += `・${w}`;
      else if (w) li.querySelector('.t').after(h('span', { class: 'm' }, w));
      list.append(li);
    }
    shown = Math.min(pool.length, shown + 100);
    more.hidden = shown >= pool.length;
    if (!pool.length) list.append(h('li', { class: 'empty' }, '沒有符合的項目'));
  };
  more.addEventListener('click', add);
  const chip = (label, on, fnc) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(!!on), onclick: (e) => { fnc(); filters.querySelectorAll('button').forEach((b) => { if (b.dataset.g === e.currentTarget.dataset.g) b.setAttribute('aria-pressed', 'false'); }); e.currentTarget.setAttribute('aria-pressed', 'true'); apply(); } }, label);
  if (lane === ui.journal_lane) {   // 日記：只看有手寫內容的日子、跳年份
    const w = h('button', { type: 'button', class: 'filter', 'aria-pressed': 'true', onclick: (e) => { state.written = !state.written; e.currentTarget.setAttribute('aria-pressed', String(state.written)); apply(); } }, '只看有手寫內容');
    const years = [...new Set(docs.map((d) => String(d.d || '').slice(0, 4)).filter(Boolean))].sort().reverse();
    const yc = [chip('全部年份', !state.year, () => { state.year = null; }), ...years.map((y) => chip(y, state.year === y, () => { state.year = y; }))];
    yc.forEach((b) => { b.dataset.g = 'y'; });
    filters.append(w, ...yc);
  } else if (RICH || docs.some((d) => d.areas && d.areas.length)) {   // 依領域：論點卡用卡片自己的 areas；概念頁用連到它的領域地圖；人物頁用相關的概念頁
    const counts = new Map();
    let none = 0;
    docs.forEach((d) => { const as = areasOf(d); if (!as.length) none++; as.forEach((a) => counts.set(a, (counts.get(a) || 0) + 1)); });
    const ac = [chip(`全部 ${docs.length}`, true, () => { state.area = null; }),
      ...[...counts].sort((a, b) => b[1] - a[1]).map(([a, n]) => areaColor(chip(`${a} ${n}`, false, () => { state.area = a; }), null, a)),
      ...(none && counts.size ? [chip(`沒有領域 ${none}`, false, () => { state.area = '-'; })] : [])];
    ac.forEach((b) => { b.dataset.g = 'a'; if (b.classList.contains('has-area')) b.prepend(h('span', { class: 'dot' })); });
    // 開關：論點卡「只看未審」；人物頁「只看有思考模型」（資料包有標才出現）
    const toggle = (label, key) => h('button', { type: 'button', class: 'filter', 'aria-pressed': 'false', onclick: (e) => { state[key] = !state[key]; e.currentTarget.setAttribute('aria-pressed', String(state[key])); apply(); } }, label);
    const nUnrev = docs.filter((d) => d.unrev).length, nTm = docs.filter((d) => d.tm).length;
    if (lane === 'self/cards' && nUnrev) filters.append(toggle(`只看未審 ${nUnrev}`, 'unrev'));
    if (lane === 'wiki/people' && nTm) filters.append(toggle(`有思考模型 ${nTm}`, 'tm'));
    filters.append(...ac);
  }
  let sortBox = null;
  if (SORTS.length) {   // 排序：系統下拉選單（同練習頁），選過的記在這支手機
    const sel = h('select', { class: 'btn jump p-sort' + (state.sort ? ' on' : ''), 'aria-label': '排序' }, SORTS.map(([k, label]) => h('option', { value: k }, label)));
    sel.value = state.sort;
    sel.addEventListener('change', () => { state.sort = store(sel.value); sel.classList.toggle('on', !!state.sort); apply(); });
    sortBox = h('div', { class: 'p-count' }, sub, sel);
  }
  const auxBox = aux.length ? h('details', { class: 'aux' }, h('summary', null, `總覽與附檔（${aux.length}）`), listOf(aux.map((d) => itemLink(d, null, { noLane: true })))) : null;
  setView(head, filters.childElementCount ? filters : null, sortBox || sub, list, more, auxBox);
  apply();
}
// 學習筆記：照既有的課程索引（_courses.json）分課程，課程內照講次

// iPhone 實測：www.notion.so 的連結會直接叫起 Notion App（2026-11-02）
const notionUrl = (nid) => `https://www.notion.so/${nid}`;
function notionButtons(nid) {
  return [h('a', { class: 'btn', href: notionUrl(nid), target: '_blank', rel: 'noopener noreferrer' }, svgIcon('external'), 'Notion')];
}

async function viewPage(path, q, at) {   // at：HTML 頁要跳到的錨點（網址的 ?h=）
  const cat = await catalog();
  if (!cat) return emptyState();
  const d = cat.byPath.get(path);
  if (!d) return setView(h('h1', null, '找不到這一頁'), h('p', { class: 'muted' }, path));
  const crumb = h('nav', { class: 'crumb', 'aria-label': '所在位置' }, h('a', { href: '#/l/' + enc(d.l) }, laneFull(d.l)));
  const title = h('h1', { class: docTitle(d).length > 28 ? 'long' : null }, docTitle(d));
  const head = areaColor(h('div', { class: 'doc-head' }, crumb, title), d);
  const areas = d.areas && d.areas.length ? d.areas : (d.ar && !/^vault\/wiki\/MOC\//.test(d.p) ? [d.ar] : []);
  const ns = d.ns && cat.ui && cat.ui.nonself ? cat.ui.nonself[d.ns] : null;
  const chips = h('div', { class: 'chips' }, areas.map(areaChip), [d.d && String(d.d).slice(0, 10), d.a, d.src, d.l === 'self/cards' && d.prov && `來源：${d.prov}`]
    .filter(Boolean).map((x) => h('span', { class: 'tag' }, x)), ns ? h('span', { class: 'tag ns' }, ns) : null,
    d.unrev ? h('span', { class: 'tag warn' }, '未審') : null,
    d.st === 'raw' ? h('span', { class: 'tag ns' }, '還沒折進 wiki') : null);
  const kind = typeof docKindOf === 'function' ? docKindOf(d.p) : null;
  if (kind) chips.prepend(h('span', { class: 'tag kind' }, kind.label));
  const onNote = d.onp && CAT.byPath.get(d.onp);
  if (onNote) chips.append(h('a', { class: 'tag', href: pageHref(onNote.p) }, `出現在〈${d.on}〉${d.on_n > 1 ? `等 ${d.on_n} 篇` : ''}`));
  pushHistory(d.p).catch(() => {});
  const actions = h('div', { class: 'doc-actions' });
  if (d.nid) actions.append(...notionButtons(d.nid));
  const findHere = d.s != null ? findButton(() => body) : null;   // 有文字的頁：頁內搜尋（放在按鈕列最前面）
  if (d.u && /^https?:/i.test(d.u) && !/(^|\.)notion\.(so|site|com)\//i.test(d.u.replace(/^https?:\/\//, ''))) actions.append(h('a', { class: 'btn', href: d.u, target: '_blank', rel: 'noopener noreferrer' }, svgIcon('external'), '原文'));
  const body = h('div');
  const ext = extOf(d.p);
  const cites = typeof conceptCites === 'function' && d.p.startsWith('vault/wiki/') ? await conceptCites(d).catch(() => null)
    : typeof digestCites === 'function' ? await digestCites(d).catch(() => null) : null;   // 課程摘錄的時間點也變連結
  if (d.s != null) {
    const text = await docText(d);
    if (text == null) body.append(h('p', { class: 'note' }, '這一頁的內容還沒同步。'));
    else if (ext === 'md') {
      const fn = /^wiki\/(concepts|people)$/.test(d.l) ? { map: new Map() } : null;
      let mdBody = splitFrontmatter(text).body;
      if (cites) mdBody = cites.linkify(mdBody, text.slice(0, text.length - mdBody.length).split('\n').length - 1);   // 內文時間點變連結（courses.js）
      const mdRoot = renderMarkdown(mdBody, d.p, fn);
      const pageDye = dyeOf(d.ar);
      if (pageDye) mdRoot.style.setProperty('--link-line', `var(--ink-${pageDye})`);
      d._fn = fn;
      labelSections(mdRoot, d);
      foldRoutingRules(mdRoot, d);
      const toc = outline(mdRoot);
      if (toc) body.append(toc);
      body.append(mdRoot);
    }
    else if (ext === 'csv' || ext === 'tsv') body.append(csvTable(text, ext === 'tsv' ? '\t' : ','));
    else body.append(h('pre', { class: 'raw' + (ext === 'txt' || ext === 'jsonl' ? ' wrap' : '') }, text));
  } else if (d.f) {
    const b = await mediaBlob(d);
    if (!b) body.append(h('p', { class: 'note' }, '這個檔案還沒同步。'));
    else {
      const typed = new Blob([b], { type: mimeOf(d.f) });
      const url = URL.createObjectURL(typed);
      blobUrls.push(url);
      if (IMG_EXT.has(extOf(d.f))) body.append(h('img', { class: 'media-full', src: url, alt: '' }));
      else if (['mp4', 'mov'].includes(ext)) body.append(h('video', { class: 'media-full', src: url, controls: true, playsinline: true }));
      else if (ext === 'html' || ext === 'htm') {
        const online = cat.ui && cat.ui.html_online && cat.ui.html_online[d.p];
        if (online) actions.append(h('a', { class: 'btn', href: online, target: '_blank', rel: 'noopener noreferrer' }, svgIcon('external'), '開線上版'));
        const frame = await htmlFrame(b, d.p, at);
        frame.classList.add('fill');   // 填滿標題下方到分頁列之間：只在框裡捲，不必內外兩層捲
        const ttl = ((await b.text()).match(/<title[^>]*>([^<]{1,120})<\/title>/i) || [])[1];
        if (ttl) title.textContent = ttl.trim();
        title.classList.add('long'); actions.classList.add('tight');   // 頁面自己有大標題：App 這邊縮小、按鈕列貼近，把高度留給框
        actions.append(h('button', { type: 'button', class: 'btn', onclick: () => { frame.classList.add('full'); closeFull.hidden = false; } }, '全螢幕'));
        const closeFull = h('button', { type: 'button', class: 'btn full-close', hidden: true, onclick: () => { frame.classList.remove('full'); closeFull.hidden = true; } }, '關閉全螢幕');
        body.append(frame, closeFull, h('p', { class: 'muted' }, 'HTML 頁在隔離框架中執行，讀不到 App 的資料，也不會連到外部網站（地圖圖磚這類線上資源不顯示）。頁裡連到 repo 其他檔案的連結，會在 App 裡打開那一頁。'));
        fitFrame(frame);
      }
      else {
        const reader = h('div', { class: 'pdf-view' });
        const inApp = ext === 'pdf' && typeof pdfInto === 'function'
          ? h('button', { type: 'button', class: 'btn primary', onclick: async (e) => {
            e.currentTarget.disabled = true; reader.replaceChildren(h('p', { class: 'muted' }, '載入中…'));
            try { await pdfInto(reader, typed); } catch (err) { reader.replaceChildren(h('p', { class: 'note' }, 'App 內顯示失敗：' + err.message + '。可改用「開新視窗」。')); }
          } }, '在 App 內閱讀') : null;
        body.append(h('div', { class: 'card file-card' }, h('div', { class: 'file-ext' }, ext.toUpperCase() || '檔案'),
          h('div', { class: 'file-meta' }, h('div', { class: 't' }, basename(d.p)), h('div', { class: 'muted' }, fmtMB(b.size))),
          h('div', { class: 'row' }, inApp, h('a', { class: inApp ? 'btn' : 'btn primary', href: url, target: '_blank', rel: 'noopener' }, ext === 'pdf' ? (inApp ? '開新視窗' : '打開 PDF') : '打開檔案'))), reader);
      }
    }
  }
  const kids = [head, chips, actions];   // 按鈕列：沒有按鈕時 CSS 收起（下面會補「來源／被引用」的跳轉鈕）
  // wiki 頁有講次時間點、App 卻還沒讀到 learn 匯出檔（重裝 App 後沒登入過 Google）：說明時間點為什麼不能點
  if (!cites && d.p.startsWith('vault/wiki/') && typeof LEXPORT !== 'undefined' && !LEXPORT && !(await learnMeta()) && d.s != null && /\[\d{2}:\d{2}:\d{2}\]/.test((await docText(d)) || '')) {
    const gs = typeof gSettings === 'function' ? await gSettings() : { enabled: false };
    const hint = h('p', { class: 'note export-hint' });
    if (!gs.enabled) hint.append('這一頁的講次時間點還不能點：到「同步」頁啟用雲端硬碟功能並登入 Google 一次，讀到 learn 的匯出檔之後就能點、跳到講次頁的那一秒。');
    else if (!gHasToken()) hint.append(`這一頁的講次時間點還不能點：登入 Google 一次，讀到 learn 的匯出檔之後就能點、跳到講次頁的那一秒（讀過一次就存在${HERE}，之後不用登入）。 `,
      h('button', { type: 'button', class: 'btn', onclick: () => gLogin({ returnHash: location.hash }).catch((e) => { hint.textContent = e.message; }) }, '登入 Google'));
    else if (typeof LEXPORT_LOADING !== 'undefined' && LEXPORT_LOADING) hint.append('正在從雲端硬碟讀 learn 的匯出檔，讀完這一頁會自動更新，時間點就能點了。');
    else hint.append('這一頁的講次時間點還不能點：雲端硬碟「OM App」裡找不到 learn 的匯出檔（learn-export.json）。電腦上的 learn 跑過匯出之後，回到這一頁就能點。');
    kids.push(hint);
  }
  if (cites) kids.push(cites.where);   // 出現在的講次
  const nav = docNav(d);
  if (nav) kids.push(nav);
  kids.push(body);
  if (nav) kids.push(docNav(d));
  // 來源（論點卡的 sources、概念頁引用的 raw）與反向連結
  const L = await links();
  const jumps = [];   // 頁首按鈕列的「來源 N」「被引用 N」：按了捲到最底下那一段
  if (d._fn && d._fn.map.size) {   // 註腳：照正文出現順序編號
    const ordered = [...d._fn.map.entries()].sort((a, b) => a[1] - b[1]).map(([p, n]) => [cat.byPath.get(p), n]).filter((x) => x[0]);
    const t = secTitle(`來源（${ordered.length}）`);
    kids.push(t, h('ol', { class: 'list fn-list' }, ordered.map(([x, n]) => itemLink(x, null).firstChild ? h('li', { value: n }, itemLink(x).firstChild) : null)));
    jumps.push(['來源', ordered.length, t]);
  } else {
    const outs = (L.out.get(d.p) || []).map((p) => cat.byPath.get(p)).filter((x) => x && x.nid && x.p !== d.p);
    if (outs.length && !d.nid) { const t = secTitle(`引用的來源（${outs.length}）`); kids.push(t, listOf(outs.slice(0, 60).map((x) => itemLink(x)))); jumps.push(['來源', outs.length, t]); }
  }
  if (d.l === 'wiki/people') {   // 人物頁：此作者的原始筆記（raw 的 author 對上人物頁的 handle 或名字）
    const keys = [d.hd, docTitle(d)].filter(Boolean).map((k) => String(k).toLowerCase().replace(/^@/, ''));
    const own = cat.docs.filter((x) => x.l === 'raw' && x.a && keys.some((k) => String(x.a).toLowerCase().replace(/^@/, '').includes(k)))
      .sort((a, b) => String(b.d || '').localeCompare(String(a.d || '')));
    if (own.length) kids.push(h('details', { class: 'aux', open: own.length <= 8 }, h('summary', null, `此作者的原始筆記（${own.length}）`), listOf(own.slice(0, 200).map((x) => itemLink(x)))));
  }
  const mocArea = (d.p.match(/^vault\/wiki\/MOC\/(.+)\.md$/) || [])[1];
  if (mocArea) kids.push(...areaExtras(cat, mocArea));
  const backs = (L.back.get(d.p) || []).map((p) => cat.byPath.get(p)).filter(Boolean);
  if (backs.length) { const t = secTitle(`被引用（${backs.length}）`); kids.push(t, listOf(backs.slice(0, 200).map((x) => itemLink(x)))); jumps.push(['被引用', backs.length, t]); }
  if (findHere) actions.prepend(findHere);
  for (const [label, n, target] of jumps) {
    actions.append(h('button', { type: 'button', class: 'btn jump', 'aria-label': `${label} ${n} 則，捲到頁面最下面`, onclick: () => {
      const bar = document.querySelector('.bar');
      window.scrollTo({ top: Math.max(0, target.getBoundingClientRect().top + window.scrollY - (bar ? bar.getBoundingClientRect().height : 0) - 8), behavior: 'smooth' });
    } }, `${label} ${n}`, svgIcon('down')));
  }
  setView(...kids);
  hydrateMedia(view);
  if (q) findBar(body, q);   // 從搜尋結果進來：標出命中的詞、捲到第一處
  if (restoreOnOpen === d.p) {
    restoreOnOpen = null;
    const e = (await getHistory()).find((x) => x.p === d.p);
    // 這台讀的用原本的捲動位置；別台讀的（只有 f）照全文比例換算，iPhone 與 iPad 的版面寬度不同
    if (e && e.y) requestAnimationFrame(() => window.scrollTo(0, e.y));
    else if (e && e.f) requestAnimationFrame(() => window.scrollTo(0, e.f * Math.max(0, document.documentElement.scrollHeight - window.innerHeight)));
  }
}
// 在畫面裡標出查詢詞（每個詞都標，不分大小寫）；回傳所有 <mark>，照出現順序
function markHits(root, terms) {
  const esc = terms.filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!esc.length) return [];
  const re = new RegExp(`(${esc.join('|')})`, 'ig');
  const has = new RegExp(esc.join('|'), 'i');   // 判斷用不帶 g 的版本（帶 g 的 test 會記住位置，漏掉下一個節點）
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) =>
    (n.parentElement && n.parentElement.closest('script,style,mark,button,select,.find-bar') ? NodeFilter.FILTER_REJECT
      : n.nodeValue && has.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
  const marks = [];
  for (const n of nodes) {
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    n.nodeValue.split(re).forEach((part, k) => {
      if (!part) return;
      if (k % 2) { const m = h('mark', { class: 'hit' }, part); marks.push(m); frag.append(m); } else frag.append(part);
    });
    n.replaceWith(frag);
  }
  return marks;
}
// 頁內搜尋列：輸入框、第幾處／共幾處、上一處、下一處、關閉；黏在頂列下方。
// 從搜尋結果進來時帶著詞（找不到就不出現）；按頁上的搜尋鈕時空白打開、游標放進輸入框。
// opts.top：黏住的位置（講次頁要算上釘住的播放區與頁籤列）；opts.from：從這個元素（含）之後的第一處開始；
// opts.focus：空白打開
function findBar(body, q, opts = {}) {
  const topPx = opts.top || (() => { const b = document.querySelector('.bar'); return b ? b.getBoundingClientRect().height : 0; });
  let marks = [], cur = 0;
  const count = h('span', { class: 'find-n', role: 'status' });
  const input = h('input', { type: 'search', class: 'find-input', enterkeyhint: 'search', placeholder: '在這一頁搜尋', 'aria-label': '在這一頁搜尋' });
  input.value = (q || '').trim();
  const bar = h('div', { class: 'find-bar' }, input, count);
  const unmark = () => { marks.forEach((m) => m.replaceWith(m.textContent)); marks = []; body.normalize(); };
  const go = (i) => {
    if (!marks.length) return;
    marks[cur].classList.remove('cur');
    cur = (i + marks.length) % marks.length;
    const m = marks[cur];
    m.classList.add('cur');
    for (let p = m.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS' && !p.open) p.open = true;
    count.textContent = `${cur + 1}／${marks.length}`;
    bar.style.top = topPx() + 'px';
    const off = topPx() + bar.getBoundingClientRect().height;
    const tabs = document.querySelector('.tabs');   // 看得到的下緣＝底部分頁列上緣
    const bottom = tabs ? tabs.getBoundingClientRect().top : window.innerHeight;
    const r = m.getBoundingClientRect();
    window.scrollTo({ top: Math.max(0, r.top + window.scrollY - off - Math.max(0, (bottom - off - r.height) / 3)) });
  };
  // 找：先拿掉上一輪的標示再標；from 只用在第一輪（從搜尋結果帶進來的那一秒）
  let from = opts.from || null;
  const run = () => {
    unmark();
    const terms = input.value.trim().split(/\s+/).filter(Boolean);
    if (!terms.length) { count.textContent = ''; return 0; }
    marks = markHits(body, terms);
    cur = 0;
    if (!marks.length) { count.textContent = '找不到'; return 0; }
    let first = 0;
    if (from) { const k = marks.findIndex((m) => from.contains(m) || (from.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING)); if (k >= 0) first = k; }
    from = null;
    go(first);
    return marks.length;
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); input.blur(); } });
  input.addEventListener('search', () => { if (!input.value) { unmark(); count.textContent = ''; } });
  bar.append(
    h('button', { type: 'button', class: 'btn find-ic up', 'aria-label': '上一處', onclick: () => go(cur - 1) }, svgIcon('down')),
    h('button', { type: 'button', class: 'btn find-ic', 'aria-label': '下一處', onclick: () => go(cur + 1) }, svgIcon('down')),
    h('button', { type: 'button', class: 'btn find-ic', 'aria-label': '關閉頁內搜尋', onclick: () => { unmark(); bar.remove(); } }, svgIcon('close')));
  if (!opts.focus) {   // 帶著詞進來：先標，找不到就不出現
    const tmp = markHits(body, input.value.split(/\s+/).filter(Boolean));
    tmp.forEach((m) => m.replaceWith(m.textContent)); body.normalize();
    if (!tmp.length) return null;
  }
  body.before(bar);
  // 黏住的位置隨版面重算：講次頁的播放區載入影片後會長高，只算一次會蓋在影片上
  const place = () => { bar.style.top = topPx() + 'px'; };
  place();
  let queued = false;
  const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; if (bar.isConnected) place(); }); };
  window.addEventListener('scroll', later, { passive: true, signal: viewAbort.signal });
  window.addEventListener('resize', later, { signal: viewAbort.signal });
  if (opts.focus) input.focus();
  else requestAnimationFrame(() => run());
  return bar;
}
// 頁上的「在這一頁搜尋」圖示鈕：已經開著就把游標放回輸入框，否則空白打開
function findButton(getBody, opts = {}) {
  return h('button', { type: 'button', class: 'btn find-open', 'aria-label': '在這一頁搜尋', title: '在這一頁搜尋', onclick: () => {
    const body = getBody();
    if (!body) return;
    const open = body.previousElementSibling && body.previousElementSibling.classList.contains('find-bar') ? body.previousElementSibling : null;
    if (open) open.querySelector('.find-input').focus();
    else findBar(body, '', { ...opts, focus: true });
  } }, svgIcon('search'));
}
// 段落的來源標示（字樣在資料包 catalog.ui.section_labels）
function labelSections(root, d) {
  const map = CAT.ui && CAT.ui.section_labels && CAT.ui.section_labels[d.l];
  if (!map) return;
  root.querySelectorAll('h2').forEach((x) => { const lab = map[x.textContent.trim()]; if (lab) x.append(' ', h('span', { class: 'tag ns' }, lab)); });
}
// MOC 底部給 /compile 看的「分類總則」預設摺疊（它是路由規則，不是閱讀內容）
function foldRoutingRules(root, d) {
  if (!/^vault\/wiki\/MOC\//.test(d.p)) return;
  root.querySelectorAll('blockquote').forEach((bq) => {
    if (!/^\s*分類總則/.test(bq.textContent)) return;
    const det = h('details', { class: 'aux' }, h('summary', null, '分類總則（給 /compile 的路由規則）'));
    bq.replaceWith(det); det.append(bq);
  });
}
// 領域頁底部：本領域的其他內容（照 d.ar：論點卡 areas、課程 Category…），MOC 本體不動
function areaExtras(cat, area) {
  const groups = new Map();
  for (const x of cat.docs) {
    if (x.ar !== area || /^wiki\//.test(x.l) || x.s == null) continue;
    if (!groups.has(x.l)) groups.set(x.l, []);
    groups.get(x.l).push(x);
  }
  if (!groups.size) return [];
  const out = [secTitle('本領域的其他內容')];
  for (const [l, xs] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    xs.sort((a, b) => String(b.d || '').localeCompare(String(a.d || '')));
    out.push(h('details', { class: 'aux' }, h('summary', null, `${laneName(l)}（${xs.length}）`), listOf(xs.slice(0, 200).map((x) => itemLink(x)))));
  }
  return out;
}
// 文章頁導覽：課程（上一講／下一講／講義／課程頁）、日記（前一天／後一天）
function courseOf(p) {
  const cs = (CAT.ui && CAT.ui.courses) || [];
  for (let ci = 0; ci < cs.length; ci++) {
    const li = cs[ci].lessons.findIndex((l) => l.p === p);
    if (li >= 0) return { ci, li, c: cs[ci], kind: 'lesson' };
    if (cs[ci].handouts.includes(p) || cs[ci].notes.includes(p)) return { ci, li: -1, c: cs[ci], kind: 'other' };
  }
  return null;
}
function docNav(d) {
  const cs = courseOf(d.p);
  const kind = typeof docKindOf === 'function' ? docKindOf(d.p) : null;
  const coursePage = kind ? '#/course/' + encodeURIComponent(kind.c.id) : null;
  // 講義、摘要、課程筆記、整門課摘要：連回課程頁，講義與摘要另連用到它的講次頁（最多 3 講）
  if (kind && kind.label !== '逐字稿') {
    const row = h('div', { class: 'doc-nav doc-nav-course' }, h('a', { class: 'btn', href: coursePage }, svgIcon('course'), '課程頁'));
    for (const l of kind.lessons.slice(0, 3)) row.append(h('a', { class: kind.lessons.length === 1 ? 'btn primary' : 'btn', href: '#/lesson/' + encodeURIComponent(l.id) }, '講次頁 ' + (l.order || l.lesson_title || '')));
    if (kind.lessons.length > 3) row.append(h('span', { class: 'muted' }, `另有 ${kind.lessons.length - 3} 講用到`));
    return row;
  }
  if (cs) {
    const row = h('div', { class: 'doc-nav' });
    const prev = cs.kind === 'lesson' ? cs.c.lessons[cs.li - 1] : null;
    const next = cs.kind === 'lesson' ? cs.c.lessons[cs.li + 1] : null;
    row.append(prev ? h('a', { class: 'btn', href: pageHref(prev.p), 'aria-label': `上一講 ${prev.o || ''}` }, svgIcon('back'), prev.o || '上一講') : h('span'),
      h('a', { class: 'btn quiet', href: coursePage || '#/c/' + cs.ci }, coursePage ? '課程頁' : '課程目錄'),
      next ? h('a', { class: 'btn', href: pageHref(next.p), 'aria-label': `下一講 ${next.o || ''}` }, next.o || '下一講', svgIcon('chev')) : h('span'));
    const lp = typeof lessonLinkFor === 'function' ? lessonLinkFor(d.p) : null;
    if (lp) row.append(h('a', { class: 'btn primary', href: lp }, '講次頁（播放＋逐字稿）'));
    const lesson = cs.kind === 'lesson' ? cs.c.lessons[cs.li] : null;
    if (lesson && lesson.ho.length) row.append(...lesson.ho.map((p, i) => h('a', { class: 'btn quiet', href: pageHref(p) }, lesson.ho.length > 1 ? `講義 ${i + 1}` : '講義')));
    return row;
  }
  if (CAT.ui && d.l === CAT.ui.journal_lane) {
    const days = CAT.docs.filter((x) => x.l === d.l && x.d).sort((a, b) => String(a.d).localeCompare(String(b.d)));
    const i = days.findIndex((x) => x.p === d.p);
    const prev = days[i - 1], next = days[i + 1];
    return h('div', { class: 'doc-nav' },
      prev ? h('a', { class: 'btn', href: pageHref(prev.p) }, svgIcon('back'), String(prev.d).slice(5, 10)) : h('span'),
      h('a', { class: 'btn quiet', href: '#/l/' + enc(d.l) + '?y=' + String(d.d).slice(0, 4) }, `${String(d.d).slice(0, 4)} 年`),
      next ? h('a', { class: 'btn', href: pageHref(next.p) }, String(next.d).slice(5, 10), svgIcon('chev')) : h('span'));
  }
  return null;
}
function mimeOf(p) {
  return ({ webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml',
    pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', html: 'text/html', htm: 'text/html' })[extOf(p)] || 'application/octet-stream';
}
function csvTable(text, sep) {
  const LIMIT = 2000;
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [hd, ...rest] = rows;
  const state = { newestFirst: false };
  const wrap = h('div', { class: 'table-wrap csv-wrap' });
  const note = h('p', { class: 'page-sub' });
  const toggle = h('button', { type: 'button', class: 'btn' }, '從最後一列開始');
  const isNum = (x) => /^-?[\d,]+(\.\d+)?%?$/.test(x.trim());
  const draw = () => {
    const body = state.newestFirst ? rest.slice(-LIMIT).reverse() : rest.slice(0, LIMIT);
    const t = h('table', { class: 'csv' }, h('thead', null, h('tr', null, (hd || []).map((x) => h('th', null, x)))),
      h('tbody', null, body.map((r) => h('tr', null, r.map((x) => h('td', { class: [isNum(x) ? 'num' : '', x.length > 24 ? 'long' : ''].join(' ').trim() || null, title: x.length > 24 ? x : null }, x))))));
    wrap.replaceChildren(t);
    note.textContent = `共 ${rest.length.toLocaleString()} 列${rest.length > LIMIT ? `，顯示${state.newestFirst ? '最後' : '前'} ${LIMIT.toLocaleString()} 列` : ''}`;
    toggle.textContent = state.newestFirst ? '從第一列開始' : '從最後一列開始';
  };
  toggle.addEventListener('click', () => { state.newestFirst = !state.newestFirst; draw(); });
  draw();
  return h('div', null, h('div', { class: 'row' }, note, rest.length > 1 ? toggle : null), wrap);
}
// HTML 檔：sandbox（不給 allow-same-origin）＝不透明來源，讀不到 App 的 IndexedDB 與 token
// 明暗跟著 App 選的走（頁面若認 om-docs:theme 就會套用；跟隨系統時不給）；clipboard-write 讓頁裡的「複製」按鈕能用
// at＝要跳到的錨點：放在框的網址 # 後面，頁面自己讀 # 的程式（展開那張卡）照樣能用
async function htmlFrame(blob, path, at) {
  const html = await blob.text();
  const frame = h('iframe', { class: 'htmlview', sandbox: 'allow-scripts allow-popups', allow: 'clipboard-write', src: 'viewer.html' + (at ? '#' + encodeURIComponent(at) : ''), title: 'HTML 檢視' });
  frame.dataset.path = path || '';
  const theme = document.documentElement.getAttribute('data-theme') || '';
  // 按「上一頁」回來時框會重新接上畫面、變回空的檢視器，要再送一次內容（連同離開時捲到哪）；
  // 內容寫進去之後同一個框還會再觸發一次 load，用 contentWindow 認出來，不重送
  let sent = null;
  frame.addEventListener('load', () => {
    if (sent === frame.contentWindow) return;
    sent = frame.contentWindow;
    sent.postMessage({ type: 'om-html', html, theme, y: +frame.dataset.y || 0, sh: +frame.dataset.sh || 0 }, '*');
  });
  return frame;
}
// 框的高度＝從框頂到分頁列上緣：一打開就填滿，捲動只發生在框裡；轉向或視窗變大小時重算
function fitFrame(frame) {
  const fit = () => {
    if (!frame.isConnected) { window.removeEventListener('resize', fit); return; }
    const tabs = document.querySelector('.tabs');
    const bottom = tabs ? tabs.getBoundingClientRect().top : window.innerHeight;
    const top = frame.getBoundingClientRect().top + window.scrollY;
    frame.style.height = Math.max(360, Math.round(bottom - top - 8)) + 'px';
  };
  window.addEventListener('resize', fit);
  requestAnimationFrame(() => requestAnimationFrame(fit));
}
// 框裡的連結（viewer.js 攔下來轉給這裡）：外部網址開新視窗；repo 內的相對路徑在 App 裡打開那一頁或那個區塊
window.addEventListener('message', (ev) => {
  const m = ev.data || {};
  if (m.type !== 'om-scroll' && (m.type !== 'om-link' || typeof m.href !== 'string')) return;
  const frame = [...document.querySelectorAll('iframe.htmlview')].find((f) => f.contentWindow === ev.source);
  if (!frame) return;
  if (m.type === 'om-scroll') { frame.dataset.y = +m.y || 0; frame.dataset.sh = +m.sh || 0; }   // 記住捲到哪，上一頁回來時還原
  else htmlLink(m.href, frame.dataset.path || '');
});
function htmlLink(href, from) {
  if (/^https?:\/\//i.test(href)) { window.open(href, '_blank', 'noopener,noreferrer'); return; }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return;   // mailto: 之類：不處理
  let p, at;
  try { const u = new URL(href, 'https://repo.invalid/' + from); p = decodeURIComponent(u.pathname.slice(1)); at = decodeURIComponent(u.hash.slice(1)); } catch (e) { return; }
  const d = CAT && CAT.byPath.get(p);
  if (d) { location.hash = pageHref(d.p) + (at && /^html?$/.test(extOf(d.p)) ? '?h=' + encodeURIComponent(at) : ''); return; }   // 帶著 #：跳到那張卡
  const dir = p.replace(/\/$/, '');
  if (CAT && CAT.docs.some((x) => x.l === dir)) { location.hash = '#/l/' + enc(dir); return; }
  dyToast(`手機上沒有這個檔：${p || href}`);
}

// 全站搜尋也找課程（課名）與練習（標題、風格、老師、系列、摘要、標籤；練習目錄的同一套欄位）：
// 每個詞都要出現；各最多 10 筆，帶〔課程〕〔練習〕小標籤
async function searchCoursesPractice(fq, q) {
  const out = [];
  const has = (parts) => { return fq.hits(parts.filter(Boolean).join(' ').toLowerCase()); };
  const tag = (label) => h('span', { class: 'kind-tag' }, label);
  const ci = typeof courseIndex === 'function' ? await courseIndex().catch(() => null) : null;
  if (ci) {
    const cs = ci.list.filter((c) => has([c.title, c.project, ...(c.series || [])]));
    const row = (c) => h('li', null, areaColor(h('a', { class: 'item', href: '#/course/' + encodeURIComponent(c.id) },
      h('span', { class: 't' }, c.title, tag('課程')), h('span', { class: 'm' }, [c.category, `${c.lessons.length} 講`].filter(Boolean).join('　'))), null, c.category));
    out.push(...cs.slice(0, 10).map(row));
    if (cs.length > 10) out.push(h('li', { class: 'more' }, h('button', { type: 'button', class: 'btn quiet', onclick: (e) => e.currentTarget.parentNode.replaceWith(...cs.slice(10).map(row)) }, `另有 ${cs.length - 10} 門課`, svgIcon('down'))));
  }
  const pd = typeof practiceData === 'function' ? await practiceData().catch(() => null) : null;
  if (pd) {
    const ps = pd.items.filter((r) => has([r.title, r.style, r.teacher, r.series, r.summary, ...(r.tags || [])]));
    for (const r of ps.slice(0, 10)) {
      out.push(h('li', null, h('a', { class: 'item', href: '#/practice/item/' + encodeURIComponent(r.id) },
        h('span', { class: 't' }, r.title, tag('練習')),
        h('span', { class: 'm' }, [r.style, r.teacher, r.duration_min != null ? `${r.duration_min} 分鐘` : ''].filter(Boolean).join('　')))));
    }
    if (ps.length > 10) out.push(h('li', { class: 'more' }, h('a', { class: 'btn quiet', href: '#/practice?q=' + encodeURIComponent(q) }, `練習 ${ps.length.toLocaleString('en-US')}`, svgIcon('chev'))));
  }
  return out;
}
async function viewSearch(q) {
  if (/^\s*https?:\/\//i.test(q)) return viewCleanUrl(q);   // 貼的是網址：清理，不搜尋
  $('#q').value = q;
  const cat = await catalog();
  if (!cat) return emptyState();
  const fq = findQuery(q), terms = fq.words;
  const { paths, toks } = await search(q);
  const own = await searchDaily(q, fq).catch(() => []);   // 日記和帳
  if (!own.length && (!toks.length || (terms.length === 1 && [...terms[0]].length === 1))) {
    return setView(h('h1', null, '搜尋'), h('p', { class: 'empty-box' }, '請輸入至少兩個字。', h('br'), FIND_TIP));
  }
  const ql = q.trim().toLowerCase();
  // 程式、報告、說明文件排最後；名稱剛好就是這個字的例外
  const rank = (d) => { const t = docTitle(d).toLowerCase(); return t === ql ? 0 : (isContent(d) ? 0 : 2) + (fq.has(t) ? 1 : 2); };
  const cands = paths.map((p) => cat.byPath.get(p)).filter(Boolean);
  cands.sort((a, b) => rank(a) - rank(b) || String(b.d || '').localeCompare(String(a.d || '')));
  const extra = [...(toks.length ? await searchCoursesPractice(fq, q) : []), ...own];   // 課程與練習（不在全文索引裡）：列在最上面、帶小標籤
  if (!cands.length && !extra.length) return setView(h('h1', null, `「${q}」`), h('p', { class: 'empty-box' }, '沒有找到。'));
  const laneCountsQ = new Map();
  for (const d of cands) laneCountsQ.set(d.l, (laneCountsQ.get(d.l) || 0) + 1);
  const state = { lane: null, cursor: 0, shown: 0 };
  const list = h('ul', { class: 'list' });
  const info = h('p', { class: 'page-sub' });
  const more = h('button', { type: 'button', class: 'btn more', hidden: true }, '再多 50 則');
  const chipRow = h('div', { class: 'filter-row' });
  const pool = () => (state.lane ? cands.filter((d) => d.l === state.lane) : cands);
  // 逐篇驗證：詞要真的出現在標題或內文（索引是二字組，會有假陽性）
  const trMap = typeof transcriptLessons === 'function' ? await transcriptLessons().catch(() => null) : null;
  const page = async () => {
    more.hidden = true;
    const all = pool();
    let added = 0;
    while (state.cursor < all.length && added < 50) {
      const d = all[state.cursor++];
      const text = await docText(d);
      const sn = text ? snippet(text, fq) : null;
      const title = docTitle(d).toLowerCase();
      if ((!sn && !fq.has(title)) || (fq.no.length && fq.bars(title + ' ' + (text || '').toLowerCase()))) continue;
      added++; state.shown++;
      const lx = trMap && text ? trMap.get(d.p) : null;   // 逐字稿：直接開講次頁的那一秒
      const hit = lx ? transcriptHits(text, fq, lx.lesson) : null;
      list.append(hit ? lessonHitLink(lx, hit, terms) : itemLink(d, sn ? h('span', { class: 'snip' }, ...sn) : null, { q: terms.join(' ') }));
    }
    info.textContent = `${state.cursor < all.length ? '先列 ' : ''}${state.shown + (state.lane ? 0 : extra.filter((x) => !x.classList.contains('more')).length)} 則`;
    if (!state.shown && state.cursor >= all.length && (state.lane || !extra.length)) list.replaceChildren(h('li', { class: 'empty' }, '沒有找到。'));
    more.hidden = state.cursor >= all.length;
  };
  more.addEventListener('click', page);
  const render = () => { list.replaceChildren(...(state.lane ? [] : extra)); state.cursor = 0; state.shown = 0; return page(); };
  chipRow.append(h('button', { type: 'button', class: 'filter', 'aria-pressed': 'true', onclick: (e) => pick(e, null) }, `全部 ${cands.length + extra.filter((x) => !x.classList.contains('more')).length}`),
    ...[...laneCountsQ].sort((a, b) => b[1] - a[1]).map(([l, c]) => h('button', { type: 'button', class: 'filter', 'aria-pressed': 'false', onclick: (e) => pick(e, l) }, `${laneName(l)} ${c}`)));
  function pick(e, lane) {
    state.lane = lane;
    chipRow.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    render();
  }
  setView(h('h1', null, `「${q}」`), laneCountsQ.size > 1 || (extra.length && laneCountsQ.size) ? chipRow : null, info, list, more);
  await render();
}
