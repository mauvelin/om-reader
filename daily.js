// OM Reader——「今天」分頁：寫日記、每天的紀錄、記帳（儲存與同步在 daily-store.js）。
'use strict';

const WEEK = '日一二三四五六';
const dyDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dyShift = (s, n) => { const d = dyDate(s); d.setDate(d.getDate() + n); return dyDay(d); };
const dyDayText = (s) => { const d = dyDate(s); return `${d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + ' 年 '}${d.getMonth() + 1} 月 ${d.getDate()} 日`; };
const dyTime = (iso) => { const d = new Date(iso); return `${dyPad(d.getHours())}:${dyPad(d.getMinutes())}`; };
const dyMoney = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
LOCK_HOOKS.push(() => { const t = $('.dy-toast'); if (t) t.dyDrop(); });
// 進 App 已經用 Face ID 解鎖，裡面不再遮內容。切到別的 App 時整頁變透明（App 切換畫面會留一張縮圖），回來就恢復
document.addEventListener('visibilitychange', () => {
  const away = document.visibilityState === 'hidden';
  document.body.classList.toggle('away', away);
  if (!away || !KEY) return;
  for (const t of document.querySelectorAll('.dy-auto textarea')) t.dyStay();   // 打到一半就離開：先存，輸入框留著
  const box = $('.dy-toast');
  if (box && box.dyLater) box.dyEnd();
});

// later＝提示收掉、沒有按復原時才真的做的事（做了就回不來的動作用）
function dyToast(text, undo, later) {
  const old = $('.dy-toast');
  if (old) old.dyEnd();
  const box = h('div', { class: 'dy-toast', role: 'status' }, h('span', null, text));
  let over = false;
  box.dyLater = later;
  box.dyDrop = () => { if (over) return false; over = true; clearTimeout(timer); box.remove(); return true; };
  box.dyEnd = async () => { if (box.dyDrop() && later) { try { await later(); } catch (e) { dyToast(e.message || String(e)); } } };
  box.dyUndo = async () => { if (!box.dyDrop()) return; try { await undo(); } catch (e) { dyToast(e.message || String(e)); } dyRefresh(); };
  if (undo) box.append(h('button', { type: 'button', class: 'btn quiet', onclick: box.dyUndo }, '復原'));
  const timer = setTimeout(box.dyEnd, 8000);   // 換日、換頁也留著，時間到才消失
  document.body.append(box);
  return box;
}
// 刪除一律直接刪，再給復原。提示還在時接著刪，就一起算，按一次全部回來
function dyGone(e) {
  const old = $('.dy-toast');
  const bin = [...((old && old.dyBin) || []), e];
  dyToast(bin.length > 1 ? `已刪除 ${bin.length} 則` : '已刪除', async () => { for (const x of bin) await dySave(x); }).dyBin = bin;
}

/* ── 手勢：只認手指。左右滑＝step(-1／1) 換日或換月；有 dyDel 的那一列往左滑＝刪除。畫面上都另有按鈕可用 ── */
function dySwipe(area, step) {
  area.classList.add('dy-swipe');
  let g = null, hush = 0;
  const end = () => {
    if (!g) return;
    area.style.removeProperty('transform');
    if (g.bg) { const { row, bg } = g; row.style.setProperty('--dx', '0px'); row.classList.add('back'); setTimeout(() => { bg.remove(); row.classList.remove('dy-sliding', 'back'); }, 180); }
    g = null;
  };
  area.addEventListener('pointerdown', (e) => {
    end();
    if (e.pointerType !== 'touch' || !e.isPrimary) return;
    const a = document.activeElement;
    // 螢幕左緣留給系統的「上一頁」；正在打字或修改時不搶
    if (e.clientX < 24 || e.target.closest('.dy-edit, .dy-conflict, input, select') || (area.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName))) return;
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, row: e.target.closest('.dy-sw') };
  });
  area.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.mode) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { g = null; return; }
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      g.mode = dx < 0 && g.row && g.row.dyDel ? 'row' : 'page';
      try { area.setPointerCapture(g.id); } catch (x) { /* 手指已經離開 */ }
      if (g.mode === 'row') {
        g.bg = h('span', { class: 'dy-swbg', 'aria-hidden': 'true' }, svgIcon('trash'));
        g.row.append(g.bg);
        g.row.classList.add('dy-sliding');
      }
    }
    g.dx = dx;
    if (g.mode === 'row') {
      g.row.style.setProperty('--dx', Math.min(0, dx) + 'px');
      g.bg.classList.toggle('go', dx < -96);
    } else area.style.setProperty('transform', `translateX(${Math.round(dx * (step(dx < 0 ? 1 : -1) ? 0.35 : 0.08))}px)`);
  });
  area.addEventListener('pointerup', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const { mode, dx, row } = g;
    if (mode) hush = Date.now() + 80;
    const go = mode === 'page' && Math.abs(dx) > 64 ? step(dx < 0 ? 1 : -1) : null;
    if (mode === 'row' && dx < -96) { g = null; row.style.setProperty('--dx', '-100%'); row.classList.add('back'); row.dyDel(); return; }
    end();
    if (go) go();
  });
  area.addEventListener('pointercancel', end);
  area.addEventListener('click', (e) => { if (Date.now() < hush) { e.preventDefault(); e.stopPropagation(); } }, true);   // 滑完放手不算點到
}
function dySlideDel(row, e) {
  row.classList.add('dy-sw');
  row.dyDel = async () => { try { await dyDelete(e, dyBase(e.id)); dyGone(e); } catch (x) { dyToast(x.message || String(x)); } dyRefresh(); };
}
// 同步完成或改了內容就重畫，但正在打字、正在改某一則時不動畫面
let dyPaint = null;
function dyRefresh() {
  if (!KEY || !dyPaint || !view.contains(dyPaint.root)) return;
  dyPaint.fn().catch(() => {});
}
DYS.listeners.add(() => {
  if (!dyPaint || !view.contains(dyPaint.root)) return;
  const line = $('.dy-sync', dyPaint.root);
  if (line) line.replaceWith(dySyncLine());
  dyIdle();
});
function dyIdle() {
  if (!dyPaint || !view.contains(dyPaint.root)) return;
  const a = document.activeElement;
  if (dyPaint.root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  if ($('.dy-edit, .dy-sliding', dyPaint.root)) return;
  dyRefresh();
}
// 清單頁離開再回來，要在原本的位置。只記條件和捲動位置，不留整個畫面（裡面可能有已經顯示的金額）；上鎖就忘掉
const dyKept = new Map();
LOCK_HOOKS.push(() => dyKept.clear());
function dyKeep(hash, init) { if (!dyKept.has(hash)) dyKept.set(hash, Object.assign({ y: 0 }, init)); return dyKept.get(hash); }
function dyLeave(hash) { const k = dyKept.get(hash); if (k && KEY && dyPaint && view.contains(dyPaint.root)) k.y = window.scrollY; }   // app.js 換頁前呼叫
function dyBackTo(k) { if (k.y) requestAnimationFrame(() => window.scrollTo(0, k.y)); }
function dySyncLine() {
  const n = dyPending(), last = DYS.last;
  const p = h('p', { class: 'dy-sync muted', role: 'status' });
  if (last && last.off) p.append(h('span', null, n ? `目前只存在${HERE}。` : `還沒設定同步，寫的內容只會存在${HERE}。`), h('a', { href: '#/settings?daily' }, '設定同步'));
  // 正在送的時候不說：這一行出現又消失，下面的項目會跳動，連著點容易點錯。送不出去才說
  else if (last && !last.ok) { p.classList.add('warn'); p.append(h('span', null, `${n ? `${n} 則還沒送出。` : ''}${last.msg}`)); }
  else p.hidden = true;
  return p;
}
function dyGrow(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, window.innerHeight * 0.5) + 'px'; }
// id＝正在改的那一則；t.dyBase＝打開來改時看到的版本（從草稿接著寫就用草稿那時的）
function dyArea(key, attrs, start, id) {
  const t = h('textarea', Object.assign({ rows: '2' }, attrs));
  const d = dyDraftOf(key);
  t.value = d ? d.t : start || '';
  t.dyBase = (d && d.base) || (id ? dyBase(id) : undefined);
  t.addEventListener('input', () => { dyGrow(t); dyDraft(key, t.value === (start || '') ? '' : t.value, t.dyBase); });
  requestAnimationFrame(() => { if (t.isConnected) dyGrow(t); });
  return t;
}
// 改一段文字：離開輸入框就存，清空就是刪除，兩種都能復原。存不進去就留在原處並說明。
// old＝原本的那一則；make(文字)＝要存的內容；again()＝把這一塊重畫成平常的樣子
function dyInline(key, attrs, old, id, make, again) {
  const str = (e) => { const s = e && (e.kind === 'daily' ? e.value : e.text); return typeof s === 'string' ? s : ''; };
  let cur = old, was = str(old), busy = false, over = false;
  const t = dyArea(key, attrs, was, id);
  const out = h('p', { class: 'status', role: 'status' });
  const hold = (e) => e.preventDefault();   // 按這兩顆時不先離開輸入框，才不會多存一次
  const ok = h('button', { type: 'button', class: 'btn dy-ok', 'aria-label': '完成', onmousedown: hold, onclick: () => finish() }, svgIcon('done'));
  const del = old ? h('button', { type: 'button', class: 'icon-btn dy-del', 'aria-label': '刪除', onmousedown: hold, onclick: () => finish({ drop: true }) }, svgIcon('trash')) : null;
  const el = h('div', { class: 'dy-write dy-auto' }, t, h('div', { class: 'row' }, ok, del), out);
  const finish = async ({ drop, stay } = {}) => {
    if (busy || over) return;
    const text = drop ? '' : t.value.trim();
    if (stay && (!text || text === was.trim())) return;
    busy = true;
    try {
      if (text !== was.trim()) { if (text) await dySave(make(text), t.dyBase); else if (cur) await dyDelete(cur, t.dyBase); }
    } catch (e) { out.textContent = e.message || String(e); busy = false; return; }
    busy = false;
    dyDraft(key, '');
    if (stay) { was = text; cur = dyAll().get(id).e; t.dyBase = dyBase(id); return; }
    over = true;
    const here = t.isConnected;
    again();
    if (here) setTimeout(dyIdle, 200); else dyRefresh();
    if (!text && old) dyGone(old); else if (old && text !== str(old).trim()) dyToast('已改好', () => dySave(old));
  };
  t.dyStay = () => finish({ stay: true });
  t.addEventListener('focus', () => el.classList.add('dy-edit'));
  // 晚一點點才收：先讓按到的那個按鈕收到點擊，版面再動。切到別的視窗時游標還在，不算離開
  t.addEventListener('blur', () => { if (document.activeElement !== t) setTimeout(() => { if (document.activeElement !== t) finish(); }, 150); });
  if (old || dyDraftOf(key)) el.classList.add('dy-edit');
  return { t, el };
}
// 存檔失敗要說出來，輸入的字留在原處
async function dyTry(out, btn, fn) {
  btn.disabled = true;
  try { await fn(); out.textContent = ''; return true; } catch (e) { out.textContent = e.message || String(e); return false; } finally { btn.disabled = false; }
}

/* ── 兩台同時改過：兩版都給看，由使用者選 ── */
// 複選的項目存的是選項 id 的清單
const dyPicked = (f, ids) => ids.map((i) => { const o = ((f && f.options) || []).find((x) => x.id === i); return o ? o.label : i; }).join('、');
const dyValText = (e) => (Array.isArray(e.value) ? dyPicked(dyField(e.field), e.value) : e.value);
function dyDescribe(e) {
  if (e.deleted) return '（刪除）';
  if (e.kind === 'expense') return `${dyDayText(e.day)}　${e.title || dyLabel('categories', e.cat)}　${dyMoney(e.amount)}　${dyLabel('categories', e.cat)}・${dyLabel('payments', e.pay)}`;
  if (e.value === true) return '有';
  if (e.value === false) return '沒有記';
  return e.kind === 'daily' ? dyValText(e) : e.text;
}
function dyConflict(x) {
  const all = [x.e, ...x.rivals], base = dyBase(x.e.id);
  const pick = async (e) => { const { at, seen, _r, v, ...rest } = e; try { await dySave(rest, base); } catch (err) { dyToast(err.message || String(err)); } dyRefresh(); };
  const when = (e) => { const t = e.at || e.created_at, d = dyDay(new Date(t)); return `${d === dyDay() ? '' : dyDayText(d) + ' '}${dyTime(t)} 改的`; };
  return h('div', { class: 'dy-conflict' }, h('p', null, '這一則在兩台裝置上改成不同的內容，請選要留的那一版。'),
    all.map((e) => h('div', { class: 'dy-ver' }, h('p', null, dyDescribe(e)),
      h('button', { type: 'button', class: 'btn', onclick: () => pick(e) }, '留這一版'), h('span', { class: 'muted' }, when(e)))));
}
// 別的日子或月份還有沒選的：在最上面列出來，不然不會翻到那裡
function dyElsewhere(here) {
  const links = new Map();
  for (const x of dyAll().values()) {
    const e = x.e;
    if (!x.rivals.length || here(e) || e.kind === 'view' || (e.kind === 'daily' && !dyField(e.field))) continue;
    if (e.kind === 'expense') links.set('#/money?m=' + e.day.slice(0, 7), `${Number(e.day.slice(5, 7))} 月的記帳`);
    else links.set('#/today?d=' + e.day, `${dyDayText(e.day)}的日記`);
  }
  return links.size ? h('p', { class: 'dy-else', role: 'status' }, h('span', null, '兩台裝置改得不一樣，還沒選要留哪一版：'), [...links].map(([u, t]) => h('a', { href: u }, t))) : '';
}

/* ── 共用：日期列與分段 ── */
function dyHead(day, base) {
  const today = dyDay();
  const go = (d) => { location.hash = `#/${base}${d === today ? '' : '?d=' + d}`; };
  const pick = h('input', { type: 'date', class: 'dy-pick', value: day, max: today, 'aria-label': '選日期' });
  pick.addEventListener('change', () => { if (pick.value && pick.value <= today) go(pick.value); });
  return h('div', { class: 'dy-head' },
    h('div', { class: 'dy-date' }, h('h1', null, dyDayText(day)), h('span', { class: 'muted' }, `星期${WEEK[dyDate(day).getDay()]}`), pick),
    h('div', { class: 'dy-step' },
      h('a', { class: 'icon-btn', href: '#/diary', 'aria-label': '以前的日記' }, svgIcon('clock')),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': '前一天', onclick: () => go(dyShift(day, -1)) }, svgIcon('back')),
      day === today ? null : h('button', { type: 'button', class: 'btn quiet', onclick: () => go(today) }, '今天'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': '後一天', disabled: day >= today, onclick: () => go(dyShift(day, 1)) }, svgIcon('chev'))));
}
const dySeg = (on) => h('nav', { class: 'dy-seg', 'aria-label': '記帳、查帳、小結' },
  [['money', '記帳'], ['ledger', '查帳'], ['month', '小結']].map(([k, t]) => h('a', { href: '#/' + k, class: 'filter', 'aria-current': k === on ? 'page' : null }, t)));
// 同一頁換月份、換條件：網址跟著改，返回和重開才會回到現在這個樣子（app.js 照 curHash 記位置）
function dyUrl(hash) { history.replaceState(history.state, '', hash); curHash = hash; }
const dyParam = (qs, k) => new URLSearchParams(qs || '').get(k) || '';
function dyDayOf(qs) { const d = dyParam(qs, 'd'); return DY_DAY.test(d) && dyDay(dyDate(d)) === d && d <= dyShift(dyDay(), 1) ? d : dyDay(); }

/* ════════ 日記 ════════ */
const dyField = (id) => dyConfig().daily.find((f) => f.id === id);
function dyJot(x) {
  const e = x.e;
  const li = h('li', { class: 'dy-jot' });
  const show = () => {
    if (x.rivals.length) { li.replaceChildren(dyConflict(x)); return; }
    const late = dyDay(new Date(e.created_at)) !== e.day;
    li.replaceChildren(h('button', { type: 'button', class: 'dy-open', onclick: () => edit().focus() },
      h('span', { class: 'dy-when' }, late ? '補寫' : dyTime(e.created_at)), h('span', { class: 'dy-text' }, e.text)));
  };
  const again = () => { const y = dyAll().get(e.id); if (!y || (y.e.deleted && !y.rivals.length)) li.remove(); else li.replaceWith(dyJot(y)); };
  const edit = () => {
    const { t, el } = dyInline('edit:' + e.id, { 'aria-label': '修改內容' }, e, e.id, (text) => Object.assign({}, e, { text }), again);
    li.replaceChildren(el);
    return t;
  };
  show();
  if (!x.rivals.length) dySlideDel(li, e);
  if (!x.rivals.length && dyDraftOf('edit:' + e.id)) edit();
  return li;
}
function dyReview(day) {
  const id = `review-${day}`;
  const x = dyAll().get(id);
  const cur = x && !x.e.deleted ? x.e : null;
  const q = (cur && cur.question) || dyConfig().review_question;
  const title = day === dyDay() ? '今晚的複盤' : `${dyDayText(day)}的複盤`;
  if (x && x.rivals.length) return [secTitle(title), dyConflict(x)];
  const box = h('div', { class: 'dy-review' });
  const write = () => {
    const { t, el } = dyInline('review:' + day, { 'aria-label': q }, cur, id, (text) => ({ id, kind: 'review', day, question: q, text }), () => box.replaceWith(dyReview(day)[1]));
    box.replaceChildren(h('p', { class: 'dy-q' }, q), el);
    return t;
  };
  const read = () => box.replaceChildren(h('p', { class: 'dy-q' }, q), h('button', { type: 'button', class: 'dy-open', onclick: () => write().focus() }, h('span', { class: 'dy-text' }, cur.text)));
  if (cur) dySlideDel(box, cur);
  if (cur && !dyDraftOf('review:' + day)) read(); else write();
  return [secTitle(title), box];
}
// 近 30 天（含這天）記了幾次。習慣看這個，不看連續幾天：漏一天不歸零
function dyTimes(f, day) {
  let n = 0;
  for (let i = 0; i < 30; i++) { const x = dyAll().get(`daily-${dyShift(day, -i)}-${f}`); if (x && !x.e.deleted && x.e.value && !(Array.isArray(x.e.value) && !x.e.value.length)) n++; }
  return n;
}
const dyTimesNote = (f, day) => { const n = dyTimes(f.id, day); return n ? h('span', { class: 'dy-times' }, `近 30 天 ${n} 次`) : null; };
// 這一段連續記到第幾天（只給 run：true 的項目：要看第幾天的，不是拿來鼓勵持續的）
function dyRun(f, day) {
  let n = 0;
  for (let d = day; n < 60; d = dyShift(d, -1)) { const x = dyAll().get(`daily-${d}-${f}`); if (!x || x.e.deleted || x.e.value !== true) break; n++; }
  return n;
}
function dyDailyRow(f, day) {
  const id = `daily-${day}-${f.id}`;
  const x = dyAll().get(id);
  const val = x && !x.e.deleted ? x.e.value : null;
  const row = h('div', { class: 'dy-row' });
  const name = h('span', { class: 'dy-name' }, f.label);
  if (x && x.rivals.length) { row.append(name, dyConflict(x)); return row; }
  if (f.type === 'check') {
    const n = f.run && val === true ? dyRun(f.id, day) : 0;
    const label = val === true ? (n ? `第 ${n} 天` : '有') : '記一下';
    const b = h('button', { type: 'button', class: 'filter', 'aria-pressed': String(val === true), 'aria-label': `${f.label}：${label}` }, val === true ? svgIcon('done') : null, label);
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await dySave({ id, kind: 'daily', day, field: f.id, value: val !== true }); } catch (e) { dyToast(e.message || String(e)); }
      dyRefresh();
    });
    row.append(name, b, f.run ? '' : dyTimesNote(f, day) || '');
    return row;
  }
  if (f.type === 'multi') {
    const had = Array.isArray(val) ? val : [];
    const say = had.length ? dyPicked(f, had) : val === true ? '有' : '選一下';
    const b = h('button', { type: 'button', class: 'dy-open' + (val ? '' : ' empty'), 'aria-label': `${f.label}：${say}` }, h('span', { class: 'dy-text' }, say));
    // 點開列出選項，點一下就存；「收起」只是收起來。有設 top 就先列前幾個（和已經選的），其餘按「更多」
    const open = () => {
      const on = new Set(had);
      const opts = (f.options || []).slice();
      for (const i of had) if (!opts.some((o) => o.id === i)) opts.push({ id: i, label: i });
      let base = dyBase(id), job = Promise.resolve();
      const box = h('div', { class: 'dy-chips', role: 'group', 'aria-label': f.label }, opts.map((o) => {
        const c = h('button', { type: 'button', class: 'filter', 'aria-pressed': String(on.has(o.id)) }, o.label);
        c.addEventListener('click', () => {
          if (on.has(o.id)) on.delete(o.id); else on.add(o.id);
          c.setAttribute('aria-pressed', String(on.has(o.id)));
          const value = opts.filter((x) => on.has(x.id)).map((x) => x.id);
          job = job.then(async () => {   // 連點好幾個時依序存
            const e = { id, kind: 'daily', day, field: f.id };
            await (value.length ? dySave({ ...e, value }, base) : dyDelete(e, base));
            base = dyBase(id);
          }).catch((e) => dyToast(e.message || String(e)));
        });
        return c;
      }));
      const rest = f.top > 0 ? [...box.children].filter((c, i) => i >= f.top && !on.has(opts[i].id)) : [];
      if (rest.length) {
        for (const c of rest) c.hidden = true;
        box.append(h('button', { type: 'button', class: 'btn quiet', 'aria-expanded': 'false', onclick: (ev) => { for (const c of rest) c.hidden = false; ev.currentTarget.remove(); rest[0].focus({ preventScroll: true }); } }, '更多'));
      }
      row.classList.add('dy-edit');
      row.replaceChildren(name, h('div', { class: 'dy-write' }, box, h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: async () => { await job; row.classList.remove('dy-edit'); dyRefresh(); } }, '收起'))));
    };
    b.addEventListener('click', open);
    row.append(name, b, dyTimesNote(f, day) || '');
    return row;
  }
  const key = `daily:${day}:${f.id}`;
  const write = () => {
    const { t, el } = dyInline(key, { 'aria-label': f.label, rows: '1' }, val ? x.e : null, id, (text) => ({ id, kind: 'daily', day, field: f.id, value: text }), () => row.replaceWith(dyDailyRow(f, day)));
    row.replaceChildren(name, el);
    return t;
  };
  const read = () => row.replaceChildren(name, h('button', { type: 'button', class: 'dy-open' + (val ? '' : ' empty'), 'aria-label': `${f.label}：${val || '寫一句'}`, onclick: () => write().focus() },
    h('span', { class: 'dy-text' }, val || '寫一句')));
  if (val) dySlideDel(row, x.e);
  if (dyDraftOf(key)) write(); else read();
  return row;
}
function dyDaily(day) {
  const rows = dyConfig().daily.map((f) => dyDailyRow(f, day));
  return [secTitle('每天的紀錄'), h('div', { class: 'dy-rows' }, rows)];
}
// 往年同一天寫的：App 裡的，加上資料包裡有手寫內容的日記。先收著，點開才列
async function dyYears(day) {
  const tail = day.slice(4), by = new Map();
  const put = (d, href, text) => { const y = d.slice(0, 4); if (d.slice(4) !== tail || y >= day.slice(0, 4)) return; if (!by.has(y)) by.set(y, { href, text: [] }); if (text) by.get(y).text.push(text); };
  for (const { e } of dyList((e) => e.kind === 'jot' || e.kind === 'review')) put(e.day, '#/today?d=' + e.day, e.text);
  const cat = await catalog().catch(() => null), lane = cat && cat.ui && cat.ui.journal_lane;
  if (lane) for (const d of cat.docs) if (d.l === lane && d.w && d.d) { const k = String(d.d).slice(0, 10); if (!by.has(k.slice(0, 4))) put(k, pageHref(d.p), ''); }
  return [...by].sort((a, b) => b[0] - a[0]);
}
function dyYearsBox(list) {
  return list.length ? h('details', { class: 'set-more dy-years' }, h('summary', null, `往年今天 ${list.length}`, svgIcon('down')),
    h('ul', { class: 'list' }, list.map(([y, x]) => h('li', null, h('a', { class: 'item', href: x.href }, h('span', { class: 't' }, `${y} 年`), x.text.slice(0, 2).map((t) => h('span', { class: 'snip' }, t))))))) : '';
}
async function viewToday(qs) {
  await dyLoad();
  const day = dyDayOf(qs);
  const root = h('div', { class: 'daily' });
  dySwipe(root, (n) => { const to = dyShift(day, n), today = dyDay(); return to > today ? null : () => { location.hash = '#/today' + (to === today ? '' : '?d=' + to); }; });
  const paint = async () => {
    const today = dyDay();
    const key = 'jot:' + day;
    const t = dyArea(key, { 'aria-label': '寫日記', placeholder: day === today ? '想到什麼就寫' : '補寫這一天' });
    const out = h('p', { class: 'status', role: 'status' });
    const save = h('button', { type: 'button', class: 'btn primary' }, '記下');
    save.addEventListener('click', async () => {
      const text = t.value.trim();
      if (!text) { t.focus(); return; }
      if (await dyTry(out, save, () => dySave({ id: dyNewId('jot'), kind: 'jot', day, text }))) { t.value = ''; dyDraft(key, ''); t.blur(); dyRefresh(); }
    });
    const jots = dyList((e) => e.kind === 'jot' && e.day === day).sort((a, b) => Date.parse(a.e.created_at) - Date.parse(b.e.created_at));
    const years = dyYearsBox(await dyYears(day).catch(() => []));
    // 凌晨 4 點前的複盤算前一天的
    const rday = day === today && new Date().getHours() < 4 ? dyShift(day, -1) : day;
    if (years) { const was = $('.dy-years', root); years.open = !!(was && was.open); }   // 重畫時開著的還是開著
    root.replaceChildren(dyHead(day, 'today'), dyElsewhere((e) => e.kind !== 'expense' && (e.day === day || (e.kind === 'review' && e.day === rday))), h('div', { class: 'dy-new' }, t, h('div', { class: 'row' }, save), out), dySyncLine(),
      ...(jots.length ? [h('ol', { class: 'dy-jots' }, jots.map(dyJot))] : []),
      ...dyReview(rday), ...dyDaily(day), years);
  };
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
}

/* ════════ 以前的日記 ════════ */
async function viewDiary() {
  await dyLoad();
  const root = h('div', { class: 'daily' });
  const keep = dyKeep('#/diary', { word: '', limit: 40 });
  const q = h('input', { type: 'search', placeholder: '找寫過的字', 'aria-label': '找寫過的字', autocomplete: 'off', enterkeyhint: 'search', value: keep.word });
  const list = h('div');
  const paint = async () => {
    const word = q.value.trim(), fq = findQuery(word);
    const days = new Map();
    for (const x of dyList((e) => e.kind === 'jot' || e.kind === 'review')) {
      const s = x.e.text || '';
      if (fq.any && !fq.hits(s.toLowerCase())) continue;
      if (!days.has(x.e.day)) days.set(x.e.day, []);
      days.get(x.e.day).push(x.e);
    }
    const keys = [...days.keys()].sort().reverse();
    const rows = keys.slice(0, keep.limit).map((d) => h('li', null, h('a', { class: 'item', href: `#/today?d=${d}` },
      h('span', { class: 't' }, `${dyDayText(d)}　星期${WEEK[dyDate(d).getDay()]}`),
      days.get(d).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).map((e) => h('span', { class: 'snip' }, e.text)))));
    list.replaceChildren(keys.length ? h('ul', { class: 'list' }, rows) : h('p', { class: 'muted' }, word ? '沒有找到。' : '還沒有寫過日記。'),
      keys.length > keep.limit ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => { keep.limit += 40; paint(); } }, '看更早的')) : '');
  };
  q.addEventListener('input', () => { keep.word = q.value; keep.limit = 40; paint(); });
  root.append(h('h1', null, '以前的日記'), h('div', { class: 'field' }, findBox(q)), list);
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
  dyBackTo(keep);
}

/* ════════ 記帳 ════════ */
// 設定裡的 also＝併進這一項的舊代碼；icon、color＝圖示與六色之一（沒設就只顯示名稱）
const dyOpt = (kind, id) => dyConfig()[kind].find((x) => x.id === id || (x.also || []).includes(id));
const dyLabel = (kind, id) => { const o = dyOpt(kind, id); return o ? o.label : id || ''; };
function dyIcon(o, named) {
  if (!o || !o.icon || !document.getElementById('i-' + o.icon)) return null;
  const s = h('span', named ? { class: 'dy-ico', role: 'img', 'aria-label': o.label } : { class: 'dy-ico', 'aria-hidden': 'true' }, svgIcon(o.icon));
  if (/^[a-z]+$/.test(o.color || '')) s.style.setProperty('color', `var(--ink-${o.color})`);
  return s;
}
function dyAmount(s) {
  const v = s.replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[,，\s]/g, '');
  return /^\d{1,9}(\.\d{1,2})?$/.test(v) && Number(v) > 0 ? Number(v) : null;
}
const dyCalmMotion = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
// 同樣名稱的上一筆用的是哪個分類：先看這裡記的，再看帳本（已經讀進來才看）
function dyGuess(title) {
  const w = title.trim().toLowerCase();
  if (!w) return '';
  const same = (e) => e.cat && (e.title || '').trim().toLowerCase() === w;
  const mine = dyList((e) => e.kind === 'expense' && same(e)).map((x) => x.e).sort((a, b) => dyT(b) - dyT(a))[0] || ((LEDGER && LEDGER.tx) || []).find(same);
  const o = mine && dyOpt('categories', mine.cat);
  return o ? o.id : '';
}
// 再記一筆：帶入以前那筆的金額、名稱、分類和付款，日期是今天；仍要自己按「記一筆」。
// 表單裡打到一半的會被換掉，可以復原
let dyFormOld = false;   // 帶入或復原之後，記帳頁的表單要換一份新的
function dyReuse(e) {
  const was = dyDraftOf('money'), put = (t) => { dyDraft('money', t); dyFormOld = true; };
  const id = (kind, x) => { const o = x && dyOpt(kind, x); return o ? o.id : ''; };
  put(JSON.stringify({ amount: e.amount > 0 ? String(e.amount) : '', title: e.title || '', cat: id('categories', e.cat), ...(id('payments', e.pay) ? { pay: id('payments', e.pay) } : {}), day: dyDay() }));
  if (location.hash === '#/money') { dyRefresh(); window.scrollTo({ top: 0, behavior: dyCalmMotion() }); } else location.hash = '#/money';
  if (was) dyToast('已帶入，換掉打到一半的', () => put(was.t));
}
// 快記按鈕：以前記過、名稱有這個字的，新的在前；這裡記的和帳本都看
const dyQuickRows = (w) => [...dyList((e) => e.kind === 'expense' && !e.deleted && (e.title || '').includes(w)).map((x) => x.e),
  ...((LEDGER && LEDGER.tx) || []).filter((r) => !r.later && (r.title || '').includes(w))].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
// 最近十次最常用哪一種付款（一樣多就照最近的）
function dyQuickPay(w) {
  const n = new Map();
  for (const r of dyQuickRows(w).slice(0, 10)) { const o = r.pay && dyOpt('payments', r.pay); if (o) n.set(o.id, (n.get(o.id) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || '';
}
// init＝同一頁重畫時沿用剛才選到一半的內容
function dyForm(cur, day, done, init) {
  const key = cur ? 'money:' + cur.id : 'money';
  let f = {};
  const d0 = dyDraftOf(key);
  const base = cur ? (d0 && d0.base) || dyBase(cur.id) : undefined;
  try { f = d0 ? JSON.parse(d0.t) : {}; } catch (e) { f = {}; }
  const v = Object.assign({ amount: '', title: '', cat: '', pay: DY.lastPay || '', day }, cur ? { amount: String(cur.amount), title: cur.title || '', cat: cur.cat || '', pay: cur.pay || '', day: cur.day } : {}, f, init);
  const keep = () => dyDraft(key, v.amount || v.title || v.cat || cur ? JSON.stringify(v) : '', base);
  const amt = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'dy-amt', placeholder: '0', 'aria-label': '金額', value: v.amount });
  const title = h('input', { type: 'text', autocomplete: 'off', enterkeyhint: 'done', placeholder: '買了什麼', 'aria-label': '買了什麼', value: v.title });
  const date = h('input', { type: 'date', max: dyDay(), value: v.day, 'aria-label': '日期' });
  // 少填的寫在那一列旁邊，補上就消失
  const need = {};
  const ask = (k) => (need[k] = h('span', { class: 'dy-need', role: 'alert' }));
  const fine = (k) => { need[k].textContent = ''; };
  const pick = {};
  const yest = h('button', { type: 'button', class: 'filter' }, '昨天');
  const isYest = () => yest.setAttribute('aria-pressed', String(v.day === dyShift(dyDay(), -1)));
  const onDay = () => { v.day = date.value; fine('day'); isYest(); paintQuick(); };
  isYest();
  amt.addEventListener('input', () => { v.amount = amt.value; fine('amount'); keep(); });
  if (cur) amt.addEventListener('focus', () => setTimeout(() => amt.select(), 0));   // 改金額：點一下就全選，直接打新的
  // 以前記過同樣的名稱：先帶入那時的分類，自己選過就不動
  if (!cur) title.addEventListener('focus', () => { ledger().catch(() => {}); });
  title.addEventListener('input', () => {
    v.title = title.value;
    if (!cur && (!v.cat || v.auto)) { const c = dyGuess(v.title); if (c !== v.cat) pick.cat(c); v.auto = !!c; }
    paintQuick(); keep();
  });
  date.addEventListener('change', () => { onDay(); keep(); });
  yest.addEventListener('click', () => { const y = dyShift(dyDay(), -1); date.value = date.value === y ? dyDay() : y; onDay(); keep(); });
  const chips = (kind, prop, name) => {
    const list = dyConfig()[kind].slice();
    const box = h('div', { class: list.some((o) => dyIcon(o)) ? 'dy-icons' : 'dy-chips', role: 'group', 'aria-label': name });
    if (v[prop] && dyOpt(kind, v[prop])) v[prop] = dyOpt(kind, v[prop]).id;
    if (v[prop] && !list.some((o) => o.id === v[prop])) list.push({ id: v[prop], label: v[prop] });
    for (const o of list) {
      const b = h('button', { type: 'button', class: 'filter', 'aria-pressed': String(v[prop] === o.id) }, dyIcon(o), h('span', null, o.label));
      b.addEventListener('click', () => { const a = document.activeElement; if (a === amt || a === title) a.blur(); if (prop === 'cat') v.auto = false; else v.paid = true; pick[prop](o.id); keep(); });
      box.append(b);
    }
    pick[prop] = (id) => { v[prop] = id; if (id) fine(prop); list.forEach((o, i) => box.children[i].setAttribute('aria-pressed', String(o.id === id))); };
    return h('div', { class: 'dy-pickrow' }, h('span', { class: 'dy-name' }, name, ask(prop)), box);
  };
  const quick = cur ? [] : dyConfig().quick.filter((q) => q && q.title);
  const meals = quick.length ? h('div', { class: 'dy-meals', role: 'group', 'aria-label': '快記' }) : null;
  const quickOn = () => quick.find((q) => v.title === q.title || v.title.startsWith(q.title + ' '));
  const paintQuick = () => { if (meals) quick.forEach((q, i) => {
    const b = meals.children[i], done = dyQuickRows(q.title).some((e) => e.day === v.day);
    b.setAttribute('aria-pressed', String(quickOn() === q));
    b.classList.toggle('done', done);
    b.replaceChildren(...(done ? [svgIcon('done')] : []), q.title, ...(done ? [h('span', { class: 'vh' }, '（已記）')] : []));
  }); };
  for (const q of quick) meals.append(h('button', { type: 'button', class: 'filter', onclick: () => {
    const on = quickOn(), rest = on ? v.title.slice(on.title.length).trim() : v.title.trim();   // 打過的品項留著
    v.title = title.value = on === q ? rest : q.title + ' ' + rest;
    if (on !== q) {
      if (dyOpt('categories', q.cat)) { v.auto = false; pick.cat(dyOpt('categories', q.cat).id); }
      const p = v.paid ? '' : dyQuickPay(q.title);   // 付款自己選過就不動
      if (p) pick.pay(p);
      amt.focus();
    }
    paintQuick(); keep();
  } }));
  if (meals) { paintQuick(); ledger().then(paintQuick, () => {}); }
  const out = h('p', { class: 'status', role: 'status' });
  const save = h('button', { type: 'submit', class: 'btn primary' }, cur ? '儲存' : '記一筆');
  const form = h('form', { class: 'dy-form' + (cur ? ' dy-edit' : ''), novalidate: true }, meals,
    h('div', { class: 'dy-amtrow' }, h('span', null, 'NT$'), ask('amount'), amt), h('div', { class: 'field' }, title),
    chips('categories', 'cat', '分類'), chips('payments', 'pay', '付款'),
    h('div', { class: 'dy-pickrow' }, h('span', { class: 'dy-name' }, '日期', ask('day')), date, yest), h('div', { class: 'row' }, save), out);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const n = dyAmount(amt.value);
    const bad = { amount: n != null ? '' : amt.value.trim() ? '金額不對' : '還沒填', cat: v.cat ? '' : '還沒選', pay: v.pay ? '' : '還沒選', day: DY_DAY.test(date.value) && date.value <= dyDay() ? '' : '日期不對' };
    for (const k of Object.keys(bad)) need[k].textContent = bad[k];
    const k = Object.keys(bad).find((x) => bad[x]);
    if (k) { if (k === 'amount') amt.focus(); else need[k].closest('.dy-pickrow').scrollIntoView({ block: 'center', behavior: dyCalmMotion() }); return; }
    const rec = Object.assign({}, cur || { id: dyNewId('expense'), kind: 'expense', currency: 'TWD' }, { day: date.value, amount: n, cat: v.cat, pay: v.pay, title: title.value.trim() });
    if (!await dyTry(out, save, async () => { if (!cur) DY.lastPay = v.pay; await dySave(rec, base); })) return;
    dyDraft(key, '');
    if (document.activeElement) document.activeElement.blur();
    done(rec);
  });
  const row = $('.row', form);
  if (cur) {
    row.append(h('button', { type: 'button', class: 'btn', onclick: () => { dyDraft(key, ''); done(null); } }, '取消'));
    const del = h('button', { type: 'button', class: 'icon-btn dy-del', 'aria-label': '刪除' }, svgIcon('trash'));
    del.addEventListener('click', async () => { if (await dyTry(out, del, () => dyDelete(cur, base))) { dyDraft(key, ''); done(null); dyGone(cur); } });
    row.append(h('button', { type: 'button', class: 'icon-btn dy-again', 'aria-label': '再記一筆', onclick: () => { dyDraft(key, ''); dyReuse(cur); } }, svgIcon('again')), del);
  }
  form.dyV = v;
  return form;
}
async function viewMoney(qs) {
  await dyLoad();
  const root = h('div', { class: 'daily' });
  const ask = dyParam(qs, 'm');
  let month = /^\d{4}-(0[1-9]|1[0-2])$/.test(ask) && ask <= dyDay().slice(0, 7) ? ask : dyDay().slice(0, 7);
  const mv = (n) => { const [y, m] = month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${dyPad(d.getMonth() + 1)}`; };
  const thisMonth = dyDay().slice(0, 7);
  // 換月不重開整頁：停在原來的位置，只換下面的清單
  const box = h('div', { class: 'dy-mbox' });
  const step = (n) => (n > 0 && month >= thisMonth ? null : () => {
    month = mv(n);
    dyUrl('#/money' + (month === thisMonth ? '' : '?m=' + month));
    box.classList.add('turned');
    dyRefresh();
  });
  dySwipe(box, step);
  // 輸入區不跟著重畫：同步完成時，剛選的付款方式和日期才不會跳回預設；選項改了才換一份新的
  let form = null, opts = '';
  const paint = async () => {
    const o = JSON.stringify([dyConfig().categories, dyConfig().payments]);
    if (!form || dyFormOld || o !== opts) form = dyForm(null, dyDay(), (rec) => { form = null; dyRefresh(); if (rec) dyToast('已記下', () => dyDelete(rec)); }, form && !dyFormOld && form.dyV);
    opts = o; dyFormOld = false;
    const rows = dyList((e) => e.kind === 'expense' && e.day.startsWith(month)).sort((a, b) => (a.e.day < b.e.day ? 1 : a.e.day > b.e.day ? -1 : Date.parse(b.e.created_at) - Date.parse(a.e.created_at)));
    const live = rows.filter((x) => !x.e.deleted);
    const total = live.reduce((s, x) => s + x.e.amount, 0);
    const list = h('ul', { class: 'dy-ledger' });
    let last = '';
    for (const x of rows) {
      const e = x.e;
      if (e.day !== last) { last = e.day; list.append(h('li', { class: 'dy-dayline' }, `${dyDayText(e.day)}　星期${WEEK[dyDate(e.day).getDay()]}`)); }
      if (x.rivals.length) { list.append(h('li', null, dyConflict(x))); continue; }
      const li = h('li');
      dySlideDel(li, e);
      const edit = () => { li.replaceChildren(dyForm(e, e.day, (rec) => { li.replaceChildren(); dyRefresh(); if (rec) dyToast('已改好', () => dySave(e)); })); };   // 換掉「已記下」的復原，不然按下去會刪掉整筆
      li.append(h('button', { type: 'button', class: 'dy-open dy-exp', onclick: () => { const t = $('.dy-toast'); if (t) t.dyEnd(); edit(); li.scrollIntoView({ block: 'nearest', behavior: dyCalmMotion() }); } },
        dyIcon(dyOpt('categories', e.cat), true), h('span', { class: 'dy-what' }, h('span', { class: 't' }, e.title || dyLabel('categories', e.cat)), h('span', { class: 'm' }, (e.title && !dyIcon(dyOpt('categories', e.cat)) ? dyLabel('categories', e.cat) + '・' : '') + dyLabel('payments', e.pay))),
        h('span', { class: 'dy-num' }, dyMoney(e.amount))));
      if (dyDraftOf('money:' + e.id)) edit();
      list.append(li);
    }
    const by = new Map();
    for (const x of live) by.set(x.e.cat, (by.get(x.e.cat) || 0) + x.e.amount);
    const cats = [...by].sort((a, b) => b[1] - a[1]);
    root.replaceChildren(dySeg('money'), h('h1', { class: 'vh' }, '記一筆'), dyElsewhere((e) => e.kind === 'expense' && e.day.startsWith(month)), form, dySyncLine(), box);
    box.replaceChildren(h('div', { class: 'dy-month' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '前一個月', onclick: () => step(-1)() }, svgIcon('back')),
        h('h2', null, `${month.slice(0, 4) === thisMonth.slice(0, 4) ? '' : month.slice(0, 4) + ' 年 '}${Number(month.slice(5))} 月`),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '後一個月', disabled: month >= thisMonth, onclick: () => step(1)() }, svgIcon('chev')),
        live.length ? h('span', { class: 'dy-total' }, `NT$ ${dyMoney(total)}`) : null),
      cats.length > 1 ? h('dl', { class: 'dy-cats' }, cats.map(([c, n]) => h('div', null, h('dt', null, dyIcon(dyOpt('categories', c)), dyLabel('categories', c)), h('dd', null, dyMoney(n))))) : '',
      rows.length ? list : h('p', { class: 'muted' }, '這個月還沒有記帳。'));
  };
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
}

/* ════════ 同步頁的設定區 ════════ */
async function dailySection() {
  await dyLoad();
  const c = await dyConn();
  const out = h('p', { class: 'status', role: 'status' });
  const line = h('p', { class: 'muted set-line' });
  const paint = () => {
    const n = dyPending();
    line.textContent = !c.repo ? `還沒設定。日記和記帳現在只存在${HERE}。` : `${DY.at ? `上次同步 ${new Date(DY.at).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })}` : '還沒同步過'}${n ? `・${n} 則還沒送出` : ''}`;
  };
  paint();
  const report = (r) => {
    paint();
    out.textContent = !r ? '' : r.off ? '請先填 repo 和 token。' : r.ok ? `同步完成。${r.bad.length ? `有 ${r.bad.length} 個檔案讀不懂，已略過：${r.bad.slice(0, 3).join('、')}` : ''}` : r.msg;
  };
  const repo = h('input', { id: 'dy-repo', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'owner/repo', value: c.repo });
  const token = h('input', { id: 'dy-token', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: c.token ? '（已存，留空表示不變）' : 'github_pat_…' });
  const run = h('button', { type: 'button', class: 'btn' }, svgIcon('sync'), '同步日記和記帳');
  run.addEventListener('click', async () => { run.disabled = true; out.textContent = '同步中…'; report(await dySync()); run.disabled = false; });
  const save = h('button', { type: 'button', class: 'btn' }, '儲存並測試');
  save.addEventListener('click', async () => {
    const r = repo.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/, '');
    const tk = token.value.trim() || c.token;
    if (!/^[\w.-]+\/[\w.-]+$/.test(r) || !tk) { out.textContent = '請填 repo（擁有者/名稱）與 token。'; return; }
    // 資料包的 repo 每次更新都整個重寫，放進去的日記會不見
    if (r.toLowerCase() === ((await getConfig()).repo || '').toLowerCase()) { out.textContent = '這是唯讀資料包的 repo，更新時會整個重寫。日記要用另一個私有 repo。'; return; }
    save.disabled = true; out.textContent = '測試中…';
    try {
      await new DailyRepo(r, tk).check();
      // 換了 repo：這台寫過的全部重送一次，別的 repo 讀來的清掉
      if (c.repo && c.repo !== r) {
        DY.remote = {}; DY.ownSha = {}; DY.config = null; DY.configSha = null;
        for (const [m, items] of Object.entries(DY.own)) { for (const e of Object.values(items)) e._r = ++DY.rev; DY.dirty[m] = DY.rev; }
        dyMerged = null;
        await dyPersist();
      }
      await dySetConn(r, tk);
      c.repo = r; c.token = tk; token.value = '';
      report(await dySync());
    } catch (e) { out.textContent = e.status === 401 ? 'token 無效或已過期。' : e.status === 404 ? '找不到 repo：名稱錯誤，或 token 沒授權。' : e.message || String(e); } finally { save.disabled = false; }
  });
  const set = h('details', { class: 'set-more', open: !(c.repo && c.token) }, h('summary', null, '設定：日記的 repo 與 token'),
    h('div', { class: 'field' }, h('label', { for: 'dy-repo' }, '日記的私有 repo（擁有者/名稱）'), repo),
    h('div', { class: 'field' }, h('label', { for: 'dy-token' }, '可寫入的 token（只授權這一個 repo）'), token), h('div', { class: 'row' }, save),
    h('p', { class: 'muted' }, `token 加密存在${HERE}。`));
  return [h('div', { id: 'daily-set' }, secTitle('日記與記帳')), h('div', { class: 'card' }, line, c.repo ? h('div', { class: 'row' }, run) : null, out, set)];
}
// 刪除這台的資料前：還沒送出的會不見，先講清楚（上鎖時也讀得到則數）
async function dyWipeWarning() {
  const n = (await kvGet('daily-pending')) || 0;
  return n ? `\n\n注意：有 ${n} 則日記或記帳還沒送出，刪除後就找不回來。` : '';
}
