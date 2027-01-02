// OM Reader——查帳：帳戶餘額、帳戶進出、消費紀錄。只能看，資料是資料包的 ledger.json.gz（建資料包時整理好）。
// 一頁看完：沒下條件時上面是各帳戶餘額、下面是最近的交易；打字或篩選就只列找到的。
'use strict';

let LEDGER;   // undefined＝還沒讀、null＝資料包裡沒有
const lgNew = () => ({ word: '', year: '', month: '', from: '', to: '', name: '', kind: 'tx', cat: '', pay: '', acc: '', type: '', view: '', group: 'month', sort: 'new' });
// once＝從小結或頂端搜尋帶進來的條件，只用那一次：按返回還在，重新進查帳就清掉
let lgF = lgNew();   // 查詢條件：離開再回來還在，上鎖就清掉
LOCK_HOOKS.push(() => { LEDGER = undefined; lgF = lgNew(); });
function ledgerReset() { LEDGER = undefined; }   // 同步完新資料時（core.js resetCaches）

async function ledger() {
  if (LEDGER !== undefined) return LEDGER;
  const b = await fileBlob('ledger.json.gz');
  const d = b ? await gunzipJSON(b) : null;
  if (!d || d.format !== 'om-ledger') return (LEDGER = null);
  const today = dyDay();
  for (const a of d.accounts) Object.assign(a, { bal: 0, rows: [] });
  // 進出依日期排好了，照順序加就是每一筆之後的餘額；還沒到的日期不算進現在的餘額
  const sum = d.accounts.map(() => 0);
  d.moves = d.moves.map(([day, i, amount, type, title]) => {
    const a = d.accounts[i];
    sum[i] = Math.round((sum[i] + amount) * 100) / 100;
    const r = { day, acc: a, amount, type, title, after: sum[i], later: day > today };
    if (!r.later) a.bal = sum[i];
    a.rows.push(r);
    return r;
  }).reverse();
  for (const a of d.accounts) a.rows.reverse();
  d.tx = d.tx.map(([day, amount, cat, pay, title]) => ({ day, amount, cat, pay, title, later: day > today })).reverse();
  d.last = (d.tx.find((r) => !r.later && r.amount != null) || { day: '' }).day;   // 帳本記到哪一天：最後一筆消費
  return (LEDGER = d);
}
const lgNum = (n) => (n < 0 ? '−' : '') + dyMoney(Math.abs(n));
const lgSigned = (n) => (n > 0 ? '+' : '') + lgNum(n);
const lgCur = (c) => (c === 'TWD' ? 'NT$' : c);
const lgDay = (day) => `${day.slice(0, 4) === dyDay().slice(0, 4) ? '' : day.slice(0, 4) + '/'}${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
// 寫最後一筆的日期，不寫資料包更新的時間：帳是隔一陣子才補一次，更新過不代表記到那天
const lgAsOf = (d) => (d.last ? h('p', { class: 'muted lg-asof' }, `帳本記到 ${lgDay(d.last)}`) : '');
// 帳本裡的分類和付款是代碼，畫面上和記帳頁用同一組名稱；設定裡沒有的就照原樣
const lgCatId = (c) => { const o = c && dyOpt('categories', c); return o ? o.id : c; };
const lgPayId = (p) => { const o = p && dyOpt('payments', p); return o ? o.id : p || ''; };
const lgCat = (r) => (r.cat ? dyLabel('categories', r.cat) : '');
const lgPay = (r) => (r.pay ? dyLabel('payments', r.pay) : '');
// 一個字是不是日期：2026、2026-12、2026/12/22、12/22、12月、12月22日
function lgDate(w) {
  const m = /^(?:(20\d\d)(?:[-/年]|$))?(?:(\d{1,2})(?:月|$|(?=[-/])))?(?:[-/]?(\d{1,2})日?)?$/.exec(w);
  if (!m || !(m[1] || (m[2] && /[-/月]/.test(w)))) return null;
  return [m[1], m[2], m[3]].map((x) => (x ? dyPad(Number(x)) : ''));
}
// 金額範圍：1000以上、>1000、500以下、<500、500-1000、500~1000、500到1000（「12-22」這種像日期的當日期）
function lgRange(w) {
  const num = '(?:nt)?\\$?(\\d[\\d,]*(?:\\.\\d+)?)元?', n = (x) => Number(x.replace(/,/g, ''));
  let m = new RegExp(`^${num}(?:-|−|–|~|～|到)${num}$`).exec(w);
  if (m) { const [a, b] = [n(m[1]), n(m[2])]; return (x) => x >= Math.min(a, b) && x <= Math.max(a, b); }
  m = new RegExp(`^([>＞<＜])([=＝]?)${num}$`).exec(w);
  if (m) { const v = n(m[3]), eq = !!m[2]; return /[>＞]/.test(m[1]) ? (x) => x > v || (eq && x === v) : (x) => x < v || (eq && x === v); }
  m = new RegExp(`^${num}(以上|以下)$`).exec(w);
  if (m) { const v = n(m[1]); return m[2] === '以上' ? (x) => x >= v : (x) => x <= v; }
  return null;
}
// 關鍵字：且、排除、或照 core.js 的 findQuery；字、金額、金額範圍、日期都認（「NT$1,280」「1280元」「12 月」也行）。
// 在查帳頁「-80」是找金額 80（退款就顯示成 −80），不是排除；strict＝頂端搜尋帶來的，和那裡一樣當排除
function lgMatch(word, strict) {
  const info = new Map();
  const fq = findQuery(word.toLowerCase().replace(/(\d)\s+(?=[年月日元])/g, '$1').replace(/(nt\$|\$)\s+/g, '$1')
    .replace(/([>＞<＜][=＝]?)\s+(?=[\d$n])/g, '$1').replace(/(\d)\s*(~|～|到)\s*(?=[\d$])/g, '$1$2').replace(/(\d元?)\s+(?=以[上下])/g, '$1').replace(/(\d元?)\s+[-−–]\s+(?=[\d$])/g, '$1-'),
  strict ? null : /^[-−－](nt)?\$?[\d,.]+元?$/);
  for (const w of [...fq.words, ...fq.no]) {
    const n = w.replace(/^[-−+]?(nt)?\$?[-−+]?/, '').replace(/元$/, '').replace(/,/g, '');
    let d = lgDate(w);
    if (d && (Number(d[1]) > 12 || Number(d[2]) > 31)) d = null;
    info.set(w, { n: /^\d+(\.\d+)?$/.test(n) ? Number(n) : null, d, between: d ? null : lgRange(w) });
  }
  const one = (r, low, w) => { const { n, d, between } = info.get(w); return low.includes(w) || (between && r.amount != null && between(Math.abs(r.amount))) || (n != null && r.amount != null && Math.abs(r.amount) === n)
    || (d && (!d[0] || r.day.slice(0, 4) === d[0]) && (!d[1] || r.day.slice(5, 7) === d[1]) && (!d[2] || r.day.slice(8) === d[2])); };
  return (r, text) => { const low = text.toLowerCase(); return !fq.any || fq.hits((w) => one(r, low, w)); };
}
function lgRows(rows, limit, line) {
  const ul = h('ul', { class: 'dy-ledger' });
  let last = '';
  for (const r of rows.slice(0, limit)) {
    const m = r.later ? '還沒到' : r.day.slice(0, 7);
    if (m !== last && !r.later) { last = m; ul.append(h('li', { class: 'dy-dayline' }, `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`)); }
    const [title, meta, num, sub, icon] = line(r);
    ul.append(h('li', { class: 'lg-row' }, h('span', { class: 'dy-when' }, `${Number(r.day.slice(5, 7))}/${Number(r.day.slice(8))}`), icon,
      h('span', { class: 'dy-what' }, h('span', { class: 't' }, title), h('span', { class: 'm' }, meta)),
      h('span', { class: 'dy-num' }, num, sub ? h('span', { class: 'm' }, sub) : null)));
  }
  return ul;
}
// 點一列消費：下面出現「再記一筆」，一次只開一列
function lgTap(li, r) {
  li.prepend(h('button', { type: 'button', class: 'lg-tap', 'aria-label': `${r.title || lgCat(r) || '這一筆'}：再記一筆`, 'aria-expanded': 'false', onclick: (ev) => {
    const b = ev.currentTarget, open = b.getAttribute('aria-expanded') === 'true';
    document.querySelectorAll('.lg-again').forEach((x) => { x.previousSibling.firstChild.setAttribute('aria-expanded', 'false'); x.remove(); });
    if (open) return;
    b.setAttribute('aria-expanded', 'true');
    li.after(h('li', { class: 'lg-again' }, h('button', { type: 'button', class: 'btn', onclick: () => dyReuse(r) }, svgIcon('again'), '再記一筆')));
  } }));
  return li;
}
const lgMore = (n, limit, go) => (n > limit ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'icon-btn', 'aria-label': '看更早的', onclick: go }, svgIcon('down'))) : '');
function lgSelect(name, all, values, value, on) {
  const s = h('select', { 'aria-label': name }, h('option', { value: '' }, all), values.map((v) => { const [id, t] = Array.isArray(v) ? v : [v, v]; return h('option', { value: id, selected: id === value }, t); }));
  s.addEventListener('change', () => on(s.value));
  return s;
}
const lgSearch = (label, value, on) => {
  const q = h('input', { type: 'search', placeholder: label, 'aria-label': label, autocomplete: 'off', enterkeyhint: 'search', value });
  q.addEventListener('input', () => on(q.value));
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') q.blur(); });
  return q;
};
const lgSearchBox = (q) => [q, findTip(q, `${FIND_TIP}　500以上　500~1000`)];
/* ── 分組、排序、常用視圖 ── */
const LG_GROUPS = { tx: [['month', '依月份'], ['year', '依年份'], ['cat', '依分類'], ['pay', '依付款方式'], ['none', '不分組']],
  mv: [['month', '依月份'], ['year', '依年份'], ['acc', '依帳戶'], ['type', '依種類'], ['none', '不分組']] };
const LG_SORTS = [['new', '日期新到舊'], ['old', '日期舊到新'], ['big', '金額大到小'], ['small', '金額小到大']];
// 常用視圖：個人設定的 ledger_views 可以整份換掉。
// { label, kind: tx|mv, group, sort, cats, pays, types, words（名稱含其中一個）, not（不含這些分類或種類）, days（最近幾天） }
const LG_VIEWS = [{ label: '依分類', kind: 'tx', group: 'cat' }, { label: '依付款', kind: 'tx', group: 'pay' }, { label: '依年份', kind: 'tx', group: 'year', sort: 'big' }, { label: '依帳戶', kind: 'mv', group: 'acc' }];
// 後面接使用者在 App 裡自己存的（rec＝那一則紀錄；set＝搜尋和篩選的條件）
function lgViews() {
  const v = dyConfig().ledger_views, given = Array.isArray(v) && v.length ? v.filter((x) => x && x.label && LG_GROUPS[x.kind]) : LG_VIEWS;
  const mine = dyList((e) => e.kind === 'view').sort((a, b) => Date.parse(a.e.created_at) - Date.parse(b.e.created_at)).map(({ e }) => {
    try { const o = JSON.parse(e.text); return LG_GROUPS[o.kind] ? { ...o, label: e.title, id: e.id, rec: e } : null; } catch (x) { return null; }
  });
  return [...given.map((x) => ({ ...x, id: x.label })), ...mine.filter(Boolean)];
}
const lgGroupOf = (v) => (LG_GROUPS[v.kind].some(([k]) => k === v.group) ? v.group : 'month');
const lgSortOf = (v) => (LG_SORTS.some(([k]) => k === v.sort) ? v.sort : 'new');
function lgViewHit(v) {
  if (!v) return () => true;
  const from = v.days ? dyShift(dyDay(), -v.days) : '';
  const has = (list, x) => !list || list.includes(x);
  return (r) => { const c = v.kind === 'tx' ? lgCatId(r.cat) : r.type; return r.day >= from && has(v.kind === 'tx' ? v.cats : v.types, c) && has(v.pays, r.pay) && !(v.not || []).includes(c) && (!v.words || v.words.some((w) => r.title.includes(w))); };
}
function lgSorted(rows, sort) {   // 進來時已經是新到舊；沒填金額的排最後
  if (sort === 'new') return rows;
  if (sort === 'old') return rows.slice().reverse();
  const n = (r) => (r.acc ? Math.abs(r.amount) : r.amount), up = sort === 'small' ? 1 : -1;
  return rows.slice().sort((a, b) => (a.amount == null) - (b.amount == null) || (n(a) - n(b)) * up);
}
const lgRound = (n) => Math.round(n * 100) / 100;
// 加總。進出：同一種幣別分進、出；幣別不只一種就各自寫淨額
function lgTotal(rows, kind) {
  if (kind === 'tx') return [lgNum(lgRound(rows.reduce((s, r) => s + (r.amount || 0), 0)))];
  const by = new Map();
  for (const r of rows) { const c = by.get(r.acc.cur) || [0, 0]; c[r.amount > 0 ? 0 : 1] += r.amount; by.set(r.acc.cur, c); }
  const cur = (c) => (c === 'TWD' ? null : h('span', { class: 'lg-cur' }, c));
  if (by.size > 1) return [...by].map(([c, [i, o]]) => h('span', null, cur(c), lgAmt(lgRound(i + o))));
  return [...by].flatMap(([c, [i, o]]) => [i ? h('span', null, cur(c), lgAmt(lgRound(i))) : null, o ? h('span', null, i ? null : cur(c), lgAmt(lgRound(o))) : null]).filter(Boolean);
}
// 分好的組：[{ key, name, icon, rows }]。年月照時間排；其他的消費照金額、進出照筆數
function lgGroups(rows, f) {
  const by = new Map(), g = f.group;
  const key = { none: () => '', month: (r) => (r.later ? '還沒到' : r.day.slice(0, 7)), year: (r) => r.day.slice(0, 4), cat: (r) => lgCatId(r.cat) || '', pay: (r) => r.pay || '', acc: (r) => r.acc.id, type: (r) => r.type }[g];
  for (const r of rows) { const k = key(r); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const name = (k, r) => (g === 'month' ? (r.later ? k : `${k.slice(0, 4)} 年 ${Number(k.slice(5))} 月`) : g === 'year' ? `${k} 年` : g === 'cat' ? lgCat(r) || '沒有分類' : g === 'pay' ? lgPay(r) || '沒有付款方式' : g === 'acc' ? r.acc.name : k);
  const out = [...by].map(([k, list]) => ({ key: k, name: name(k, list[0]), icon: g === 'cat' ? dyIcon(dyOpt('categories', k)) : null, day: list[0].later ? '9' : k, rows: lgSorted(list, f.sort), n: f.kind === 'tx' ? list.reduce((s, r) => s + (r.amount || 0), 0) : list.length }));
  return out.sort(g === 'month' || g === 'year' ? (a, b) => (a.day < b.day ? 1 : -1) * (f.sort === 'old' ? -1 : 1) : (a, b) => b.n - a.n);
}
function lgEmpty() {
  setView(h('div', { class: 'daily' }, dySeg('ledger'), h('h1', null, '還沒有帳本資料'), h('p', null, '到同步頁按「檢查更新」，下載新的資料包後就會出現。'), h('a', { class: 'btn', href: '#/settings' }, '前往同步')));
}

/* ════════ 單一帳戶 ════════ */
const lgAmt = (n) => h('span', { class: n > 0 ? 'lg-in' : null }, lgSigned(n));   // 進來的錢用綠色，另有加號
async function viewAccount(id) {
  const d = await ledger();
  const a = d && d.accounts.find((x) => x.id === id);
  if (!a) return lgEmpty();
  const root = h('div', { class: 'daily' });
  const list = h('div');
  let word = '', limit = 60, ahead = false;   // ahead＝「還沒到」展開著
  const paint = async () => {
    const hit = lgMatch(word);
    const rows = word.trim() ? a.rows.filter((r) => hit(r, `${r.title} ${r.type}`)) : a.rows;
    const line = (r) => [r.title || r.type, r.title && r.title !== r.type ? r.type : '', lgAmt(r.amount), lgNum(r.after)];
    const soon = rows.filter((r) => r.later), past = rows.filter((r) => !r.later);
    const fold = soon.length ? h('details', { class: 'set-more', open: ahead || !!word.trim() }, h('summary', null, `還沒到 ${soon.length}`, svgIcon('down')), lgRows(soon, soon.length, line)) : '';
    if (fold) fold.addEventListener('toggle', () => { ahead = fold.open; });
    list.replaceChildren(fold, past.length ? lgRows(past, limit, line) : rows.length ? '' : h('p', { class: 'muted' }, word ? '沒有找到。' : '這個帳戶沒有進出。'),
      lgMore(past.length, limit, () => { limit += 100; paint(); }));
  };
  root.append(h('h1', { class: 'lg-h1' }, a.name), h('p', { class: 'lg-bal' }, h('span', { class: 'lg-cur' }, lgCur(a.cur)), lgNum(a.bal)),
    a.off ? h('p', { class: 'dy-sync warn' }, '逐筆加起來的餘額和來源不同，先別當作準確的數字。') : '',
    h('div', { class: 'lg-find' }, svgIcon('search'), ...lgSearchBox(lgSearch('找這個帳戶的進出', '', (v) => { word = v; limit = 60; paint(); }))), list);
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
}

/* ════════ 查帳：帳戶餘額＋交易 ════════ */
async function viewLedger() {
  await dyLoad();
  const d = await ledger();
  if (!d) return lgEmpty();
  if (lgF.once === 'used' && routeMoved && !navAgain) { lgF = lgNew(); dyKept.delete('#/ledger'); }
  if (lgF.once) lgF.once = 'used';
  const keep = dyKeep('#/ledger', { limit: 30, tools: false, idle: false, flip: {}, more: {} });
  const root = h('div', { class: 'daily' });
  const tools = h('div'), body = h('div'), views = h('div', { class: 'filter-row lg-views', role: 'group', 'aria-label': '常用視圖' });
  const uniq = (rows, f) => { const m = new Map(); for (const r of rows) { const v = f(r); if (v) m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((x, y) => y[1] - x[1]).map((x) => x[0]); };
  const years = [...new Set([...d.tx, ...d.moves].map((r) => r.day.slice(0, 4)))].sort().reverse();
  const cats = uniq(d.tx, (r) => lgCatId(r.cat)), pays = uniq(d.tx, (r) => r.pay), types = uniq(d.moves, (r) => r.type);
  const picked = () => lgF.year || lgF.from || lgF.name || lgF.cat || lgF.pay || lgF.acc || lgF.type;
  const fresh = () => { keep.limit = 30; keep.flip = {}; keep.more = {}; };   // 換了條件：展開與「看更早的」重新算
  const view = () => lgViews().find((v) => v.id === lgF.view);
  const turn = (f) => { lgF = Object.assign(lgNew(), f); search.value = lgF.word; fresh(); drawTools(); paint(); };
  const set = (k, v) => { lgF[k] = v; if (k === 'word') lgF.strict = false; if (k === 'year') lgF.from = ''; if (k === 'year' && !v) lgF.month = ''; fresh(); if (k !== 'word') drawTools(); paint(); };
  const search = lgSearch('店名、項目、金額或日期', lgF.word, (v) => set('word', v));
  // 現在限定了什麼，用文字寫在搜尋框下面，一個一個都能拿掉
  const conds = h('div', { class: 'lg-conds', role: 'group', 'aria-label': '現在的條件' });
  const drawConds = () => {
    const f = lgF, acc = f.acc && d.accounts.find((a) => a.id === f.acc);
    const list = [[f.year, 'year', `${f.year} 年${f.month ? ` ${Number(f.month)} 月` : ''}`], [f.from, 'from', f.from && msName(f.from.slice(8) === '01' && msEnd('quarter', f.from) === f.to ? 'quarter' : 'week', f.from)], [f.name, 'name', f.name && lgNameText(d.tx, f.name)], [f.cat, 'cat', lgCat(f)], [f.pay, 'pay', lgPay(f)], [f.acc, 'acc', acc ? acc.name : ''], [f.type, 'type', f.type]].filter((x) => x[0]);
    conds.hidden = !list.length;
    conds.replaceChildren(...list.map(([, k, t]) => h('button', { type: 'button', class: 'filter', 'aria-label': `拿掉「${t}」`, onclick: () => set(k, '') }, t, svgIcon('close'))));
  };
  const filter = h('button', { type: 'button', class: 'icon-btn lg-filter', 'aria-label': '篩選', onclick: () => { keep.tools = !keep.tools; drawTools(); } }, svgIcon('filter'));
  const clear = h('button', { type: 'button', class: 'icon-btn', 'aria-label': '清除條件', onclick: () => { keep.tools = false; turn({ kind: lgF.kind }); } }, svgIcon('close'));
  const drawTools = () => {
    const f = lgF, left = views.scrollLeft;
    // 再點一次就取消；點的當下帶入那一組條件、分組和排序，之後還能再改
    views.replaceChildren(...lgViews().map((v) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(f.view === v.id),
      onclick: () => turn(lgF.view === v.id ? { kind: v.kind } : { ...v.set, kind: v.kind, view: v.id, group: lgGroupOf(v), sort: lgSortOf(v) }) }, v.label)));
    views.scrollLeft = left;
    drawConds();
    filter.setAttribute('aria-expanded', String(keep.tools));
    filter.classList.toggle('on', !!picked());
    tools.replaceChildren(keep.tools ? h('div', { class: 'lg-filters' },
      lgSelect('年', '每一年', years.map((y) => [y, y + ' 年']), f.year, (v) => set('year', v)),
      f.year ? lgSelect('月', '整年', Array.from({ length: 12 }, (_, i) => [dyPad(i + 1), `${i + 1} 月`]), f.month, (v) => set('month', v)) : null,
      f.kind === 'tx' ? [lgSelect('分類', '全部分類', cats.map((c) => [c, lgCat({ cat: c })]), f.cat, (v) => set('cat', v)), lgSelect('付款方式', '全部付款', pays.map((c) => [c, lgPay({ pay: c })]), f.pay, (v) => set('pay', v))]
        : [lgSelect('帳戶', '全部帳戶', d.accounts.filter((a) => a.rows.length).map((a) => [a.id, `${a.name}${a.cur === 'TWD' ? '' : `（${a.cur}）`}`]), f.acc, (v) => set('acc', v)), lgSelect('進出種類', '全部種類', types, f.type, (v) => set('type', v))]) : '');
  };
  // 帳戶：兩欄，只寫名稱和餘額；一年以上沒有進出的收起來
  const old = dyShift(dyDay(), -365);
  const idle = (a) => !a.rows.length || a.rows[0].day < old;
  const grid = (list) => h('ul', { class: 'lg-accs' }, list.map((a) => h('li', null, h('a', { class: 'lg-acc', href: '#/account/' + a.id },
    h('span', { class: 'm' }, a.name, a.off ? h('span', { class: 'lg-off' }, '餘額和來源不同') : null), h('span', { class: 'lg-num' }, a.cur === 'TWD' ? null : h('span', { class: 'lg-cur' }, a.cur), lgNum(a.bal))))));
  const accounts = () => {
    const quiet = d.accounts.filter(idle);
    const more = quiet.length ? h('details', { class: 'set-more', open: keep.idle }, h('summary', null, `久未使用 ${quiet.length}`, svgIcon('down')), grid(quiet)) : null;
    if (more) more.addEventListener('toggle', () => { keep.idle = more.open; });
    return [...d.sections.map((s) => {
      const list = d.accounts.filter((a) => a.sec === s.id && !idle(a));
      return list.length ? h('section', null, secTitle(s.name, s.note && d.report ? '#/p/' + d.report : null, '看市價'), grid(list)) : null;
    }), more];
  };
  // 一列交易。不是依年月分組時，日期下面補年份
  const row = (r, f) => {
    const ic = f.kind === 'tx' ? dyIcon(dyOpt('categories', r.cat), true) || h('span', { class: 'dy-ico' }) : null;
    const meta = f.kind === 'tx' ? [ic.firstChild ? '' : lgCat(r), lgPay(r)] : [r.acc.name, r.type];
    if (r.later && f.group !== 'month') meta.push('還沒到');
    const li = h('li', { class: 'lg-row' }, h('span', { class: 'dy-when' }, `${Number(r.day.slice(5, 7))}/${Number(r.day.slice(8))}`, f.group === 'month' || f.group === 'year' ? null : h('span', { class: 'm' }, r.day.slice(0, 4))), ic,
      h('span', { class: 'dy-what' }, h('span', { class: 't' }, r.title || (f.kind === 'tx' ? lgCat(r) || '沒有名稱' : r.type)), h('span', { class: 'm' }, meta.filter(Boolean).join('・'))),
      h('span', { class: 'dy-num' }, f.kind === 'mv' ? lgAmt(r.amount) : r.amount == null ? '沒填金額' : lgNum(r.amount), f.kind === 'mv' && r.acc.cur !== 'TWD' ? h('span', { class: 'm' }, r.acc.cur) : null));
    return f.kind === 'tx' ? lgTap(li, r) : li;
  };
  // 依月份、不分組：全部攤開，一次多看一段。其他分組：先收著，一眼看各組小計，點開才列
  const list = (rows, one) => {
    const f = lgF, groups = lgGroups(rows, f), flow = f.group === 'month' || f.group === 'none';
    const ul = h('ul', { class: 'dy-ledger' });
    let room = flow ? keep.limit : 0, shown = 0;
    for (const g of groups) {
      if (flow && room <= 0) break;
      const open = ((flow && !g.rows[0].later) || groups.length === 1) !== !!keep.flip[g.key];   // 還沒到的先收著
      const sums = one || f.group === 'acc' || f.group === 'type' ? lgTotal(g.rows, f.kind) : [];
      if (f.group !== 'none') {
        ul.append(h('li', { class: 'lg-group' + (flow ? ' flow' : '') }, h('button', { type: 'button', 'aria-expanded': String(open), 'data-key': g.key, onclick: () => { keep.flip[g.key] = !keep.flip[g.key]; paint().then(() => { const b = [...body.querySelectorAll('.lg-group button')].find((x) => x.dataset.key === g.key); if (b) b.focus({ preventScroll: true }); }); } },
          svgIcon('chev'), g.icon, h('span', { class: 't' }, g.name, h('span', { class: 'm' }, `${g.rows.length.toLocaleString('en-US')} 筆`)), h('span', { class: 'lg-sums' }, sums))));
      }
      if (!open) { shown += g.rows.length; continue; }
      const max = flow ? room : keep.more[g.key] || 30;
      for (const r of g.rows.slice(0, max)) ul.append(row(r, f));
      room -= g.rows.length;
      shown += Math.min(max, g.rows.length);
      if (!flow && g.rows.length > max) ul.append(h('li', null, lgMore(g.rows.length, max, () => { keep.more[g.key] = max + 100; paint(); })));
    }
    return [ul, flow ? lgMore(rows.length, shown, () => { keep.limit += 100; paint(); }) : ''];
  };
  // 現在這組條件存成一個常用視圖；正在看的是自己存的，再按一次就拿掉
  const saveView = async () => {
    const f = lgF, v = view();
    if (v && v.rec) {
      try { await dyDelete(v.rec); } catch (e) { dyToast(e.message || String(e)); return; }
      turn({ kind: f.kind });
      dyToast('已拿掉', () => dySave(v.rec));
      return;
    }
    const name = await askBox('視圖名稱', { ok: '存下', input: f.word.trim() });
    if (!name) return;
    const { label, id, rec, set, ...rule } = v || {};
    try {
      const e = await dySave({ id: dyNewId('view'), kind: 'view', day: dyDay(), title: name, text: JSON.stringify({ ...rule, kind: f.kind, group: f.group, sort: f.sort, set: { word: f.word, year: f.year, month: f.month, from: f.from, to: f.to, name: f.name, cat: f.cat, pay: f.pay, acc: f.acc, type: f.type } }) });
      lgF.view = e.id;
    } catch (e) { dyToast(e.message || String(e)); return; }
    drawTools(); paint();
    views.lastChild.scrollIntoView({ block: 'nearest', inline: 'center' });
  };
  const paint = async () => {
    const f = lgF, hit = lgMatch(f.word, f.strict), v = view(), inView = lgViewHit(v), when = f.year + (f.year && f.month ? '-' + f.month : '');
    const inTime = (r) => r.day.startsWith(when) && (!f.from || (r.day >= f.from && r.day <= f.to)), named = (r) => !f.name || lgName(r) === f.name;
    const tx = v && v.kind !== 'tx' ? [] : d.tx.filter((r) => inView(r) && inTime(r) && named(r) && (!f.cat || lgCatId(r.cat) === f.cat) && (!f.pay || lgPayId(r.pay) === lgPayId(f.pay)) && hit(r, `${r.title} ${r.cat} ${lgCat(r)} ${r.pay} ${lgPay(r)}`));
    const mv = v && v.kind !== 'mv' ? [] : d.moves.filter((r) => inView(r) && inTime(r) && (!f.acc || r.acc.id === f.acc) && (!f.type || r.type === f.type) && hit(r, `${r.title} ${r.type} ${r.acc.name}`));
    const [rows, other] = f.kind === 'tx' ? [tx, mv] : [mv, tx];
    // 手機記了、帳本還沒有的：這裡只列帳本，所以說一聲還有幾筆，點了到記帳那個月
    const phone = (f.word.trim() || picked()) && f.kind === 'tx' && !v ? lgSpend(d).rows.filter((r) => !r.book && inTime(r) && named(r) && (!f.cat || lgCatId(r.cat) === f.cat) && (!f.pay || lgPayId(r.pay) === lgPayId(f.pay)) && hit(r, `${r.title || ''} ${r.cat} ${lgCat(r)} ${r.pay} ${lgPay(r)}`)) : [];
    const pm = phone.map((r) => r.day.slice(0, 7)).sort().pop();
    const active = !!(f.word.trim() || picked() || v);
    clear.hidden = !active;
    // 有下條件才加總；進出還要選了帳戶或種類：兩邊都記的轉帳加在一起沒有意義
    const one = f.kind === 'tx' || f.acc || f.type || (v && v.types);
    const total = active && rows.length && one ? (f.kind === 'tx' ? [h('span', null, 'NT$ ', lgTotal(rows, 'tx'))] : lgTotal(rows, 'mv')) : [];
    const chips = h('div', { class: 'dy-chips', role: 'group', 'aria-label': '種類' }, [['tx', '消費', tx], ['mv', '進出', mv]].map(([k, t, x]) =>
      h('button', { type: 'button', class: 'filter', 'aria-pressed': String(f.kind === k), onclick: () => (k === f.kind ? null : turn({ word: f.word, year: f.year, month: f.month, from: f.from, to: f.to, kind: k, once: f.once, strict: f.strict })) }, active && !(v && v.kind !== k) ? `${t} ${x.length.toLocaleString('en-US')}` : t)));
    const mine = !!(v && v.rec);
    const changed = f.word.trim() || picked() || f.group !== (v ? lgGroupOf(v) : 'month') || f.sort !== (v ? lgSortOf(v) : 'new');
    const mark = mine || changed ? h('button', { type: 'button', class: 'icon-btn lg-save' + (mine ? ' on' : ''), 'aria-label': mine ? '拿掉這個常用視圖' : '存成常用視圖', onclick: saveView }, svgIcon('bookmark')) : null;
    const by = rows.length > 1 ? h('div', { class: 'lg-by' }, [['group', '分組', LG_GROUPS[f.kind]], ['sort', '排序', LG_SORTS]].map(([k, t, list]) => {
      const s = h('select', { 'aria-label': t }, list.map(([id, x]) => h('option', { value: id, selected: id === f[k] }, x)));
      s.addEventListener('change', () => { f[k] = s.value; fresh(); paint().then(() => $(`.lg-by [aria-label="${t}"]`, body).focus({ preventScroll: true })); });
      return h('label', null, svgIcon(k), s);
    })) : '';
    body.replaceChildren(...[...(active ? [] : accounts()), h('div', { class: 'lg-sum' }, chips, mark, h('span', { class: 'lg-total' }, total)), by,
      ...(rows.length ? list(rows, one)
        : other.length ? [h('p', { class: 'lg-else' }, h('button', { type: 'button', class: 'btn', onclick: () => turn({ word: f.word, year: f.year, month: f.month, from: f.from, to: f.to, kind: f.kind === 'tx' ? 'mv' : 'tx', once: f.once, strict: f.strict }) }, `${f.kind === 'tx' ? '進出' : '消費'}有 ${other.length.toLocaleString('en-US')} 筆`, svgIcon('chev')))]
          : [h('p', { class: 'muted' }, '沒有找到。')]),
      phone.length ? h('p', { class: 'lg-phone' }, h('a', { href: '#/money' + (pm === dyDay().slice(0, 7) ? '' : '?m=' + pm) }, `另有 ${phone.length} 筆只在手機`, svgIcon('chev'))) : null].filter(Boolean));
  };
  drawTools();
  root.append(dySeg('ledger'), h('h1', { class: 'vh' }, '查帳'), h('div', { class: 'lg-find' }, svgIcon('search'), search, clear, filter, lgSearchBox(search)[1]), conds, views, tools, body, lgAsOf(d));
  dyPaint = { root, fn: async () => { drawTools(); await paint(); } };
  await paint();
  setView(root);
  dyBackTo(keep);
}

/* ════════ 小結：這段時間花了多少、和之前比、花在哪裡 ════════ */
// 帳本加上手機記的。同一天、同金額，而且付款相同或名稱相近，才當同一筆；帳本的一筆只抵手機的一筆。
// 只有日期和金額相同的照算兩筆，放進 maybe 讓人自己看
function lgSpend(d) {
  const book = (d ? d.tx.filter((r) => r.amount != null) : []).map((r) => ({ ...r, book: true }));
  const mine = dyList((e) => e.kind === 'expense').map((x) => x.e), left = new Map(), k = (r) => r.day + '|' + r.amount;
  const want = new Set(mine.map(k));
  for (const r of book) if (want.has(k(r))) { if (!left.has(k(r))) left.set(k(r), []); left.get(k(r)).push(r); }
  const word = (r) => (r.title || '').toLowerCase().replace(/\s+/g, '');
  const near = (a, b) => { const x = word(a), y = word(b); return x.length > 1 && y.length > 1 && (x.includes(y) || y.includes(x)); };
  const take = (list, same) => list.filter((e) => { const c = left.get(k(e)) || [], i = c.findIndex((r) => same(e, r)); if (i < 0) return true; c.splice(i, 1); return false; });
  const pay = (a, b) => !!a.pay && lgPayId(a.pay) === lgPayId(b.pay);
  const only = [(a, b) => pay(a, b) && near(a, b), near, pay].reduce(take, mine);   // 先配最像的
  const maybe = [];
  for (const e of only) { const r = (left.get(k(e)) || []).shift(); if (r) maybe.push([e, r]); }
  return { rows: [...book, ...only], maybe };
}
const lgMonthShift = (m, n) => { const [y, x] = m.split('-').map(Number), t = new Date(y, x - 1 + n, 1); return `${t.getFullYear()}-${dyPad(t.getMonth() + 1)}`; };
// 名稱的第一段當成店名或項目（「某店 午餐」「某店-晚餐」算同一家），不分大小寫
const lgHead = (r) => { const t = (r.title || '').trim(), x = t.split(/[\s\-－–—(（/／,，:：・|｜]+/)[0]; return x.length > 1 ? x : t; };
const lgName = (r) => lgHead(r).toLowerCase();
const lgNameText = (rows, k) => { const r = rows.find((x) => lgName(x) === k); return r ? lgHead(r) : k; };
/* 時間單位：一段時間用它的第一天代表；一週從星期一開始 */
const MS_UNITS = [['week', '週', '本週'], ['month', '月', '本月'], ['quarter', '季', '本季'], ['year', '年', '今年']];
const MS_DIMS = [['cat', '分類'], ['pay', '付款'], ['name', '名稱']];
const MS_KEY = { cat: (r) => lgCatId(r.cat) || '', pay: (r) => lgPayId(r.pay), name: lgName };
const MS_STEP = { month: 1, quarter: 3, year: 12 };
function msStart(u, day) {
  if (u === 'week') return dyShift(day, -((dyDate(day).getDay() + 6) % 7));
  const m = Number(day.slice(5, 7)), n = MS_STEP[u];
  return `${day.slice(0, 4)}-${dyPad(m - ((m - 1) % n))}-01`;
}
const msShift = (u, start, n) => (u === 'week' ? dyShift(start, 7 * n) : lgMonthShift(start.slice(0, 7), n * MS_STEP[u]) + '-01');
const msEnd = (u, start) => dyShift(msShift(u, start, 1), -1);
function msName(u, start) {
  const y = start.slice(0, 4) === dyDay().slice(0, 4) ? '' : start.slice(0, 4) + ' 年 ', m = Number(start.slice(5, 7));
  return u === 'week' ? `${lgDay(start)}–${lgDay(msEnd(u, start)).replace(/^\d{4}\//, '')}` : u === 'month' ? `${y}${m} 月` : u === 'quarter' ? `${y}第 ${(m + 2) / 3} 季` : `${start.slice(0, 4)} 年`;
}
// 一段和另一段比：還沒過完就兩邊都只算到同樣長。last＝帳本記到哪一天，後面還沒補齊；
// 週和月缺幾天差很多，先不比；季和年就兩邊都只算到那一天
function msSum(rows, { u, start, today, last, dim }, base) {
  const end = msEnd(u, start), full = end < today ? end : today, short = !!last && last < full, even = !short || (MS_STEP[u] >= 3 && last >= start), to = short && even ? last : full;
  const from = base === 'year' ? (u === 'week' ? dyShift(start, -364) : msShift('year', start, -1)) : msShift(u, start, -1);
  const months = (x) => Number(x.slice(0, 4)) * 12 + Number(x.slice(5, 7));
  const upto = to === end ? dyShift(base === 'year' && u !== 'week' ? msShift('year', msShift(u, start, 1), -1) : msShift(u, from, 1), -1)
    : u === 'week' ? dyShift(from, Math.round((dyDate(to) - dyDate(start)) / 864e5)) : `${lgMonthShift(from.slice(0, 7), months(to) - months(start))}-${to.slice(8)}`;
  const key = MS_KEY[dim], by = new Map(), all = { a: 0, cut: 0, b: 0, mine: 0, nb: 0 };
  for (const r of rows) {
    const now = r.day >= start && r.day <= full, was = r.day >= from && r.day <= upto;
    if (!now && !was) continue;
    const k = key(r);
    let x = by.get(k);
    if (!x) by.set(k, x = { k, a: 0, cut: 0, b: 0, n: 0, rows: [] });
    if (now) { x.a += r.amount; all.a += r.amount; x.n++; x.rows.push(r); if (!r.book) all.mine++; if (r.day <= to) { x.cut += r.amount; all.cut += r.amount; } }
    if (was) { x.b += r.amount; all.b += r.amount; all.nb++; }
  }
  const done = (x) => Object.assign(x, { a: lgRound(x.a), b: lgRound(x.b), diff: lgRound(x.cut - x.b) });
  return Object.assign(done(all), { start, end, full, from, to, short, even, part: to !== end, list: [...by.values()].map(done).sort((x, y) => y.a - x.a || y.b - x.b) });
}
async function viewMonth(qs) {
  await dyLoad();
  const d = await ledger(), today = dyDay(), ask = (k) => dyParam(qs, k), one = (list, v) => (list.some(([k]) => k === v) ? v : '');
  const day = /^\d{4}-(0[1-9]|1[0-2])$/.test(ask('m')) ? ask('m') + '-01' : DY_DAY.test(ask('p')) && dyDay(dyDate(ask('p'))) === ask('p') ? ask('p') : today;
  const st = { u: one(MS_UNITS, ask('u')) || 'month', cat: ask('cat'), pay: ask('pay'), name: ask('name'), by: '', base: ask('base') === 'year' ? 'year' : 'prev', sort: ask('sort') === 'diff' ? 'diff' : '', all: ask('all') === '1' };
  const free = () => MS_DIMS.filter(([k]) => !st[k]);   // 已經選定的那一項不用再分
  st.by = one(free(), ask('by')) || (free()[0] || ['cat'])[0];
  st.start = msStart(st.u, day > today ? today : day);
  let anchor = st.start === msStart(st.u, today) ? today : msEnd(st.u, st.start);   // 換單位時停在同一段時間
  const url = (x) => {
    const q = new URLSearchParams(), now = x.start === msStart(x.u, today);
    if (x.u !== 'month') q.set('u', x.u);
    if (!now) q.set(x.u === 'month' ? 'm' : 'p', x.u === 'month' ? x.start.slice(0, 7) : x.start);
    for (const k of ['cat', 'pay', 'name']) if (x[k]) q.set(k, x[k]);
    if (x.by !== (MS_DIMS.find(([k]) => !x[k]) || ['cat'])[0]) q.set('by', x.by);
    if (x.base === 'year') q.set('base', 'year');
    if (x.sort) q.set('sort', x.sort);
    if (x.all) q.set('all', '1');
    return '#/month' + (q.size ? '?' + q : '');
  };
  // 換單位、期間、看法都在同一頁；點進某一項才算下一頁，按返回就回上一層
  const turn = (f) => { Object.assign(st, { all: false }, f); dyUrl(url(st)); return paint(); };
  const step = (n) => (n > 0 && msShift(st.u, st.start, 1) > today ? null : () => { st.start = msShift(st.u, st.start, n); anchor = st.start === msStart(st.u, today) ? today : msEnd(st.u, st.start); turn({}); });
  const go = (start) => { st.start = start; anchor = start === msStart(st.u, today) ? today : msEnd(st.u, start); turn({}); };
  const root = h('div', { class: 'daily' }), top = h('div', { class: 'dy-mbox' }), trend = h('div', { class: 'ms-trend' }), box = h('div', { class: 'dy-mbox' });
  dySwipe(top, step);
  dySwipe(box, step);
  const diff = (n) => (n ? lgSigned(n) : '一樣');
  const chip = (t, on, f, cls) => h('button', { type: 'button', class: 'filter' + (cls ? ' ' + cls : ''), 'aria-pressed': String(on), onclick: f }, t);
  const nameOf = (k, x, rows) => (k === 'cat' ? lgCat({ cat: x }) || '沒有分類' : k === 'pay' ? lgPay({ pay: x }) || '沒有付款方式' : x ? lgNameText(rows, x) : '沒有名稱');
  const book = (s, rows) => {   // 到查帳看同一段時間、同一組條件；只有手機記的就到記帳那個月
    const last = rows.map((r) => r.day.slice(0, 7)).sort().pop();
    if (!rows.some((r) => r.book)) { location.hash = '#/money' + (last === today.slice(0, 7) ? '' : '?m=' + last); return; }
    const f = { cat: st.cat, pay: st.pay, name: st.name, once: 'new', sort: 'big', group: 'none' };
    if (st.u === 'month' || st.u === 'year') Object.assign(f, { year: st.start.slice(0, 4), month: st.u === 'month' ? st.start.slice(5, 7) : '' });
    else Object.assign(f, { from: st.start, to: s.end });
    lgF = Object.assign(lgNew(), f);
    dyKept.delete('#/ledger');
    location.hash = '#/ledger';
  };
  // 每一段時間花多少，一條一條可以點。太大的一筆會把其他壓扁：超過中位數三倍的畫滿並標出來
  const drawTrend = (rows, color) => {
    const first = rows.length ? rows.reduce((m, r) => (r.day < m ? r.day : m), today) : today, nowS = msStart(st.u, today), sums = new Map(), list = [];
    for (const r of rows) if (r.day <= today) { const k = msStart(st.u, r.day); sums.set(k, (sums.get(k) || 0) + r.amount); }
    const most = { week: 53, month: 36, quarter: 28, year: 50 }[st.u], from = msStart(st.u, first);
    for (let k = nowS; (k >= from && list.length < most) || k >= st.start || list.length < 2; k = msShift(st.u, k, -1)) list.unshift([k, lgRound(sums.get(k) || 0)]);
    const some = list.map((x) => x[1]).filter((n) => n > 0).sort((a, b) => a - b), cap = Math.max(1, Math.min(some[some.length - 1] || 1, (some[some.length >> 1] || 1) * 3));
    const ready = (k) => { const e = msEnd(st.u, k); return e < today && (!d || e <= d.last); };
    // 平常花多少：取中間那個數。用平均的話，一年一次的大筆會把它拉高
    const done = list.filter(([k]) => ready(k) && k > from).slice(-12).map((x) => x[1]).sort((a, b) => a - b), half = done.length >> 1, usual = done.length > 2 ? Math.round(done.length % 2 ? done[half] : (done[half - 1] + done[half]) / 2) : 0;
    const label = (k) => { const m = Number(k.slice(5, 7)), y = k.slice(0, 4); return st.u === 'week' ? `${m}/${Number(k.slice(8))}` : st.u === 'month' ? (m === 1 ? [y, h('br'), '1 月'] : `${m} 月`) : st.u === 'quarter' ? (m === 1 ? [y, h('br'), '1 季'] : `${(m + 2) / 3} 季`) : y; };
    const ul = h('ul', null, list.map(([k, n]) => {
      const i = h('i', { class: (n > cap ? 'over ' : '') + (ready(k) ? '' : 'part') });
      i.style.setProperty('height', Math.min(100, Math.max(0, n / cap * 100)) + '%');
      if (k === st.start && color) i.style.setProperty('background', `var(--ink-${color})`);
      return h('li', null, h('button', { type: 'button', 'aria-current': k === st.start ? 'true' : null, 'aria-label': `${msName(st.u, k)}，${lgNum(n)}`, onclick: () => go(k) }, h('span', { class: 'ms-col', 'aria-hidden': 'true' }, i), h('span', { class: 'm', 'aria-hidden': 'true' }, label(k))));
    }));
    const was = trend.firstChild, x = was ? was.scrollLeft : null;
    trend.replaceChildren(ul, usual > 0 ? h('p', { class: 'muted ms-avg' }, `平常一${{ week: '週', month: '個月', quarter: '季', year: '年' }[st.u]}約 ${lgNum(usual)}`) : '');
    // 選中的那條要看得到；本來就看得到就不捲
    const show = () => { const c = $('[aria-current]', ul), b = c.parentNode, l = b.offsetLeft - ul.offsetLeft, w = ul.clientWidth; ul.scrollLeft = x != null && trend.dataset.u === st.u ? x : ul.scrollWidth; if (l < ul.scrollLeft || l + b.offsetWidth > ul.scrollLeft + w) ul.scrollLeft = l - (w - b.offsetWidth) / 2; trend.dataset.u = st.u; };
    if (ul.isConnected) show(); else requestAnimationFrame(show);
  };
  const paint = async () => {
    const all = lgSpend(d), rows = all.rows.filter((r) => (!st.cat || lgCatId(r.cat) === st.cat) && (!st.pay || lgPayId(r.pay) === st.pay) && (!st.name || lgName(r) === st.name));
    // 只剩一種就不用再分；點掉條件時全部都列
    const end = msEnd(st.u, st.start), inIt = rows.filter((r) => r.day >= st.start && r.day <= end && r.day <= today), dims = free().filter(([k]) => free().length === 3 || new Set(inIt.map(MS_KEY[k])).size > 1);
    const by = one(dims, st.by) || (dims[0] || [st.by])[0], opt = { u: st.u, start: st.start, today, last: d ? d.last : '', dim: by };
    const prev = msSum(rows, opt, 'prev'), ago = st.u === 'year' ? null : msSum(rows, opt, 'year'), first = all.rows.reduce((m, r) => (r.day < m ? r.day : m), today);
    const agoOk = ago && ago.even && first <= ago.from.slice(0, 7) + '-31', s = st.base === 'year' && agoOk ? ago : prev, even = s.even && first <= dyShift(s.start, -1);
    const color = st.cat && /^[a-z]+$/.test((dyOpt('categories', st.cat) || {}).color || '') ? dyOpt('categories', st.cat).color : '';
    let list = even && (by !== 'name' || st.sort) ? s.list : s.list.filter((x) => x.n);   // 名稱多半只出現一次，這一段沒有的不列；看變動時才列
    if (st.sort && even) list = list.slice().sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
    const most = Math.max(0, ...list.map((x) => x.a)), scale = most || Math.max(1, ...list.map((x) => x.b));   // 比例尺用這一段最大的：之前一筆大額不會把整排壓扁
    const bar = (n, c, cls) => { const i = h('i', { class: cls + (n > scale ? ' over' : '') }); i.style.setProperty('width', Math.min(100, Math.max(0, n / scale * 100)) + '%'); if (c) i.style.setProperty('background', `var(--ink-${c})`); return i; };
    const icons = by !== 'pay' || list.some((x) => dyIcon(dyOpt('payments', x.k)));
    const row = (x) => {
      const o = by === 'name' ? dyOpt('categories', (x.rows[0] || {}).cat) : dyOpt(by === 'cat' ? 'categories' : 'payments', x.k), c = o && /^[a-z]+$/.test(o.color || '') ? o.color : '', t = nameOf(by, x.k, x.rows.length ? x.rows : rows);
      return h('li', null, h('button', { type: 'button', class: 'ms-row', disabled: !x.n || !x.k, onclick: () => { location.hash = url({ ...st, [by]: x.k, by: by === 'cat' && !st.name ? 'name' : (MS_DIMS.find(([k]) => k !== by && !st[k]) || ['cat'])[0], all: false, sort: '' }); } }, icons ? dyIcon(o) || h('span', { class: 'dy-ico' }) : null,
        h('span', { class: 'ms-body' }, h('span', { class: 'ms-line' }, h('span', { class: 't' }, t, x.a < 0 ? h('span', { class: 'ms-back' }, '淨退款') : null), h('span', { class: 'n' }, lgNum(x.a))),
          h('span', { class: 'ms-line' }, h('span', { class: 'ms-bars', 'aria-hidden': 'true' }, bar(x.a, c, 'now'), even ? bar(x.b, '', 'was') : null), even ? h('span', { class: 'm' }, diff(x.diff)) : null))));
    };
    // 和誰比：兩種都寫出來，點一個，下面各列就照那個比
    const against = (v, k) => `比${k === 'year' ? '前一年' : st.u === 'week' ? '前一週' : st.u === 'month' ? ` ${Number(v.from.slice(5, 7))} 月` : st.u === 'quarter' ? `第 ${(Number(v.from.slice(5, 7)) + 2) / 3} 季` : ` ${v.from.slice(0, 4)} 年`}${v.part && !v.short ? '同期' : ''} ${diff(v.diff)}`;
    const compare = !s.even ? h('p', { class: 'muted' }, '帳本還沒補齊，先不比較') : !even ? '' : agoOk && ago.nb ? h('div', { class: 'ms-base', role: 'group', 'aria-label': '和哪一段比' }, chip(against(prev, 'prev'), s === prev, () => turn({ base: 'prev' })), chip(against(ago, 'year'), s === ago, () => turn({ base: 'year' }))) : h('p', { class: 'muted' }, against(prev, 'prev'));
    const conds = MS_DIMS.filter(([k]) => st[k]), here = s.list.flatMap((x) => x.rows), big = here.slice().sort((x, y) => y.amount - x.amount).slice(0, 5);
    const unit = MS_UNITS.find(([k]) => k === st.u), next = step(1);
    top.replaceChildren(h('div', { class: 'ms-units', role: 'group', 'aria-label': '時間單位' }, MS_UNITS.map(([k, t]) => chip(t, k === st.u, () => { if (k !== st.u) turn({ u: k, start: msStart(k, anchor) }); })),
        st.start === msStart(st.u, today) ? null : h('button', { type: 'button', class: 'btn quiet ms-now', onclick: () => go(msStart(st.u, today)) }, unit[2])),
      h('div', { class: 'dy-month ms-when' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `前一${st.u === 'month' ? '個月' : unit[1]}`, onclick: () => step(-1)() }, svgIcon('back')),
        h('h2', null, msName(st.u, st.start)),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `後一${st.u === 'month' ? '個月' : unit[1]}`, disabled: !next, onclick: () => step(1)() }, svgIcon('chev'))),
      conds.length ? h('div', { class: 'lg-conds', role: 'group', 'aria-label': '現在的條件' }, conds.map(([k]) => { const t = nameOf(k, st[k], rows); return h('button', { type: 'button', class: 'filter', 'aria-label': `拿掉「${t}」`, onclick: () => turn({ [k]: '', by: k }) }, t, svgIcon('close')); })) : '',
      list.length ? h('div', { class: 'ms-sum' }, h('p', { class: 'lg-bal' }, h('span', { class: 'lg-cur' }, 'NT$'), lgNum(s.a)), compare, even && s.short ? h('p', { class: 'muted' }, `兩邊都只比到 ${Number(s.to.slice(5, 7))}/${Number(s.to.slice(8))}`) : '') : h('p', { class: 'muted ms-none' }, { week: '這一週', month: '這個月', quarter: '這一季', year: '這一年' }[st.u] + '還沒有帳。'));
    drawTrend(rows, color);
    const months = [...new Set(all.maybe.map(([e]) => e).filter((e) => e.day >= s.start && e.day <= s.full).map((e) => e.day.slice(0, 7)))].sort();
    const dup = all.maybe.filter(([e]) => e.day >= s.start && e.day <= s.full && rows.includes(e)), side = (t, r) => h('p', null, h('span', { class: 'm' }, t), `${r.title || lgCat(r) || '沒有名稱'}`, h('span', { class: 'm' }, [lgCat(r), lgPay(r)].filter(Boolean).join('・')));
    const was = $('.ms-maybe', box), wasOpen = !!(was && was.open && was.dataset.m === st.u + st.start);
    const limit = st.all ? Infinity : 12;
    const entry = (r) => lgTap(h('li', { class: 'lg-row' }, h('span', { class: 'dy-when' }, `${Number(r.day.slice(5, 7))}/${Number(r.day.slice(8))}`), dyIcon(dyOpt('categories', r.cat), true) || h('span', { class: 'dy-ico' }),
      h('span', { class: 'dy-what' }, h('span', { class: 't' }, r.title || lgCat(r) || '沒有名稱'), h('span', { class: 'm' }, [lgPay(r), r.book ? '' : '手機'].filter(Boolean).join('・'))), h('span', { class: 'dy-num' }, lgNum(r.amount))), r);
    box.replaceChildren(list.length && dims.length ? h('div', { class: 'ms-by' }, h('div', { class: 'dy-chips', role: 'group', 'aria-label': '依什麼分' }, dims.map(([k, t]) => chip(t, k === by, () => turn({ by: k })))),
        even && list.length > 1 ? h('button', { type: 'button', class: 'icon-btn ms-sort' + (st.sort ? ' on' : ''), 'aria-pressed': String(!!st.sort), 'aria-label': '變動最大的排前面', onclick: () => turn({ sort: st.sort ? '' : 'diff', all: st.all }) }, svgIcon('sort')) : null) : '',
      list.length && dims.length ? h('ul', { class: 'ms-list' }, list.slice(0, limit).map(row)) : '',
      dims.length && list.length > limit ? h('button', { type: 'button', class: 'btn quiet ms-more', onclick: () => turn({ all: true }) }, '看更多', svgIcon('down')) : '',
      here.length ? h('section', { class: 'ms-top' }, h('div', { class: 'sec-title' }, h('span', null, here.length > 5 ? '最大的 5 筆' : '每一筆')), h('ul', { class: 'dy-ledger' }, big.map(entry)),
        h('button', { type: 'button', class: 'btn ms-all', onclick: () => book(s, here) }, `全部 ${here.filter((r) => r.book).length || here.length} 筆`, svgIcon('chev'))) : '',
      s.mine ? h('p', { class: 'muted lg-asof' }, `其中 ${s.mine} 筆只有在手機記，帳本裡還沒有`) : '',
      dup.length ? h('details', { class: 'set-more ms-maybe', open: wasOpen, 'data-m': st.u + st.start }, h('summary', null, `有 ${dup.length} 筆可能重複`, svgIcon('down')),
        h('p', { class: 'muted' }, '日期和金額一樣，付款和名稱不同，所以算成兩筆。其實是同一筆的話，到記帳把手機那筆刪掉。'),
        h('ul', null, dup.map(([e, r]) => h('li', null, h('p', { class: 'ms-dupt' }, `${lgDay(e.day)}　${lgNum(e.amount)}`), side('手機', e), side('帳本', r)))),
        months.map((m) => h('a', { class: 'btn', href: '#/money' + (m === today.slice(0, 7) ? '' : '?m=' + m) }, `${Number(m.slice(5))} 月的記帳`, svgIcon('chev')))) : '');
  };
  root.append(dySeg('month'), h('h1', { class: 'vh' }, '小結'), top, trend, box, d ? lgAsOf(d) : '');
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
}

/* ════════ 頂端的搜尋：日記和帳也一起找（reader.js 的 viewSearch 呼叫） ════════ */
async function searchDaily(q, fq) {
  await dyLoad();
  const out = [], tag = (t) => h('span', { class: 'kind-tag' }, t);
  const item = (href, t, label, m, snip, go) => h('li', null, h('a', { class: 'item', href, onclick: go || null }, h('span', { class: 't' }, t, tag(label)), m ? h('span', { class: 'm' }, m) : null, snip ? h('span', { class: 'snip' }, snip) : null));
  const more = (n, t, href, go) => h('li', { class: 'more' }, h('a', { class: 'btn quiet', href, onclick: go }, `${t} ${n.toLocaleString('en-US')}`, svgIcon('chev')));
  // 日記
  const text = (e) => (e.kind === 'daily' ? (typeof e.value === 'string' ? e.value : '') : e.text || '');
  // 匯入的舊紀錄（old）在知識庫的舊日記裡本來就找得到，不重複列
  const dup = (e) => e.old && CAT && CAT.ui && CAT.ui.journal_lane;
  const notes = dyList((e) => !dup(e) && (e.kind === 'jot' || e.kind === 'review' || e.kind === 'daily') && text(e) && fq.hits(text(e).toLowerCase())).map((x) => x.e).sort((a, b) => (a.day < b.day ? 1 : -1));
  for (const e of notes.slice(0, 5)) out.push(item('#/today?d=' + e.day, dyDayText(e.day), '日記', '', text(e).length > 90 ? text(e).slice(0, 90) + '…' : text(e)));
  if (notes.length > 5) out.push(more(notes.length, '全部日記', '#/diary', () => dyKept.set('#/diary', Object.assign({ y: 0 }, rcNew(), { word: q, list: true }))));
  // 帳：手機記的和帳本；比對規則和查帳頁同一套
  const hit = lgMatch(q, true), d = await ledger().catch(() => null);
  const line = (r) => `${r.title} ${r.cat} ${lgCat(r)} ${r.pay} ${lgPay(r)}`;
  const mine = dyList((e) => e.kind === 'expense').map((x) => ({ title: '', ...x.e })).filter((r) => hit(r, line(r))).sort((a, b) => (a.day < b.day ? 1 : -1));
  const book = d ? d.tx.filter((r) => hit(r, line(r))) : [];
  const toBook = () => { lgF = Object.assign(lgNew(), { word: q, once: 'new', strict: true }); dyKept.delete('#/ledger'); };
  const money = (r) => [`${r.title || lgCat(r) || '沒有名稱'}　${r.amount == null ? '' : lgNum(r.amount)}`, '記帳', [r.day.replace(/-/g, '/'), lgCat(r), lgPay(r)].filter(Boolean).join('・')];
  for (const r of mine.slice(0, 5)) out.push(item('#/money' + (r.day.startsWith(dyDay().slice(0, 7)) ? '' : '?m=' + r.day.slice(0, 7)), ...money(r)));
  for (const r of book.slice(0, Math.max(0, 5 - mine.length))) out.push(item('#/ledger', ...money(r), '', toBook));
  if (book.length && mine.length + book.length > 5) out.push(more(book.length, '查帳', '#/ledger', toBook));
  return out;
}
