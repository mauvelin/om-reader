// OM Reader——「紀錄」：一張月曆看每天記了什麼；點一天列出那天的事，點上面的項目換成那一種的看法。
// 項目照 config.json 的 daily；月曆上的記號由型態決定：連續幾天的＝線、勾選＝圓點、多選＝方點、文字＝短橫。
'use strict';

const rcNew = () => ({ m: '', f: 'all', d: '', word: '', list: false, limit: 40, runs: 12 });
const rcDocs = new Map();   // 知識庫裡的舊日記：路徑 → 自己寫的段落；上鎖就清掉
LOCK_HOOKS.push(() => rcDocs.clear());
const rcMark = (f) => (f.id === 'diary' ? 'line' : f.run ? 'run' : f.type === 'check' ? 'dot' : f.type === 'multi' ? 'box' : 'line');
const RC_INK = { run: 'madder', dot: 'apricot', box: 'persimmon' };   // 和記帳的分類同色；app.css 的 .rc .mk 也要一起改
const rcSign = (kind) => h('i', { class: 'mk ' + kind });
const rcMonthText = (m) => `${m.slice(0, 4) === dyDay().slice(0, 4) ? '' : m.slice(0, 4) + ' 年 '}${Number(m.slice(5))} 月`;
const rcGap = (a, b) => Math.round((dyDate(b) - dyDate(a)) / 86400000);
function rcOpen(day) { dyKept.set('#/diary', Object.assign({ y: 0 }, rcNew(), { m: day.slice(0, 7), d: day })); }   // 從某一天進來

// 天 → { 項目 id → 那一則；diary → 日記與複盤；doc → 知識庫裡的舊日記 }
async function rcIndex() {
  const by = new Map(), at = (d) => { if (!by.has(d)) by.set(d, {}); return by.get(d); };
  for (const { e } of dyList((e) => !e.deleted && (e.kind === 'daily' || e.kind === 'jot' || e.kind === 'review'))) {
    if (e.kind === 'daily') { if (e.value && e.value.length !== 0) at(e.day)[e.field] = e; } else { const x = at(e.day); (x.diary = x.diary || []).push(e); }
  }
  for (const x of by.values()) if (x.diary) x.diary.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const cat = await catalog().catch(() => null), lane = cat && cat.ui && cat.ui.journal_lane;
  if (lane) for (const d of cat.docs) if (d.l === lane && d.w && d.d) at(String(d.d).slice(0, 10)).doc = d;
  return by;
}
// 舊日記只取自己寫的段落（名稱由資料包的 ui.journal_parts 指定）；每天的紀錄另外有，不重複
async function rcDocText(d) {
  if (!rcDocs.has(d.p)) {
    const key = KEY, parts = (CAT.ui && CAT.ui.journal_parts) || [], md = (await docText(d).catch(() => null)) || '';
    const text = md.split(/^## /m).slice(1).map((s) => { const i = s.indexOf('\n'); return parts.includes(s.slice(0, i).trim()) ? s.slice(i).trim() : ''; }).filter(Boolean).join('\n\n')
      .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|^#+ |^> ?/gm, '');
    if (!KEY || KEY !== key) return '';
    rcDocs.set(d.p, text);
  }
  return rcDocs.get(d.p);
}
// 連續記的項目：中間漏記一兩天仍算同一次
function rcRuns(days) {
  const out = [];
  for (const d of days.slice().sort()) {
    const x = out[out.length - 1];
    if (x && rcGap(x.to, d) <= 3) x.to = d; else out.push({ from: d, to: d, gap: x ? rcGap(x.from, d) : 0 });
  }
  return out;
}

async function viewDiary() {
  await dyLoad();
  await lrec().catch(() => null);
  const book = await ledger().catch(() => null);
  const keep = Object.assign(rcNew(), dyKeep('#/diary', rcNew()));
  dyKept.set('#/diary', keep);
  const root = h('div', { class: 'daily rc' });
  const fields = () => [{ id: 'all', label: '全部' }, ...dyConfig().daily, { id: 'diary', label: '日記' }];
  const thisMonth = () => dyDay().slice(0, 7);
  if (!keep.m) keep.m = thisMonth();
  if (!keep.d && keep.f === 'all' && keep.m === thisMonth()) keep.d = dyDay();
  const step = (n) => { const m = lgMonthShift(keep.m, n); return m > thisMonth() ? null : () => toMonth(m); };
  const toMonth = (m) => { keep.m = m; keep.d = m === thisMonth() && keep.f === 'all' ? dyDay() : ''; paint(); };
  const q = h('input', { type: 'search', placeholder: '找寫過的字', 'aria-label': '找寫過的字', autocomplete: 'off', enterkeyhint: 'search', value: keep.word });
  q.addEventListener('input', () => { keep.word = q.value; keep.limit = 40; paint(true); });
  const body = h('div'), find = h('div', { class: 'field' }, findBox(q)), head = h('div', { class: 'dy-head' }), kinds = h('div', { class: 'rc-k', role: 'group', 'aria-label': '看哪一種紀錄' });
  const icon = (name, label, on, off) => h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, disabled: !!off, onclick: on }, svgIcon(name));
  const say = (f, e, day) => (f.run ? `第 ${dyRun(f.id, day)} 天` : e.value === true ? '有' : dyValText(e));
  const row = (k, text, m, href, go) => h('li', null, h('span', { class: 'k' }, k), href ? h('a', { class: 'x', href, onclick: go || null }, text) : h('span', { class: 'x' }, text), m ? h('span', { class: 'm' }, m) : '');

  // 那一天的事：記的、寫的，加上練習、花費、課程
  const dayBox = async (day, x) => {
    const li = dyConfig().daily.filter((f) => x[f.id]).map((f) => row(f.label, say(f, x[f.id], day)));
    for (const e of x.diary || []) li.push(row(e.kind === 'review' ? '複盤' : '日記', e.text, e.kind === 'review' ? '' : dyTime(e.created_at)));
    const old = x.doc ? await rcDocText(x.doc) : '';
    if (old) li.push(row('日記', old, '', pageHref(x.doc.p)));
    const did = Object.entries((LREC && LREC.practice_log) || {}).filter(([k, v]) => !v.deleted && k.split('|')[1] === day).map((v) => v[1]), min = Math.round(did.reduce((s, v) => s + (v.minutes || 0), 0));
    if (did.length) li.push(row('練習', `${did.length} 支`, min ? `${min} 分` : ''));
    const paid = lgSpend(book).rows.filter((r) => r.day === day);
    if (paid.length) li.push(row('花費', `${paid.length} 筆`, lgNum(lgRound(paid.reduce((s, r) => s + r.amount, 0))), paid.some((r) => r.book) ? '#/ledger' : '#/money' + (day.slice(0, 7) === thisMonth() ? '' : '?m=' + day.slice(0, 7)),
      () => { if (paid.some((r) => r.book)) { lgF = Object.assign(lgNew(), { from: day, to: day, once: 'new' }); dyKept.delete('#/ledger'); } }));
    const seen = Object.values((LREC && LREC.progress) || {}).filter((p) => p.completed && p.at && dyDay(new Date(p.at)) === day).length;
    if (seen) li.push(row('課程', `看完 ${seen} 講`));
    return h('section', { class: 'rc-d' }, h('h2', null, `${dyDayText(day)}　星期${WEEK[dyDate(day).getDay()]}`, h('a', { href: '#/today?d=' + day }, '打開這一天')),
      li.length ? h('ul', { class: 'rc-l' }, li) : h('p', { class: 'muted' }, '這一天沒有記。'));
  };
  const calendar = (by, f) => {
    const today = dyDay(), first = dyDate(keep.m + '-01'), n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(), all = f.id === 'all';
    const has = (x, k) => (k.id === 'diary' ? !!(x.diary || (x.doc && (!rcDocs.has(x.doc.p) || rcDocs.get(x.doc.p)))) : !!x[k.id]);
    const cells = Array.from({ length: (first.getDay() + 6) % 7 }, () => h('span'));
    for (let i = 1; i <= n; i++) {
      const day = `${keep.m}-${dyPad(i)}`, x = by.get(day) || {}, got = (all ? fields().slice(1) : [f]).filter((k) => has(x, k)), signs = [...new Set(got.map(rcMark))];
      const b = h('button', { type: 'button', class: [signs.includes('run') ? 'run' : '', day === keep.d ? 'on' : '', day === today ? 'now' : ''].filter(Boolean).join(' '), disabled: day > today,
        'aria-pressed': String(day === keep.d), 'aria-label': `${Number(keep.m.slice(5))} 月 ${i} 日${got.length ? '：' + got.map((k) => k.label).join('、') : ''}`,
        onclick: () => { keep.d = keep.d === day && !all ? '' : day; paint(); } }, String(i), h('span', { class: 'ms', 'aria-hidden': 'true' }, signs.filter((s) => s !== 'run').map(rcSign)));
      cells.push(b);
    }
    const box = h('div', { class: 'rc-cal' }, h('div', { class: 'rc-w', 'aria-hidden': 'true' }, [1, 2, 3, 4, 5, 6, 0].map((d) => h('span', null, WEEK[d]))), h('div', { class: 'rc-g' }, cells));
    dySwipe(box, step);
    return box;
  };
  const runs = (days) => {
    const list = rcRuns(days).filter((x) => x.from.slice(0, 7) <= keep.m).reverse(), gaps = list.map((x) => x.gap).filter(Boolean).slice(0, 6), half = gaps.slice().sort((a, b) => a - b), k = half.length >> 1;
    const usual = half.length % 2 ? half[k] : Math.round((half[k - 1] + half[k]) / 2), short = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
    return h('section', { class: 'rc-d' }, h('h2', null, '每次間隔', gaps.length > 2 ? h('span', { class: 'm' }, `通常約 ${usual} 天（近 ${gaps.length} 次）`) : ''),
      list.length ? h('ul', { class: 'rc-l rc-runs' }, list.slice(0, keep.runs).map((x, i) => h('li', null, h('span', null, `${x.from.slice(0, 4) === (i ? list[i - 1].from : dyDay()).slice(0, 4) ? '' : x.from.slice(0, 4) + '/'}${short(x.from)}${x.to === x.from ? '' : '–' + short(x.to)}`), h('span', null, `${rcGap(x.from, x.to) + 1} 天`), h('span', { class: 'n' }, x.gap ? `隔 ${x.gap} 天` : '')))) : h('p', { class: 'muted' }, '還沒有記過。'),
      list.length > keep.runs ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => { keep.runs += 24; paint(); } }, '看更早的')) : '');
  };
  const trend = (days, ink) => {
    const sum = new Map();
    for (const d of days) sum.set(d.slice(0, 7), (sum.get(d.slice(0, 7)) || 0) + 1);
    const from = [...sum.keys()].sort()[0] || keep.m, months = [];
    for (let m = thisMonth(); (m >= from || m >= keep.m || months.length < 6) && months.length < 240; m = lgMonthShift(m, -1)) months.unshift(m);
    // 比例尺看前後一年：很久以前特別多的那幾個月，不會把現在壓成一條線；超過的畫滿並標斷開
    const top = Math.max(1, ...months.filter((m) => m >= lgMonthShift(keep.m, -12) && m <= lgMonthShift(keep.m, 12)).map((m) => sum.get(m) || 0));
    const ul = h('ul', null, months.map((m) => {
      const n = sum.get(m) || 0, i = h('i', { 'data-n': n || null, class: n > top ? 'over' : null }), x = Number(m.slice(5));
      i.style.setProperty('height', Math.min(1, n / top) * 80 + '%');
      if (m === keep.m) i.style.setProperty('background', `var(--dye-${ink})`);
      return h('li', null, h('button', { type: 'button', 'aria-current': m === keep.m ? 'true' : null, 'aria-label': `${m.slice(0, 4)} 年 ${x} 月，${n} 天`, onclick: () => toMonth(m) },
        h('span', { class: 'ms-col', 'aria-hidden': 'true' }, i), h('span', { class: 'm', 'aria-hidden': 'true' }, x === 1 ? [m.slice(0, 4), h('br'), '1 月'] : `${x} 月`)));
    }));
    requestAnimationFrame(() => { const b = $('[aria-current]', ul).parentNode; ul.scrollLeft = b.offsetLeft - ul.offsetLeft - (ul.clientWidth - b.offsetWidth) * 0.7; });
    return h('section', { class: 'rc-d' }, h('h2', null, '每月幾天'), h('div', { class: 'ms-trend rc-trend' }, ul));
  };
  const kindsOf = (f, list) => {
    const sum = new Map();
    for (const e of list) for (const v of Array.isArray(e.value) ? e.value : []) sum.set(v, (sum.get(v) || 0) + 1);
    const rows = [...sum].sort((a, b) => b[1] - a[1]);
    return rows.length ? h('section', { class: 'rc-d' }, h('h2', null, '這個月做了什麼'), h('ul', { class: 'rc-l rc-kinds' }, rows.map(([v, n]) => {
      const b = h('i', { class: 'b' });
      b.style.setProperty('width', n / rows[0][1] * 100 + '%');
      return h('li', null, h('span', null, dyPicked(f, [v])), b, h('span', { class: 'n' }, `${n} 次`));
    }))) : '';
  };
  const words = async (f, x) => {   // 那一天這一種寫的字
    if (f.id !== 'diary') return x[f.id] && !Array.isArray(x[f.id].value) && x[f.id].value !== true ? [[x[f.id].value]] : [];
    const old = x.doc ? await rcDocText(x.doc) : '';
    return [...(x.diary || []).map((e) => [e.text]), ...(old ? [[old, pageHref(x.doc.p)]] : [])];
  };
  const monthWords = async (by, f) => {
    const li = [];
    for (const d of [...by.keys()].filter((d) => d.startsWith(keep.m)).sort().reverse()) for (const [t, href] of await words(f, by.get(d))) li.push(row(`${Number(d.slice(8))} 日`, t, '', href || '#/today?d=' + d));
    return h('section', { class: 'rc-d rc-text' }, h('h2', null, '這個月寫的', h('a', { href: '#/diary', onclick: (e) => { e.preventDefault(); keep.list = true; paint(); window.scrollTo(0, 0); } }, '全部')),
      li.length ? h('ul', { class: 'rc-l' }, li) : h('p', { class: 'muted' }, '這個月沒有記。'));
  };
  // 全部列出來，或找寫過的字：不分月份
  const listAll = async (by, f) => {
    const word = keep.word.trim(), fq = findQuery(word), some = f.id === 'all' ? fields().slice(1) : [f], li = [];
    let more = false;
    for (const d of [...by.keys()].sort().reverse()) {
      const x = by.get(d), got = [];
      for (const k of some) {
        if (k.id !== 'diary') { if (x[k.id]) got.push([k.label, x[k.id].value === true ? '' : dyValText(x[k.id])]); } else for (const e of x.diary || []) got.push(['日記', e.text]);
      }
      const hit = fq.any ? got.filter(([k, t]) => fq.hits(`${k} ${t}`.toLowerCase())) : got, old = !fq.any && x.doc && some.some((k) => k.id === 'diary');
      if (!hit.length && !old) continue;
      if (li.length >= keep.limit) { more = true; break; }
      const t = old ? await rcDocText(x.doc) : '';
      if (t) hit.push(['日記', t]);
      if (hit.length) li.push(h('li', null, h('a', { class: 'item', href: '#/today?d=' + d }, h('span', { class: 't' }, `${dyDayText(d)}　星期${WEEK[dyDate(d).getDay()]}`), hit.map(([k, s]) => h('span', { class: 'snip' }, some.length > 1 || !s ? h('span', { class: 'rc-tag' }, k) : '', s)))));
    }
    return [li.length ? h('ul', { class: 'list' }, li) : h('p', { class: 'muted' }, word ? '沒有找到。' : '還沒有記過。'),
      h('div', { class: 'row' }, more ? h('button', { type: 'button', class: 'btn', onclick: () => { keep.limit += 40; paint(true); } }, '看更早的') : '',
        word && CAT && CAT.ui && CAT.ui.journal_lane ? h('a', { class: 'btn', href: '#/s/' + enc(word) }, '也找以前的日記', svgIcon('chev')) : '')];
  };

  let turn = 0;
  const paint = async (typing) => {
    const my = ++turn, by = await rcIndex(), all = fields(), f = all.find((x) => x.id === keep.f) || all[0];
    let parts;
    if (keep.list) parts = await listAll(by, f);
    else {
      const days = [...by.keys()].filter((d) => by.get(d)[f.id]), mark = rcMark(f), low = [];
      if (f.id === 'all') { if (!keep.d) low.push(h('p', { class: 'muted rc-hint' }, '點一天，看那天記了什麼。')); } else if (mark === 'run') low.push(runs(days));
      else if (mark === 'line') low.push(await monthWords(by, f));
      else low.push(trend(days, RC_INK[mark]), mark === 'box' ? kindsOf(f, days.filter((d) => d.startsWith(keep.m)).map((d) => by.get(d)[f.id])) : '');
      if (keep.d) low.unshift(await dayBox(keep.d, by.get(keep.d) || {}));
      parts = [calendar(by, f), ...low];
    }
    if (my !== turn) return;   // 等舊日記的時候又換了別的
    if (!typing) {
      const pick = h('input', { type: 'month', class: 'dy-pick', value: keep.m, max: thisMonth(), 'aria-label': '選月份' });
      dyReset(pick, thisMonth);
      pick.addEventListener('change', () => { if (/^\d{4}-\d{2}$/.test(pick.value) && pick.value <= thisMonth()) toMonth(pick.value); });
      head.replaceChildren(...(keep.list ? [h('h1', null, '全部紀錄'), h('div', { class: 'dy-step' }, icon('close', '回到月曆', () => { keep.list = false; keep.word = q.value = ''; keep.limit = 40; paint(); }))]
        : [h('div', { class: 'dy-date' }, h('h1', null, rcMonthText(keep.m)), pick), h('div', { class: 'dy-step' }, icon('search', '找紀錄', async () => { keep.list = true; await paint(); q.focus(); }),
          icon('back', '上個月', () => step(-1)()), icon('chev', '下個月', () => step(1)(), keep.m >= thisMonth()))]));
      kinds.style.setProperty('--n', all.length > 7 ? 5 : all.length);
      kinds.replaceChildren(...all.map((x) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(x.id === f.id), onclick: () => { if (keep.f === x.id) return; keep.f = x.id; keep.limit = 40; keep.d = x.id === 'all' && keep.m === thisMonth() ? dyDay() : ''; paint(); } },
        h('span', { class: 'mb', 'aria-hidden': 'true' }, x.id === 'all' ? '' : rcSign(rcMark(x))), x.label)));
      find.hidden = !keep.list;
    }
    body.replaceChildren(...parts);
  };
  root.append(head, kinds, find, body);
  dyPaint = { root, fn: paint };
  await paint();
  setView(root);
  dyBackTo(keep);
}
