// OM Reader——影片：/ingest 影片線（AI Fetch＝Wait for Video）存到雲端硬碟
// 「OM App/影片/<Threads｜YouTube>/」的 mp4＋同名 json（format: om-video、version: 1）。
// 和課程分開：不進課程索引、不進學習紀錄的同步檔；看到哪裡只存在這支手機。
// 清單（只有描述檔的內容＋影片的雲端硬碟 ID）加密存在這支手機：沒網路、沒登入也列得出來，已下載離線的照樣能看
'use strict';

const VIDEO_DIR = ['OM App', '影片'];
let VIDEOS = null;   // { at, items: [{ id, name, size, mime, source, jsonId, md5, meta }] }
let VIDEO_POS = null;   // { <影片 id>: { t_s, duration_s, at } }
LOCK_HOOKS.push(() => { VIDEOS = null; VIDEO_POS = null; });

async function videosCached() {
  if (VIDEOS) return VIDEOS;
  const rec = await kvGet('videos');
  if (rec) { try { VIDEOS = JSON.parse(td.decode(await open_(rec))); } catch (e) { VIDEOS = null; } }
  return VIDEOS;
}
// 一個資料夾底下的全部檔（含大小）；分頁讀完
async function videoList(folder) {
  const out = [];
  let page = '';
  do {
    const qs = new URLSearchParams({ q: `'${dEsc(folder)}' in parents and trashed = false`, fields: 'nextPageToken,files(id,name,size,mimeType,md5Checksum)', pageSize: '200' });
    if (page) qs.set('pageToken', page);
    const r = await (await gfetch(`${DRIVE}/files?${qs}`)).json();
    out.push(...(r.files || []));
    page = r.nextPageToken || '';
  } while (page);
  return out;
}
const VIDEO_READ_PAR = 6;      // 同時讀幾個描述檔
const VIDEO_SAVE_EVERY = 30;   // 每讀完幾個描述檔就先存一次清單
function videoSort(items) {
  return items.sort((a, b) => String(b.meta.date || '').localeCompare(String(a.meta.date || '')) || String(b.meta.fetched_at || '').localeCompare(String(a.meta.fetched_at || '')) || (a.meta.part || 1) - (b.meta.part || 1));
}
async function videosSave() { await kvSet('videos', await seal(te.encode(JSON.stringify(VIDEOS)))); }
// 重讀雲端硬碟：每支影片配同名描述檔；描述檔沒變（md5 相同）就沿用上次讀到的內容，不重下載。
// 一次存進幾百支影片後，一個一個讀要好幾分鐘、看起來像沒反應，讀到一半離開還會全部白費，
// 清單因此停在舊版好幾天。改成：有變的描述檔同時讀 VIDEO_READ_PAR 個、回報進度（onProgress(已讀, 要讀)），
// 每讀完 VIDEO_SAVE_EVERY 個先存一次（還沒讀到的先沿用舊內容、記舊的 md5，下次會再讀）；
// 單一描述檔讀不到就略過、沿用舊內容並計數（failed），只有登入過期（401）才整個停下（停之前也先存）。
async function videosRefresh(onProgress) {
  const root = await driveFolderFind(VIDEO_DIR);
  const cached = (await videosCached()) || {};
  const prev = new Map((cached.items || []).map((x) => [x.jsonId, x]));
  const pairs = [];
  if (root) {
    for (const sub of (await videoList(root)).filter((f) => f.mimeType === D_FOLDER)) {
      const files = await videoList(sub.id);
      const media = new Map(files.filter((f) => /^video\/|^audio\//.test(f.mimeType || '')).map((f) => [f.name.replace(/\.[^.]+$/, ''), f]));
      for (const j of files.filter((f) => /\.json$/i.test(f.name))) {
        const v = media.get(j.name.replace(/\.json$/i, ''));
        if (v) pairs.push({ source: sub.name, j, v });
      }
    }
  }
  const make = (p, meta, md5) => ({ id: p.v.id, name: p.v.name, size: Number(p.v.size || 0), mime: p.v.mimeType || 'video/mp4', source: p.source, jsonId: p.j.id, md5, meta });
  const done = new Map();   // jsonId → 這次讀到的項目；null＝不是影片描述檔
  const todo = [];
  for (const p of pairs) {
    const old = prev.get(p.j.id);
    if (old && old.md5 && old.md5 === p.j.md5Checksum) done.set(p.j.id, make(p, old.meta, old.md5));
    else todo.push(p);
  }
  let read = 0, failed = 0, sinceSave = 0, stop = null, next = 0;
  const snapshot = (final) => {
    const items = [];
    for (const p of pairs) {
      let x = done.get(p.j.id);
      if (x === undefined) { const old = prev.get(p.j.id); x = old ? make(p, old.meta, old.md5) : null; }   // 還沒讀到或讀不到：沿用舊的
      if (x && x.meta && x.meta.format === 'om-video') items.push(x);
    }
    return { at: final ? Date.now() : (cached.at || 0), items: videoSort(items), missing: !root, partial: !final, failed };
  };
  if (onProgress) onProgress(0, todo.length, false);
  const worker = async () => {
    while (next < todo.length && !stop) {
      const p = todo[next++];
      try {
        const meta = await (await gfetch(`${DRIVE}/files/${encodeURIComponent(p.j.id)}?alt=media`, { timeout: 20000 })).json();
        done.set(p.j.id, meta && meta.format === 'om-video' ? make(p, meta, p.j.md5Checksum || '') : null);
      } catch (e) {
        if (e.status === 401) { stop = e; break; }
        failed++;
      }
      read++;
      let saved = false;
      if (++sinceSave >= VIDEO_SAVE_EVERY && read < todo.length) { sinceSave = 0; VIDEOS = snapshot(false); await videosSave(); saved = true; }
      if (onProgress) onProgress(read, todo.length, saved);
    }
  };
  await Promise.all(Array.from({ length: Math.min(VIDEO_READ_PAR, todo.length) }, worker));
  if (stop) { VIDEOS = snapshot(false); await videosSave(); throw stop; }
  VIDEOS = snapshot(true);
  await videosSave();
  return VIDEOS;
}

/* ── 看到哪裡（只存這支手機） ── */
async function videoPos() {
  if (VIDEO_POS) return VIDEO_POS;
  const rec = await kvGet('video-pos');
  VIDEO_POS = {};
  if (rec) { try { VIDEO_POS = JSON.parse(td.decode(await open_(rec))) || {}; } catch (e) { VIDEO_POS = {}; } }
  return VIDEO_POS;
}
let videoPosTimer = null;
function videoProgressSave(meta, el) {   // courses.js progressSave 轉過來（meta.kind＝video）
  if (!VIDEO_POS || !KEY) { videoPos().then(() => { if (VIDEO_POS) videoProgressSave(meta, el); }).catch(() => {}); return; }
  const dur = Number.isFinite(el.duration) ? el.duration : 0;
  VIDEO_POS[meta.videoId] = { t_s: Math.round(el.currentTime * 10) / 10, duration_s: dur ? Math.round(dur) : 0, at: Date.now() };
  clearTimeout(videoPosTimer);
  videoPosTimer = setTimeout(async () => { if (KEY && VIDEO_POS) await kvSet('video-pos', await seal(te.encode(JSON.stringify(VIDEO_POS)))); }, 1500);
}

// 看過沒有：手動勾的（seen）或播到 95% 以上＝看完了；有播過但沒到＝看到一半。
// 取消勾選＝回到沒看過（手動標記和播放位置一起清掉）。只存這支手機，跟「看到哪裡」同一份。
function videoSeen(pos, id) {
  const p = pos && pos[id];
  if (!p) return '';
  if (p.seen || (p.duration_s && p.t_s >= p.duration_s * 0.95)) return 'done';
  return p.t_s >= 1 ? 'half' : '';
}
async function videoMark(id, on) {
  await videoPos();
  if (!VIDEO_POS || !KEY) return;
  const p = VIDEO_POS[id] || { t_s: 0, duration_s: 0 };
  VIDEO_POS[id] = on ? { ...p, seen: Date.now(), at: Date.now() } : { t_s: 0, duration_s: p.duration_s || 0, at: Date.now() };
  clearTimeout(videoPosTimer);
  await kvSet('video-pos', await seal(te.encode(JSON.stringify(VIDEO_POS))));
}

/* ── 畫面 ── */
// 排序：預設＝貼文日期新到舊；選過的記在這支手機。同一則貼文的幾段一律照段次排。
const VIDEO_SORTS = [['', '新到舊'], ['old', '舊到新'], ['saved', '最近存的'], ['short', '短到長'], ['long', '長到短']];
const VIDEO_SEEN = [['', '全部'], ['none', '沒看過'], ['half', '看到一半'], ['done', '看完了']];
function videoSortStore(v) {
  try { if (v === undefined) return localStorage.getItem('om-video-sort') || ''; if (v) localStorage.setItem('om-video-sort', v); else localStorage.removeItem('om-video-sort'); } catch (e) { return ''; }
  return v;
}
function videoSorted(items, k) {
  if (!k) return items;   // 清單本來就是貼文日期新到舊
  const part = (x) => x.meta.part || 1;
  const date = (x) => String(x.meta.date || '');
  const saved = (x) => String(x.meta.fetched_at || '');
  const dur = (x) => Number(x.meta.duration_s) || 0;
  const cmp = k === 'old' ? (a, b) => date(a).localeCompare(date(b)) || saved(a).localeCompare(saved(b))
    : k === 'saved' ? (a, b) => saved(b).localeCompare(saved(a))
    : k === 'short' ? (a, b) => dur(a) - dur(b) : (a, b) => dur(b) - dur(a);
  return items.map((x, i) => [x, i]).sort((a, b) => cmp(a[0], b[0]) || (k === 'short' || k === 'long' ? 0 : part(a[0]) - part(b[0])) || a[1] - b[1]).map((x) => x[0]);
}
// 主題：規則由資料包指定（catalog.ui.video_themes：groups＝[{ name, words, pages }]、rest＝都對不上的）。
// 先看指定的 Notion 頁，再看標題有沒有那些字，第一個對上的就是；資料包沒有規則時用說明檔的 database
const videoThemes = () => (typeof CAT !== 'undefined' && CAT && CAT.ui && CAT.ui.video_themes) || null;
function videoTheme(x) {
  const m = x.meta || {}, r = videoThemes();
  if (!r) return m.database || '其他';
  const page = String(m.notion_page || '').replace(/-/g, ''), title = String(m.title || '').toLowerCase();
  const g = r.groups.find((y) => page && y.pages && page in y.pages) || r.groups.find((y) => y.words.some((w) => title.includes(w.toLowerCase())));
  return g ? g.name : r.rest;
}
// 搜尋：標題（含頻道名）、帳號、主題；fq＝findQuery 的結果
function videoMatch(x, fq) {
  if (!fq.any) return true;
  const m = x.meta || {};
  const hay = [videoTitle(x), m.author, videoTheme(x), x.source].filter(Boolean).join(' ').toLowerCase();
  return fq.hits(hay);
}
// 清單篩過、排過的順序，給影片頁的「上一支／下一支」用（存在這個分頁的 sessionStorage）
function videoQueueSave(ids, back) { try { sessionStorage.setItem('om-video-queue', JSON.stringify({ ids, back })); } catch (e) { /* 略過 */ } }
function videoQueue() { try { return JSON.parse(sessionStorage.getItem('om-video-queue') || 'null'); } catch (e) { return null; } }
function videoTitle(x) {
  const m = x.meta || {};
  return (m.title || x.name.replace(/\.[^.]+$/, '')) + (m.parts > 1 ? `（${m.part}／${m.parts}）` : '');
}
function videoLine(x, pos) {
  const m = x.meta || {};
  const p = pos && pos[x.id];
  const s = videoSeen(pos, x.id);
  const seen = s === 'done' ? '看完了' : s === 'half' && p.duration_s ? `看到 ${clockShort(p.t_s)}` : '';
  return [x.source, m.author, m.date, m.duration_s ? clockShort(m.duration_s) : '', seen].filter(Boolean).join('・');
}
// 清單頁的一列（版面同練習目錄）：左邊色塊寫長度，右邊一個「看過」勾選鈕（同練習清單的「練過」）
function videoListRow(x, pos, onTick) {
  const m = x.meta || {};
  const p = pos && pos[x.id];
  const seen = videoSeen(pos, x.id);
  const done = seen === 'done';
  const line = [m.author, m.date, seen === 'half' && p.duration_s ? `看到 ${clockShort(p.t_s)}` : ''].filter(Boolean).join('・');
  return h('li', { class: 'v-row' + (done ? ' seen' : '') },
    h('a', { class: 'item p-item', 'data-s': '', href: '#/video/' + encodeURIComponent(x.id) },
      h('span', { class: 'p-spine' }, m.duration_s ? h('b', null, clockShort(m.duration_s)) : h('small', null, '長度未知')),
      h('span', { class: 'p-body' }, h('span', { class: 't' }, videoTitle(x)), h('span', { class: 'm' }, line))),
    h('button', { type: 'button', class: 'p-tick' + (done ? ' on' : ''), 'aria-pressed': String(done),
      'aria-label': done ? '看過了，按一下取消' : '標成看過', onclick: () => onTick(x, !done) }, done ? '✓' : ''));
}
// 進清單：先畫手機上存的，登入中就到雲端硬碟重讀一次再重畫。
// 加搜尋、排序、依主題分、看過沒有；版面同練習目錄（搜尋框、一排下拉鈕、數字＋清除＋排序），
// 說明文字都拿掉。篩選條件寫在網址上，從影片頁按上一頁回來照樣在。
async function viewVideos(qs) {
  const params = new URLSearchParams(qs || '');
  const st = { db: params.get('db') || '', seen: params.get('seen') || '', q: params.get('q') || '', sort: VIDEO_SORTS.some(([k]) => k === videoSortStore()) ? videoSortStore() : '' };
  const status = h('span', { role: 'status' });
  const login = h('div', { class: 'v-login' });   // 沒登入：標題右邊的更新鈕；手機上還沒有清單時放在空白處
  const list = h('ul', { class: 'list p-items v-list' });
  const filters = h('div', { class: 'p-filters' });
  const q = h('input', { type: 'search', class: 'csearch', enterkeyhint: 'search', placeholder: '搜尋標題、帳號、主題', 'aria-label': '搜尋影片' });
  q.value = st.q;
  const find = findBox(q);
  const count = h('span');
  const sel = h('select', { class: 'btn jump p-sort' + (st.sort ? ' on' : ''), 'aria-label': '排序' }, VIDEO_SORTS.map(([k, label]) => h('option', { value: k }, label)));
  sel.value = st.sort;
  const pos = await videoPos().catch(() => ({}));
  let data = null, open = '';
  const myHash = () => {
    const p = new URLSearchParams();
    if (st.db) p.set('db', st.db);
    if (st.seen) p.set('seen', st.seen);
    if (st.q.trim()) p.set('q', st.q.trim());
    return '#/videos' + (p.toString() ? '?' + p : '');
  };
  // 下拉鈕（同練習目錄）：按一下展開選項，選了就收起來、鈕上顯示所選的值
  const drop = (key, label, on) => h('button', { type: 'button', class: 'btn jump' + (on ? ' on' : ''), 'aria-expanded': String(open === key),
    onclick: () => { open = open === key ? '' : key; render(); } }, label, svgIcon(open === key ? 'up' : 'down'));
  const chip = (label, on, fnc) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(!!on), onclick: () => { fnc(); open = ''; render(); } }, label);
  const clear = h('button', { type: 'button', class: 'btn jump icon-only', 'aria-label': '清除條件', onclick: () => { Object.assign(st, { db: '', seen: '', q: '' }); q.value = ''; open = ''; render(); } }, svgIcon('close'));
  // 排序鈕固定在原處，只重畫前面的下拉鈕：更新清單時會一直重畫，整排換掉的話開著的排序選單會被關掉
  const drops = h('span', { class: 'v-drops' }), panelBox = h('div');
  filters.append(h('div', { class: 'p-bar' }, drops, clear, h('span', { class: 'p-sortbox' }, sel)), panelBox);
  const render = () => {
    if (location.hash.startsWith('#/videos') && location.hash !== myHash()) history.replaceState(history.state, '', location.pathname + location.search + myHash());
    const items = (data && data.items) || [];
    const fq = findQuery(st.q);
    const found = items.filter((x) => videoMatch(x, fq));
    // 只有一個主題時不顯示這顆鈕；都對不上的那一類排最後
    const dbs = new Map();
    items.forEach((x) => dbs.set(videoTheme(x), 0));
    found.forEach((x) => { const d = videoTheme(x); dbs.set(d, dbs.get(d) + 1); });
    const rest = (videoThemes() || {}).rest;
    if (st.db && !dbs.has(st.db)) st.db = '';
    const base = found.filter((x) => !st.db || videoTheme(x) === st.db);
    const nOf = (k) => base.filter((x) => videoSeen(pos, x.id) === (k === 'none' ? '' : k)).length;
    const seenLabel = (VIDEO_SEEN.find(([k]) => k === st.seen) || [])[1];
    drops.replaceChildren(...[dbs.size > 1 ? drop('db', st.db || '主題', !!st.db) : null, drop('seen', st.seen ? seenLabel : '看過', !!st.seen)].filter(Boolean));
    const panel = open === 'db' ? [chip(`全部 ${found.length}`, !st.db, () => { st.db = ''; }), ...[...dbs].sort((a, b) => (a[0] === rest) - (b[0] === rest) || b[1] - a[1]).map(([d, n]) => chip(`${d} ${n}`, st.db === d, () => { st.db = d; }))]
      : open === 'seen' ? VIDEO_SEEN.map(([k, label]) => chip(`${label} ${k ? nOf(k) : base.length}`, st.seen === k, () => { st.seen = k; })) : null;
    panelBox.replaceChildren(panel ? h('div', { class: 'p-panel' }, panel) : '');
    filters.hidden = find.hidden = !items.length;
    const shown = videoSorted(base.filter((x) => !st.seen || videoSeen(pos, x.id) === (st.seen === 'none' ? '' : st.seen)), st.sort);
    const any = !!(st.db || st.seen || st.q.trim());
    count.textContent = !items.length ? '' : any ? `${shown.length}／${items.length} 支` : `${items.length} 支`;
    clear.hidden = !any;
    list.replaceChildren(...(shown.length ? shown.map((x) => videoListRow(x, pos, tick))
      : [h('li', { class: 'empty' }, !data ? '還沒讀過影片清單。' : items.length ? '沒有符合的影片。' : '還沒有影片。')]));
    videoQueueSave(shown.map((x) => x.id), myHash());
  };
  const tick = async (x, on) => { await videoMark(x.id, on); Object.assign(pos, VIDEO_POS || {}); render(); };
  const paint = (d) => { data = d; render(); };
  let typing = null;
  q.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { st.q = q.value; render(); }, 200); });
  sel.addEventListener('change', () => { st.sort = videoSortStore(sel.value); sel.classList.toggle('on', !!st.sort); render(); });
  // 從影片頁回來：捲回原來的位置
  list.addEventListener('click', (e) => { if (e.target.closest('a.item')) { try { sessionStorage.setItem('om-video-scroll', JSON.stringify({ hash: myHash(), y: window.scrollY })); } catch (err) { /* 略過 */ } } });
  const cached = await videosCached();
  await catalog().catch(() => null);   // 主題的規則在資料包裡
  // 沒登入：只放一顆鈕（說明句子多餘）
  const askLogin = (label) => { status.textContent = ''; login.replaceChildren(h('button', { type: 'button', class: cached ? 'btn jump' : 'btn primary', 'aria-label': label, onclick: () => gLogin({ returnHash: location.hash }).catch((e) => { status.textContent = e.message; }) }, svgIcon('sync'), cached ? '登入更新' : label)); };
  setView(h('div', { class: 'doc-head' }, h('nav', { class: 'crumb' }, h('a', { href: '#/courses' }, '課程')), h('div', { class: 'v-head' }, h('h1', null, '影片'), cached ? login : null), h('p', { class: 'page-sub v-sub' }, count, status)),
    find, filters, cached ? null : login, list);
  paint(cached);
  try {
    const back = JSON.parse(sessionStorage.getItem('om-video-scroll') || 'null');
    if (back && back.hash === myHash()) { sessionStorage.removeItem('om-video-scroll'); requestAnimationFrame(() => window.scrollTo(0, back.y)); }
  } catch (e) { /* 略過 */ }
  const s = await gSettings();
  if (!s.enabled) { status.textContent = '到「同步」頁啟用雲端硬碟才讀得到影片清單。'; return; }
  if (!gHasToken()) { askLogin(cached ? '登入 Google 更新清單' : '登入 Google 讀影片清單'); return; }
  status.textContent = '更新清單…';
  try {
    const fresh = await videosRefresh((n, total, saved) => {
      if (!list.isConnected) return;
      if (total) status.textContent = `更新清單…${n}／${total}`;
      if (saved && VIDEOS) paint(VIDEOS);
    });
    if (!list.isConnected) return;
    status.textContent = fresh.missing ? '雲端硬碟上沒有「OM App/影片」資料夾。' : fresh.failed ? `${fresh.failed} 支影片的說明檔沒讀到，下次打開再試。` : '';
    paint(fresh);
  } catch (e) {
    if (!list.isConnected) return;
    if (VIDEOS) paint(VIDEOS);
    if (e.status === 401) { askLogin('重新登入 Google 繼續更新'); return; }   // 讀到的部分已經存起來，登入後接著讀
    status.textContent = '清單更新失敗：' + (e.message || e);
  }
}
async function viewVideo(id, qs) {
  const data = await videosCached();
  const x = data && data.items.find((y) => y.id === id);
  if (!x) return setView(h('h1', null, '找不到這支影片'), h('p', { class: 'muted' }, h('a', { href: '#/videos' }, '回影片清單')));
  // 「下一支」帶 ?auto=1 進來：先把它從網址拿掉（按上一頁回來不會又自動播）
  const autoplay = new URLSearchParams(qs || '').get('auto') === '1';
  if (autoplay) history.replaceState(history.state, '', location.pathname + location.search + '#/video/' + encodeURIComponent(id));
  // 上一支／下一支：照清單篩過、排過的順序；從首頁等別處進來、清單裡沒有這支時，照全部影片的預設順序
  const qd = videoQueue();
  const useQ = !!(qd && Array.isArray(qd.ids) && qd.ids.includes(id));
  const ids = useQ ? qd.ids : data.items.map((y) => y.id);
  const listHref = useQ && qd.back ? qd.back : '#/videos';
  const at = ids.indexOf(id);
  const byId = new Map(data.items.map((y) => [y.id, y]));
  const prevX = at > 0 ? byId.get(ids[at - 1]) : null;
  const nextX = at >= 0 && at < ids.length - 1 ? byId.get(ids[at + 1]) : null;
  const vHref = (y, play) => '#/video/' + encodeURIComponent(y.id) + (play ? '?auto=1' : '');
  const vMeta = (y) => ({ kind: 'video', videoId: y.id, title: videoTitle(y), course: ['影片', y.source, (y.meta || {}).author].filter(Boolean).join('・'), href: '#/video/' + encodeURIComponent(y.id) });
  const m = x.meta || {};
  const pos = await videoPos().catch(() => ({}));
  const s = await gSettings();
  const status = h('p', { class: 'status', role: 'status' });
  const slot = h('div', { class: 'lesson-slot p-slot' });
  const meta = vMeta(x);
  const mine = () => !!(PLAYER && PLAYER.meta && PLAYER.meta.videoId === x.id);
  const offSpec = { key: 'video:' + x.id, title: videoTitle(x), kind: 'video', ref: x.id, driveId: x.id };
  const resumeT = (id) => { const p = pos[id]; return p && p.duration_s && p.t_s < p.duration_s * 0.95 ? p.t_s : 0; };
  const startT = () => resumeT(x.id);
  // 播放中不顯示系統的控制鈕：iOS 一開播會蓋一層半透明黑底、帶往回／暫停／往前的控制鈕，要幾秒才收起。
  // 點一下影片畫面叫回來；離開影片頁（變成底部小播放器）時還原，小播放器要靠它暫停
  const quietOn = () => { if (PLAYER) { PLAYER.quiet = true; PLAYER.v.controls = false; } };
  // 上一支／下一支：這一支正在這頁播時，同一個播放器直接換片源、在按下去的那一下開始播，再換到那一支的頁面
  // （底部小播放器不會跳出來）。下載到這支手機的、登入快過期的、還沒播的，照舊到那一頁再開始播
  const nbOff = {};
  for (const y of [prevX, nextX]) if (y) { nbOff[y.id] = !!(await offDone('video:' + y.id)); if (y.size) G.sizes.set(y.id, y.size); }
  if (s.enabled) gTellSW();
  const go = (y) => {
    if (!y) return;
    if (mine() && !nbOff[y.id] && y.size && s.enabled && gHasToken() && gMinutesLeft() >= RENEW_BEFORE_MIN) {
      playerSwap({ id: y.id, name: y.name, size: y.size, mime: y.mime || 'video/mp4' }, { t: resumeT(y.id), meta: vMeta(y) });
      quietOn();
      location.hash = vHref(y);
    } else location.hash = vHref(y, true);
  };
  const start = async () => {
    const e = await offDone(offSpec.key);
    try {
      if (e) await playerOpen(offFile(e), { t: startT(), meta });
      else {
        if (!(await gSettings()).enabled) { status.textContent = '到「同步」頁啟用雲端硬碟功能，才播得了雲端硬碟上的影片。'; return; }
        if (!gHasToken() || gMinutesLeft() < RENEW_BEFORE_MIN) {
          const went = await gLoginAsk(gHasToken() ? `Google 登入只剩 ${gMinutesLeft()} 分鐘，播到一半會斷，要先續期。` : '要先登入 Google 才能播放這支影片。', { returnHash: location.hash, resume: null });
          if (!went) status.textContent = '沒有登入，沒開始播。';
          return;
        }
        status.textContent = '讀取雲端硬碟…';
        const f = await (await gfetch(`${DRIVE}/files/${encodeURIComponent(x.id)}?fields=id,name,size,mimeType,trashed`)).json();
        if (f.trashed) { status.textContent = '這支影片在雲端硬碟的垃圾桶裡。'; return; }
        status.textContent = '';
        await playerOpen({ id: f.id, name: f.name, size: Number(f.size || 0), mime: f.mimeType || 'video/mp4' }, { t: startT(), meta });
      }
      hookEnd();
      if (mine()) quietOn();
      const el = playerEl();
      if (el) el.play().catch(() => {});
      paintPlay();
    } catch (err) { status.textContent = err.status === 404 ? '雲端硬碟上找不到這支影片（可能被移除）。' : '播放失敗：' + (err.message || err); }
  };
  // 版面同練習影片頁：說明一行、播放畫面、一排圖示鈕（上一支｜播放／暫停｜下一支｜看過｜離線｜原貼文｜Notion）、
  // 自動播下一支的勾選項、上一支／下一支（只換頁）
  const p0 = pos[x.id];
  const resumeAt = p0 && startT() > 5 ? clockShort(p0.t_s) : '';
  // 播放鈕一直都在：還沒播＝播放（有看到一半的就帶時間）；這一支在播＝暫停；暫停中＝繼續播。
  // 開播時系統的控制鈕是關的，暫停要靠這一顆
  const playBtn = h('button', { type: 'button', class: 'btn quiet p-play' });
  const paintPlay = () => {
    const el = mine() ? playerEl() : null;
    const playing = !!(el && !el.paused && !el.ended);
    const label = playing ? '暫停' : el ? '繼續播放' : resumeAt ? `從 ${resumeAt} 播放` : '播放';
    playBtn.replaceChildren(svgIcon(playing ? 'pause' : 'play'), !el && resumeAt ? resumeAt : '');
    playBtn.setAttribute('aria-label', label); playBtn.title = label;
  };
  playBtn.addEventListener('click', () => {
    const el = mine() ? playerEl() : null;
    if (!el) start();
    else if (el.paused || el.ended) el.play().catch(() => {});
    else el.pause();
  });
  paintPlay();
  const icBtn = (icon, label, extra) => h('button', { type: 'button', class: 'btn quiet p-ic', 'aria-label': label, title: label, ...extra }, svgIcon(icon));
  // 看過沒有：手動勾；播完會自己變成看過
  const sub = h('p', { class: 'page-sub' });
  const seenBtn = icBtn('done', '標成看過');
  const paintSeen = () => {
    const on = videoSeen(pos, x.id) === 'done';
    const label = on ? '看過了（再按一下取消）' : '標成看過';
    seenBtn.setAttribute('aria-label', label); seenBtn.title = label; seenBtn.classList.toggle('on', on);
    const s0 = videoSeen(pos, x.id), p = pos[x.id];
    sub.textContent = [m.author, m.date, m.duration_s ? clockShort(m.duration_s) : '', s0 === 'done' ? '看過了' : s0 === 'half' && p.duration_s ? `看到 ${clockShort(p.t_s)}` : ''].filter(Boolean).join('・');
  };
  seenBtn.addEventListener('click', async () => { await videoMark(x.id, videoSeen(pos, x.id) !== 'done'); Object.assign(pos, VIDEO_POS || {}); paintSeen(); });
  paintSeen();
  const ext = (href, label, kids) => h('a', { class: 'btn quiet p-ic', href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': label, title: label }, kids);
  const postBtn = m.url ? ext(m.url, '開原貼文', svgIcon('external')) : null;
  const notionBtn = m.notion_page ? ext(notionUrl(String(m.notion_page).replace(/-/g, '')), '在 Notion 開啟', h('span', { class: 'v-notion' }, 'N')) : null;
  // 自動播下一支：勾了的話，這一支播完就接著播下一支（同一個播放器直接換片）。勾不勾記在這支手機、所有影片共用。
  // 最下面的左右箭頭只換頁、不播（同課程與練習；要連續看用控制列的上一支／下一支）
  const AUTO_KEY = 'om-video-autonext';
  const autoBox = h('input', { type: 'checkbox', id: 'v-autonext' });
  try { autoBox.checked = localStorage.getItem(AUTO_KEY) === '1'; } catch (e) { /* 略過 */ }
  autoBox.addEventListener('change', () => { try { localStorage.setItem(AUTO_KEY, autoBox.checked ? '1' : '0'); } catch (e) { /* 略過 */ } });
  const autoRow = ids.length > 1 ? h('div', { class: 'lesson-ctl v-auto' }, h('label', { class: 'check follow', for: 'v-autonext' }, autoBox, '自動播下一支')) : null;
  const skipBtn = (y, icon, label) => icBtn(icon, label, y ? { title: `${label}：${videoTitle(y)}`, onclick: () => go(y) } : { disabled: true });
  const prevBtn = skipBtn(prevX, 'prev', '上一支');
  const nextBtn = skipBtn(nextX, 'next', '下一支');
  const hookEnd = () => {
    if (!PLAYER) return;
    PLAYER.onVideoEnd = () => {
      if (!slot.isConnected) return;   // 已經離開這一頁（在底部小播放器播完）：不接下一支
      paintSeen(); paintPlay();
      if (autoBox.checked && nextX) go(nextX);
    };
    PLAYER.onVideoPlay = PLAYER.onVideoPause = () => { if (slot.isConnected) paintPlay(); };
    if (PLAYER.endHooked) return;   // 同一個播放器只掛一次；換了頁面只換上面的函式
    PLAYER.endHooked = true;
    for (const el of [PLAYER.v, PLAYER.a]) {
      el.addEventListener('ended', () => { if (PLAYER && PLAYER.onVideoEnd) PLAYER.onVideoEnd(); });
      el.addEventListener('play', () => { if (PLAYER && PLAYER.onVideoPlay) PLAYER.onVideoPlay(); });
      el.addEventListener('pause', () => { if (PLAYER && PLAYER.onVideoPause) PLAYER.onVideoPause(); });
    }
  };
  const nav = ids.length > 1 && at >= 0 ? h('div', { class: 'doc-nav' },
    prevX ? h('a', { class: 'btn p-navic', href: vHref(prevX), 'aria-label': '上一支', title: `上一支：${videoTitle(prevX)}` }, svgIcon('back')) : h('span'),
    h('a', { class: 'btn quiet', href: listHref }, `影片（${at + 1}／${ids.length}）`),
    nextX ? h('a', { class: 'btn p-navic', href: vHref(nextX), 'aria-label': '下一支', title: `下一支：${videoTitle(nextX)}` }, svgIcon('chev')) : h('span')) : null;
  const offE = await offDone(offSpec.key);
  const sig = viewAbort.signal;
  setView(h('div', { class: 'doc-head' }, h('nav', { class: 'crumb' }, h('a', { href: listHref }, '影片')), h('h1', { class: videoTitle(x).length > 28 ? 'long' : null }, videoTitle(x))),
    sub,
    h('section', { class: 'lesson-media' }, slot, status,
      h('div', { class: 'row p-ctl' }, prevBtn, playBtn, nextBtn, seenBtn, s.enabled || offE ? offButton(offSpec, null, { icons: true }) : null, postBtn, notionBtn),
      autoRow),
    nav);
  PLAYER_SLOT = { name: x.id, el: slot };
  sig.addEventListener('abort', () => {
    if (PLAYER_SLOT && PLAYER_SLOT.el === slot) PLAYER_SLOT = null;
    // 換到別頁、播放器沒被下一個影片頁接走（變成底部小播放器）：控制鈕還原
    setTimeout(() => { if (PLAYER && !PLAYER.adopted) { PLAYER.quiet = false; PLAYER.v.controls = true; } }, 1000);
  });
  slot.addEventListener('click', () => { if (PLAYER && PLAYER.quiet && mine()) { PLAYER.quiet = false; PLAYER.v.controls = true; } });
  if (mine()) { playerAdopt(slot); PLAYER.v.controls = !PLAYER.quiet; hookEnd(); paintPlay(); }
  else if (autoplay && (offE || (s.enabled && gHasToken()))) start();   // 從「下一支」進來：直接開始播（同練習清單接下一支）
}
