// OM Reader——練習層（P3）：練習目錄、清單、播放、練習紀錄、最愛、墊旁模式。
// 對照 learn 的行動版練習目錄與練習頁移植。
// 資料：資料包 learn.json.gz 的 practice（雲端建置時算好；目錄只列有雲端硬碟 ID 的影片、系列與課堂錄影清單；
// 2026-11-27 起，舊資料包才退回 learn 匯出到雲端硬碟的 learn-export.json）。
// 個人狀態（最愛、紀錄、進度、自排清單）記在手機上（加密），經雲端硬碟「OM App/紀錄/」和其他裝置同步。
// 自排清單 2026-11-27 起在 App 裡編輯（OM App 不需要 learn），存在紀錄檔的 practice_lists。
'use strict';

const P_MINUTES = [['15', '15 分內', (m) => m != null && m <= 15], ['30', '30 分內', (m) => m != null && m <= 30],
  ['45', '45 分內', (m) => m != null && m <= 45], ['60', '60 分內', (m) => m != null && m <= 60], ['61', '60 分以上', (m) => m != null && m > 60]];
const P_KIND = { user: '我排的', series: '系列', dated: '課堂錄影' };
const P_UNIT = { user: '支', series: '集', dated: '堂' };
const AUTO_LOG_RATIO = 0.8;   // 這次真正播放了 80% 就自動記一筆（同 learn）
const pstore = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || 'null'); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } return v; };

async function practiceData() {
  const ex = await learnExport();
  const pr = ex && ex.practice;
  if (!pr || !(pr.items || []).length) return null;
  practiceStyleColors(pr.style_dyes);
  const byId = new Map(pr.items.map((x) => [x.id, x]));
  const mine = userLists().map(([uid, l]) => ({ name: l.name, kind: 'user', teacher: '', items: l.items, uid, key: 'user:' + uid }));
  const derived = (pr.lists || []).filter((l) => l.kind !== 'user').map((l) => ({ ...l, key: `${l.kind}:${l.name}` }));
  const lists = [...mine, ...derived].map((l) => ({ ...l, rows: l.items.map((id) => byId.get(id)).filter(Boolean) }))
    .filter((l) => l.kind === 'user' || l.rows.length);
  return { ...pr, byId, lists };
}
// 各風格的顏色由資料包給（practice.style_dyes：風格名稱 → var(--dye-…) 或 #色碼），風格名稱不寫進公開的程式。
// 加成 app.css 的規則（CSSOM 不受 CSP 的 style-src 限制）；只收這兩種寫法的色值。資料包換了顏色就換掉上次加的那批。
let practiceDyes = { key: '', rules: [] };
function practiceStyleColors(dyes) {
  const key = JSON.stringify(dyes || {});
  if (key === practiceDyes.key) return;
  const sheet = [...document.styleSheets].find((s) => /app\.css/.test(s.href || ''));
  if (!sheet) return;
  for (const r of practiceDyes.rules) { const i = [...sheet.cssRules].indexOf(r); if (i >= 0) sheet.deleteRule(i); }
  const rules = [];
  for (const [style, c] of Object.entries(dyes || {})) {
    if (!/^(var\(--dye-[a-z]+\)|#[0-9a-fA-F]{3,8})$/.test(String(c))) continue;
    try { const i = sheet.insertRule(`[data-s="${CSS.escape(style)}"] { --c: ${c}; }`, sheet.cssRules.length); rules.push(sheet.cssRules[i]); } catch (e) { /* 略過 */ }
  }
  practiceDyes = { key, rules };
}
const listHref = (l, k, auto) => `#/practice/item/${encodeURIComponent(l.rows[k].id)}?list=${encodeURIComponent(l.key)}&k=${k}${auto ? '&auto=1' : ''}`;

/* ── 自排清單：整份清單一筆紀錄（名稱＋依順序的影片 id），改名、增刪、調順序都換新的 at ── */
function userLists() {
  return Object.entries((LREC && LREC.practice_lists) || {}).filter(([, l]) => l && !l.deleted && l.name)
    .sort((a, b) => a[1].name.localeCompare(b[1].name, 'zh-Hant'));
}
function listSave(uid, name, items) {
  LREC.practice_lists[uid] = { name, items: [...items], at: new Date().toISOString() };
  lrecSave();
}
function listNew(name, items) {
  const uid = 'l-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  listSave(uid, name, items || []);
  return uid;
}
function listDelete(uid) { LREC.practice_lists[uid] = { deleted: true, at: new Date().toISOString() }; lrecSave(); }
const askListName = () => askBox('清單名稱', { ok: '建立', input: '' });
const isFav = (id) => !!(LREC && LREC.favorites[id] && !LREC.favorites[id].deleted);
const opened = (id) => !!(LREC && LREC.practice_progress[id]);
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function toggleFav(id) {
  LREC.favorites[id] = isFav(id) ? { deleted: true, at: new Date().toISOString() } : { at: new Date().toISOString() };
  lrecSave();
  return isFav(id);
}
// 記一筆練習（同一支同一天一筆；已有就不覆蓋——learn 的 INSERT OR IGNORE）
function practiceLog(item, minutes, source) {
  const key = `${item.id}|${dayKey()}`;
  const cur = LREC.practice_log[key];
  if (cur && !cur.deleted) return false;
  const now = new Date();
  LREC.practice_log[key] = { practiced_at: now.toISOString(), minutes: Math.max(1, Math.round(minutes || item.duration_min || 1)), source, at: now.toISOString() };
  lrecSave();
  return true;
}
// 播放器每 5 秒、暫停、播完時呼叫（courses.js 的 progressSave 轉過來）：記續看位置；這次真正播放 ≥ 80% 就自動記一筆
function practiceProgressSave(meta, el) {
  const dur = Number.isFinite(el.duration) ? el.duration : 0;
  const now = new Date().toISOString();
  LREC.practice_progress[meta.itemId] = { t_s: Math.round(el.currentTime * 10) / 10, duration_s: dur ? Math.round(dur) : 0, at: now };
  if (dur && !meta.durationMin) LREC.practice_durations[meta.itemId] = { duration_s: Math.round(dur * 10) / 10, at: now };
  let watched = 0;
  for (let i = 0; i < el.played.length; i++) watched += el.played.end(i) - el.played.start(i);
  lrecSave('progress');
  if (dur && watched >= dur * AUTO_LOG_RATIO && !meta.autoLogged) {
    meta.autoLogged = true;
    if (practiceLog({ id: meta.itemId, duration_min: meta.durationMin }, dur / 60, 'auto80') && typeof meta.onLogged === 'function') meta.onLogged('auto80');
  }
}

/* ── 練習主頁：影片｜清單｜紀錄 ── */
async function viewPractice(qs) {
  const cat = await catalog();
  if (!cat) return emptyState();
  await lrec();
  const data = await practiceData();
  const head = h('div', { class: 'doc-head' }, h('h1', null, '練習'));
  if (!data) {
    return setView(head, h('p', { class: 'muted' }, '還沒有練習資料。'), h('a', { class: 'btn primary', href: '#/settings' }, '去更新'));
  }
  const ask = new URLSearchParams(qs || '').get('q') || '';   // 從頂端搜尋帶過來的字：只用這一次，不存進篩選
  if (routeMoved && !navAgain) dyKept.delete('#/practice');
  let view = ask ? 'videos' : new URLSearchParams(qs || '').get('view') || pstore('om-practice-view') || 'videos';
  if (!['videos', 'lists', 'log'].includes(view)) view = 'videos';
  const pane = h('div', { class: 'tab-pane' });
  const show = (k) => {
    view = k;
    if (!ask) pstore('om-practice-view', k);
    setQs('view', k === 'videos' ? null : k);
    pane.replaceChildren(k === 'videos' ? practiceVideos(data, ask) : k === 'lists' ? practiceListsPane() : practiceLogView(data));
  };
  setView(head, tabBar([['videos', `影片（${data.items.length}）`], ['lists', `清單（${data.lists.length}）`], ['log', '紀錄']], view, show), pane);
  show(view);
}
function styleDot(style) { return h('span', { class: 'p-dot', 'data-s': style || '' }); }
// 等級：Lv 是課程方標的難度，能量是練完的狀態，兩者不重複（Lv 2 裡活力、平衡、放鬆都有），所以都留。
// 「1-2」這種跨級的，選 Lv 1 或 Lv 2 都會出現；沒標等級的（多半是沒有原始清單的影片）歸「未標」。
const P_LEVELS = [['1', 'Lv 1'], ['2', 'Lv 2'], ['3', 'Lv 3'], ['none', '未標']];
const P_SORTS = [['', '預設排序'], ['dur-asc', '時長：短到長'], ['dur-desc', '時長：長到短'], ['lv-asc', '等級：低到高'], ['lv-desc', '等級：高到低']];
function levelRange(r) {
  const n = String(r.level || '').split('-').filter((x) => x.trim()).map(Number).filter(Number.isFinite);
  return n.length ? [Math.min(...n), Math.max(...n)] : null;
}
function levelOk(r, picked) {
  if (!picked.length) return true;
  const rg = levelRange(r);
  if (!rg) return picked.includes('none');
  return picked.some((p) => p !== 'none' && Number(p) >= rg[0] && Number(p) <= rg[1]);
}
// 排序：時長或等級缺值的一律排最後，同值維持原本（風格→老師→系列）的順序
function practiceSorted(rows, key) {
  if (!key) return rows;
  const [what, dir] = key.split('-');
  const val = (r) => { if (what === 'dur') return r.duration_min; const rg = levelRange(r); return rg ? (dir === 'asc' ? rg[0] : rg[1]) : null; };
  return rows.map((r, i) => [r, val(r), i]).sort((a, b) => {
    const am = a[1] == null, bm = b[1] == null;
    if (am || bm) return am === bm ? a[2] - b[2] : am ? 1 : -1;
    return (dir === 'asc' ? a[1] - b[1] : b[1] - a[1]) || a[2] - b[2];
  }).map((x) => x[0]);
}
const P_PAGE = 40;
function practiceVideos(data, ask) {
  const st = Object.assign({ q: '', minutes: '', energy: [], levels: [], styles: [], fav: false, audio: false, sort: '' }, ask ? { q: ask } : pstore('om-practice-filters') || {});
  const keep = dyKeep('#/practice', { limit: P_PAGE });   // 列到第幾支：返回時還在
  const save = () => { keep.limit = P_PAGE; if (!ask) pstore('om-practice-filters', st); };
  const styles = (data.style_order || []).filter((x) => data.items.some((i) => i.style === x))
    .concat([...new Set(data.items.map((i) => i.style).filter(Boolean))].filter((x) => !(data.style_order || []).includes(x)));
  const chip = (label, on, onclick, extra) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(!!on), onclick }, extra || null, label);
  const filters = h('div', { class: 'p-filters' });
  const q = h('input', { type: 'search', class: 'csearch', placeholder: '搜尋標題、老師、標籤、摘要', 'aria-label': '搜尋練習' });
  q.value = st.q;
  const count = h('p', { class: 'muted' });
  const list = h('ul', { class: 'list p-items' });
  const start = h('div', null, practiceStart(data));   // 最近練過、清單接續；篩選時收起來
  const random = h('button', { type: 'button', class: 'btn jump' }, '隨機一支');
  let current = [];
  // 篩選收成一排：時長／能量／風格是下拉鈕（文章頁「被引用 N ⌄」那種），選了就顯示所選的值；
  // 最愛與只聽音訊是圖示開關。同時只展開一塊選項面板。
  let open = '';
  const toggle = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const sumUp = (arr, name) => (!arr.length ? name : arr.length <= 2 ? arr.join('・') : `${name} ${arr.length}`);
  const drop = (key, label, on) => h('button', { type: 'button', class: 'btn jump' + (on ? ' on' : ''), 'aria-expanded': String(open === key),
    onclick: () => { open = open === key ? '' : key; paintFilters(); } }, label, svgIcon(open === key ? 'up' : 'down'));
  const iconSwitch = (icon, label, on, flip) => h('button', { type: 'button', class: 'btn jump icon-only' + (on ? ' on' : ''), 'aria-pressed': String(!!on), 'aria-label': label, title: label,
    onclick: () => { flip(); save(); paint(); } }, svgIcon(icon));
  const paintFilters = () => {
    const minute = P_MINUTES.find(([k]) => k === st.minutes);
    const bar = h('div', { class: 'p-bar tight' },
      drop('min', minute ? minute[1] : '時長', !!minute), drop('energy', sumUp(st.energy, '能量'), st.energy.length > 0),
      drop('lv', sumUp(st.levels.map((k) => (P_LEVELS.find((x) => x[0] === k) || [k, k])[1]), '等級'), st.levels.length > 0),
      drop('style', sumUp(st.styles, '風格'), st.styles.length > 0),
      iconSwitch('star', '只看最愛', st.fav, () => { st.fav = !st.fav; }), iconSwitch('audio', '只聽音訊', st.audio, () => { st.audio = !st.audio; }));
    const panel = open === 'min' ? P_MINUTES.map(([k, label]) => chip(label, st.minutes === k, () => { st.minutes = st.minutes === k ? '' : k; save(); paint(); }))
      : open === 'energy' ? (data.energies || ['活力', '平衡', '放鬆']).map((e) => chip(e, st.energy.includes(e), () => { st.energy = toggle(st.energy, e); save(); paint(); }))
      : open === 'lv' ? P_LEVELS.map(([k, label]) => chip(label, st.levels.includes(k), () => { st.levels = toggle(st.levels, k); save(); paint(); }))
      : open === 'style' ? styles.map((x) => chip(x, st.styles.includes(x), () => { st.styles = toggle(st.styles, x); save(); paint(); }, styleDot(x))) : null;
    filters.replaceChildren(bar, panel ? h('div', { class: 'p-panel' }, panel) : '');
  };
  const matches = () => {
    const fq = findQuery(st.q);
    const minute = P_MINUTES.find(([k]) => k === st.minutes);
    return practiceSorted(data.items.filter((r) => (!minute || minute[2](r.duration_min))
      && (!st.energy.length || st.energy.includes(r.energy)) && levelOk(r, st.levels) && (!st.styles.length || st.styles.includes(r.style))
      && (!st.fav || isFav(r.id)) && (!st.audio || r.kind === 'audio')
      && (!fq.any || fq.hits([r.title, r.style, r.teacher, r.series, r.summary, ...(r.tags || [])].join(' ').toLowerCase()))), st.sort);
  };
  const paint = () => {
    paintFilters();
    current = matches();
    const any = !!(st.q.trim() || st.minutes || st.energy.length || st.levels.length || st.styles.length || st.fav || st.audio);
    // 只留數字，「符合」「支」都省略
    count.textContent = any ? `${current.length}/${data.items.length}` : String(data.items.length);
    clear.hidden = !any;
    start.hidden = any;
    const rows = current.slice(0, keep.limit);
    list.replaceChildren(...(rows.length ? rows.map((r) => practiceRow(r)) : [h('li', { class: 'muted' }, '沒有符合的影片。試著拿掉一兩個條件，或按「清除」。')]));
    more.hidden = current.length <= keep.limit;
    random.disabled = !current.length;
  };
  const grow = (n) => { const from = list.children.length; keep.limit = n; list.append(...current.slice(from, n).map((r) => practiceRow(r))); more.hidden = current.length <= n; };
  const more = h('button', { type: 'button', class: 'btn more', onclick: () => grow(keep.limit + P_PAGE) }, '看更多', svgIcon('down'));
  let typing;
  q.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { st.q = q.value; save(); paint(); }, 150); });
  random.addEventListener('click', () => {
    if (!current.length) return;
    const at = Math.floor(Math.random() * current.length), pick = current[at];
    if (at >= keep.limit) grow(Math.ceil((at + 1) / P_PAGE) * P_PAGE);   // 選到還沒列出來的：先列到那裡
    const el = list.querySelector(`[data-id="${CSS.escape(pick.id)}"]`);
    list.querySelectorAll('.flash').forEach((x) => x.classList.remove('flash'));
    if (el) { el.classList.add('flash'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  });
  const clear = h('button', { type: 'button', class: 'btn quiet', onclick: () => { Object.assign(st, { q: '', minutes: '', energy: [], levels: [], styles: [], fav: false, audio: false }); q.value = ''; open = ''; save(); paint(); } }, '清除');
  // 排序放在「隨機一支」那一行的最右邊，用系統的下拉選單，手機上是原生選擇器
  const sort = h('select', { class: 'btn jump p-sort' + (st.sort ? ' on' : ''), 'aria-label': '排序' },
    P_SORTS.map(([k, label]) => h('option', { value: k }, label)));
  sort.value = st.sort;
  sort.addEventListener('change', () => { st.sort = sort.value; sort.classList.toggle('on', !!st.sort); save(); paint(); });
  paint();
  return h('div', null, findBox(q), filters, start, h('div', { class: 'p-count' }, count, random, clear, sort), list, more);
}
// 影片頁的開頭：練到一半的清單（接下一支）、自己排的清單，以及最近練過的三支
function practiceStart(data) {
  const mini = (r, href, meta) => h('li', null, h('a', { class: 'item p-item p-mini', 'data-s': r.style || '', href },
    h('span', { class: 'p-spine' }, r.duration_min != null ? [h('b', null, String(r.duration_min)), h('small', null, '分鐘')] : h('small', null, '時長未知')),
    h('span', { class: 'p-body' }, h('span', { class: 't' }, r.title), h('span', { class: 'm' }, meta))));
  const lists = data.lists.filter((l) => l.rows.length).map((l) => {
    const done = listDone(l);
    return { l, next: done.findIndex((x) => !x), n: done.filter(Boolean).length, last: done.reduce((m, x) => (x && x > m ? x : m), '') };
  }).filter((x) => x.next >= 0 && (x.n || x.l.kind === 'user')).sort((a, b) => b.last.localeCompare(a.last)).slice(0, 3);
  const seen = new Map();
  for (const [k, v] of Object.entries(LREC.practice_log)) {
    const r = v && !v.deleted ? data.byId.get(k.split('|')[0]) : null;
    if (r && !(recTime(seen.get(r)) >= recTime(v.practiced_at))) seen.set(r, v.practiced_at);
  }
  const recent = [...seen].sort((a, b) => recTime(b[1]) - recTime(a[1])).slice(0, 3);
  return [
    lists.length ? [secTitle('接著練', '#/practice?view=lists', '全部清單'), h('ul', { class: 'list' }, lists.map(({ l, next, n }) => mini(l.rows[next], listHref(l, next), `${l.name}・${n}／${l.rows.length}`)))] : null,
    recent.length ? [secTitle('最近練過', '#/practice?view=log', '全部紀錄'), h('ul', { class: 'list' }, recent.map(([r, at]) => mini(r, '#/practice/item/' + encodeURIComponent(r.id), [mdOf(at), r.style, r.teacher].filter(Boolean).join('・'))))] : null,
    lists.length || recent.length ? secTitle('所有影片') : null,
  ].flat().filter(Boolean);
}
function practiceRow(r, href) {
  const meta = [r.style, r.level ? `Lv ${r.level}` : '', r.teacher, r.series ? r.series + (r.episode != null ? ` 第 ${r.episode} 集` : '') : '', r.kind === 'audio' ? '音訊' : ''].filter(Boolean).join('・');
  return h('li', null, h('a', { class: 'item p-item', 'data-id': r.id, 'data-s': r.style || '', href: href || '#/practice/item/' + encodeURIComponent(r.id) },
    h('span', { class: 'p-spine' }, r.duration_min != null ? [h('b', null, String(r.duration_min)), h('small', null, '分鐘')] : h('small', null, '時長未知')),
    h('span', { class: 'p-body' },
      h('span', { class: 't' }, isFav(r.id) ? h('span', { class: 'p-star', 'aria-label': '最愛' }, '★ ') : null, r.title),
      h('span', { class: 'm' }, meta),
      r.energy || (r.tags || []).length ? h('span', { class: 'chips' }, r.energy ? h('span', { class: 'tag' }, h('span', { class: 'p-energy', 'data-e': r.energy }), r.energy) : null,
        (r.tags || []).map((x) => h('span', { class: 'tag' }, x))) : null,
      r.summary ? h('span', { class: 'snip' }, r.summary) : null)));
}
// 清單：自排的＋系列（有集數）＋課堂錄影（依日期）。進度看練習紀錄（播到 80% 或按「練完了」、清單裡勾的），
// 不看有沒有播過。同一份清單可以練好幾輪：第 n 輪從 started 開始，之後的紀錄才算進這一輪；
// 輪次存在紀錄檔的 practice_rounds，會同步到其他裝置。隔太久（ROUND_GAP_DAYS）沒練，多給一顆「重新一輪」。
const ROUND_GAP_DAYS = 60;
function listRound(l) { return LREC.practice_rounds[l.key] || { n: 1, started: '' }; }
// 這一輪裡每一支最近一次練的時間（ISO；沒練＝''）
function listDone(l) {
  const r = listRound(l);
  const from = r.started ? recTime(r.started) : -Infinity;
  const ids = new Set(l.rows.map((x) => x.id));
  const last = new Map();
  for (const [k, v] of Object.entries(LREC.practice_log)) {
    if (!v || v.deleted) continue;
    const id = k.split('|')[0];
    if (!ids.has(id)) continue;
    const t = recTime(v.practiced_at);
    if (t >= from && !(recTime(last.get(id)) >= t)) last.set(id, v.practiced_at);
  }
  return l.rows.map((x) => last.get(x.id) || '');
}
function listNewRound(l) {
  const now = new Date().toISOString();
  LREC.practice_rounds[l.key] = { n: listRound(l).n + 1, started: now, at: now };
  lrecSave();
}
// 清單裡勾「練過」＝記一筆練習紀錄；取消＝刪掉這一輪裡這一支的紀錄
function listTick(l, row, on) {
  const r = listRound(l);
  const from = r.started ? recTime(r.started) : -Infinity;
  if (on) {
    // 今天這一支已有一筆、但早於這一輪開始（今天才按「再練一輪」）：先讓位，新記的才算進這一輪
    const today = LREC.practice_log[`${row.id}|${dayKey()}`];
    if (today && !today.deleted && recTime(today.practiced_at) < from) delete LREC.practice_log[`${row.id}|${dayKey()}`];
    practiceLog(row, row.duration_min, 'manual');
    return;
  }
  const now = new Date().toISOString();
  for (const [k, v] of Object.entries(LREC.practice_log)) {
    if (v && !v.deleted && k.split('|')[0] === row.id && recTime(v.practiced_at) >= from) LREC.practice_log[k] = { deleted: true, at: now };
  }
  lrecSave();
}
const mdOf = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`; };
// 清單分頁：每次改動（新增、改名、刪除、調順序）後重新讀一次資料再畫；editing＝正在編輯順序的清單 uid
function practiceListsPane() {
  const box = h('div', null);
  const paint = async (editing) => {
    const data = await practiceData();
    if (data) box.replaceChildren(practiceLists(data, typeof editing === 'string' ? editing : null, paint));
  };
  paint();
  return box;
}
function practiceLists(data, editing, repaint) {
  const add = h('button', { type: 'button', class: 'btn', onclick: async () => { const name = await askListName(); if (name) { listNew(name); repaint(); } } }, svgIcon('plus'), '新增清單');
  const top = h('div', { class: 'row p-listbar' }, add);
  const wrap = h('ul', { class: 'p-lists' });
  for (const l of data.lists) {
    if (l.kind === 'user' && !l.rows.length && editing !== l.uid) {
      wrap.append(h('li', { class: 'card p-list' },
        h('div', { class: 'p-lhead' }, h('div', null, h('h3', null, h('span', { class: 'tag' }, P_KIND.user), ' ', l.name),
          h('p', { class: 'muted' }, '還沒有影片。到影片頁按「＋」加進來。')), userListTools(l, repaint))));
      continue;
    }
    if (l.kind === 'user' && editing === l.uid) { wrap.append(userListEditor(l, data, repaint)); continue; }
    const done = listDone(l);
    const round = listRound(l);
    const next = done.findIndex((x) => !x);
    const unit = P_UNIT[l.kind] || '支';
    const total = l.rows.reduce((s, r) => s + (r.duration_min || 0), 0);
    const nDone = done.filter(Boolean).length;
    const lastAt = done.reduce((m, x) => (x && x > m ? x : m), '');
    const gapDays = lastAt ? Math.floor((Date.now() - new Date(lastAt).getTime()) / 86400000) : 0;
    const stale = next >= 0 && nDone > 0 && gapDays > ROUND_GAP_DAYS;
    const label = (k) => (l.kind === 'user' ? `${k + 1}.` : `第 ${k + 1} ${unit}`);
    const strip = h('div', { class: 'p-strip', 'aria-hidden': 'true' });
    l.rows.forEach((r, k) => { const sp = h('span', { 'data-s': r.style || '', class: done[k] ? 'on' : null }); sp.style.flex = String(Math.max(1, r.duration_min || 1)); strip.append(sp); });
    const fresh = () => { listNewRound(l); repaint(); };
    const action = next >= 0
      ? h('a', { class: 'btn primary', href: listHref(l, next) }, svgIcon('play'), `${nDone ? '接續' : '開始'}第 ${next + 1} ${unit}`)
      : h('button', { type: 'button', class: 'btn primary', onclick: fresh }, '再練一輪');
    const progress = nDone || round.n > 1 ? `${round.n > 1 ? `第 ${round.n} 輪 ` : ''}練了 ${nDone}／${l.rows.length}` : '';
    wrap.append(h('li', { class: 'card p-list' },
      h('div', { class: 'p-lhead' }, h('div', null, h('h3', null, h('span', { class: 'tag' }, P_KIND[l.kind] || ''), ' ', l.name),
        h('p', { class: 'muted' }, [l.teacher, `${l.rows.length} ${unit}`, total ? `共 ${total} 分` : '', progress, stale ? `上次 ${gapDays} 天前` : ''].filter(Boolean).join('・'))),
        h('div', { class: 'row' }, action, stale ? h('button', { type: 'button', class: 'btn quiet', onclick: fresh }, '重新一輪') : null,
          l.kind === 'user' ? userListTools(l, repaint) : null)),
      strip,
      h('details', { open: l.rows.length <= 8 }, h('summary', null, `全部 ${l.rows.length} ${unit}`),
        h('ol', { class: 'p-entries' }, l.rows.map((r, k) => h('li', { class: (done[k] ? 'opened' : '') + (k === next ? ' next' : '') },
          h('a', { href: listHref(l, k) }, h('span', { class: 'eno' }, label(k)),
            h('span', { class: 'et' }, r.title, h('small', null, [r.style, r.level ? `Lv ${r.level}` : '', r.energy].filter(Boolean).join('・'))),
            h('span', { class: 'em' }, r.duration_min != null ? `${r.duration_min} 分` : '')),
          h('button', { type: 'button', class: 'p-tick' + (done[k] ? ' on' : ''), 'aria-pressed': done[k] ? 'true' : 'false',
            'aria-label': done[k] ? `${mdOf(done[k])} 練過，按一下取消` : '標成練過',
            onclick: () => { listTick(l, r, !done[k]); repaint(); } }, done[k] ? mdOf(done[k]) : '')))))));
  }
  return h('div', null, top, data.lists.length ? wrap : h('p', { class: 'muted' }, '還沒有清單。'));
}
// 自排清單的管理：一顆筆，點開可以改名、調順序、移出、刪除整份
function userListTools(l, repaint) {
  return h('div', { class: 'row p-ltools' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': `編輯清單：${l.name}`, onclick: () => repaint(l.uid) }, svgIcon('pen')));
}
// 編輯順序：每支一列，往上、往下、移出清單；改完就存（目錄裡已經沒有的影片照樣留在紀錄裡，只是不顯示）
function userListEditor(l, data, repaint) {
  const ids = l.items.filter((id) => data.byId.has(id));
  const hidden = l.items.filter((id) => !data.byId.has(id));
  const save = (next) => { listSave(l.uid, l.name, [...next, ...hidden]); repaint(l.uid); };
  const move = (k, d) => { const next = [...ids]; [next[k], next[k + d]] = [next[k + d], next[k]]; save(next); };
  const ic = (icon, label, onclick, disabled) => h('button', { type: 'button', class: 'btn quiet p-ic', 'aria-label': label, title: label, onclick, disabled: disabled || null }, svgIcon(icon));
  const name = h('input', { type: 'text', class: 'csearch', maxlength: '60', autocomplete: 'off', enterkeyhint: 'done', 'aria-label': '清單名稱', value: l.name });
  name.addEventListener('change', () => { const v = name.value.trim(); if (v) { l.name = v; listSave(l.uid, v, l.items); } else name.value = l.name; });
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
  const drop = () => { const { name: was, items } = l; listDelete(l.uid); repaint(); dyToast('已刪除清單', () => { listSave(l.uid, was, items); repaint(); }); };
  return h('li', { class: 'card p-list p-editing' },
    h('div', { class: 'p-lhead p-namerow' }, name, h('button', { type: 'button', class: 'icon-btn del-btn', 'aria-label': '刪除清單', onclick: drop }, svgIcon('trash')),
      h('button', { type: 'button', class: 'btn primary', 'aria-label': '完成', onclick: () => repaint() }, svgIcon('done'))),
    h('ol', { class: 'p-entries p-edit' }, ids.map((id, k) => {
      const r = data.byId.get(id);
      return h('li', null, h('span', { class: 'eno' }, `${k + 1}.`),
        h('span', { class: 'et' }, r.title, h('small', null, [r.style, r.duration_min != null ? `${r.duration_min} 分` : ''].filter(Boolean).join('・'))),
        h('span', { class: 'p-eact' }, ic('up', '往上移', () => move(k, -1), k === 0), ic('down', '往下移', () => move(k, 1), k === ids.length - 1),
          ic('close', '移出清單', () => save(ids.filter((_, j) => j !== k)))));
    })));
}
// 播放頁的「加入清單」：列出自排清單，勾選＝放進那份清單；也可以直接開一份新清單
function addToListPanel(item) {
  const panel = h('div', { class: 'card p-addlist', hidden: true });
  const paint = () => {
    const rows = userLists().map(([uid, l]) => h('label', { class: 'p-addrow' },
      h('input', { type: 'checkbox', checked: l.items.includes(item.id) || null, onchange: (e) => {
        const cur = (LREC.practice_lists[uid] || {}).items || [];
        listSave(uid, l.name, e.target.checked ? (cur.includes(item.id) ? cur : [...cur, item.id]) : cur.filter((x) => x !== item.id));
      } }), ' ', l.name, h('small', { class: 'muted' }, ` ${l.items.length} 支`)));
    panel.replaceChildren(h('p', { class: 'muted' }, rows.length ? '勾選要放進的清單：' : '還沒有自排清單。'), ...rows,
      h('button', { type: 'button', class: 'btn quiet', onclick: async () => { const name = await askListName(); if (name) { listNew(name, [item.id]); paint(); } } }, svgIcon('plus'), '新清單'));
  };
  const btn = h('button', { type: 'button', class: 'btn quiet p-ic', 'aria-label': '加入清單', title: '加入清單', 'aria-expanded': 'false',
    onclick: () => { panel.hidden = !panel.hidden; btn.setAttribute('aria-expanded', String(!panel.hidden)); if (!panel.hidden) paint(); } }, svgIcon('plus'));
  return { btn, panel };
}
// 紀錄：近 60 天依日期分組；可刪除誤記（刪除標記照資料契約）
function practiceLogView(data) {
  const rows = Object.entries(LREC.practice_log).filter(([, v]) => !v.deleted).map(([k, v]) => ({ k, id: k.split('|')[0], day: k.split('|')[1], ...v }))
    .sort((a, b) => b.day.localeCompare(a.day) || String(b.practiced_at).localeCompare(String(a.practiced_at)));
  const since = dayKey(new Date(Date.now() - 60 * 86400000));
  const recent = rows.filter((r) => r.day >= since);
  const total = recent.reduce((s, r) => s + (r.minutes || 0), 0);
  const wrap = h('div', { class: 'p-log' }, h('p', { class: 'muted' }, recent.length ? `近 60 天 ${recent.length} 次・${total} 分鐘` : '近 60 天還沒有紀錄。看到 80% 或按打勾，就會記一筆。'));
  let day = null, ul = null;
  for (const r of recent) {
    if (r.day !== day) { day = r.day; wrap.append(secTitle(day)); ul = h('ul', { class: 'list' }); wrap.append(ul); }
    const item = data.byId.get(r.id);
    const del = h('button', { type: 'button', class: 'icon-btn del-btn', 'aria-label': '刪除這次紀錄', onclick: () => {
      const was = LREC.practice_log[r.k], box = wrap.parentNode;
      const put = (v) => { LREC.practice_log[r.k] = { ...v, at: new Date().toISOString() }; lrecSave(); if (box.isConnected && box.querySelector('.p-log')) box.replaceChildren(practiceLogView(data)); };
      put({ deleted: true });
      dyToast('已刪除', () => put(was));
    } }, svgIcon('trash'));
    ul.append(h('li', { class: 'p-logrow' }, h('a', { class: 'item', href: item ? '#/practice/item/' + encodeURIComponent(item.id) : '#/practice' },
      h('span', { class: 't' }, item ? item.title : '（目錄裡已沒有這支）'),
      h('span', { class: 'm' }, `${r.minutes || '?'} 分・${r.source === 'auto80' ? '看到 80% 自動記' : r.source === 'manual' ? '手動記' : r.source || ''}`)), del));
  }
  return wrap;
}

/* ── 播放頁 ── */
async function viewPracticeItem(id, qs) {
  const cat = await catalog();
  if (!cat) return emptyState();
  await lrec();
  const data = await practiceData();
  const item = data && data.byId.get(id);
  if (!item) return setView(h('h1', null, '找不到這支練習'), h('p', null, h('a', { href: '#/practice' }, '回練習目錄')));
  const params = new URLSearchParams(qs || '');
  const list = params.has('list') ? data.lists.find((l) => l.key === params.get('list')) : null;
  const k = list ? Number(params.get('k')) : -1;
  const s = await gSettings();
  const sig = viewAbort.signal;
  const mine = () => !!(PLAYER && PLAYER.meta && PLAYER.meta.itemId === item.id);
  const prog = LREC.practice_progress[item.id];
  const status = h('div', { class: 'status', role: 'status' });
  const slot = h('div', { class: 'lesson-slot p-slot' });
  const meta = { kind: 'practice', itemId: item.id, durationMin: item.duration_min, title: item.title, course: ['練習', item.teacher, item.series].filter(Boolean).join('・'), href: '#/practice/item/' + encodeURIComponent(item.id) + (qs ? '?' + String(qs).replace(/(^|&)auto=1/, '') : ''), onLogged: () => { status.textContent = '看到 80%，已記一筆練習紀錄。'; paintDone(); } };
  // 按鈕以圖示為主（同講次頁）；文字放在 aria-label 與 title
  const icBtn = (icon, label, extra) => h('button', { type: 'button', class: 'btn quiet p-ic', 'aria-label': label, title: label, ...extra }, svgIcon(icon));
  const doneBtn = icBtn('done', '練完了：記一筆練習紀錄');
  const paintDone = () => { const today = LREC.practice_log[`${item.id}|${dayKey()}`]; const on = !!(today && !today.deleted);
    const label = on ? '今天練過了' : '練完了：記一筆練習紀錄'; doneBtn.setAttribute('aria-label', label); doneBtn.title = label; doneBtn.classList.toggle('on', on); doneBtn.disabled = on; };
  doneBtn.addEventListener('click', () => { if (practiceLog(item, (mine() && Number.isFinite(playerEl().duration) ? playerEl().duration / 60 : item.duration_min), 'manual')) status.textContent = '已記一筆練習紀錄。'; paintDone(); });
  paintDone();
  const favBtn = icBtn('star', '加入最愛');
  const paintFav = () => { const on = isFav(item.id); const label = on ? '最愛（再按一下取消）' : '加入最愛';
    favBtn.setAttribute('aria-pressed', String(on)); favBtn.setAttribute('aria-label', label); favBtn.title = label; favBtn.classList.toggle('on', on); };
  favBtn.addEventListener('click', () => { toggleFav(item.id); paintFav(); });
  paintFav();
  // 練習影音都可以下載離線；下載過的優先用手機上的
  const offSpec = item.drive_id ? { key: 'practice:' + item.id, title: item.title, kind: 'practice', ref: item.id, driveId: item.drive_id } : null;
  const offE = offSpec ? await offDone(offSpec.key) : null;
  const start = async () => {
    const e = offSpec && await offDone(offSpec.key);
    if (e) {
      const p0 = LREC.practice_progress[item.id];
      const t = p0 && p0.duration_s && p0.t_s < p0.duration_s * 0.95 ? p0.t_s : 0;
      try { await playerOpen(offFile(e), { t, mode: item.kind === 'audio' ? 'audio' : undefined, meta }); const el = playerEl(); if (el) el.play().catch(() => {}); }
      catch (err) { status.textContent = '離線播放失敗：' + err.message; }
      return;
    }
    if (!s.enabled) { status.textContent = '到「同步」頁啟用「雲端硬碟影音」並登入 Google，就能在這裡播放。'; return; }
    if (!gHasToken() || gMinutesLeft() < RENEW_BEFORE_MIN) {
      const why = gHasToken() ? `Google 登入只剩 ${gMinutesLeft()} 分鐘，播到一半會斷，要先續期。` : '要先登入 Google 才能播放這一支。';
      const went = await gLoginAsk(why, { returnHash: location.hash, resume: null }).catch((e) => { status.textContent = e.message; return true; });
      if (!went) status.textContent = '沒有登入，沒開始播。';
      return;
    }
    status.textContent = '讀取雲端硬碟…';
    try {
      // 匯出檔帶的是雲端硬碟 ID：先確認檔案還在（不在垃圾桶），拿到大小給 Service Worker 補 Content-Range
      const f = await (await gfetch(`${DRIVE}/files/${encodeURIComponent(item.drive_id)}?fields=id,name,size,mimeType,trashed`)).json();
      if (f.trashed) { status.textContent = '這支影片在雲端硬碟的垃圾桶裡。請在電腦上重新產生練習目錄。'; return; }
      status.textContent = '';
      const p0 = LREC.practice_progress[item.id];
      const t = p0 && p0.duration_s && p0.t_s < p0.duration_s * 0.95 ? p0.t_s : 0;
      await playerOpen({ id: f.id, name: f.name, size: Number(f.size || 0), mime: f.mimeType || '' }, { t, mode: item.kind === 'audio' ? 'audio' : undefined, meta });
      const el = playerEl();
      if (el) el.play().catch(() => {});
    } catch (e) { status.textContent = e.status === 404 ? '雲端硬碟上找不到這支影片（可能被移除或改了權限）。' : e.status === 401 ? 'Google 登入已過期，請重新登入。' : '讀取失敗：' + e.message; }
  };
  // 拿掉「從」；沒有接續點時只留圖示（不寫「播放」），控制列才放得下一行
  const resumeAt = prog && prog.t_s > 5 && (!prog.duration_s || prog.t_s < prog.duration_s * 0.95) ? clockShort(prog.t_s) : '';
  // 播放鈕一直都在：還沒播＝播放（帶接續的時間）；這一支在播＝暫停；暫停中＝繼續播
  const playBtn = h('button', { type: 'button', class: 'btn quiet p-play' });
  const paintPlay = () => {
    const el = mine() ? playerEl() : null;
    const playing = !!(el && !el.paused && !el.ended);
    const st = playing ? 'pause' : el ? 'play' : 'idle';
    if (playBtn.dataset.st === st) return;
    playBtn.dataset.st = st;
    playBtn.replaceChildren(svgIcon(playing ? 'pause' : 'play'), !el && resumeAt ? resumeAt : '');
    const label = playing ? '暫停' : el ? '繼續播放' : resumeAt ? `從 ${resumeAt} 播放` : '播放';
    playBtn.setAttribute('aria-label', label); playBtn.title = label;
  };
  playBtn.addEventListener('click', () => {
    const el = mine() ? playerEl() : null;
    if (!el) { start(); return; }
    if (el.paused || el.ended) el.play().catch(() => {}); else el.pause();
    paintPlay();
  });
  paintPlay();
  const matBtn = icBtn('mat', '墊旁模式', { onclick: () => matMode(true) });
  const nav = list ? h('div', { class: 'doc-nav' },
    k > 0 ? h('a', { class: 'btn p-navic', href: listHref(list, k - 1), 'aria-label': '上一支', title: `上一支：${list.rows[k - 1].title}` }, svgIcon('back')) : h('span'),
    h('a', { class: 'btn quiet', href: '#/practice?view=lists' }, `${list.name}（${k + 1}／${list.rows.length}）`),
    k + 1 < list.rows.length ? h('a', { class: 'btn p-navic', href: listHref(list, k + 1), 'aria-label': '下一支', title: `下一支：${list.rows[k + 1].title}` }, svgIcon('chev')) : h('span')) : null;
  const nextHref = list && k + 1 < list.rows.length ? listHref(list, k + 1, true) : null;
  const addList = addToListPanel(item);
  const endNote = h('div', { class: 'note end-note', hidden: true });
  const head = h('div', { class: 'doc-head p-head', 'data-s': item.style || '' }, h('nav', { class: 'crumb' }, h('a', { href: '#/practice' }, '練習')), h('h1', null, item.title));
  const metaLine = [item.style, item.level ? `Lv ${item.level}` : '', item.teacher, item.series ? item.series + (item.episode != null ? ` 第 ${item.episode} 集` : '') : '', item.duration_min != null ? `${item.duration_min} 分鐘` : '', item.kind === 'audio' ? '音訊' : ''].filter(Boolean).join('・');
  setView(head, h('p', { class: 'page-sub' }, metaLine),
    h('div', { class: 'chips' }, item.energy ? h('span', { class: 'tag' }, h('span', { class: 'p-energy', 'data-e': item.energy }), item.energy) : null, (item.tags || []).map((x) => h('span', { class: 'tag' }, x))),
    h('section', { class: 'lesson-media' }, slot, status,
      h('div', { class: 'row p-ctl' }, playBtn, item.kind === 'audio' ? null : matBtn, favBtn, doneBtn, addList.btn, offSpec && (s.enabled || offE) ? offButton(offSpec, null, { icons: true }) : null,
        h('a', { class: 'btn quiet p-ic', href: driveViewUrl(item.drive_id), target: '_blank', rel: 'noopener noreferrer', 'aria-label': '在雲端硬碟開啟', title: '在雲端硬碟開啟' }, svgIcon('external'))), addList.panel), endNote,
    item.summary ? h('p', null, item.summary) : null,
    (item.notes || []).length ? h('ul', { class: 'p-notes' }, item.notes.map((x) => h('li', null, x))) : null, nav);
  PLAYER_SLOT = { name: item.drive_id, el: slot };
  sig.addEventListener('abort', () => { if (PLAYER_SLOT && PLAYER_SLOT.el === slot) PLAYER_SLOT = null; matMode(false, true); });
  if (mine()) { playerAdopt(slot); PLAYER.meta = meta; }
  else if (params.get('auto') === '1' && (offE || (s.enabled && gHasToken()))) start();   // 清單接下一支（墊旁模式倒數後）
  // 播完：清單有下一支就提示（墊旁模式時 5 秒後自動接下一支，learn 同一套）
  let countdown = null;
  const tick = setInterval(() => {
    paintPlay();
    if (!mine()) return;
    const el = playerEl();
    if (el.ended && endNote.hidden) {
      endNote.hidden = false;
      endNote.replaceChildren('這一支播完了。', nextHref ? h('a', { class: 'btn primary', href: nextHref }, '下一支') : h('span', null, list ? '清單播完了。' : ''));
      if (nextHref && document.body.classList.contains('mat-open')) {
        let left = 5;
        countdown = setInterval(() => { left--; matStatus(`下一支 ${left} 秒後開始`); if (left <= 0) { clearInterval(countdown); location.hash = nextHref; } }, 1000);
      }
    }
    if (!el.ended) endNote.hidden = true;
    matPaint();
  }, 500);
  sig.addEventListener('abort', () => { clearInterval(tick); if (countdown) clearInterval(countdown); });
  if (pstore('om-mat-mode') && item.kind !== 'audio') matMode(true, true);

  // 墊旁模式（learn 1d）：播放畫面撐滿、底部大按鈕（時間、進度、往回／往前 10 秒、播放、速度、★、✓ 完成），兩公尺外也按得到；
  // 保持螢幕亮著；播放中 4 秒沒動作就收起按鈕，點一下叫回來。開著就記住，下次開播放頁直接進墊旁模式
  function matMode(on, quiet) {
    let ui = document.querySelector('.mat-ui');
    if (!on) {
      if (ui) ui.remove();
      document.body.classList.remove('mat-open');
      if (!quiet) pstore('om-mat-mode', false);
      if (window.__wake) { window.__wake.release().catch(() => {}); window.__wake = null; }
      if (PLAYER) { PLAYER.v.controls = true; PLAYER.a.controls = true; }   // 原生控制列回來
      return;
    }
    if (!quiet) pstore('om-mat-mode', true);
    document.body.classList.add('mat-open');
    matWake();
    if (!ui) {
      ui = h('div', { class: 'mat-ui' },
        h('div', { class: 'mat-top' }, h('button', { type: 'button', class: 'btn mat-btn', 'aria-label': '離開墊旁模式', onclick: () => matMode(false) }, svgIcon('back')), h('strong', null, item.title)),
        h('div', { class: 'mat-bar' },
          h('div', { class: 'mat-time' }, h('span', { class: 'mat-cur' }, '00:00'), h('input', { type: 'range', class: 'mat-seek', min: '0', max: '1000', value: '0', 'aria-label': '播放位置' }), h('span', { class: 'mat-dur' }, '--:--')),
          h('div', { class: 'mat-ctrls' },
            h('button', { type: 'button', class: 'btn mat-btn', 'data-skip': '-10', 'aria-label': '往回 10 秒' }, svgIcon('back10')),   // 同講次頁改 10 秒
            h('button', { type: 'button', class: 'btn primary mat-play', 'aria-label': '播放' }, svgIcon('play')),
            h('button', { type: 'button', class: 'btn mat-btn', 'data-skip': '10', 'aria-label': '往前 10 秒' }, svgIcon('fwd10')),
            h('button', { type: 'button', class: 'btn mat-btn mat-rate' }, '1×'),
            h('button', { type: 'button', class: 'btn mat-btn mat-star' }, '★'),
            h('button', { type: 'button', class: 'btn primary mat-done' }, '✓ 完成')),
          h('p', { class: 'mat-status' })));
      document.body.append(ui);
      let idle;
      const wake = () => { ui.classList.remove('is-idle'); clearTimeout(idle); const el = playerEl(); if (el && !el.paused) idle = setTimeout(() => ui.classList.add('is-idle'), 4000); };
      ui.addEventListener('pointerdown', (e) => { if (ui.classList.contains('is-idle')) { e.preventDefault(); e.stopPropagation(); } wake(); }, true);
      ui.addEventListener('click', async (e) => {
        const el = playerEl();
        const skip = e.target.closest('[data-skip]');
        if (e.target.closest('.mat-play')) { if (!mine()) await start(); else if (el.paused) el.play().catch(() => {}); else el.pause(); }
        else if (skip && el) el.currentTime = Math.max(0, Math.min(el.duration || Infinity, el.currentTime + Number(skip.dataset.skip)));
        else if (e.target.closest('.mat-rate')) { const r = RATES[(RATES.indexOf(playerRate()) + 1) % RATES.length]; playerSetRate(r); }
        else if (e.target.closest('.mat-star')) { toggleFav(item.id); paintFav(); }
        else if (e.target.closest('.mat-done')) doneBtn.click();
        wake(); matPaint();
      });
      ui.querySelector('.mat-seek').addEventListener('input', (e) => { const el = playerEl(); if (el && Number.isFinite(el.duration)) el.currentTime = (Number(e.target.value) / 1000) * el.duration; });
      wake();
    }
    matPaint();
  }
  function matStatus(text) { const n = document.querySelector('.mat-status'); if (n) n.textContent = text; }
  const shortClock = (x) => { x = Math.max(0, Math.floor(x || 0)); const hh = Math.floor(x / 3600); const mm = String(Math.floor(x / 60) % 60).padStart(2, '0'); const ss = String(x % 60).padStart(2, '0'); return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`; };
  function matPaint() {
    const ui = document.querySelector('.mat-ui');
    if (!ui) return;
    const el = mine() ? playerEl() : null;
    if (el && PLAYER.v.controls) { PLAYER.v.controls = false; PLAYER.a.controls = false; }   // 墊旁模式只用大按鈕（learn 同）
    const d = el && Number.isFinite(el.duration) ? el.duration : (item.duration_min || 0) * 60;
    const cur = el ? el.currentTime : 0;
    ui.querySelector('.mat-cur').textContent = shortClock(cur);
    ui.querySelector('.mat-dur').textContent = d ? shortClock(d) : '--:--';
    ui.querySelector('.mat-seek').value = d ? String(Math.round((cur / d) * 1000)) : '0';
    ui.querySelector('.mat-play').replaceChildren(svgIcon(el && !el.paused ? 'pause' : 'play'));
    ui.querySelector('.mat-rate').textContent = `${playerRate()}×`;
    ui.querySelector('.mat-star').textContent = isFav(item.id) ? '★' : '☆';
    const today = LREC.practice_log[`${item.id}|${dayKey()}`];
    ui.querySelector('.mat-done').textContent = today && !today.deleted ? '✓ 練過了' : '✓ 完成';
    if (!el && !ui.querySelector('.mat-status').textContent) matStatus(s.enabled && gHasToken() ? '按播放開始。' : '要先在「同步」頁啟用雲端硬碟影音並登入。');
  }
}

// 墊旁模式的螢幕常亮：iOS 在 App 進背景時會自動放掉，回到前景時還在墊旁模式就重要一次
function matWake() {
  if (!('wakeLock' in navigator) || !document.body.classList.contains('mat-open')) return;
  if (window.__wake && !window.__wake.released) return;
  navigator.wakeLock.request('screen').then((w) => { window.__wake = w; }).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') matWake(); });
