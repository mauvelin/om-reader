// OM Reader——「這週」：行程的時間表、每天的紀錄，和這週想做、想留下、想改的事。
// 行程由另一支程式備份到日記的私有 repo：calendar/<年-月>.json（那個月開始的行程）和 calendar/calendars.json（有哪些日曆、什麼時候對過）。
// App 只讀行程，不改。每個月分開加密存在這台，和日記分開：行程再多，寫日記時也不用跟著重寫。
// 有沒有做（kind: mark）和這週寫的三件事（kind: week）跟日記放在一起，一樣會同步。
'use strict';

const CAL_FILE = /^calendar\/(\d{4}-\d{2})\.json$/;
let CAL = null;              // { repo, files: 月 → sha, sha, cals, checked }
const calKept = new Map();   // 月 → { sha, items }
LOCK_HOOKS.push(() => { CAL = null; calKept.clear(); });
// Google 的顏色代號 → 六色；config.json 的 calendar 可以改：cals（哪本日曆固定用哪一色）、colors、base（沒設色的）、off（代表取消的顏色）、areas（六色各代表什麼）、why（沒做的原因）
const CAL_DEFAULTS = { cals: {}, colors: { 1: 'mulberry', 2: 'moss', 3: 'mulberry', 4: 'madder', 5: 'apricot', 6: 'persimmon', 7: 'indigo', 9: 'indigo', 10: 'moss', 11: 'madder' }, base: 'mulberry', off: '8', areas: {}, why: [] };
const calConfig = () => Object.assign({}, CAL_DEFAULTS, dyConfig().calendar);

/* ── 讀進來、存在這台 ── */
async function calRead(k) { try { const v = await kvGet(k); return v && KEY ? JSON.parse(td.decode(await open_(v))) : null; } catch (e) { return null; } }
async function calWrite(k, v) { const key = KEY; if (key) await kvSet(k, await seal(te.encode(JSON.stringify(v)), key)); }
async function calLoad() {
  if (!CAL) { const v = await calRead('cal'); if (!CAL && KEY) CAL = v || { files: {} }; }
  return CAL || { files: {} };
}
async function calMonth(m) {
  if (!calKept.has(m)) { const v = await calRead('cal:' + m); if (v && KEY && !calKept.has(m)) calKept.set(m, v); }
  return calKept.get(m) || null;
}
// 同步日記時順便看行程檔有沒有變（daily-store.js 呼叫）。上上個月以後的先抓好，更早的翻到才抓
async function calPull(gh, tree) {
  const had = await calLoad(), files = {};
  let sha = null;
  for (const e of tree) { const m = CAL_FILE.exec(e.path); if (m) files[m[1]] = e.sha; else if (e.path === 'calendar/calendars.json') sha = e.sha; }
  if (gh.repo !== had.repo || sha !== had.sha || JSON.stringify(files) !== JSON.stringify(had.files)) {
    const d = sha ? JSON.parse(await gh.blob(sha)) : {};
    if (!KEY) return;
    CAL = { repo: gh.repo, files, sha, cals: d.calendars || {}, checked: d.checked || '' };
    await calWrite('cal', CAL);
  }
  const from = lgMonthShift(dyDay().slice(0, 7), -2);
  await calFetch(gh, Object.keys(files).filter((m) => m >= from));
}
async function calFetch(gh, months) {
  const want = [];
  for (const m of months) { const x = await calMonth(m); if (CAL && CAL.files[m] && (!x || x.sha !== CAL.files[m])) want.push(m); }
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (want.length && CAL) {
      const m = want.shift(), sha = CAL.files[m], text = await gh.blob(sha);
      let d = null;
      try { d = JSON.parse(text); } catch (e) { /* 讀不懂：留著上一份 */ }
      if (!KEY || !d || d.format !== 'om-calendar' || d.version !== 1 || !Array.isArray(d.items)) continue;
      const v = { sha, items: d.items.filter((x) => x && typeof x.id === 'string' && /^\d{4}-\d{2}-\d{2}(T|$)/.test(x.start) && !Number.isNaN(Date.parse(x.start)) && !Number.isNaN(Date.parse(x.end))) };
      calKept.set(m, v);
      await calWrite('cal:' + m, v);
    }
  }));
}

/* ── 整理成看得懂的樣子 ── */
const calMin = (s) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
const calMarkId = (id) => 'mark-' + id.replace(/[^A-Za-z0-9_-]/g, '-').slice(-74);
const calPlain = (s) => String(s || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
function calAlike(a, b) {   // 名稱有連續四個字一樣
  const x = calPlain(a), y = calPlain(b);
  if (x === y) return true;
  for (let i = 0; i + 4 <= x.length; i++) if (y.includes(x.slice(i, i + 4))) return true;
  return false;
}
function calEvent(x, c) {
  const all = x.start.length === 10, at = (t) => (all ? t : `${dyDay(new Date(t))}T${dyTime(t)}`), end = all ? dyDate(x.end).getTime() : Date.parse(x.end);
  // 結束以後才從日曆上拿掉的照常列；還沒到就拿掉的是取消
  if (x.gone && Date.parse(x.gone) < end) return null;
  const e = { id: x.id, cal: x.cal, t: x.title || '（沒有名稱）', s: at(x.start), e: at(x.end), all, place: x.place || '', note: x.note || '', ask: x.reply === 'needsAction', own: !x.reply };
  e.d0 = e.s.slice(0, 10);
  const last = all || e.e.slice(11) === '00:00' ? dyShift(e.e.slice(0, 10), -1) : e.e.slice(0, 10);   // 整天的結束日不含當天
  e.d1 = last < e.d0 ? e.d0 : last;
  e.top = all || end - Date.parse(x.start) >= 864e5;   // 放「整天」那一列
  e.h = e.top ? 0 : (end - Date.parse(x.start)) / 36e5;
  e.off = String(x.color || '') === c.off || x.reply === 'declined';
  e.dye = c.cals[x.cal] || c.colors[x.color] || c.base;
  return e;
}
// from 到 to（含）的行程；miss＝還沒下載的月份
async function calBetween(from, to) {
  const cal = await calLoad(), c = calConfig(), out = [], miss = [];
  for (let m = dyShift(from, -31).slice(0, 7); m <= to.slice(0, 7); m = lgMonthShift(m, 1)) {
    if (!cal.files[m]) continue;
    const x = await calMonth(m);
    if (!x || x.sha !== cal.files[m]) miss.push(m);
    for (const r of x ? x.items : []) { const e = calEvent(r, c); if (e && e.d0 <= to && e.d1 >= from) out.push(e); }
  }
  // 同一件事只列一次：兩本日曆各有一筆的，留沒有指定整本顏色的那一本；別人寄來的邀請和自己建的重複，留自己建的那一筆並註明
  out.sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : a.e > b.e ? -1 : a.e < b.e ? 1 : (c.cals[a.cal] ? 1 : 0) - (c.cals[b.cal] ? 1 : 0)));
  const list = [];
  for (const e of out) {
    const same = list.find((x) => x.s === e.s && ((x.cal !== e.cal && calPlain(x.t) === calPlain(e.t)) || (x.own !== e.own && (x.ask || e.ask) && calAlike(x.t, e.t))));
    if (!same) { list.push(e); continue; }
    const ask = same.ask || e.ask;
    if (e.own && !same.own) list[list.indexOf(same)] = e;
    (e.own && !same.own ? e : same).ask = ask;
  }
  for (const e of list) {
    const k = dyAll().get(calMarkId(e.id));
    if (k && !k.e.deleted) { e.mark = k.e.text; e.why = k.e.title || ''; }
  }
  return { list, miss };
}

/* ── 畫面 ── */
const wkMon = (d) => dyShift(d, -((dyDate(d).getDay() + 6) % 7));
const wkMd = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
const wkOff = (e) => e.off || e.mark === 'skip' || e.mark === 'off';
const wkMarks = [['done', '有做'], ['skip', '沒做'], ['off', '取消']];
// 一次看幾天：記在這台；沒選過就照畫面寬度
function wkN(set) {
  try { if (set) localStorage.setItem('om-week-n', set); const n = Number(localStorage.getItem('om-week-n')); if ([1, 3, 7].includes(n)) return n; } catch (e) { /* 略過 */ }
  return set || (window.innerWidth < 700 ? 3 : 7);
}
const wkWhen = (e) => (e.all ? (e.d0 === e.d1 ? '整天' : `${wkMd(e.d0)}–${wkMd(e.d1)}`) : e.s === e.e ? e.s.slice(11) : `${e.s.slice(11)}–${e.d1 > e.d0 ? wkMd(e.e) + ' ' : ''}${e.e.slice(11)}`);
// 「今天｜這週」，兩頁共用：切過去時帶著正在看的那一天；已經在這一頁再點，就回到今天
function wkTabs(on, day, more) {
  const q = day === dyDay() ? '' : '?d=' + day;
  return h('div', { class: 'dy-seg wk-seg' }, h('nav', { 'aria-label': '今天、這週' }, [['today', '今天', day > dyDay() ? '' : q], ['week', '這週', q]].map(([k, t, x]) => h('a', { href: `#/${k}${k === on ? '' : x}`, class: 'filter', 'aria-current': k === on ? 'page' : null }, t))), more);
}
// 同時段的並排。取消的排在右邊、只佔窄窄一條，不擠掉要去的
function wkLay(list) {
  list.sort((a, b) => a.a - b.a || b.z - a.z);
  let group = [], end = -1;
  const close = () => {
    const cols = (off) => Math.max(-1, ...group.filter((i) => i.off === off).map((i) => i.k)) + 1, live = cols(false), total = live * 3 + cols(true);
    for (const i of group) { i.left = (i.off ? live * 3 + i.k : i.k * 3) / total; i.width = (i.off ? 1 : 3) / total; i.slim = i.off && live > 0; }
    group = [];
  };
  for (const i of list) {
    if (group.length && i.a >= end) { close(); end = -1; }
    const used = new Set(group.filter((j) => j.off === i.off && j.z > i.a).map((j) => j.k));
    i.k = 0;
    while (used.has(i.k)) i.k++;
    group.push(i); end = Math.max(end, i.z);
  }
  if (group.length) close();
  return list;
}
// 說明是網頁格式：只取文字，網址變成連結
function wkText(s) {
  const doc = new DOMParser().parseFromString(String(s).replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '$&\n'), 'text/html');
  return doc.body.textContent.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().split(/(https?:\/\/[^\s<>"'）」]+)/)
    .map((t, i) => (i % 2 ? h('a', { href: t, target: '_blank', rel: 'noopener noreferrer' }, t) : t));
}
function wkField(mon, field, q, dates) {
  const id = `week-${mon}-${field}`, key = `week:${mon}:${field}`, x = dyAll().get(id), cur = x && !x.e.deleted ? x.e : null;
  const box = h('div', { class: 'wk-f' }), name = h('p', null, q, dates ? h('span', { class: 'm' }, `${wkMd(mon)}–${wkMd(dyShift(mon, 6))}`) : null);
  if (x && x.rivals.length) { box.append(name, dyConflict(x)); return box; }
  const write = () => {
    const { t, el } = dyInline(key, { 'aria-label': q, rows: '1' }, cur, id, (text) => ({ id, kind: 'week', day: mon, field, text }), () => box.replaceWith(wkField(mon, field, q, dates)));
    box.replaceChildren(name, el);
    return t;
  };
  if (dyDraftOf(key)) write();
  else box.append(name, h('button', { type: 'button', class: 'dy-open' + (cur ? '' : ' empty'), onclick: () => write().focus() }, h('span', { class: 'dy-text' }, cur ? cur.text : '寫一句')));
  return box;
}

async function viewWeek(qs) {
  await dyLoad();
  const ask = dyParam(qs, 'd');
  let day = DY_DAY.test(ask) && dyDay(dyDate(ask)) === ask ? ask : dyDay(), n = wkN(), sel = '', turn = 0;
  const tried = new Set();   // 抓過但抓不到的月份，這次不再試
  const root = h('div', { class: 'daily wk' }), box = h('div', { class: 'wk-box' });
  const from = () => (n === 7 ? wkMon(day) : day);
  const go = (d) => { day = d; sel = ''; dyUrl('#/week' + (d === dyDay() ? '' : '?d=' + d)); paint(); };
  const step = (k) => () => go(dyShift(day, k * n));
  dySwipe(box, step);
  const choose = async (id) => {
    sel = sel === id ? '' : id;
    await paint();
    const b = $('.wk-ev.on', box), top = b ? b.getBoundingClientRect().top : 0;   // 內容從下面出來，蓋到點的那一個就往上捲
    if (top > window.innerHeight * 0.45) window.scrollBy({ top: top - window.innerHeight * 0.3, behavior: dyCalmMotion() });
  };
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sel) choose(sel); });

  const block = (e, d) => {
    const say = wkOff(e) ? '，取消或沒做' : e.mark === 'done' ? '，有做' : e.ask ? '，邀請還沒回覆' : '';
    const b = h('button', { type: 'button', class: 'wk-ev' + (wkOff(e) ? ' off' : '') + (sel === e.id ? ' on' : ''), 'aria-pressed': String(sel === e.id), 'aria-label': `${wkMd(d)} ${wkWhen(e)} ${e.t}${say}`, onclick: () => choose(e.id) },
      h('span', { class: 't' }, e.mark === 'done' ? svgIcon('done') : null, e.t), e.all ? null : h('span', { class: 'w' }, e.d0 === d ? e.s.slice(11) : '', e.s === e.e ? '' : ['–', h('wbr'), e.d1 === d ? e.e.slice(11) : '']));
    b.style.setProperty('--c', `var(--dye-${e.dye})`);
    return b;
  };
  const table = (days, list) => {
    const today = dyDay(), past = (d) => d <= today;
    const cols = days.map((d) => wkLay(list.filter((e) => !e.top && e.d0 <= d && e.d1 >= d).map((e) => {
      const a = e.d0 < d ? 0 : calMin(e.s), b = e.d1 > d || e.e.slice(0, 10) > d ? 1440 : calMin(e.e), y = Math.min(a, 1410);
      return { e, a: y, z: Math.max(b, y + 30), off: wkOff(e) };
    })));
    const flat = cols.flat(), h0 = Math.min(9, ...flat.map((i) => Math.floor(i.a / 60))), h1 = Math.max(21, ...flat.map((i) => Math.ceil(i.z / 60)));
    const hd = h('div', { class: 'wk-row wk-hd' }, h('span'), days.map((d) => {
      const in_ = [h('b', null, String(Number(d.slice(8)))), '週' + WEEK[dyDate(d).getDay()]], cls = d === today ? 'now' : null;
      return past(d) ? h('a', { href: '#/today' + (d === today ? '' : '?d=' + d), class: cls, 'aria-label': `${dyDayText(d)}，打開這一天` }, in_) : h('span', null, in_);
    }));
    const tops = list.filter((e) => e.top), ad = tops.length ? h('div', { class: 'wk-row wk-ad' }, h('span', { class: 'k' }, '整天'), days.map((d) => h('div', null, tops.filter((e) => e.d0 <= d && e.d1 >= d).map((e) => block(e, d))))) : null;
    const hours = h('div', { class: 'wk-hr', 'aria-hidden': 'true' }, Array.from({ length: h1 - h0 }, (_, i) => h('span', null, `${h0 + i}:00`)));
    const body = h('div', { class: 'wk-row wk-body' }, hours, days.map((d, k) => {
      const col = h('div', { class: 'wk-col' }, cols[k].map((i) => {
        const b = block(i.e, d), put = (p, v) => b.style.setProperty(p, v);
        put('top', `calc(var(--hh) * ${i.a / 60 - h0})`); put('height', `calc(var(--hh) * ${(i.z - i.a) / 60})`);
        put('left', `${i.left * 100}%`); put('width', `${i.width * 100}%`);
        const lines = Math.max(1, Math.floor(((i.z - i.a) / 60 * 46 - 5) / 17));   // 名稱放得下幾行；三行以上才另外寫時間
        put('--l', lines > 3 ? lines - 2 : Math.min(2, lines));
        b.classList.toggle('short', lines < 3); b.classList.toggle('slim', i.slim);
        return b;
      }));
      const t = new Date(), m = t.getHours() + t.getMinutes() / 60;
      if (d === today && m >= h0 && m <= h1) { const l = h('i', { class: 'wk-now' }); l.style.setProperty('top', `calc(var(--hh) * ${m - h0})`); col.append(l); }
      return col;
    }));
    body.style.setProperty('--hrs', h1 - h0);
    return [n === 1 ? null : hd, ad, body];
  };
  // 每天的紀錄：勾選的直接點；其他的點了到那一天去寫
  const records = async (days) => {
    const by = await rcIndex(), today = dyDay(), cell = (label, d, text, dye, on) => {
      const attrs = { class: 'wk-c' + (text && dye ? ' has' : ''), 'aria-label': `${wkMd(d)} ${label}：${text || '沒有記'}` }, in_ = h('span', null, text);
      const c = on ? h('button', { type: 'button', 'aria-pressed': String(!!text), onclick: on, ...attrs }, in_) : h('a', { href: '#/today' + (d === today ? '' : '?d=' + d), ...attrs }, in_);
      if (dye) c.style.setProperty('--c', `var(--dye-${dye})`);
      return c;
    };
    const rows = dyConfig().daily.map((f) => h('div', { class: 'wk-row wk-dl' }, h('span', { class: 'k' }, f.label), days.map((d) => {
      if (d > today) return h('span');
      const id = `daily-${d}-${f.id}`, x = dyAll().get(id), e = (by.get(d) || {})[f.id], dye = RC_INK[rcMark(f)];
      if (f.type !== 'check' || (x && x.rivals.length)) return cell(f.label, d, e ? (e.value === true ? '有' : dyValText(e)) : '', dye);
      return cell(f.label, d, e ? (f.run ? `第 ${dyRun(f.id, d)} 天` : '有') : '', dye, async (ev) => {
        ev.currentTarget.disabled = true;
        try { await dySave({ id, kind: 'daily', day: d, field: f.id, value: !e }); } catch (err) { dyToast(err.message || String(err)); }
        dyRefresh();
      });
    })));
    const wrote = await Promise.all(days.map(async (d) => { const x = by.get(d) || {}, old = d <= today && x.doc ? await rcDocText(x.doc) : ''; return [...(x.diary || []).map((e) => e.text), old].filter(Boolean).join('\n'); }));
    rows.push(h('div', { class: 'wk-row wk-dl' }, h('span', { class: 'k' }, '日記'), days.map((d, i) => (d > today ? h('span') : cell('日記', d, wrote[i])))));
    return h('div', { class: 'wk-days' }, rows);
  };
  const pane = (e) => {
    const id = calMarkId(e.id), from_ = (CAL && CAL.cals && CAL.cals[e.cal]) || {}, name = from_.primary ? '' : from_.name, why = calConfig().why;
    const save = async (text, title) => {
      const rec = { id, kind: 'mark', day: e.d0, ref: e.id, text, title };
      try { if (text) await dySave(rec); else await dyDelete(rec); } catch (err) { dyToast(err.message || String(err)); }
      dyRefresh();
    };
    const pick = h('select', { 'aria-label': '原因', onchange: () => save(e.mark, pick.value) }, h('option', { value: '' }, '原因'), [...new Set([...why, e.why])].filter(Boolean).map((w) => h('option', { value: w, selected: w === e.why }, w)));
    const info = [e.ask ? '邀請還沒回覆' : '', e.place ? h('span', null, '地點：', wkText(e.place)) : '', e.note ? h('span', null, wkText(e.note)) : ''].filter(Boolean);
    return h('section', { class: 'wk-pane', 'aria-label': '行程內容' }, h('button', { type: 'button', class: 'icon-btn', 'aria-label': '關閉', onclick: () => choose(e.id) }, svgIcon('close')),
      h('h2', null, e.t), h('p', { class: 'm' }, [`${dyDayText(e.d0)}（${WEEK[dyDate(e.d0).getDay()]}）`, wkWhen(e), name].filter(Boolean).join('　')), info.map((t) => h('p', null, t)),
      e.off ? h('p', { class: 'm' }, '在日曆上標成取消。')
        : h('div', { class: 'row' }, (e.s <= `${dyDay()}T${dyTime(new Date())}` ? wkMarks : wkMarks.slice(2)).map(([k, t]) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(e.mark === k), onclick: () => save(e.mark === k ? '' : k, '') }, t)), wkOff(e) && (why.length || e.why) ? pick : null));
  };
  const spent = (list) => {   // 這一週的時間給了什麼：只算有寫時間、沒取消的
    const areas = calConfig().areas, sum = new Map();
    for (const e of list) if (!e.top && !wkOff(e) && e.h > 0) sum.set(e.dye, (sum.get(e.dye) || 0) + e.h);
    const rows = [...sum].sort((a, b) => b[1] - a[1]), all = rows.reduce((s, r) => s + r[1], 0), say = (v) => `${Math.round(v * 10) / 10} 小時`;
    if (!all || !Object.keys(areas).length) return null;
    const ink = (el, dye) => { el.style.setProperty('background', `var(--dye-${dye})`); return el; };
    return h('section', { class: 'rc-d wk-hours' }, h('h2', null, '時間給了什麼', h('span', { class: 'm' }, `共 ${say(all)}`)),
      h('div', { class: 'wk-bar', 'aria-hidden': 'true' }, rows.map(([d, v]) => { const i = ink(h('i'), d); i.style.setProperty('flex-grow', v); return i; })),
      h('ul', null, rows.map(([d, v]) => h('li', null, ink(h('i'), d), h('span', null, areas[d] || '其他'), h('span', { class: 'm' }, say(v))))));
  };
  const late = () => {   // 備份停了要說，不然會以為沒有行程。離線很久的是這台沒更新，不算
    const at = CAL && Date.parse(CAL.checked);
    return at && DY.at - at > 50 * 36e5 ? h('p', { class: 'dy-sync warn', role: 'status' }, `行程的備份停在 ${wkMd(dyDay(new Date(at)))}，之後的變動可能還沒進來。`) : '';
  };
  const fetchMore = async (miss) => {
    const c = await dyConn();
    for (const m of miss) tried.add(m);
    if (!c.repo || !c.token) return;
    await calFetch(new DailyRepo(c.repo, c.token), miss);
    for (const m of miss) if (calKept.has(m) && CAL && calKept.get(m).sha === CAL.files[m]) tried.delete(m);
  };

  const paint = async () => {
    const my = ++turn, a = from(), days = Array.from({ length: n }, (_, i) => dyShift(a, i)), b = days[n - 1], mon = wkMon(day), sun = dyShift(mon, 6), today = dyDay();
    const { list, miss } = await calBetween(a < mon ? a : mon, b > sun ? b : sun), seen = list.filter((e) => e.d0 <= b && e.d1 >= a), last = dyAll().get(`week-${dyShift(mon, -7)}-change`);
    const logs = await records(days);
    if (my !== turn || !KEY) return;
    const want = miss.filter((m) => !tried.has(m)), lack = miss.some((m) => !calKept.has(m));
    const pick = h('input', { type: 'date', class: 'dy-pick', value: day, 'aria-label': '選日期' });
    dyReset(pick, () => today);
    pick.addEventListener('change', () => { if (pick.value) go(pick.value); });
    const icon = (name, label, on) => h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, onclick: on }, svgIcon(name));
    const open = seen.find((e) => e.id === sel);
    box.style.setProperty('--n', n);
    box.classList.toggle('full', n === 7);
    box.replaceChildren(...table(days, seen).filter(Boolean), logs);
    root.replaceChildren(
      wkTabs('week', day, h('div', { role: 'group', 'aria-label': '一次看幾天' }, [[1, '日'], [3, '3 天'], [7, '週']].map(([k, t]) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(k === n), onclick: () => { n = wkN(k); sel = ''; paint(); } }, t)))),
      h('div', { class: 'dy-head' }, h('div', { class: 'dy-date' }, h('h1', null, n === 1 ? `${Number(a.slice(5, 7))} 月 ${Number(a.slice(8))} 日` : `${wkMd(a)}–${a.slice(0, 7) === b.slice(0, 7) ? Number(b.slice(8)) : wkMd(b)}`), h('span', { class: 'muted' }, [a.slice(0, 4) === today.slice(0, 4) ? '' : a.slice(0, 4), n === 1 ? `星期${WEEK[dyDate(a).getDay()]}` : ''].filter(Boolean).join('　')), pick),
        h('div', { class: 'dy-step' }, icon('back', '往前', step(-1)), days.includes(today) ? '' : h('button', { type: 'button', class: 'btn quiet', onclick: () => go(today) }, '回今天'), icon('chev', '往後', step(1)))),
      dyElsewhere((e) => e.kind === 'week' && e.day === mon), late(),
      last && !last.e.deleted ? h('p', { class: 'wk-last' }, h('span', { class: 'm' }, '上週想改'), last.e.text) : '',
      wkField(mon, 'focus', '這週最重要的事', n < 7), box,
      lack && !want.length ? h('p', { class: 'muted wk-hint', role: 'status' }, '這幾天的行程還沒下載，連上網路再看。') : !CAL || !Object.keys(CAL.files).length ? h('p', { class: 'muted wk-hint' }, '還沒有行程。') : '',
      dySyncLine(), h('div', { class: 'wk-look' }, wkField(mon, 'keep', '這週想留下什麼', n < 7), wkField(mon, 'change', '下週想改哪一件事', n < 7)), spent(list.filter((e) => e.d0 <= sun && e.d1 >= mon)) || '', open ? pane(open) : '');
    if (want.length) fetchMore(want).catch(() => {}).then(() => { if (my === turn && KEY && view.contains(root)) paint(); });
  };
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
}
