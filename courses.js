// OM Reader——課程層（P2a）：課程清單、課程頁（講次｜整門課摘要｜講義｜筆記）、講次頁（播放、逐字稿、AI 摘要、講義、筆記）、
// 學習進度與首頁的「繼續上課」。對照學習 App（learn）的功能逐項移植。
// 資料：課程結構直接讀資料包裡的 vault/self/resources/_courses.json（/sync 產生的課程索引）；
// 逐字稿、摘要、講義、筆記的渲染用 learn 交過來的 vendor/learn-text.js（learn 的正本副本，App 這邊不改它）。
// 進度先記在這支手機（加密），格式照 OM App ↔ learn 資料契約的 progress／recent（P4 寫進雲端硬碟的紀錄檔時直接沿用）。
'use strict';

const COURSE_INDEX = 'vault/self/resources/_courses.json';
let COURSES = null;   // { list, byId, lessonById }
let LREC = null;      // { progress: { media.key: {t_s, duration_s, completed, at} }, recent: { lesson_id: {course_id, at} } }
let LEXPORT = null;    // learn-export.json（learn → App）：練習目錄與清單
// 資料包的 learn.json.gz（雲端建置時算好）：首頁分組、概念引用。2026-11-26 起優先用它，
// 不必等電腦上的 learn 匯出；資料包裡沒有時才退回 learn 匯出檔裡的同名兩塊。undefined＝還沒讀
let LMETA;
let LMERGED = null;   // { ex, meta, data }：合併結果的快取
let lexportChecked = false;
let LEXPORT_LOADING = false;   // 背景下載中（概念頁的提醒用）
LOCK_HOOKS.push(() => { COURSES = null; LREC = null; LEXPORT = null; LMETA = undefined; LMERGED = null; DOC_KIND = null; });
function coursesReset() { COURSES = null; TERM_PAGES = null; DOC_KIND = null; LMETA = undefined; LMERGED = null; }   // 同步完新資料時（core.js resetCaches）

// 讀 learn 匯出到雲端硬碟「OM App/learn-export.json」的檔：先用手機上的加密快取；有登入時每次開 App 比對一次
// 雲端硬碟上的版本（md5），變了才重新下載。沒登入、離線、沒權限都照用快取。
// 手機上有存過一份時，先用存的把頁面開起來，比對新版放到背景（不擋畫面；2026-11-04 登入回來後卡在「開啟頁面…」）；
// 第一次（還沒存過）才等雲端硬碟
async function learnExport() {
  // 2026-11-27 起資料包的 learn.json.gz 也帶練習目錄：三塊都有就完全不需要 learn 的匯出檔（OM App 不依賴 learn）
  const meta0 = await learnMeta();
  if (meta0 && meta0.practice) {
    if (!LMERGED || LMERGED.meta !== meta0 || LMERGED.ex !== null) {
      LMERGED = { ex: null, meta: meta0, data: { courses: meta0.courses, concepts: meta0.concepts, practice: meta0.practice } };
    }
    return LMERGED.data;
  }
  if (!LEXPORT) {
    const rec = await kvGet('learn-export');
    if (rec) { try { LEXPORT = JSON.parse(td.decode(await open_(rec))); } catch (e) { LEXPORT = null; } }
  }
  if (!lexportChecked && gHasToken() && navigator.onLine) {
    lexportChecked = true;
    // 不讓頁面等它（iPad 登入 Google 回來後停在「開啟頁面」，關掉重開就好）：
    // 手機上還沒有這份檔時，剛登入回來會先下載 3 MB 才畫頁面，和接回播放、同步紀錄擠在一起就卡住。
    // 改成背景下載；第一次拿到時把目前這一頁重畫一次（補上概念連結、練習目錄）
    const had = !!LEXPORT;
    LEXPORT_LOADING = true;
    learnExportRefresh().finally(() => { LEXPORT_LOADING = false; }).then(() => {
      if (!had && LEXPORT && KEY && typeof route === 'function' && !document.querySelector('input:focus, textarea:focus')) {
        curHash = null; viewCache.delete(location.hash);   // 返回快取會把舊畫面原樣還原：這一頁要真的重畫
        route();
      }
    });
  }
  const ex = LEXPORT ? LEXPORT.data : null;
  const meta = await learnMeta();
  if (!meta) return ex;
  if (!LMERGED || LMERGED.ex !== ex || LMERGED.meta !== meta) {
    LMERGED = { ex, meta, data: Object.assign({}, ex || {}, { courses: meta.courses, concepts: meta.concepts }) };
  }
  return LMERGED.data;
}
async function learnMeta() {
  if (LMETA === undefined) {
    try {
      const b = await fileBlob('learn.json.gz');
      const d = b ? await gunzipJSON(b) : null;
      LMETA = d && d.format === 'om-learn-meta' ? d : null;
    } catch (e) { LMETA = null; }
  }
  return LMETA;
}
async function learnExportRefresh() {
  {
    try {
      const folder = await driveFolderFind(['OM App']);
      const f = folder && await driveFindIn(folder, 'learn-export.json');
      if (f && (!LEXPORT || LEXPORT.md5 !== f.md5Checksum)) {
        const data = await (await driveRead(f.id)).json();
        if (data && data.format === 'om-app-learn-export') {
          LEXPORT = { data, md5: f.md5Checksum, modified: f.modifiedTime, at: Date.now() };
          await kvSet('learn-export', await seal(te.encode(JSON.stringify(LEXPORT))));
        }
      }
    } catch (e) { /* 用快取 */ }
  }
}
// 概念頁：標題 → 路徑（摘要【名詞】↗ 用）
function conceptByTitle(ex) {
  const m = new Map();
  for (const [rel, pg] of Object.entries((ex && ex.concepts && ex.concepts.pages) || {})) m.set(String(pg.title).toLowerCase(), rel);
  return m;
}
// 同名檔不只一個：列出來讓使用者選（不要隨便挑一個）；選了記住
function driveChooser(found, box, onPick) {
  box.replaceChildren(h('p', { class: 'note' }, `雲端硬碟上叫「${found.name}」的檔有 ${found.choices.length} 個，請選要用哪一個（之後會記住）：`),
    listOf(found.choices.map((f) => h('li', { class: 'choice' },
      h('span', { class: 't' }, `${f.modified ? f.modified.slice(0, 16).replace('T', ' ') : '（時間不明）'}・${fmtMB(f.size)}`),
      h('span', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: async () => onPick(await driveChoose(found.name, f)) }, '用這個'),
        h('a', { class: 'btn', href: driveViewUrl(f.id), target: '_blank', rel: 'noopener noreferrer' }, svgIcon('external'), '雲端硬碟看'))))));
}

// learn-text 的圖片：![[圖]] 換成資料包裡的檔，交給 hydrateMedia 解密顯示
if (window.LearnText) {
  LearnText.configure({
    attachmentUrl: (name) => { const d = resolveLink(name, ''); return d ? 'om:' + encodeURIComponent(d.p) : ''; },
    renderImage: (src, alt) => (src.startsWith('om:')
      ? `<img data-om="${md.utils.escapeHtml(decodeURIComponent(src.slice(3)))}" alt="${md.utils.escapeHtml(alt)}">`
      : `<span class="wl-missing">${md.utils.escapeHtml(alt)}</span>`),
  });
}
function learnHtml(html) {
  const frag = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'form', 'input', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base'],
    ADD_ATTR: ['data-t', 'data-seek', 'data-line', 'data-om', 'target'],
  });
  const wrap = h('div', { class: 'md learn' });
  wrap.append(frag);
  hydrateMedia(wrap);
  return wrap;
}
const vp = (rel) => (rel ? 'vault/' + rel : null);
// 速度選單的寬度跟著目前的值（選單預設照最長的「1.75×」撐開，選「1×」時右邊多一塊空白）
let rateCanvas = null;
function fitRateSel(sel) {
  if (!sel || !sel.isConnected) return;
  const cs = getComputedStyle(sel);
  const ctx = (rateCanvas || (rateCanvas = document.createElement('canvas'))).getContext('2d');
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const text = (sel.selectedOptions[0] || {}).textContent || '';
  sel.style.width = `${Math.ceil(ctx.measureText(text).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 6)}px`;   // +6：框線與字形量測的誤差，免得「×」被切到
}
// 短格式：不到一小時只寫分:秒（35:22），超過寫 1:05:22（播放鈕用，控制列才放得下一行）
const clockShort = (x) => { x = Math.max(0, Math.floor(x || 0)); const hh = Math.floor(x / 3600); const mm = String(Math.floor(x / 60) % 60).padStart(2, '0'); const ss = String(x % 60).padStart(2, '0'); return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`; };
const clock = (s) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), Math.floor(s % 60)].map((v) => String(v).padStart(2, '0')).join(':');

async function courseIndex() {
  if (COURSES) return COURSES;
  const cat = await catalog();
  const d = cat && cat.byPath.get(COURSE_INDEX);
  if (!d) return null;
  const text = await docText(d);
  if (!text) return null;
  const j = JSON.parse(text);
  const byId = new Map(), lessonById = new Map();
  for (const c of j.courses || []) {
    byId.set(c.id, c);
    c.lessons.forEach((l, i) => lessonById.set(l.id, { lesson: l, course: c, i }));
  }
  COURSES = { list: j.courses || [], byId, lessonById };
  return COURSES;
}
async function textOf(rel) {
  const d = CAT && CAT.byPath.get(vp(rel));
  return d ? docText(d) : null;
}

/* ── 學習進度（加密存在這支手機） ── */
async function lrec() {
  if (LREC) return LREC;
  const r = await kvGet('learn-rec');
  let o = {};
  if (r) { try { o = JSON.parse(td.decode(await open_(r))); } catch (e) { o = {}; } }
  LREC = { progress: o.progress || {}, recent: o.recent || {}, bookmarks: o.bookmarks || {},
    practice_progress: o.practice_progress || {}, practice_durations: o.practice_durations || {},
    favorites: o.favorites || {}, practice_log: o.practice_log || {}, practice_lists: o.practice_lists || {}, practice_rounds: o.practice_rounds || {} };
  return LREC;
}
let lrecTimer = null;
// kind＝'progress'：播放中的進度（紀錄同步最多每分鐘寫一次）；其他變動停手幾秒就寫（records.js）
function lrecSave(kind) {
  clearTimeout(lrecTimer);
  if (typeof recTouch === 'function') recTouch(kind);
  lrecTimer = setTimeout(async () => { if (KEY && LREC) await kvSet('learn-rec', await seal(te.encode(JSON.stringify(LREC)))); }, 400);
}
// learn 的規則：拿到長度、套好起始位置之後才寫；≥99% 或播到結束記看完，看完不取消
function progressSave(meta, el) {
  if (!KEY) return;
  if (!LREC) { lrec().then(() => progressSave(meta, el)).catch(() => {}); return; }
  if (el.readyState < 1 || !Number.isFinite(el.currentTime)) return;
  if (meta.kind === 'practice') return practiceProgressSave(meta, el);   // 練習影片：practice.js
  if (meta.kind === 'video') return videoProgressSave(meta, el);   // 影片（Wait for Video）：videos.js，只存這支手機
  const dur = Number.isFinite(el.duration) ? el.duration : 0;
  const prev = LREC.progress[meta.key] || {};
  const now = new Date().toISOString();
  LREC.progress[meta.key] = {
    t_s: Math.round(el.currentTime * 10) / 10, duration_s: dur ? Math.round(dur) : (prev.duration_s || 0),
    completed: !!prev.completed || el.ended || (dur > 0 && el.currentTime / dur >= 0.99), at: now,
  };
  LREC.recent[meta.lessonId] = { course_id: meta.courseId, at: now };
  lrecSave('progress');
}
function lessonProgress(l) {
  const p = LREC && l.media && l.media.key ? LREC.progress[l.media.key] : null;
  if (!p) return null;
  const pct = p.duration_s ? Math.min(100, Math.round((p.t_s / p.duration_s) * 100)) : null;
  return { ...p, pct };
}
function progressBadge(l) {
  const p = lessonProgress(l);
  // 看完＝✓、看到一半＝百分比，同一個灰色；沒看什麼都不放（方框像可以按）
  if (!p) return null;
  if (p.completed) return h('span', { class: 'done', 'aria-label': '已看完' }, '✓');
  return h('span', { class: 'pct' }, p.pct != null ? `${p.pct}%` : clock(p.t_s));
}
// 課程目錄（索引的 outline，2026-11-28）：章節依序；from＝借入的講次（別門課的同一講、不複製，進度共用）
function courseGroups(c) {
  if (!c.outline) return null;
  return c.outline.map((g) => ({ ...g, lessons: g.lessons.map((id) => (COURSES && COURSES.lessonById.get(id) || {}).lesson).filter(Boolean) }));
}
const courseAll = (c) => { const gs = courseGroups(c); return gs ? gs.flatMap((g) => g.lessons) : c.lessons; };
// 講次顯示名稱：拿掉跟章名、日期重複的字；拿完沒剩就用日期。原始標題不動
const dateLong = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${+m[2]} 月 ${+m[3]} 日` : ''; };
function lessonDisplay(l, gTitle) {
  let t = l.lesson_title || l.title || '';
  const hadDate = !!(l.date && (t.includes(l.date.replace(/-/g, '')) || t.includes(l.date)));
  if (l.date) t = t.replace(l.date.replace(/-/g, ''), '').replace(l.date, '');
  const hadGroup = !!(gTitle && t.includes(gTitle));
  if (gTitle) t = t.split(gTitle).join('');   // 拿完沒剩：列表用日期、沒日期就用原標題
  t = t.replace(/^[\s　・｜|:\-]+|[\s　・｜|:\-]+$/g, '');
  return { name: t, hadDate, hadGroup };
}
const fmtDur = (x) => { if (!x) return ''; const m = Math.round(x / 60); return m >= 60 ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}` : `${Math.max(1, m)} 分`; };
// 有影片、有聲音各一個小圖示（課程列表與講次列表同一種）。影片講次另有 mp3 的也算有聲音
function mediaIcons(ls) {
  const hasVideo = ls.some((l) => l.media && l.media.kind === 'mp4');
  const hasAudio = ls.some((l) => l.media && l.media.kind && (l.media.kind !== 'mp4' || l.media.audio));
  return hasVideo || hasAudio ? h('span', { class: 'media-ico', 'aria-label': [hasVideo ? '有影片' : '', hasAudio ? '有聲音' : ''].filter(Boolean).join('、') },
    hasVideo ? svgIcon('video') : null, hasAudio ? svgIcon('audio') : null) : null;
}
// 課名要拿掉的前綴由資料包指定（catalog.ui.course_title_strip），課名不寫進公開的程式
const shortCourse = (id) => { const x = COURSES && COURSES.byId.get(id); const t = x ? x.title : id;
  const p = ((CAT && CAT.ui && CAT.ui.course_title_strip) || []).find((s) => s && t.startsWith(s)); return p ? t.slice(p.length) : t; };
// 共用章節：同一批講次也出現在哪些課的哪一章。借入的一方與被借的一方都標，
// 每個課名都是連結，點了到那門課並捲到那一章（#/course/<id>?ch=<outline 第幾章>）
function sharedWith(c, gi) {
  if (!COURSES) return [];
  if (!COURSES.sharedMap) {
    const m = new Map();   // 講次 id → [{ cid, gi }]
    for (const x of COURSES.byId.values()) (x.outline || []).forEach((g, i) => g.lessons.forEach((id) => {
      if (!m.has(id)) m.set(id, []);
      m.get(id).push({ cid: x.id, gi: i });
    }));
    COURSES.sharedMap = m;
  }
  const g = c.outline[gi];
  const out = new Map();
  for (const id of g.lessons) for (const o of COURSES.sharedMap.get(id) || []) if (o.cid !== c.id && !out.has(o.cid)) out.set(o.cid, o.gi);
  // 原本開這一章的課排第一，其餘照課名
  return [...out].map(([cid, i]) => ({ cid, gi: i, own: !(COURSES.byId.get(cid).outline[i] || {}).from }))
    .sort((a, b) => (b.own - a.own) || shortCourse(a.cid).localeCompare(shortCourse(b.cid), 'zh-Hant'));
}
function sharedTag(c, gi) {
  const xs = sharedWith(c, gi);
  if (!xs.length) return null;
  const link = (x) => {
    const tg = COURSES.byId.get(x.cid).outline[x.gi];
    return h('a', { href: `#/course/${encodeURIComponent(x.cid)}${tg && tg.head ? `?ch=${x.gi}` : ''}`, onclick: (e) => e.stopPropagation() }, `〈${shortCourse(x.cid)}〉`);
  };
  return h('span', { class: 'shared' }, '與', ...xs.map(link), '共用');
}

/* ── 課程清單（self/resources） ── */
async function viewCourses(cat, lane) {
  const ci = await courseIndex();
  if (!ci) return setView(h('h1', null, '課程'), h('p', { class: 'muted' }, '還沒有課程資料。'), h('a', { class: 'btn primary', href: '#/settings' }, '去更新'));
  await lrec();
  // 只有筆記、沒有講次的課：預設不列，開關打開才列（learn 的 U8；做成開關）
  const notesOnly = (c) => !(c.stats && c.stats.lessons) && !c.lessons.length;
  const showNotesOnly = (() => { try { return localStorage.getItem('om-notes-only') === '1'; } catch (e) { return false; } })();
  const nNotesOnly = ci.list.filter(notesOnly).length;
  const byCat = new Map();
  for (const c of ci.list) {
    if (notesOnly(c) && !showNotesOnly) continue;
    const k = c.category || '其他'; if (!byCat.has(k)) byCat.set(k, []); byCat.get(k).push(c);
  }
  const inCourse = new Set(ci.list.flatMap((c) => [...c.lessons.map((l) => vp(l.transcript && l.transcript.md)), ...c.handouts.map((x) => vp(x.md)), ...c.notes.map((x) => vp(x.md))]));
  const loose = cat.docs.filter((d) => d.l === lane && d.s != null && !inCourse.has(d.p) && !isAux(d));
  const total = ci.list.reduce((n, c) => n + c.lessons.length, 0);
  // 影片收藏（Wait for Video 存下來的）：和課程分開，入口是標題列右側的小按鈕（2026-11-29 改成文章頁「被引用 N」那種按鈕，
  // 叫「影片收藏」跟講次影片、練習影片分開）
  const vids = typeof videosCached === 'function' ? await videosCached().catch(() => null) : null;
  const kids = [h('div', { class: 'doc-head head-row' }, h('h1', null, '課程'),
      h('a', { class: 'btn jump', href: '#/videos' }, vids && vids.items.length ? `影片收藏 ${vids.items.length}` : '影片收藏', svgIcon('chev'))),
    h('p', { class: 'page-sub' }, `${ci.list.length} 門課・${total} 講`), courseSearchBox(null)];
  if (nNotesOnly) {
    const box = h('input', { type: 'checkbox', id: 'notes-only' });
    box.checked = showNotesOnly;
    box.addEventListener('change', () => { try { localStorage.setItem('om-notes-only', box.checked ? '1' : '0'); } catch (e) { /* 略過 */ } viewCourses(cat, lane); });
    kids.push(h('label', { class: 'check', for: 'notes-only' }, box, `也顯示只有筆記、沒有講次的課（${nNotesOnly} 門）`));
  }
  const ex = await learnExport();
  const grp = ex && ex.courses && ex.courses.by_course;
  const row = (c, dot) => {
    const all = courseAll(c);
    const done = all.filter((l) => (lessonProgress(l) || {}).completed).length;
    const g = grp && grp[c.id] ? grp[c.id] : {};
    const tags = g.tags || [];
    // 有影片、有聲音各一個小圖示，放在講數前面（一眼看出來、表達要簡潔）。影片講次另有 mp3 的也算有聲音
    const media = mediaIcons(all);
    const a = h('a', { class: 'item', href: '#/course/' + encodeURIComponent(c.id) }, h('span', { class: 't' }, c.title),
      h('span', { class: 'm' }, media, [notesOnly(c) ? '只有筆記' : `${all.length} 講`, done ? `已看完 ${done}` : '', c.handouts.length ? `講義 ${c.handouts.length}` : '',
        c.notes.length ? `我的筆記 ${c.notes.length}` : '', g.teacher_label || '', ...tags.filter((x) => x !== '只有筆記')].filter(Boolean).join('・')));
    return h('li', null, dot === true ? areaColor(a, null, c.category) : a);   // 標題已經有領域色的，列上不再放
  };
  if (grp) {   // 資料包裡算好的分組（App 不移植分組規則）
    const shown = [...byCat.values()].flat();
    const subjects = new Map();
    for (const c of shown) {
      const g = grp[c.id] || { subject: '其他' };
      if (!subjects.has(g.subject)) subjects.set(g.subject, []);
      subjects.get(g.subject).push(c);
    }
    const order = ex.courses.subject_order || [];
    const rank = (x) => { const k = order.indexOf(x); return k < 0 ? 999 : k; };
    if (ex.courses.unit_order) {
      // 只按主題分組，同主題的課不論哪個單位開的都在一起；開課單位是卡片上的標籤，組內依單位、再依課名排
      const uorder = ex.courses.unit_order;
      const urank = (c) => { const k = uorder.indexOf((grp[c.id] || {}).unit); return k < 0 ? 999 : k; };
      for (const sub of [...subjects.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'zh-Hant'))) {
        const list = subjects.get(sub).slice().sort((a, b) => urank(a) - urank(b) || a.title.localeCompare(b.title, 'zh-Hant'));
        const one = new Set(list.map((c) => c.category)).size === 1;   // 同一科同一個領域：顏色只在科目標題放一次
        kids.push(h('div', { class: 'sec-title subject' }, h('span', null, one ? areaColor(h('span', { class: 'sec-dot' }), null, list[0].category) : null, sub), h('span', { class: 'm' }, String(list.length))), listOf(list.map((c) => row(c, !one))));
      }
    } else {   // 舊資料包：主題 → 老師
      for (const sub of [...subjects.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'zh-Hant'))) {
        kids.push(h('div', { class: 'sec-title subject' }, sub));
        const tm = new Map();
        for (const c of subjects.get(sub)) { const t = (grp[c.id] || {}).teacher || '未標示'; if (!tm.has(t)) tm.set(t, []); tm.get(t).push(c); }
        for (const [teacher, list] of tm) kids.push(h('div', { class: 'teacher-head' }, teacher), listOf(list.map((c) => row(c, true))));
      }
    }
  } else {
    for (const [k, list] of [...byCat].sort((a, b) => b[1].length - a[1].length)) {
      kids.push(h('div', { class: 'sec-title' }, h('span', null, areaColor(h('span', { class: 'sec-dot' }), null, k), k)), listOf(list.map((c) => row(c))));
    }
    kids.push(h('p', { class: 'muted' }, '登入 Google 後，會依主題分組，並顯示開課單位與概念。'));
  }
  if (loose.length) kids.push(h('details', { class: 'aux' }, h('summary', null, `不屬於任何課程（${loose.length}）`), listOf(loose.map((d) => itemLink(d)))));
  kids.push(h('p', { class: 'muted more' }, h('a', { class: 'tap', href: '#/l/' + enc(lane) }, '改看原本的資料夾')));
  setView(h('div', { class: 'open-list' }, kids));
}
// 舊網址 #/c/<序號>：換成課程 ID
async function viewCourse(ci) {
  const cat = await catalog();
  const old = ((cat && cat.ui && cat.ui.courses) || [])[ci];
  const idx = await courseIndex();
  const c = old && idx && idx.list.find((x) => x.title === old.t);
  if (c) { history.replaceState(history.state, '', location.pathname + location.search + '#/course/' + encodeURIComponent(c.id)); return viewCourseById(c.id, ''); }
  setView(h('h1', null, '找不到這門課'));
}

/* ── 分頁列（講次｜整門課摘要…）：選中用石頭色系 ── */
function tabBar(tabs, cur, onPick) {
  const bar = h('div', { class: 'seg-tabs', role: 'tablist' });
  for (const [k, label] of tabs) {
    bar.append(h('button', { type: 'button', role: 'tab', class: 'filter', 'aria-pressed': String(k === cur), 'aria-selected': String(k === cur),
      onclick: (e) => { bar.querySelectorAll('button[role=tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); onPick(k); } }, label));
  }
  return bar;
}
const qsTab = (qs, def) => new URLSearchParams(qs || '').get('tab') || def;
function setQs(key, val) {
  const [base, qs] = location.hash.split('?');
  const p = new URLSearchParams(qs || '');
  if (val == null) p.delete(key); else p.set(key, val);
  history.replaceState(history.state, '', location.pathname + location.search + base + (p.toString() ? '?' + p : ''));
}

/* ── 課程頁 ── */
async function viewCourseById(id, qs) {
  const cat = await catalog();
  if (!cat) return emptyState();
  const ci = await courseIndex();
  const c = ci && ci.byId.get(id);
  if (!c) return setView(h('h1', null, '找不到這門課'));
  await lrec();
  const all = courseAll(c);
  const done = all.filter((l) => (lessonProgress(l) || {}).completed).length;
  const head = areaColor(h('div', { class: 'doc-head' }, h('nav', { class: 'crumb' }, h('a', { href: '#/courses' }, '課程')),
    h('h1', null, c.title)), null, c.category);
  // 上方精簡成一列：領域、看完幾講＋細進度條；右邊三顆圖示＝搜尋本課、離線下載、複製書籤
  const tabs = [['lessons', '講次'], ['digest', '摘要']];
  if (c.handouts.length) tabs.push(['handouts', `講義 ${c.handouts.length}`]);
  if (c.notes.length) tabs.push(['notes', `筆記 ${c.notes.length}`]);
  const exC = await learnExport();
  const cmap = exC && exC.concepts && exC.concepts.by_course ? exC.concepts.by_course[c.id] || [] : [];
  if (cmap.length) tabs.push(['concepts', `概念 ${cmap.length}`]);
  const pane = h('div', { class: 'tab-pane' });
  const show = async (k) => {
    setQs('tab', k === 'lessons' ? null : k);
    pane.replaceChildren(h('p', { class: 'muted' }, '載入中…'));
    if (k === 'lessons') pane.replaceChildren(courseLessons(c));
    else if (k === 'digest') pane.replaceChildren(await courseDigest(c));
    else if (k === 'handouts') pane.replaceChildren(listOf(c.handouts.map((x) => cat.byPath.get(vp(x.md))).filter(Boolean).map((d) => itemLink(d))));
    else if (k === 'notes') pane.replaceChildren(listOf(c.notes.map((x) => cat.byPath.get(vp(x.md))).filter(Boolean).map((d) => itemLink(d))));
    else if (k === 'concepts') pane.replaceChildren(listOf(cmap.map((x) => { const d = cat.byPath.get('vault/' + x.path);
      return h('li', null, h('a', { class: 'item', href: d ? pageHref(d.p) : '#/' }, h('span', { class: 't' }, x.title), h('span', { class: 'm' }, `引用 ${x.refs} 處・${x.lessons} 講`))); })));
  };
  let cur = qsTab(qs, 'lessons');
  const openSearch = cur === 'search';
  if (!tabs.some((t) => t[0] === cur)) cur = 'lessons';
  // 有影音的課：整門課一起下載離線（啟用雲端硬碟功能才出現）；借入的講次一起算
  const offSpecs = all.filter((l) => l.media && l.media.key && offCanMedia(l.media.key))
    .map((l) => ({ key: l.media.key, src: l.media.source_file, audio: idxAudio(l.media), title: `${c.title}｜${l.order ? l.order + ' ' : ''}${l.lesson_title || l.title}`, kind: 'lesson', ref: l.id, driveName: l.media.key }));
  const allAudio = offSpecs.every((x) => !/\.(mp4|m4v|mov|webm)$/i.test(x.key));
  const gs = await gSettings();
  // 影片課：前幾講在雲端硬碟上有同名聲音檔，就出現「影片｜聲音」切換
  // 索引記了轉錄用音檔（source_file）的課直接出現；否則看前幾講在雲端硬碟上有沒有同名聲音檔
  // 2026-12-01 起索引有 media.audio 的講次以索引為準（idxAudio），只有索引沒記的才去雲端硬碟查
  let hasAlt = offSpecs.some((x) => isVideoKey(x.key) && (x.audio !== undefined ? !!x.audio : altNames(x.key, x.src)[0] === x.src));
  if (!hasAlt && !allAudio && gs.enabled && gHasToken()) {
    const first = offSpecs.filter((x) => isVideoKey(x.key) && x.audio === undefined).slice(0, 3);
    hasAlt = (await Promise.all(first.map((x) => driveAlt(x.key, x.src).catch(() => null)))).some(Boolean);
  }
  const offRow = offSpecs.length && gs.enabled ? offCourseRow(offSpecs, allAudio ? '音檔' : '影音', hasAlt ? { courseId: c.id } : {}) : null;
  const slot = h('div', { class: 'ctool-slot' });
  let slotKind = null;
  const toggle = (kind, make) => {
    if (slotKind === kind) { slot.replaceChildren(); slotKind = null; return; }
    slot.replaceChildren(make()); slotKind = kind;
  };
  const tools = h('div', { class: 'ctools' });
  const bSearch = h('button', { type: 'button', class: 'btn icon', 'aria-label': '搜尋本課', title: '搜尋本課',
    onclick: () => { toggle('search', () => courseSearchBox(c)); const i = slot.querySelector('input'); if (i) i.focus(); } }, svgIcon('search'));
  tools.append(bSearch);
  if (offRow) {
    const badge = h('span', { class: 'badge' });
    const cnt = offRow.querySelector('.off-count');
    const sync = () => { const m = cnt && cnt.textContent.match(/(\d+)／(\d+)/); badge.textContent = !m ? '' : m[1] === m[2] ? '已離線' : `離線 ${m[1]}/${m[2]}`; };
    if (cnt) new MutationObserver(sync).observe(cnt, { childList: true, characterData: true, subtree: true });
    sync();
    tools.append(h('button', { type: 'button', class: 'btn icon', 'aria-label': '離線下載', title: '離線下載',
      onclick: () => toggle('off', () => offRow) }, svgIcon('download'), badge));
  }
  const bm = courseBookmarkRow(c);
  if (bm) tools.append(h('button', { type: 'button', class: 'btn icon', 'aria-label': bm.label, title: bm.label,
    onclick: () => { slot.replaceChildren(bm.status); slotKind = 'bm'; bm.run(); } }, svgIcon('bookmark'), h('span', { class: 'badge' }, String(bm.n))));
  const pct = all.length ? Math.round((done / all.length) * 100) : 0;
  const meta = h('div', { class: 'cmeta' },
    h('div', { class: 'cmeta-l' }, c.category ? areaChip(c.category) : null, h('span', { class: 'muted' }, `${done}／${all.length} 講看完`)),
    tools);
  const fill = h('span');
  fill.style.width = pct + '%';   // CSP 擋 style 屬性，用 CSSOM 設
  const bar = h('div', { class: 'cprog', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
  const tb = tabBar(tabs, cur, show);
  tb.classList.add('one-line');
  setView(head, meta, bar, slot, tb, pane);
  show(cur);
  // 從別門課的「與〈…〉共用」點過來：捲到那一章（只捲一次，網址拿掉 ch，返回時不再跳）
  const jumpCh = new URLSearchParams(qs || '').get('ch');
  if (cur === 'lessons' && jumpCh != null) {
    const el = pane.querySelector(`.ch-anchor[data-gi="${CSS.escape(jumpCh)}"]`);
    if (el) el.scrollIntoView({ block: 'start' });
    setQs('ch', null);
  }
  if (openSearch) bSearch.click();
}
// 「複製本課全部書籤」（learn 課程頁同一顆）：照講次順序、同一講照時間，一行一筆，格式同單講的「複製成筆記格式」
// 2026-11-28 起是課程頁上方的一顆圖示按鈕：回傳 { n, label, run, status }，沒有書籤回 null
function courseBookmarkRow(c) {
  const all = courseAll(c);
  const order = new Map(all.map((l, i) => [l.id, i]));
  const rows = () => Object.entries(LREC.bookmarks).filter(([, b]) => !b.deleted && order.has(b.lesson_id))
    .map(([uid, b]) => ({ uid, ...b })).sort((a, b) => order.get(a.lesson_id) - order.get(b.lesson_id) || a.t_s - b.t_s);
  const n = rows().length;
  if (!n) return null;
  const status = h('p', { class: 'status', role: 'status' });
  const run = async () => {
    const xs = rows();
    const txt = xs.map((b) => bookmarkLine(all[order.get(b.lesson_id)], b)).join('\n');
    status.textContent = (await copyText(txt)) ? `已複製 ${xs.length} 行書籤（${new Set(xs.map((b) => b.lesson_id)).size} 講），貼到 Notion 的課程筆記即可。` : '自動複製失敗：' + txt;
  };
  return { n, label: `複製本課全部書籤（${n}）`, run, status };
}
// 講次（2026-11-28 起照索引的 outline）：大單元一列、章一列（帶該章講義）；借入的講次標「與〈某課〉共用」；
// 15 講以上、分三組以上的課，最上方有目錄，點一章就捲過去；章標題往下捲時固定在頂端
function lessonRow(l, gTitle, isNext) {
  const t = l.lesson_title || l.title;
  const { hadDate } = lessonDisplay(l, null);
  const lead = l.order || (hadDate ? '' : l.date || '');
  const label = [lead, t].filter(Boolean).join('　');
  return h('li', null, h('a', { class: 'item lesson-row', href: '#/lesson/' + l.id },
    h('span', { class: 't' }, label),
    h('span', { class: 'm' }, isNext ? h('span', { class: 'next-tag' }, '接著看') : null, mediaIcons([l]), fmtDur(l.media && l.media.duration_s)),
    progressBadge(l)));
}
function courseLessons(c) {
  const groups = courseGroups(c);
  if (!groups) return courseLessonsLegacy(c);
  const wrap = h('div');
  const isDone = (l) => (lessonProgress(l) || {}).completed;
  const total = groups.reduce((n, g) => n + g.lessons.length, 0);
  const units = [...new Set(groups.map((g) => g.unit).filter(Boolean))];
  const heads = groups.filter((g) => g.head);
  const tocOn = total >= 15 && (heads.length >= 3 || units.length >= 3);
  // 目錄跟文章頁（MOC）同一個元件（MOC 頁的比較清楚）：預設收合「目錄（N）」，
  // 一列一章、大單元底下的章往內縮成灰字；點了捲到那一章。列尾只多一個灰色的看完進度
  const tocList = h('ol', { class: 'toc-list' });
  const tocN = heads.length + units.length;
  const toc = tocOn ? h('details', { class: 'toc' }, h('summary', null, `目錄（${tocN}）`), tocList) : null;
  // 「接著看」：照課程順序第一個沒看完的講次（這門課有看過才標）
  const all = groups.flatMap((g) => g.lessons);
  const nextL = all.some(isDone) ? all.find((l) => !isDone(l)) : null;
  const frac = (ls) => { const d = ls.filter(isDone).length; return d === ls.length && d ? `✓ ${d} 講` : `${d} / ${ls.length}`; };
  if (toc) wrap.append(toc);
  const tocItem = (label, ls, el, sub, extra) => {
    const n = h('span', { class: 'toc-n' }, frac(ls));
    tocList.append(h('li', { class: sub ? 'sub' : null },
      h('button', { type: 'button', class: 'toc-link', onclick: () => el.scrollIntoView({ block: 'start' }) }, h('span', null, label, extra || null), n)));
    return n;
  };
  let unit, list = null, unitLs = [], unitN = null;
  const closeUnit = () => { if (unitN) unitN.textContent = frac(unitLs); };
  for (const [gi, g] of groups.entries()) {
    if ((g.unit || null) !== unit) {
      closeUnit();
      unit = g.unit || null; unitLs = []; unitN = null; list = null;
      if (unit) {
        const el = h('div', { class: 'sec-title unit-head' }, unit);
        wrap.append(el);
        if (toc) unitN = tocItem(unit, [], el, false);
      }
    }
    unitLs.push(...g.lessons);
    if (g.head) {
      const ids = new Set(g.lessons.map((l) => l.id));
      const hs = (g.from ? [] : c.handouts.filter((x) => (x.lesson_ids || []).some((id) => ids.has(id))))
        .map((x) => ({ x, d: CAT.byPath.get(vp(x.md)) })).filter((o) => o.d);
      const shared = sharedTag(c, gi);
      // 講義（多則時跟章名混在一起太亂）：一則＝一顆「講義」鈕；多則＝「講義 N」，點開在章名下方列出
      const hName = (x) => { const t = (x.handout_title || x.title || '').replace(/^.*｜/, ''); return /^(講義|簡報|講義與簡報)$/.test(t) ? `${g.title || ''} 講義`.trim() : t; };
      const box = hs.length > 1 ? h('ul', { class: 'ch-handouts', hidden: true }, hs.map((o) => h('li', null, h('a', { href: pageHref(o.d.p) }, hName(o.x))))) : null;
      // 講義鈕跟文章頁的「被引用 N ⌄」同一種按鈕
      const hBtn = !hs.length ? null : hs.length === 1
        ? h('a', { class: 'btn jump ch-btn', href: pageHref(hs[0].d.p), title: hName(hs[0].x) }, '講義', svgIcon('chev'))
        : h('button', { type: 'button', class: 'btn jump ch-btn', 'aria-expanded': 'false', onclick: (e) => {
          box.hidden = !box.hidden; e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
          e.currentTarget.classList.toggle('open', !box.hidden); } }, `講義 ${hs.length}`, svgIcon('down'));
      const el = h('div', { class: 'chapter-head' }, h('span', { class: 'ch-title' }, g.title, shared,
        h('span', { class: 'ch-frac' }, frac(g.lessons))), hBtn);
      const mark = h('div', { class: 'ch-anchor', 'data-gi': String(gi) });   // 章標題會黏在頂端，捲動目標放在它前面的不黏元素
      wrap.append(mark, el);
      if (box) wrap.append(box);
      list = null;
      if (toc) tocItem(g.title, g.lessons, mark, !!unit, sharedWith(c, gi).length ? h('span', { class: 'shared' }, '共用') : null);
    }
    if (!list) { list = h('ul', { class: 'list lessons' }); wrap.append(list); }
    for (const l of g.lessons) list.append(lessonRow(l, g.head ? g.title : null, nextL && l.id === nextL.id));
  }
  closeUnit();
  return wrap;
}
// 講次：多梯次依系列分組；章（NN.NN 的 NN）一列標題，帶該章講義；每講列尾 ✓ 或看到幾成
function courseLessonsLegacy(c) {
  const wrap = h('div');
  const multi = new Set(c.lessons.map((l) => l.series || '')).size > 1;
  let series = null, chapter = null, list = null;
  const chapterHandouts = (ch) => c.handouts.filter((x) => x.chapter === ch && (!multi || x.series === series));
  for (const l of c.lessons) {
    if (multi && (l.series || '') !== series) {
      series = l.series || '';
      chapter = null;
      wrap.append(h('div', { class: 'sec-title' }, series || '其他'));
      list = null;
    }
    if (l.chapter != null && l.chapter !== chapter) {
      chapter = l.chapter;
      const hs = chapterHandouts(chapter);
      wrap.append(h('div', { class: 'chapter-head' }, h('span', null, `第 ${chapter} 章`),
        ...hs.map((x) => { const d = CAT.byPath.get(vp(x.md)); return d ? h('a', { class: 'chip-link', href: pageHref(d.p) }, '講義：' + (x.handout_title || x.title)) : null; })));
      list = null;
    }
    if (!list) { list = h('ul', { class: 'list lessons' }); wrap.append(list); }
    list.append(h('li', null, h('a', { class: 'item lesson-row', href: '#/lesson/' + l.id },
      h('span', { class: 't' }, `${l.order || l.date || ''}${l.order || l.date ? '　' : ''}${l.lesson_title || l.title}`),
      h('span', { class: 'm' }, mediaIcons([l])),
      progressBadge(l))));
  }
  return wrap;
}
// 整門課摘要：各講主旨＋重點依講次串起，其餘收合；時間點直接開該講並跳到那一秒
async function courseDigest(c) {
  const wrap = h('div', { class: 'digest' });
  for (const l of c.lessons) {
    const text = l.transcript ? await textOf(l.transcript.md) : null;
    const s = text && l.summary ? LearnText.summaryOf(text, l.summary) : null;
    const art = h('article', { class: 'digest-lesson' }, h('h3', null, h('a', { href: '#/lesson/' + l.id }, `${l.order ? l.order + '　' : ''}${l.lesson_title || l.title}`)));
    if (!s) art.append(h('p', { class: 'muted' }, '這一講沒有 AI 摘要。'));
    else {
      const link = (t) => h('a', { class: 'ts', href: `#/lesson/${l.id}?t=${t}` }, clock(t));
      const main = s.sections.filter((x) => x.name === '主旨' || x.name === '重點');
      const rest = s.sections.filter((x) => x.name && x.name !== '主旨' && x.name !== '重點');
      main.forEach((x) => art.append(summarySection(x, link)));
      if (rest.length) art.append(h('details', null, h('summary', null, rest.map((x) => x.name).join('、')), ...rest.map((x) => summarySection(x, link))));
    }
    wrap.append(art);
  }
  return wrap;
}
const SECTION_CLASS = { 主旨: 'main', 重點: 'main', 練習應用: 'practice', 名詞: 'terms' };
let TERM_PAGES = null;   // 概念頁標題 → 路徑（講次頁開頭設好）
function summarySection(sec, timeEl, { termChips = false } = {}) {
  if (sec.name === '主旨') return h('p', { class: 'summary-gist' }, sec.text);
  const box = h('section', { class: 'summary-section ' + (SECTION_CLASS[sec.name] || 'other') }, h('h4', null, sec.name));
  if (sec.text) box.append(h('p', null, sec.text));
  if (sec.items.length) {
    if (termChips && sec.name === '名詞') {
      box.append(h('div', { class: 'chips' }, sec.items.map((it) => {
        const cut = it.text.search(/[：:]/);
        const name = cut > 0 ? it.text.slice(0, cut) : it.text;
        const key = name.replace(/[（(].*$/, '').trim().toLowerCase();
        const rel = TERM_PAGES && (TERM_PAGES.get(name.toLowerCase()) || TERM_PAGES.get(key));
        const d = rel && CAT.byPath.get('vault/' + rel);
        return h('span', { class: 'tag', title: it.text }, name, d ? h('a', { class: 'concept-arrow', href: pageHref(d.p), 'aria-label': `wiki 概念頁：${docTitle(d)}` }, '↗') : null);
      })));
    } else {
      box.append(h('ul', { class: 'summary-items' }, sec.items.map((it) => h('li', it.t_s == null ? null : { 'data-t': it.t_s },
        it.t_s == null ? null : timeEl(it.t_s), h('span', null, it.text)))));
    }
  }
  return box;
}

/* ── 講次頁 ── */
async function viewLesson(id, qs) {
  const cat = await catalog();
  if (!cat) return emptyState();
  const ci = await courseIndex();
  const hit = ci && ci.lessonById.get(id);
  if (!hit) return setView(h('h1', null, '找不到這一講'));
  await lrec();
  const { lesson: l, course: c, i } = hit;
  const key = l.media && l.media.key;
  const meta = key ? { key, lessonId: l.id, courseId: c.id, course: c.title, title: `${l.order ? l.order + ' ' : ''}${l.lesson_title || l.title}`, href: '#/lesson/' + encodeURIComponent(l.id) } : null;
  const startT = Number(new URLSearchParams(qs || '').get('t')) || 0;
  const findQ = new URLSearchParams(qs || '').get('q') || '';   // 從搜尋進來：標出搜尋的詞
  const prog = lessonProgress(l);
  const isAudio = l.media && l.media.kind && l.media.kind !== 'mp4';
  const sig = viewAbort.signal;
  const mine = () => !!(PLAYER && PLAYER.meta && PLAYER.meta.lessonId === l.id);

  // 播放區：播放畫面借進這裡；沒啟用、沒登入時說明怎麼做
  const slot = h('div', { class: 'lesson-slot' });
  const mediaNote = h('div', { class: 'status', role: 'status' });   // div：同名檔的選單也放這裡
  const playBtn = h('button', { type: 'button', class: 'btn quiet play-tg' }, svgIcon('play'), prog && !prog.completed && prog.t_s > 5 ? clockShort(prog.t_s) : '播放');   // 拿掉「繼續」，控制列才放得下一行；2026-12-02 連「從」也拿掉
  // 離線影音（P5）：講次的 mp3／m4a／mp4 可以下載到手機；下載過的優先用手機上的，不用網路、不用登入
  const offSpec = key && offCanMedia(key) ? { key, title: `${c.title}｜${l.order ? l.order + ' ' : ''}${l.lesson_title || l.title}`, kind: 'lesson', ref: l.id, driveName: key } : null;
  const offE = offSpec ? await offDone(key) : null;
  // 影片講次另有同名聲音檔（.mp3／.m4a）：可以選播、下載哪一種（每門課記一個偏好）
  const altKeys = key && isVideoKey(key) ? altNames(key, l.media.source_file) : [];
  let alt = null;                                         // { name, size }：雲端硬碟上或手機上有的聲音檔
  const altOff = altKeys.length ? await offAltDone(key, l.media.source_file) : null;
  const idxA = altKeys.length ? idxAudio(l.media) : undefined;   // 索引說這一講有沒有聲音檔（2026-12-01）
  if (altOff) alt = { name: altOff.drive.name, size: altOff.size };
  else if (idxA) alt = { name: idxA.name, size: Number(idxA.bytes || 0) };   // 索引說有：直接顯示切換，不查雲端硬碟
  else if (idxA === undefined && altKeys.length && altKeys[0] === l.media.source_file) alt = { name: l.media.source_file, size: 0 };   // 舊索引記了轉錄用的音檔：先顯示切換，雲端硬碟查不到再收起
  let src = srcPref(c.id);
  const wantAudio = () => !!alt && src === 'audio';
  const startAt = async (t) => {
    let audio = wantAudio();
    let e = await offDone(audio ? alt.name : key);
    if (!e && !gHasToken()) {   // 沒登入：選的那種沒下載、另一種有，就播有的那種
      const other = audio ? await offDone(key) : (alt ? await offDone(alt.name) : null);
      if (other) { e = other; audio = !audio; }
    }
    if (!e) return openLessonMedia(l, meta, t, audio || isAudio, mediaNote, audio ? alt.name : key);
    mediaNote.textContent = '';
    try { await playerOpen(offFile(e), { t, mode: audio || isAudio ? 'audio' : undefined, meta }); const el = playerEl(); if (el) el.play().catch(() => {}); }
    catch (err) { mediaNote.textContent = '離線播放失敗：' + err.message; }
  };
  // 播放鈕一直都在：還沒播＝播放（帶接續的時間）；這一講在播＝暫停（只有圖示）；暫停中＝繼續播
  const playIdle = prog && !prog.completed && prog.t_s > 5 ? clockShort(prog.t_s) : '播放';
  const paintPlay = () => {
    const el = mine() ? playerEl() : null;
    const playing = !!(el && !el.paused && !el.ended);
    const st = playing ? 'pause' : el ? 'play' : 'idle';
    if (playBtn.dataset.st === st) return;
    playBtn.dataset.st = st;
    playBtn.replaceChildren(svgIcon(playing ? 'pause' : 'play'), el ? '' : playIdle);
    const label = playing ? '暫停' : el ? '繼續播放' : '播放';
    playBtn.setAttribute('aria-label', label); playBtn.title = label;
  };
  playBtn.addEventListener('click', () => {
    const el = mine() ? playerEl() : null;
    if (!el) { startAt(startT || (prog && !prog.completed ? prog.t_s : 0)); return; }
    if (el.paused || el.ended) el.play().catch(() => {}); else el.pause();
    paintPlay();
  });
  // 控制列只佔一行（播放與倍速鈕太佔版面）：播放｜速度下拉｜跟隨｜收起影片
  const rateSel = h('select', { class: 'rate-sel', 'aria-label': '播放速度' }, RATES.map((r) => h('option', { value: r }, r + '×')));
  rateSel.value = playerRate();
  rateSel.addEventListener('change', () => { playerSetRate(rateSel.value); fitRateSel(rateSel); });
  const followBox = h('input', { type: 'checkbox', id: 'follow' });
  followBox.checked = (() => { try { return localStorage.getItem('om-follow') !== '0'; } catch (e) { return true; } })();
  followBox.addEventListener('change', () => { try { localStorage.setItem('om-follow', followBox.checked ? '1' : '0'); } catch (e) { /* 略過 */ } });
  const s = await gSettings();
  const media = h('section', { class: 'lesson-media' }, slot, mediaNote);
  if (!key) mediaNote.textContent = '這一講沒有影音檔。';
  else if (!s.enabled && !offE) mediaNote.append('影音在雲端硬碟。到「同步」頁啟用「雲端硬碟影音」後，就能在這裡播放。');
  // 收起影片：只藏畫面，聲音照播、控制列留著（learn 的做法；每一講開始都是展開的）
  const fold = h('button', { type: 'button', class: 'btn quiet fold', 'aria-pressed': 'false', hidden: true, title: '收起影片畫面，只聽聲音、逐字稿變高' }, '收起');
  fold.addEventListener('click', () => {
    const off = media.classList.toggle('video-off');
    fold.textContent = off ? '展開' : '收起';
    fold.setAttribute('aria-pressed', String(off));
  });
  // 標記看完（比照練習頁的「練完了」）：圓圈打勾，播放中也在。看完的標記會同步到電腦與其他裝置，
  // 依 learn 的規則「看完不取消」（任何一台說看完就是看完），所以按下去先給復原，提示收掉才真的寫進紀錄
  // 看完：寫出字、用跟講次列表同一種方框（獨立審核：跟「跟隨」的勾分得開）
  // 改成核取方塊「☐ 看完」，樣子跟「跟隨」一樣。寫進紀錄後保持勾著、不能再取消
  const doneBox = h('input', { type: 'checkbox', id: 'lesson-done' });
  const doneBtn = h('label', { class: 'check follow done-chk', for: 'lesson-done' }, doneBox, '看完');
  let waiting = null;   // 剛勾、還能復原的提示
  const paintDone = () => {
    const p = lessonProgress(l);
    const on = !!waiting || !!(p && p.completed);
    doneBox.checked = on; doneBox.disabled = !key;   // 看完後不用 disabled（會變灰、跟「跟隨」不一樣）；取消勾選時由 change 立刻勾回去
    doneBtn.classList.toggle('on', on);
    doneBtn.title = on ? '已看完' : '標記這一講看完';
  };
  doneBox.addEventListener('change', () => {
    if (waiting) { waiting.dyUndo(); return; }
    if (!key || !doneBox.checked) { paintDone(); return; }
    const prev = LREC.progress[key] || {};
    const el = mine() ? playerEl() : null;
    const dur = el && Number.isFinite(el.duration) ? el.duration : 0;
    const rec = { t_s: el ? Math.round(playerPos() * 10) / 10 : (prev.t_s || 0), duration_s: dur ? Math.round(dur) : (prev.duration_s || 0), completed: true, at: new Date().toISOString() };
    waiting = dyToast('已標記看完', () => { waiting = null; paintDone(); }, () => {
      waiting = null;
      const now = LREC.progress[key] || {};
      LREC.progress[key] = { ...rec, t_s: Math.max(rec.t_s, now.t_s || 0), duration_s: rec.duration_s || now.duration_s || 0 };
      LREC.recent[l.id] = { course_id: c.id, at: rec.at };
      lrecSave();
      paintDone();
    });
    paintDone();
  });
  paintDone();
  paintPlay();
  const playable = !!key && (s.enabled || !!offE || !!altOff);
  // 下載鈕跟著「影片｜聲音」的選擇換
  const paintOff = () => {};   // 2026-11-28 起下載鈕在「影片｜聲音」那一列，跟著 paintSrc 重畫
  // 要登入才能做的事：訊息旁直接給登入鈕，登入後回到這一講（不用繞去同步頁）
  const loginNote = (text) => mediaNote.replaceChildren(text, ' ',
    h('button', { type: 'button', class: 'btn', onclick: () => gLogin({ returnHash: location.hash }).catch((e) => { mediaNote.textContent = e.message; }) }, '登入 Google'));
  // 往回／往前 10 秒（聲音播放器沒有這兩顆；速度選單留著就一起加）：播放中才出現
  const skip = (d) => h('button', { type: 'button', class: 'btn quiet skip', 'aria-label': d < 0 ? '往回 10 秒' : '往前 10 秒', hidden: true,
    title: d < 0 ? '往回 10 秒' : '往前 10 秒',
    onclick: () => { const el = playerEl(); if (el) el.currentTime = Math.max(0, Math.min((el.duration || 1e9) - 0.5, el.currentTime + d)); } }, svgIcon(d < 0 ? 'back10' : 'fwd10'));   // 圖示（不要文字）
  const back10 = skip(-10), fwd10 = skip(10);
  // 播放中換影片／聲音（選了聲音之後換不回影片）：佔「收起影片」的位置，從目前的秒數接著播
  const playingAlt = () => !!(alt && PLAYER && PLAYER.file && PLAYER.file.name === alt.name);
  const swap = h('button', { type: 'button', class: 'btn quiet fold', hidden: true });
  swap.addEventListener('click', async () => {
    const t = playerPos();   // 播放器還沒載入時 currentTime 是 0，不能拿來接
    const toAudio = !playingAlt();
    if (!toAudio && !gHasToken() && !(await offDone(key))) { loginNote(`影片沒有下載到 ${DEV_KIND}，要登入 Google 才能看。`); return; }
    if (toAudio && !gHasToken() && !(await offDone(alt.name))) { loginNote(`聲音檔沒有下載到 ${DEV_KIND}，要登入 Google 才能聽。`); return; }
    src = toAudio ? 'audio' : 'video';
    srcSet(c.id, src); paintSrc(); paintOff();
    await startAt(t);
  });
  // 「影片｜聲音」切換：還沒開始播時出現；播放中改用控制列上的「改聽聲音／改看影片」
  // 「影片｜聲音」一列：每一種一顆，點名字選要播哪一種，點尾端的下載圖示存到手機；
  // 一眼看得到這一講有沒有聲音檔。播放中點另一種＝從目前的秒數改播那一種
  const medRow = h('div', { class: 'media-row', role: 'group', 'aria-label': '影片或聲音' });
  const pick = (v) => {
    if ((v === 'audio') === (mine() ? playingAlt() : wantAudio())) return;
    if (mine()) { swap.click(); return; }
    src = v; srcSet(c.id, v); paintSrc();
  };
  // 只留圖示＋檔案大小（不用再寫「影片」「聲音」兩個字）；念給螢幕閱讀器的名稱留著
  const mchip = (kind, bytes, spec, selected, onPick) => h('span', { class: 'mchip' + (selected ? ' sel' : '') },
    h('button', { type: 'button', class: 'mchip-main', 'aria-pressed': String(selected), onclick: onPick || null,
      'aria-label': kind === 'video' ? '影片' : '聲音', title: kind === 'video' ? '影片' : '聲音' }, svgIcon(kind), bytes ? fmtSize(bytes) : null),
    spec ? offButton(spec, null, { icons: true }) : null);
  const paintSrc = () => {
    if (!key) { medRow.replaceChildren(); return; }
    const audioSel = mine() ? playingAlt() : wantAudio();
    if (isAudio) { medRow.replaceChildren(mchip('audio', l.media.bytes, offSpec, true, null)); return; }
    const kids = [mchip('video', l.media.bytes, offSpec, !audioSel, () => pick('video'))];
    if (alt) kids.push(mchip('audio', alt.size,
      offSpec ? { ...offSpec, key: alt.name, title: offSpec.title + '（聲音）', driveName: alt.name } : null, audioSel, () => pick('audio')));
    medRow.replaceChildren(...kids);
  };
  if (playable) media.append(h('div', { class: 'lesson-ctl' }, playBtn, rateSel, back10, fwd10,
    h('label', { class: 'check follow', for: 'follow', title: '逐字稿跟隨播放' }, followBox, '跟隨'), fold, swap, doneBtn));
  if (altKeys.length && idxA === undefined && s.enabled && gHasToken()) {   // 索引沒記的講次：雲端硬碟上有沒有同名聲音檔，查到再顯示切換（不擋畫面）
    driveAlt(key, l.media.source_file).then((f) => { if (f) alt = { name: f.name, size: f.size }; else if (!altOff) alt = null; paintSrc(); paintOff(); }).catch(() => {});
  }
  paintSrc();

  // 分頁：逐字稿｜摘要｜講義｜我的筆記
  const text = l.transcript ? await textOf(l.transcript.md) : null;
  const summary = text && l.summary ? LearnText.summaryOf(text, l.summary) : null;
  const handouts = (l.handout_ids || []).map((hid) => c.handouts.find((x) => x.id === hid)).filter(Boolean);
  const attached = new Set(c.lessons.flatMap((y) => y.handout_ids || []));
  const sharedIds = new Set(c.handouts.filter((x) => !attached.has(x.id)).map((x) => x.id));
  const mineHandouts = [...handouts, ...c.handouts.filter((x) => sharedIds.has(x.id))];
  const mineIds = new Set(mineHandouts.map((x) => x.id));
  const otherHandouts = [];
  for (const y of c.lessons) for (const hid of y.handout_ids || []) {
    const x = c.handouts.find((z) => z.id === hid);
    if (x && !mineIds.has(x.id) && !otherHandouts.some((o) => o.x.id === x.id)) otherHandouts.push({ x, lesson: y });
  }
  const tabs = [['transcript', '逐字稿'], ['summary', '摘要']];
  if (c.handouts.length) tabs.push(['handouts', mineHandouts.length ? `講義 ${mineHandouts.length}` : '講義']);
  if (c.notes.length) tabs.push(['notes', '我的筆記']);
  const ex = await learnExport();
  TERM_PAGES = conceptByTitle(ex);
  const lconcepts = ex && ex.concepts && ex.concepts.by_lesson ? ex.concepts.by_lesson[l.id] || [] : [];
  if (lconcepts.length) tabs.push(['concepts', `概念 ${lconcepts.length}`]);
  tabs.push(['bookmarks', '書籤']);
  const panes = {};
  const pane = h('div', { class: 'tab-pane' });
  // 一小時以內的講次，時間寫成「12:34」（獨立審核：「00:」沒有資訊）
  const shortTs = !!(l.media && l.media.duration_s && l.media.duration_s < 3600);
  const seekBtn = (t) => h('button', { type: 'button', class: 'ts', 'data-seek': String(t) }, shortTs ? clockShort(t) : clock(t));
  panes.transcript = () => {
    if (!text) return h('p', { class: 'muted' }, '這一講的逐字稿還沒同步。');
    const el = learnHtml(LearnText.renderTranscript(text, l.transcript.body_start_line).html);
    if (shortTs) el.querySelectorAll('.ts').forEach((b) => { if (/^00:\d\d:\d\d$/.test(b.textContent)) b.textContent = b.textContent.slice(3); });
    return el;
  };
  panes.summary = () => {
    if (!summary) return h('p', { class: 'muted' }, '這一講還沒有 AI 摘要。');
    const box = h('div', { class: 'summary' }, summary.sections.map((x) => summarySection(x, seekBtn, { termChips: true })));
    if (summary.note) box.append(h('p', { class: 'muted' }, 'AI 摘要：' + summary.note));
    return box;
  };
  // 講義：有原檔 PDF 的兩份都在，工具列「原檔／文字版」切換（learn 4158fda 的做法：預設原檔；選擇所有講義共用、
  // 換頁也記得）。沒有 PDF 的只有文字版、不出切換鈕；原檔不是 PDF（txt／docx）時文字版為主、給「開啟原檔」。
  // 原檔要從雲端硬碟讀：沒啟用或沒登入時照樣顯示文字版，並說明原因
  // 講義分頁（learn 71bd5a6）：頁籤＝這一講的講義＋全課共用的（沒有掛在任何一講上的，標「全課」）；
  // 其他講次的講義收進「其他講次 ▾」下拉，依講次分組，選了才讀。頁籤名稱去掉開頭重複的講名，全名放在 title
  const handoutSection = async (x) => {
    const t = await textOf(x.md);
    const d = CAT.byPath.get(vp(x.md));
    const isPdf = !!x.pdf_key && /\.pdf$/i.test(x.pdf_key);
    const row = h('div', { class: 'row' }, d ? h('a', { class: 'btn quiet', href: pageHref(d.p) }, '單獨開啟') : null);
    const pdfBox = h('div', { class: 'pdf-view hv-pdf' });
    const textBox = h('div', { class: 'hv-text' }, t ? learnHtml(asHtml(LearnText.renderMarkdown(t, x.body_start_line || 1))) : h('p', { class: 'muted' }, '講義文字還沒同步。'));
    const sec = h('section', { class: 'handout' }, h('h3', null, x.handout_title || x.title));
    if (isPdf) {
      const bar = h('div', { class: 'seg-tabs hv-bar', role: 'group', 'aria-label': '原檔或文字版' });
      let loaded = false, failed = false;   // 原檔讀不到：文字版照樣顯示（learn：PDF 未就位就顯示文字版）
      const apply = (v) => {
        bar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.hv === v)));
        const can = s.enabled && gHasToken();
        const wantPdf = v === 'pdf' && can;
        pdfBox.hidden = !wantPdf;
        textBox.hidden = wantPdf;
        note.textContent = v === 'pdf' && !can ? (s.enabled ? '原檔在雲端硬碟，要登入 Google 才讀得到；先顯示文字版。' : '原檔在雲端硬碟，啟用「雲端硬碟影音」並登入後才讀得到；先顯示文字版。') : '';
        if (wantPdf && !loaded) { loaded = true; openDrivePdf(x.pdf_key, row, pdfBox, null).then((ok) => { if (!ok) { failed = true; textBox.hidden = false; } }); }
        if (wantPdf && failed) textBox.hidden = false;
      };
      const note = h('p', { class: 'muted' });
      for (const [v, label, title] of [['pdf', '原檔', '同學或課程提供的原始 PDF'], ['text', '文字版', '整理過的文字版（含更正）']]) {
        bar.append(h('button', { type: 'button', class: 'filter', 'data-hv': v, title, onclick: () => {
          try { localStorage.setItem('om-handout-view', v); } catch (e) { /* 略過 */ }
          apply(v);   // 一次只顯示一份講義；選擇記成偏好，下一份也照這個顯示
        } }, label));
      }
      sec.append(bar, row, note, pdfBox, textBox);
      apply(handoutView());
    } else {
      if (x.pdf_key && s.enabled) row.append(h('button', { type: 'button', class: 'btn', onclick: async () => {
        const f = await driveFind(x.pdf_key, { validate: true }).catch(() => null);
        if (f && f.id) window.open(driveViewUrl(f.id), '_blank', 'noopener');
      } }, svgIcon('external'), '開啟原檔'));
      sec.append(row, textBox);
    }
    return sec;
  };
  panes.handouts = async () => {
    const box = h('div');
    const doc = h('div', { class: 'hc-doc' });
    const show = async (x) => { doc.replaceChildren(h('p', { class: 'muted' }, '載入中…')); doc.replaceChildren(await handoutSection(x)); wireSeek(doc); };
    const trim = (name) => { const lt = l.lesson_title || ''; const n = String(name || ''); return lt && n.startsWith(lt) && n.length > lt.length ? n.slice(lt.length).replace(/^[\s｜|:：-]+/, '') : n; };
    const tabsRow = h('div', { class: 'seg-tabs hc-tabs', role: 'tablist' });
    mineHandouts.forEach((x, k) => tabsRow.append(h('button', { type: 'button', class: 'filter', role: 'tab', 'aria-pressed': String(k === 0), title: x.handout_title || x.title,
      onclick: (e) => { tabsRow.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); if (other) other.value = ''; show(x); } },
      trim(x.handout_title || x.title), sharedIds.has(x.id) ? h('span', { class: 'hc-badge' }, '全課') : null)));
    let other = null;
    if (otherHandouts.length) {
      other = h('select', { class: 'hc-other', 'aria-label': '其他講次的講義' }, h('option', { value: '' }, '其他講次的講義'));
      const groups = new Map();
      for (const { x, lesson } of otherHandouts) { const g = lesson ? `${lesson.order ? lesson.order + '　' : ''}${lesson.lesson_title || lesson.title}` : '其他'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); }
      for (const [g, xs] of groups) other.append(h('optgroup', { label: g }, xs.map((x) => h('option', { value: x.id }, x.handout_title || x.title))));
      other.addEventListener('change', () => {
        const x = c.handouts.find((y) => y.id === other.value);
        if (!x) return;
        tabsRow.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
        show(x);
      });
    }
    box.append(h('div', { class: 'hc-tools' }, tabsRow, other));
    box.append(doc);
    if (mineHandouts.length) await show(mineHandouts[0]);
    else doc.replaceChildren(h('p', { class: 'muted' }, '這一講沒有掛接講義；可從「其他講次」選一份。'));
    return box;
  };
  panes.concepts = () => h('div', null, lconcepts.map((x) => {
    const d = CAT.byPath.get('vault/' + x.path);
    return h('section', { class: 'concept-refs' }, h('h3', null, d ? h('a', { href: pageHref(d.p) }, x.title) : x.title),
      h('ul', { class: 'summary-items' }, x.refs.map((r) => h('li', { 'data-t': r.t_s }, seekBtn(r.t_s), h('span', null, r.snippet)))));
  }));
  panes.notes = async () => {
    const box = h('div');
    // 我的筆記裡「@講次 hh:mm:ss 一句話」的片段：出現在對應講次（learn 同一套錨點）
    if (l.order) {
      const frags = [];
      for (const x of c.notes) for (const line of LearnText.splitlines(await textOf(x.md) || '')) {
        const m = /^\s*(?:[-*]\s+)?@(\S+)\s+(\d{1,2}):(\d{2}):(\d{2})\s*(.*)$/.exec(line);
        if (m && m[1] === l.order) frags.push({ t: (+m[2]) * 3600 + (+m[3]) * 60 + (+m[4]), text: m[5] });
      }
      if (frags.length) box.append(h('section', { class: 'handout' }, h('h3', null, `這一講的筆記片段（${frags.length}）`),
        h('ul', { class: 'summary-items' }, frags.sort((a, b) => a.t - b.t).map((f) => h('li', { 'data-t': f.t }, seekBtn(f.t), h('span', null, f.text))))));
    }
    for (const x of c.notes) {
      const t = await textOf(x.md);
      const d = CAT.byPath.get(vp(x.md));
      box.append(h('section', { class: 'handout' }, h('h3', null, d ? h('a', { href: pageHref(d.p) }, docTitle(d)) : x.md),
        t ? learnHtml(asHtml(LearnText.renderMarkdown(t, x.body_start_line || 1))) : h('p', { class: 'muted' }, '筆記還沒同步。')));
    }
    return box;
  };
  panes.bookmarks = () => {
    const status = h('p', { class: 'status', role: 'status' });
    const list = h('ul', { class: 'bookmarks' });
    const render = () => {
      const rows = bookmarksOf(l.id);
      list.replaceChildren(...(rows.length ? rows.map((b) => {
        const input = h('input', { type: 'text', class: 'bookmark-text', placeholder: '寫一句話（可留白）', 'aria-label': '書籤內容', maxlength: '500' });
        input.value = b.text || '';
        input.addEventListener('change', () => bookmarkPut(b.uid, { ...LREC.bookmarks[b.uid], text: input.value }));
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
        const del = h('button', { type: 'button', class: 'icon-btn del-btn', 'aria-label': '刪除這個書籤', onclick: () => { const was = LREC.bookmarks[b.uid]; LREC.bookmarks[b.uid] = { deleted: true, at: new Date().toISOString() }; lrecSave(); render(); dyToast('已刪除', () => { bookmarkPut(b.uid, was); render(); }); } }, svgIcon('trash'));
        return h('li', { class: 'bookmark' }, seekBtn(Math.floor(b.t_s)), input, del);
      }) : [h('li', { class: 'muted' }, '還沒有書籤。按「＋ 加書籤」：播放中加在正在播的那一秒；沒在播時點一段逐字稿，加在那一段的開頭。')]));
      wireSeek(list);
      if (focusUid) {   // 剛加的那一筆：游標放進它的輸入框
        const row = rows.findIndex((b) => b.uid === focusUid);
        focusUid = null;
        const inp = row >= 0 ? list.querySelectorAll('.bookmark-text')[row] : null;
        if (inp) requestAnimationFrame(() => inp.focus());
      }
    };
    const add = h('button', { type: 'button', class: 'btn primary', onclick: () => {
      if (mine()) { addBookmarkAt(Math.round(playerEl().currentTime * 10) / 10); render(); return; }
      // 沒在播：到逐字稿點一段（只讀不播也能加）
      if (!tabs.some((t) => t[0] === 'transcript')) { status.textContent = '這一講沒有逐字稿，要先播放才知道書籤落在哪一秒。'; return; }
      startPick();
    } }, '＋ 加書籤');
    const copy = h('button', { type: 'button', class: 'btn', onclick: async () => {
      const rows = bookmarksOf(l.id);
      if (!rows.length) { status.textContent = '這一講還沒有書籤可以複製。'; return; }
      const txt = rows.map((b) => bookmarkLine(l, b)).join('\n');
      status.textContent = (await copyText(txt)) ? `已複製 ${rows.length} 行，貼到 Notion 的課程筆記即可；下次同步後會出現在對應的講次旁邊。` : '自動複製失敗：' + txt;
    } }, '複製成筆記格式');
    render();
    return h('div', null, h('div', { class: 'row' }, add, copy), status, list);
  };
  const back = h('button', { type: 'button', class: 'btn back-current', hidden: true });
  // 加書籤：鍵＝新的 uid；focusUid 讓書籤分頁重畫時把游標放進這一筆
  let focusUid = null;
  const addBookmarkAt = (t) => {
    const uid = crypto.randomUUID ? crypto.randomUUID() : gRandom();
    bookmarkPut(uid, { lesson_id: l.id, course_id: c.id, t_s: t, text: '', created_at: new Date().toISOString() });
    focusUid = uid;
    return uid;
  };
  // 選段落加書籤：切到逐字稿，點哪一段就加在那一段的開頭；換分頁或按「取消」就結束
  let pickHint = null;
  const endPick = () => { pane.classList.remove('picking'); if (pickHint) { pickHint.remove(); pickHint = null; } };
  const goTab = async (k) => {
    tabsEl.querySelectorAll('button[role=tab]').forEach((b, j) => b.setAttribute('aria-pressed', String(tabs[j][0] === k)));
    await show(k);
  };
  const startPick = async () => {
    await goTab('transcript');
    if (!pane.querySelector('.seg[data-t]')) { endPick(); return; }
    pane.classList.add('picking');
    pickHint = h('div', { class: 'pick-hint', role: 'status' }, h('span', null, '點一段逐字稿，書籤就加在那一段的開頭。'),
      h('button', { type: 'button', class: 'btn', onclick: () => { endPick(); goTab('bookmarks'); } }, '取消'));
    document.body.append(pickHint);
    sig.addEventListener('abort', endPick, { once: true });
  };
  pane.addEventListener('click', (e) => {
    if (!pane.classList.contains('picking')) return;
    const seg = e.target.closest('.seg[data-t]');
    if (!seg) return;
    e.preventDefault(); e.stopPropagation();   // 點到段落裡的時間戳也算選這一段，不開始播放
    addBookmarkAt(Number(seg.dataset.t));
    endPick();
    goTab('bookmarks');
  }, true);
  const show = async (k) => {
    endPick();
    const fb = document.querySelector('.lesson-right > .find-bar');   // 換分頁：上一頁的標示跟著拿掉
    if (fb) fb.remove();
    setQs('tab', k === 'transcript' ? null : k);
    pane.replaceChildren(await panes[k]());
    wireSeek(pane);
  };
  let cur = qsTab(qs, 'transcript');
  if (!tabs.some((t) => t[0] === cur)) cur = 'transcript';

  const prev = c.lessons[i - 1], next = c.lessons[i + 1];
  // 影片下方的重點刻度（重點與練習應用的時間點）：拿到長度才畫，點了跳過去
  const points = (summary ? summary.sections : []).filter((x) => x.name === '重點' || x.name === '練習應用')
    .flatMap((x) => x.items.filter((it) => it.t_s != null).map((it) => ({ ...it, kind: x.name })));
  const ticks = h('div', { class: 'ticks', hidden: true, 'aria-label': '重點時間' });
  let ticksFor = 0;
  const drawTicks = (dur) => {
    if (!points.length || !dur || dur === ticksFor) return;
    ticksFor = dur;
    // 位置用 element.style 設（CSP 擋 style 屬性，不擋程式設定的樣式）
    ticks.replaceChildren(...points.map((pt) => {
      const b = h('button', { type: 'button', class: 'tick' + (pt.kind === '練習應用' ? ' practice' : ''), 'data-seek': String(pt.t_s),
        'aria-label': `${clock(pt.t_s)} ${pt.text.slice(0, 24)}`, title: `${clock(pt.t_s)} ${pt.text.slice(0, 40)}` });
      b.style.left = `${Math.min(100, Math.max(0, (pt.t_s / dur) * 100)).toFixed(2)}%`;
      return b;
    }));
    ticks.hidden = false;
    wireSeek(ticks);
  };
  // 播完：提示下一講，不自動播
  const endNote = h('div', { class: 'note end-note', hidden: true }, '這一講播完了。',
    next ? h('a', { class: 'btn primary', href: '#/lesson/' + next.id }, `下一講：${next.order ? next.order + '　' : ''}${next.lesson_title || next.title}`) : h('span', null, '這是最後一講。'));
  media.append(ticks, endNote);
  // 講次目錄：同一門課的全部講次，目前這一講標出來（多梯次依系列分組）
  const toc = h('details', { class: 'aux lesson-toc' }, h('summary', null, `講次目錄（${i + 1}／${c.lessons.length}）`));
  let tocSeries = null, tocList = null;
  for (const x of c.lessons) {
    if ((x.series || '') !== tocSeries || !tocList) {
      tocSeries = x.series || '';
      if (new Set(c.lessons.map((y) => y.series || '')).size > 1) toc.append(h('div', { class: 'chapter-head' }, tocSeries || '其他'));
      tocList = h('ol', { class: 'toc-list' });
      toc.append(tocList);
    }
    tocList.append(h('li', { class: x.id === l.id ? 'here' : null }, x.id === l.id
      ? h('span', null, `${x.order ? x.order + '　' : ''}${x.lesson_title || x.title}（這一講）`)
      : h('a', { href: '#/lesson/' + x.id }, `${x.order ? x.order + '　' : ''}${x.lesson_title || x.title}`), progressBadge(x)));
  }
  const nav = h('div', { class: 'doc-nav' },
    prev ? h('a', { class: 'btn', href: '#/lesson/' + prev.id, 'aria-label': `上一講 ${prev.order || ''}` }, svgIcon('back'), prev.order || '上一講') : h('span'),
    h('a', { class: 'btn quiet', href: '#/course/' + encodeURIComponent(c.id) }, '講次目錄'),
    next ? h('a', { class: 'btn', href: '#/lesson/' + next.id, 'aria-label': `下一講 ${next.order || ''}` }, next.order || '下一講', svgIcon('chev')) : h('span'));
  // 講名跟講次列表用同一套整理：章名・日期・剩下的字（例：第一章・6 月 18 日）
  const h1Text = l.lesson_title || l.title;   // 講名維持原標題
  const head = areaColor(h('div', { class: 'doc-head' }, h('nav', { class: 'crumb' }, h('a', { href: '#/course/' + encodeURIComponent(c.id) }, c.title)),
    h('h1', null, h1Text)), null, c.category);
  // iPad 等寬螢幕：左欄播放（固定不捲走）、右欄逐字稿與其他分頁；iPhone 照常單欄（CSS 決定）
  // iPhone：播放區（影片、控制列、重點刻度）釘在頂列下方，頁籤列黏在播放區下方，逐字稿在底下捲動（learn 手機版的做法）
  const left = h('div', { class: 'lesson-left' }, media);
  const tabsEl = tabBar(tabs, cur, show);
  // 「影片｜聲音」那一列放在分頁列上面、不釘住：往下讀逐字稿時捲走，播放區不變高
  const layout = h('div', { class: 'lesson-layout' + (playable ? ' has-player' : '') }, left,
    h('div', { class: 'lesson-right' }, key && (playable || offSpec) ? medRow : null, tabsEl, pane));
  // 標題下只留不重複的資訊：課名已在上方、日期多半已在講名裡；多梯次的課才標梯次
  const subTxt = l.series && l.series !== c.title && !c.title.endsWith(l.series) ? l.series : '';
  setView(head, subTxt ? h('p', { class: 'page-sub' }, subTxt) : null, layout, back, toc, nav);
  const topBar = document.querySelector('.bar');
  const measure = () => {
    layout.style.setProperty('--bar-h', `${Math.round(topBar ? topBar.getBoundingClientRect().height : 0)}px`);
    layout.style.setProperty('--left-h', `${Math.round(left.getBoundingClientRect().height)}px`);
  };
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(measure);
    ro.observe(left); if (topBar) ro.observe(topBar);
    sig.addEventListener('abort', () => ro.disconnect());
  }
  measure();
  fitRateSel(rateSel);   // 畫面放上去之後才量得到字寬
  // 看得到逐字稿的範圍：頂列下緣（iPhone 上再加釘住的播放區與頁籤列）→ 底部分頁列上緣。
  // 用「釘好之後」的高度算，不用當下的位置：頁面還在最上面時播放區還沒釘住，照當下算會捲過頭
  //（跟隨「跳回更早的時間」，原因之一）
  const narrow = window.matchMedia('(max-width: 899px)');
  const visTop = () => {
    const barH = topBar ? topBar.getBoundingClientRect().height : 0;
    if (playable && narrow.matches) return barH + left.getBoundingClientRect().height + tabsEl.getBoundingClientRect().height;
    return Math.max(barH, tabsEl.getBoundingClientRect().bottom);
  };
  const visBottom = () => { const t = document.querySelector('.tabs'); return t ? t.getBoundingClientRect().top : window.innerHeight; };
  const scrollToSeg = (n, smooth) => {
    const r = n.getBoundingClientRect(), top = visTop(), bot = visBottom();
    window.scrollTo({ top: Math.max(0, window.scrollY + r.top - top - Math.max(0, (bot - top - r.height) / 3)), behavior: smooth ? 'smooth' : 'auto' });
  };
  if (!sig.aborted) document.body.classList.add('wide-page');   // 還在準備就已經換頁：不要把別頁撐寬
  sig.addEventListener('abort', () => document.body.classList.remove('wide-page'));
  await show(cur);
  if (startT) {
    const segs = [...pane.querySelectorAll('.seg[data-t]')];
    let target = null;
    for (const n of segs) { if (Number(n.dataset.t) <= startT) target = n; else break; }
    if (target) { target.classList.add('flash'); requestAnimationFrame(() => scrollToSeg(target)); }
  }
  tabsEl.append(findButton(() => pane, { top: visTop }));   // 頁籤列最後面（2026-11-28 從最前面移來：搜尋是動作不是分頁）
  if (findQ && typeof findBar === 'function') findBar(pane, findQ, { top: visTop, from: startT ? [...pane.querySelectorAll('.seg[data-t]')].filter((n) => Number(n.dataset.t) <= startT).pop() : null });

  // 播放畫面：這一講的播放器已經在跑（例如從底部小播放器點回來）就借進來；之後才開的，開好會自己借進來
  PLAYER_SLOT = key ? { name: key, alt: altKeys, el: slot } : null;
  sig.addEventListener('abort', () => { if (PLAYER_SLOT && PLAYER_SLOT.el === slot) PLAYER_SLOT = null; });
  if (mine()) playerAdopt(slot);
  else if (startT && (offE || (s.enabled && gHasToken()))) startAt(startT);   // 從摘要或深連結帶 ?t= 進來：直接開到那一秒

  // 點時間戳：這一講正在播就跳過去；還沒開就從那一秒開始
  function wireSeek(root) {
    root.querySelectorAll('[data-seek]').forEach((b) => {
      b.disabled = !playable;
      b.addEventListener('click', () => {
        const t = Number(b.dataset.seek);
        if (mine()) { const el = playerEl(); el.currentTime = t; el.play().catch(() => {}); } else startAt(t);
      });
    });
  }
  // 逐字稿跟著播放高亮：每段開始時捲到段落開頭；手動捲動（只算逐字稿區，learn 同一套）後 8 秒不搶回；
  // 目前那段不在畫面上時出現「回到 hh:mm:ss」
  let userScrollUntil = 0, active = null;
  const markManual = () => { userScrollUntil = performance.now() + 8000; };
  pane.addEventListener('touchstart', markManual, { passive: true, signal: sig });
  pane.addEventListener('wheel', markManual, { passive: true, signal: sig });
  const segTimes = () => [...pane.querySelectorAll('.seg[data-t]')].map((n) => ({ n, t: Number(n.dataset.t) })).sort((a, b) => a.t - b.t);
  back.addEventListener('click', () => { userScrollUntil = 0; const n = pane.querySelector('.seg.active'); if (n) scrollToSeg(n, true); back.hidden = true; });
  const tick = setInterval(() => {
    paintPlay();
    fold.hidden = !mine() || PLAYER.mode === 'audio' || !!alt;   // 有聲音檔的講次：改用「改聽聲音」，控制列才放得下一行
    swap.hidden = !mine() || !alt;
    if (!swap.hidden) {   // 圖示：要換成的那一種
      const to = playingAlt() ? 'video' : 'audio';
      if (swap.dataset.to !== to) { swap.dataset.to = to; swap.replaceChildren(svgIcon(to)); swap.setAttribute('aria-label', to === 'video' ? '改看影片' : '改聽聲音'); swap.title = swap.getAttribute('aria-label'); }
    }
    back10.hidden = fwd10.hidden = !mine();
    const sel = mine() ? playingAlt() : wantAudio();
    if (medRow.dataset.sel !== String(sel) + mine()) { medRow.dataset.sel = String(sel) + mine(); paintSrc(); }
    if (!mine()) { back.hidden = true; return; }
    const el = playerEl();
    if (Number.isFinite(el.duration)) drawTicks(el.duration);
    endNote.hidden = !el.ended;
    const now = el.currentTime;
    // 找「不超過現在的最後一段」：依時間排序後找（learn 同一套），不依畫面順序提早停
    const segs = segTimes();
    let k = -1;
    for (let lo = 0, hi = segs.length - 1; lo <= hi;) { const mid = (lo + hi) >> 1; if (segs[mid].t <= now) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    const found = k >= 0 ? segs[k].n : null;
    if (found !== active) {
      pane.querySelectorAll('.active').forEach((n) => n.classList.remove('active'));
      if (found) { found.classList.add('active'); if (followBox.checked && performance.now() >= userScrollUntil && !el.paused) scrollToSeg(found, true); }
      active = found;
    }
    const items = [...pane.querySelectorAll('.summary-items li[data-t]')];
    let fi = null;
    for (const it of items) if (Number(it.dataset.t) <= now) fi = it;
    items.forEach((it) => it.classList.toggle('active', it === fi));
    if (active && !el.paused) {
      const box = active.getBoundingClientRect();
      const off = box.bottom < visTop() || box.top > visBottom();
      back.hidden = !off;
      if (off) back.textContent = `回到 ${clock(Number(active.dataset.t))}`;
    } else back.hidden = true;
  }, 500);
  sig.addEventListener('abort', () => clearInterval(tick));
}
/* ── 書籤（照資料契約 bookmarks：鍵＝uid；刪除寫成刪除標記，同步時別台裝置才不會把它帶回來） ── */
function bookmarksOf(lessonId) {
  return Object.entries(LREC.bookmarks).filter(([, b]) => !b.deleted && b.lesson_id === lessonId)
    .map(([uid, b]) => ({ uid, ...b })).sort((a, b) => a.t_s - b.t_s);
}
function bookmarkPut(uid, b) { LREC.bookmarks[uid] = { ...b, at: new Date().toISOString() }; lrecSave(); }
// 「複製成筆記格式」：@講次 hh:mm:ss 一句話——課程筆記用的錨點格式（learn 同一套）
function bookmarkLine(l, b) {
  const text = (b.text || '').replace(/\s+/g, ' ').trim();
  const time = clock(Math.floor(b.t_s));
  if (l.order) return `@${l.order} ${time}${text ? ' ' + text : ''}`;
  return `${time}${text ? ' ' + text : ''}（${l.lesson_title || l.title}${l.date ? '，' + l.date : ''}）`;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) {
    const area = h('textarea', { readonly: true });
    area.value = text; area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.append(area); area.select();
    const ok = document.execCommand && document.execCommand('copy');
    area.remove();
    return !!ok;
  }
}

/* ── 課程內搜尋（learn 的規則：全部課程最多列 200 處並顯示總數；摘要句排前面；筆記保留名額；
   命中逐字稿就連到那一講的那一秒）。先用 App 的全文索引篩出候選檔，再逐行比對 ── */
const SEARCH_MAX = 200, SEARCH_NOTES_QUOTA = 30;
const STAMP_RE = /^\[(\d{2}):(\d{2}):(\d{2})\] /;
async function courseSearch(q, only) {
  const fq = findQuery(q), terms = fq.words;
  if (!terms.length) return { hits: [], total: 0 };
  const { paths } = await search(q);
  const cand = new Set(paths);
  const ci = await courseIndex();
  const has = (line) => fq.hits((line || '').toLowerCase());
  const sum = [], tr = [], notes = [];
  for (const c of only ? [only] : ci.list) {
    for (const l of c.lessons) {
      const p = l.transcript && vp(l.transcript.md);
      if (!p || !cand.has(p)) continue;
      const lines = LearnText.splitlines(await textOf(l.transcript.md) || '');
      const inSum = (n) => l.summary && n >= l.summary.start_line && n <= l.summary.end_line;
      let t = null;
      for (let n = 1; n <= lines.length; n++) {
        const line = lines[n - 1];
        const m = STAMP_RE.exec(line);
        if (m) t = (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]);
        if (n < (l.transcript.body_start_line || 1) && !inSum(n)) continue;
        if (!has(line)) continue;
        if (inSum(n)) {
          const mt = /\[(\d{2}):(\d{2}):(\d{2})\]/.exec(line);
          sum.push({ kind: '摘要', c, l, t: mt ? (+mt[1]) * 3600 + (+mt[2]) * 60 + (+mt[3]) : null, text: line });
        } else tr.push({ kind: '逐字稿', c, l, t, text: line.replace(STAMP_RE, '') });
      }
    }
    for (const x of [...c.notes.map((y) => [y, '筆記']), ...c.handouts.map((y) => [y, '講義'])]) {
      const p = vp(x[0].md);
      if (!p || !cand.has(p)) continue;
      const d = CAT.byPath.get(p);
      for (const line of LearnText.splitlines(await textOf(x[0].md) || '')) if (has(line)) notes.push({ kind: x[1], c, d, text: line });
    }
  }
  const total = sum.length + tr.length + notes.length;
  const keepNotes = notes.slice(0, Math.min(SEARCH_NOTES_QUOTA, notes.length));
  const hits = [...sum, ...tr].slice(0, SEARCH_MAX - keepNotes.length).concat(keepNotes);
  return { hits, total, terms };
}
function markTerms(text, terms) {
  const out = h('span', { class: 'snip' });
  const low = text.toLowerCase();
  let i = 0;
  const at = terms.map((t) => low.indexOf(t)).filter((k) => k >= 0);
  const cut = text.length > 140 && at.length ? Math.max(0, Math.min(...at) - 40) : 0;
  if (cut) { out.append('…'); i = cut; }
  const end = Math.min(text.length, i + 160);
  while (i < end) {
    let best = -1, len = 0;
    for (const t of terms) { const k = low.indexOf(t, i); if (k >= 0 && k < end && (best < 0 || k < best)) { best = k; len = t.length; } }
    if (best < 0) { out.append(text.slice(i, end)); break; }
    out.append(text.slice(i, best), h('mark', null, text.slice(best, best + len)));
    i = best + len;
  }
  if (end < text.length) out.append('…');
  return out;
}
let courseFind = {};
LOCK_HOOKS.push(() => { courseFind = {}; });
function courseSearchBox(only) {
  const input = h('input', { type: 'search', class: 'csearch', enterkeyhint: 'search', placeholder: only ? '搜尋這門課（逐字稿、摘要、講義、筆記）' : '搜尋全部課程', 'aria-label': '搜尋課程' });
  const was = navAgain && courseFind[only || ''];   // 從結果點進去再返回：找的字和結果還在
  const out = (was && was.done && was.out) || h('div', { class: 'csearch-out' });
  const go = async () => {
    const q = input.value.trim();
    const my = courseFind[only || ''] = { q, out };   // out＝結果的區塊，返回時整塊放回來
    if (!q) { out.replaceChildren(); return; }
    out.replaceChildren(h('p', { class: 'muted' }, '搜尋中…'));
    const { hits, total, terms } = await courseSearch(q, only);
    if (courseFind[only || ''] !== my) return;   // 找到一半又換了字
    my.done = true;
    if (!total) { out.replaceChildren(h('p', { class: 'muted' }, `找不到「${q}」。`)); return; }
    out.replaceChildren(h('p', { class: 'muted' }, total > hits.length ? `共 ${total} 處，列出前 ${hits.length} 處（摘要在前、筆記保留名額）。` : `共 ${total} 處。`),
      listOf(hits.map((x) => {
        const qq = encodeURIComponent(terms.join(' '));   // 點進去照樣標出搜尋的詞、捲到命中那一處
        const href = x.l ? `#/lesson/${x.l.id}?t=${x.t || 0}${x.kind === '摘要' ? '&tab=summary' : ''}&q=${qq}` : pageHref(x.d.p) + '?q=' + qq;
        const where = x.l ? `${x.l.order ? x.l.order + '　' : ''}${x.l.lesson_title || x.l.title}` : docTitle(x.d);
        return h('li', null, h('a', { class: 'item', href }, h('span', { class: 't' }, where, h('span', { class: 'kind-tag' }, x.kind)),   // 種類小標籤，同頂列搜尋
          h('span', { class: 'm' }, [x.t != null ? clock(x.t) : null, only ? null : x.c.title].filter(Boolean).join('・')), markTerms(x.text, terms)));
      })));
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); go(); } });
  input.addEventListener('search', go);
  // 結果要在還原位置之前就在畫面上，不然插進來會把位置推走
  if (was) { input.value = was.q; if (!was.done) go(); }
  // 要讀很多逐字稿，不能邊打邊找：框裡放搜尋鈕，看得出要按
  const box = findBox(input);
  box.classList.add('has-go');
  box.append(h('button', { type: 'button', class: 'icon-btn csearch-go', 'aria-label': '搜尋', onclick: () => { input.blur(); go(); } }, svgIcon('search')));
  return h('div', { class: 'csearch-box' }, box, out);
}

// LearnText.renderMarkdown 回傳字串；renderTranscript 回傳 {html}
function asHtml(x) { return typeof x === 'string' ? x : (x && x.html) || ''; }

// 用 media.key 到雲端硬碟找檔，開播放器（帶 meta 才會記進度）
async function openLessonMedia(l, meta, t, isAudio, note, name = l.media.key) {
  if (!gHasToken() || gMinutesLeft() < RENEW_BEFORE_MIN) {
    const why = gHasToken() ? `Google 登入只剩 ${gMinutesLeft()} 分鐘，播到一半會斷，要先續期。` : '要先登入 Google 才能播放這一講。';
    const went = await gLoginAsk(why, { returnHash: location.hash, resume: null }).catch((e) => { note.textContent = e.message; return true; });
    if (!went) note.textContent = '沒有登入，沒開始播。';
    return;
  }
  note.textContent = '在雲端硬碟找檔…';
  try {
    const found = await driveFind(name, { validate: true });
    if (!found) { note.textContent = `雲端硬碟上找不到「${name}」。`; return; }
    const go = async (f) => {
      note.textContent = '';
      await playerOpen(f, { t, mode: isAudio ? 'audio' : undefined, meta });
      const el = playerEl();
      if (el) el.play().catch(() => {});
    };
    if (found.choices) { note.textContent = ''; return driveChooser(found, note, go); }
    await go(found);
  } catch (e) { note.textContent = e.status === 401 ? 'Google 登入已過期，請重新登入。' : '找檔失敗：' + e.message; }
}
const handoutView = () => { try { return localStorage.getItem('om-handout-view') || 'pdf'; } catch (e) { return 'pdf'; } };
// 講義原檔：從雲端硬碟讀進來，用 pdf.js 直接顯示在講義裡（iPhone 頁面內嵌只顯示第一頁）；另給「開新視窗」
async function openDrivePdf(name, row, box, btn) {   // 回傳 true＝原檔顯示出來了
  if (btn) btn.disabled = true;
  box.replaceChildren(h('p', { class: 'muted' }, '從雲端硬碟讀取…'));
  try {
    const f = await driveFind(name, { validate: true });
    if (!f) { box.replaceChildren(h('p', { class: 'muted' }, '雲端硬碟上找不到這份 PDF，下面是文字版。')); return false; }
    if (f.choices) { return new Promise((res) => driveChooser(f, box, () => openDrivePdf(name, row, box, btn).then(res))); }
    const blob = new Blob([await (await driveRead(f.id)).blob()], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    blobUrls.push(url);
    row.append(h('a', { class: 'btn quiet', href: url, target: '_blank', rel: 'noopener' }, '開新視窗'));
    await pdfInto(box, blob);
    return true;
  } catch (e) { box.replaceChildren(h('p', { class: 'note' }, (e.status === 401 ? 'Google 登入已過期，請重新登入；' : '原檔讀取失敗（' + e.message + '）；') + '下面是文字版。')); return false; }
}
// wiki 概念頁：列出課程裡引用這一頁的地方（learn 匯出的 by_page），點了開那一講那一秒
// 概念頁的課程引用（照 learn 的概念頁做）：
// ① 內文裡的 [hh:mm:ss] 變成連結，點了打開那一講、從那一秒開始——learn 匯出檔記了「概念頁第幾行引用哪一講幾秒」
//   （line_no 從檔案第一行算，含前言）；同一行的時間依秒數對上，對不上的照原樣
// ② 最上面「出現在的講次・N 門課 M 處」，依課程分組，每一講一個標籤（取代原本收合的清單）
// ③ 引用課程摘錄的上標註腳照舊打開摘錄筆記（不改成課程頁）
async function conceptCites(d) {
  if (!d.p.startsWith('vault/wiki/')) return null;
  const ex = await learnExport().catch(() => null);
  const refs = ex && ex.concepts && ex.concepts.by_page ? ex.concepts.by_page[d.p.slice(6)] : null;
  if (!refs || !refs.length) return null;
  const ci = await courseIndex();
  const ok = refs.filter((r) => ci && ci.lessonById.get(r.lesson_id));
  if (!ok.length) return null;
  const byLine = new Map();
  for (const r of ok) { if (!byLine.has(r.line_no)) byLine.set(r.line_no, []); byLine.get(r.line_no).push(r); }
  const lessonName = (x) => `${x.lesson.order ? x.lesson.order + ' ' : ''}${x.lesson.lesson_title || x.lesson.title}`;
  const linkify = (body, offset) => body.split('\n').map((line, i) => {
    const rs = byLine.get(i + 1 + offset);
    if (!rs) return line;
    const used = new Set();
    // 行尾的來源〔[[raw/課程摘錄]]〕：點了打開摘錄、標出這一行第一個時間點並捲過去
    const firstTs = (line.match(/\[\d{2}:\d{2}:\d{2}\]/) || [])[0];
    if (firstTs) line = line.replace(/\[\[(raw\/[^\]|#]+)(?:\|([^\]]*))?\]\]/g, (m, target, label) => {
      const x = resolveLink(target, d.p);
      return x ? `<a href="${pageHref(x.p)}?q=${encodeURIComponent(firstTs)}">${md.utils.escapeHtml(label || docTitle(x))}</a>` : m;
    });
    return line.replace(/\[(\d{2}):(\d{2}):(\d{2})\]/g, (m, a, b, c) => {
      const t = (+a) * 3600 + (+b) * 60 + (+c);
      const k = rs.findIndex((r, j) => !used.has(j) && r.t_s === t);
      if (k < 0) return m;
      used.add(k);
      const x = ci.lessonById.get(rs[k].lesson_id);
      return `<a class="ts-cite" href="#/lesson/${encodeURIComponent(rs[k].lesson_id)}?t=${t}" title="${md.utils.escapeHtml(`${x.course.title}｜${lessonName(x)}`)}">${m}</a>`;
    });
  }).join('\n');
  const groups = [];
  for (const r of ok) {
    const x = ci.lessonById.get(r.lesson_id);
    let g = groups.find((y) => y.c.id === x.course.id);
    if (!g) groups.push(g = { c: x.course, n: new Map() });
    g.n.set(r.lesson_id, (g.n.get(r.lesson_id) || 0) + 1);
  }
  const where = h('section', { class: 'concept-where' },
    h('div', { class: 'sec-title' }, h('span', null, `出現在的講次・${groups.length} 門課 ${ok.length} 處`)),
    groups.map((g) => h('p', null, h('a', { class: 'where-course', href: '#/course/' + encodeURIComponent(g.c.id) }, g.c.title),
      [...g.n].sort((p, q) => g.c.lessons.findIndex((l) => l.id === p[0]) - g.c.lessons.findIndex((l) => l.id === q[0])).map(([id, n]) => {
        const x = ci.lessonById.get(id);
        return h('a', { class: 'tag where-lesson', href: '#/lesson/' + encodeURIComponent(id), title: lessonName(x) },
          `${x.lesson.order || x.lesson.date || ''} ${x.lesson.lesson_title || x.lesson.title}`.trim() + (n > 1 ? `・${n}` : ''));
      }))));
  return { linkify, where };
}
// 原始筆記裡的 [hh:mm:ss]：連到那一講的那一秒。誰的時間點、對到哪一講：
// - 逐字稿原文頁：就是它自己那一講
// - 講義、課後筆記：課程索引記它只屬於一講時，連到那一講（橫跨多講、或索引沒記的不猜）
// - 其他頁（課程摘錄，登記不登記都算）：每一節「## <講次代號> 講名」下第一個連結是那一講的 Notion 頁，
//   對回講次（learn concepts.py 同一套對法；講次 id 就是 Notion 頁 id），只連那一節裡的時間點；對不到的節照原樣
// 外部講座的筆記沒有能從某一秒開始播的連結，不做
const TS_RE = /\[(\d{2}):(\d{2}):(\d{2})\]/g;
const NOTION_ID_RE = /(?<![0-9a-f])([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9a-f])/;
function tsLinks(line, lesson) {
  const id = encodeURIComponent(lesson.id);
  return line.replace(TS_RE, (m, a, b, c) =>
    `<a class="ts-cite" href="#/lesson/${id}?t=${(+a) * 3600 + (+b) * 60 + (+c)}" title="${md.utils.escapeHtml(lessonName(lesson))}">${m}</a>`);
}
async function digestCites(d) {
  if (!/^vault\/(raw|self)\//.test(d.p)) return null;
  const ci = await courseIndex();
  if (!ci) return null;
  const kind = typeof docKindOf === 'function' ? docKindOf(d.p) : null;
  const one = kind && kind.label === '逐字稿' ? kind.lesson
    : kind && (kind.label === '講義' || kind.label === '摘要') && kind.lessons.length === 1 ? kind.lessons[0] : null;
  if (one) return { linkify: (body) => body.split('\n').map((line) => tsLinks(line, one)).join('\n'), where: null };
  const linkify = (body) => {
    let lesson = null, seenLink = false;
    return body.split('\n').map((line) => {
      if (/^## \S+/.test(line)) { lesson = null; seenLink = false; return line; }
      if (!seenLink && /https:\/\//.test(line)) {
        seenLink = true;
        const m = NOTION_ID_RE.exec(line);
        const x = m && ci.lessonById.get(m[1].replace(/-/g, ''));
        lesson = x ? x.lesson : null;
      }
      return lesson ? tsLinks(line, lesson) : line;
    }).join('\n');
  };
  return { linkify, where: null };
}
// 文章頁上的逐字稿：給一個「講次頁」按鈕（課程索引已載入時）
// 逐字稿路徑 → 講次（全站搜尋用：命中逐字稿就連到那一講的那一秒）
async function transcriptLessons() {
  const ci = await courseIndex();
  if (!ci) return null;
  if (!ci.byTranscript) {
    ci.byTranscript = new Map();
    for (const x of ci.lessonById.values()) if (x.lesson.transcript) ci.byTranscript.set(vp(x.lesson.transcript.md), x);
  }
  return ci.byTranscript;
}
// 逐字稿正文裡符合搜尋（findQuery）的行：回傳第一處的秒數與那一行，加上總共幾處（courseSearch 的逐行規則）
function transcriptHits(text, fq, lesson) {
  const lines = LearnText.splitlines(text || '');
  const start = (lesson.transcript && lesson.transcript.body_start_line) || 1;
  let t = null, first = null, n = 0;
  for (let i = 1; i <= lines.length; i++) {
    const m = STAMP_RE.exec(lines[i - 1]);
    if (m) t = (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]);
    if (i < start) continue;
    if (!fq.hits(lines[i - 1].toLowerCase())) continue;
    n++;
    if (!first) first = { t: t || 0, text: lines[i - 1].replace(STAMP_RE, '') };
  }
  return first ? { ...first, n } : null;
}
function lessonHitLink(x, hit, terms) {
  const l = x.lesson;
  return h('li', null, areaColor(h('a', { class: 'item', href: `#/lesson/${encodeURIComponent(l.id)}?t=${hit.t}&q=${encodeURIComponent(terms.join(' '))}` },
    h('span', { class: 't' }, `${l.order ? l.order + '　' : ''}${l.lesson_title || l.title}`, h('span', { class: 'kind-tag' }, '講次')),
    h('span', { class: 'm' }, `${x.course.title}・${clock(hit.t)}${hit.n > 1 ? `・這一講共 ${hit.n} 處` : ''}`),
    markTerms(hit.text, terms.map((t) => t.toLowerCase()))), null, x.course.category));
}
// 課程裡的每一頁是哪一種（逐字稿／講義／摘要／課程筆記／整門課摘要）、屬於哪門課、哪幾講：
// 清單與搜尋結果在標題旁標出種類，文章頁連回課程頁與講次頁。
// 來源是 _courses.json（/sync 產生的既有索引），不改 Notion 標題與檔名
let DOC_KIND = null;
async function docKinds() {
  if (DOC_KIND) return DOC_KIND;
  const ci = await courseIndex();
  if (!ci) return null;
  const m = new Map();
  for (const c of ci.list) {
    for (const l of c.lessons) if (l.transcript) m.set(vp(l.transcript.md), { label: '逐字稿', c, lessons: [l], lesson: l });
    for (const x of c.handouts) {
      const ls = c.lessons.filter((l) => (l.handout_ids || []).includes(x.id));
      m.set(vp(x.md), { label: x.kind === 'summary' ? '摘要' : '講義', c, lessons: ls });
    }
    for (const x of c.notes) if (!m.has(vp(x.md))) m.set(vp(x.md), { label: '課程筆記', c, lessons: [] });
    for (const dg of c.digests || []) if (dg.raw) m.set('vault/' + dg.raw + '.md', { label: '整門課摘要', c, lessons: [] });
  }
  return (DOC_KIND = m);
}
const docKindOf = (p) => (DOC_KIND && DOC_KIND.get(p)) || null;
const lessonName = (l) => `${l.order ? l.order + '　' : ''}${l.lesson_title || l.title}`;
function lessonLinkFor(p) {
  if (!COURSES) return null;
  for (const [id, x] of COURSES.lessonById) if (x.lesson.transcript && vp(x.lesson.transcript.md) === p) return '#/lesson/' + id;
  return null;
}
