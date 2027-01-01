// OM Reader——查帳：帳戶餘額、帳戶進出、消費紀錄。只能看，資料是資料包的 ledger.json.gz（建資料包時整理好）。
// 一頁看完：沒下條件時上面是各帳戶餘額、下面是最近的交易；打字或篩選就只列找到的。
'use strict';

let LEDGER;   // undefined＝還沒讀、null＝資料包裡沒有
const lgNew = () => ({ word: '', year: '', month: '', kind: 'tx', cat: '', pay: '', acc: '', type: '' });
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
  return (LEDGER = d);
}
const lgNum = (n) => (n < 0 ? '−' : '') + dyMoney(Math.abs(n));
const lgSigned = (n) => (n > 0 ? '+' : '') + lgNum(n);
const lgCur = (c) => (c === 'TWD' ? 'NT$' : c);
const lgAsOf = (d) => h('p', { class: 'muted lg-asof' }, `資料到 ${new Date(d.at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`);
// 帳本裡的分類和付款是代碼，畫面上和記帳頁用同一組名稱；設定裡沒有的就照原樣
const lgCatId = (c) => { const o = c && dyOpt('categories', c); return o ? o.id : c; };
const lgCat = (r) => (r.cat ? dyLabel('categories', r.cat) : '');
const lgPay = (r) => (r.pay ? dyLabel('payments', r.pay) : '');
// 一個字是不是日期：2026、2026-12、2026/12/22、12/22、12月、12月22日
function lgDate(w) {
  const m = /^(?:(20\d\d)(?:[-/年]|$))?(?:(\d{1,2})(?:月|$|(?=[-/])))?(?:[-/]?(\d{1,2})日?)?$/.exec(w);
  if (!m || !(m[1] || (m[2] && /[-/月]/.test(w)))) return null;
  return [m[1], m[2], m[3]].map((x) => (x ? dyPad(Number(x)) : ''));
}
// 關鍵字：空格隔開的每個字都要有；字、金額、日期都認（「NT$1,280」「1280元」「12 月」也行）
function lgMatch(word) {
  const ws = word.trim().toLowerCase().replace(/(\d)\s+(?=[年月日元])/g, '$1').replace(/(nt\$|\$)\s+/g, '$1').split(/\s+/).filter(Boolean).map((w) => {
    const n = w.replace(/^[-−+]?(nt)?\$?[-−+]?/, '').replace(/元$/, '').replace(/,/g, '');
    return { w, n: /^\d+(\.\d+)?$/.test(n) ? Number(n) : null, d: lgDate(w) };
  });
  return (r, text) => ws.every(({ w, n, d }) => text.toLowerCase().includes(w) || (n != null && r.amount != null && Math.abs(r.amount) === n)
    || (d && (!d[0] || r.day.slice(0, 4) === d[0]) && (!d[1] || r.day.slice(5, 7) === d[1]) && (!d[2] || r.day.slice(8) === d[2])));
}
function lgRows(rows, limit, line) {
  const ul = h('ul', { class: 'dy-ledger' });
  let last = '';
  for (const r of rows.slice(0, limit)) {
    const m = r.later ? '還沒到' : r.day.slice(0, 7);
    if (m !== last) { last = m; ul.append(h('li', { class: 'dy-dayline' }, r.later ? m : `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`)); }
    const [title, meta, num, sub, icon] = line(r);
    ul.append(h('li', { class: 'lg-row' }, h('span', { class: 'dy-when' }, `${Number(r.day.slice(5, 7))}/${Number(r.day.slice(8))}`), icon,
      h('span', { class: 'dy-what' }, h('span', { class: 't' }, title), h('span', { class: 'm' }, meta)),
      h('span', { class: 'dy-num' }, num, sub ? h('span', { class: 'm' }, sub) : null)));
  }
  return ul;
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
  let word = '', limit = 60;
  const paint = async () => {
    const hit = lgMatch(word);
    const rows = word.trim() ? a.rows.filter((r) => hit(r, `${r.title} ${r.type}`)) : a.rows;
    list.replaceChildren(rows.length ? lgRows(rows, limit, (r) => [r.title || r.type, r.title && r.title !== r.type ? r.type : '', lgAmt(r.amount), lgNum(r.after)]) : h('p', { class: 'muted' }, word ? '沒有找到。' : '這個帳戶沒有進出。'),
      lgMore(rows.length, limit, () => { limit += 100; paint(); }));
  };
  root.append(h('h1', { class: 'lg-h1' }, a.name), h('p', { class: 'lg-bal' }, h('span', { class: 'lg-cur' }, lgCur(a.cur)), lgNum(a.bal)),
    a.off ? h('p', { class: 'dy-sync warn' }, '逐筆加起來的餘額和來源不同，先別當作準確的數字。') : '',
    h('div', { class: 'lg-find' }, svgIcon('search'), lgSearch('找這個帳戶的進出', '', (v) => { word = v; limit = 60; paint(); })), list, lgAsOf(d));
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
}

/* ════════ 查帳：帳戶餘額＋交易 ════════ */
async function viewLedger() {
  await dyLoad();
  const d = await ledger();
  if (!d) return lgEmpty();
  const keep = dyKeep('#/ledger', { limit: 30, tools: false, idle: false });
  const root = h('div', { class: 'daily' });
  const tools = h('div'), body = h('div');
  const uniq = (rows, f) => { const m = new Map(); for (const r of rows) { const v = f(r); if (v) m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((x, y) => y[1] - x[1]).map((x) => x[0]); };
  const years = [...new Set([...d.tx, ...d.moves].map((r) => r.day.slice(0, 4)))].sort().reverse();
  const cats = uniq(d.tx, (r) => lgCatId(r.cat)), pays = uniq(d.tx, (r) => r.pay), types = uniq(d.moves, (r) => r.type);
  const picked = () => lgF.year || lgF.cat || lgF.pay || lgF.acc || lgF.type;
  const set = (k, v) => { lgF[k] = v; if (k === 'year' && !v) lgF.month = ''; keep.limit = 30; if (k !== 'word') drawTools(); paint(); };
  const search = lgSearch('店名、項目、金額或日期', lgF.word, (v) => set('word', v));
  const filter = h('button', { type: 'button', class: 'icon-btn lg-filter', 'aria-label': '篩選', onclick: () => { keep.tools = !keep.tools; drawTools(); } }, svgIcon('filter'));
  const clear = h('button', { type: 'button', class: 'icon-btn', 'aria-label': '清除條件', onclick: () => { lgF = Object.assign(lgNew(), { kind: lgF.kind }); search.value = ''; keep.limit = 30; keep.tools = false; drawTools(); paint(); } }, svgIcon('close'));
  const drawTools = () => {
    const f = lgF;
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
  const paint = async () => {
    const f = lgF, hit = lgMatch(f.word), when = f.year + (f.year && f.month ? '-' + f.month : '');
    const tx = d.tx.filter((r) => r.day.startsWith(when) && (!f.cat || lgCatId(r.cat) === f.cat) && (!f.pay || r.pay === f.pay) && hit(r, `${r.title} ${r.cat} ${lgCat(r)} ${r.pay} ${lgPay(r)}`));
    const mv = d.moves.filter((r) => r.day.startsWith(when) && (!f.acc || r.acc.id === f.acc) && (!f.type || r.type === f.type) && hit(r, `${r.title} ${r.type} ${r.acc.name}`));
    const [rows, other] = f.kind === 'tx' ? [tx, mv] : [mv, tx];
    const active = !!(f.word.trim() || picked());
    clear.hidden = !active;
    const sum = (g) => lgNum(Math.round(rows.reduce((s, r) => s + (g(r.amount || 0) ? r.amount || 0 : 0), 0) * 100) / 100);
    // 有下條件才加總；帳戶進出還要選了一個帳戶：不同幣別、兩邊都記的轉帳加在一起沒有意義
    const total = !active || !rows.length ? '' : f.kind === 'tx' ? `NT$ ${sum(() => true)}` : f.acc ? [h('span', { class: 'lg-in' }, '+' + sum((n) => n > 0)), '　' + (sum((n) => n < 0) === '0' ? '−0' : sum((n) => n < 0))] : '';
    const chips = h('div', { class: 'dy-chips', role: 'group', 'aria-label': '種類' }, [['tx', '消費', tx], ['mv', '進出', mv]].map(([k, t, x]) =>
      h('button', { type: 'button', class: 'filter', 'aria-pressed': String(f.kind === k), onclick: () => set('kind', k) }, active ? `${t} ${x.length.toLocaleString('en-US')}` : t)));
    body.replaceChildren(...[...(active ? [] : accounts()), h('div', { class: 'lg-sum' }, chips, h('span', { class: 'lg-total' }, total)),
      rows.length ? lgRows(rows, keep.limit, f.kind === 'tx'
        ? (r) => { const ic = dyIcon(dyOpt('categories', r.cat), true); return [r.title || lgCat(r) || '沒有名稱', [ic ? '' : lgCat(r), lgPay(r)].filter(Boolean).join('・'), r.amount == null ? '沒填金額' : lgNum(r.amount), '', ic || h('span', { class: 'dy-ico' })]; }
        : (r) => [r.title || r.type, `${r.acc.name}・${r.type}`, lgAmt(r.amount), r.acc.cur === 'TWD' ? '' : r.acc.cur])
        : other.length ? h('p', { class: 'lg-else' }, h('button', { type: 'button', class: 'btn', onclick: () => set('kind', f.kind === 'tx' ? 'mv' : 'tx') }, `${f.kind === 'tx' ? '進出' : '消費'}有 ${other.length.toLocaleString('en-US')} 筆`, svgIcon('chev')))
          : h('p', { class: 'muted' }, '沒有找到。'),
      lgMore(rows.length, keep.limit, () => { keep.limit += 100; paint(); })].filter(Boolean));
  };
  drawTools();
  root.append(dySeg('ledger'), h('h1', { class: 'vh' }, '查帳'), h('div', { class: 'lg-find' }, svgIcon('search'), search, clear, filter), tools, body, lgAsOf(d));
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
  dyBackTo(keep);
}
