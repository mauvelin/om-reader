// OM Reader——日記與記帳的儲存與同步（畫面在 daily.js）。
// 資料放在另一個私有 repo，和唯讀的資料包分開，也用另一把只授權那個 repo 的 token：
//   config.json              選項（分類、付款方式、每天的紀錄有哪些項目）；App 只讀
//   log/<年-月>/<裝置>.json   這台裝置在那個月新增或改過的內容；每台只寫自己的檔，所以不會互相覆蓋
//   log/<年>-01/notion.json  以前在別的地方記的，一次匯入；每一則有 old: true，App 只讀，要改就另存一版在自己的檔
//   inbox/<任意>.json         捷徑送來的單則內容；App 只讀
//   calendar/…                行程的備份，App 只讀（week.js）
// 同一則（id 相同）有好幾個版本時，at 最新的勝出。seen＝改這一版時看過各台裝置的哪一版；
// 勝出的那一版沒看過的其他版本＝兩台同時改，兩版都留著給使用者選，不自動丟掉。
// 存檔先寫進這台裝置（加密）再送出；沒有網路就留著，下次打開或連上網路再送。
'use strict';

const DY_ID = /^[A-Za-z0-9_-]{1,80}$/;
const DY_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DY_FILE = /^(?:log\/\d{4}-\d{2}\/[a-z0-9-]{1,40}|inbox\/[^/]+)\.json$/;
const DY_KINDS = new Set(['jot', 'review', 'daily', 'expense', 'view', 'week', 'mark']);   // view＝使用者自己存的查帳視圖（title 是名稱、text 是條件的 JSON）；week＝一週寫的三件事（field）；mark＝某個行程有沒有做（ref 是行程的 id、title 是原因）
// config.json 沒有寫的部分用這份通用的預設
const DY_DEFAULTS = {
  review_question: '今天有什麼想留下來的？',
  daily: [{ id: 'exercise', label: '運動', type: 'check' }, { id: 'thanks', label: '感恩', type: 'text' }],
  categories: [{ id: 'Food', label: '餐飲' }, { id: 'Transportation', label: '交通' }, { id: 'Household', label: '居家' },
    { id: 'Shopping', label: '購物' }, { id: 'Health', label: '健康' }, { id: 'Learning', label: '學習' },
    { id: 'Entertainment', label: '娛樂' }, { id: 'Other', label: '其他' }],
  payments: [{ id: 'Cash', label: '現金' }, { id: 'Card', label: '信用卡' }, { id: 'Mobile', label: '行動支付' }],
  quick: [],   // 記一筆最上面的快記按鈕：{ title, cat }
};
// own＝這台寫的（月 → id → 內容）；extra＝這台的檔裡這一版 App 還不認得的項目（原樣留著、原樣送回）；remote＝別台與捷徑的檔（路徑 → { sha, items }）；dirty＝還沒送出的月 → 變動序號
let DY = null;
let dyLoading = null;
let dyMerged = null;
let dyTimer = null;
let dyRunning = null;
let dyAgain = false;
let dyWrites = Promise.resolve();
const DYS = { last: null, listeners: new Set() };
LOCK_HOOKS.push(() => { DY = null; dyLoading = null; dyMerged = null; clearTimeout(dyTimer); DYS.last = null; });
UNLOCK_HOOKS.push(async () => { dySoon(800); });

const dyPad = (n) => String(n).padStart(2, '0');
const dyDay = (d = new Date()) => `${d.getFullYear()}-${dyPad(d.getMonth() + 1)}-${dyPad(d.getDate())}`;
const dyRand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
const dyNotify = () => { for (const f of [...DYS.listeners]) { try { f(); } catch (e) { /* 略過 */ } } };

async function dyLoad() {
  if (DY) return DY;
  if (!KEY) throw new Error('已上鎖，這次沒有存');
  if (!dyLoading) {
    const mine = dyLoading = (async () => {
      const rec = await kvGet('daily');
      const v = rec ? JSON.parse(td.decode(await open_(rec))) : {};
      const st = { device: v.device || `${DEV_KIND.toLowerCase()}-${dyRand(3)}`, own: v.own || {}, ownSha: v.ownSha || {}, remote: v.remote || {},
        extra: v.extra || {}, dirty: v.dirty || {}, rev: v.rev || 0, config: v.config || null, configSha: v.configSha || null, drafts: Object.fromEntries(Object.entries(v.drafts || {}).filter(([, d]) => d.t)), lastPay: v.lastPay || null, at: v.at || 0, gen: v.gen || 0 };
      // App 更新後認得了以前不認得的項目：移回一般內容
      for (const [m, items] of Object.entries(st.extra)) {
        for (const [k, e] of Object.entries(items)) if (dyValid(e)) { dyPlace(st, m, e); delete items[k]; }
      }
      if (dyLoading === mine && KEY) DY = st;   // 讀到一半上鎖：不留在記憶體
      return st;
    })().finally(() => { dyLoading = null; });
  }
  return dyLoading;
}
// 依序寫入；回傳後才算存好。另記一個不含內容的「幾則還沒送出」，給上鎖時的刪除確認用。
// 同一台裝置開了兩個視窗時，另一個視窗可能先寫過（gen 不同）：先把它寫的併進來，才不會蓋掉。
// 「讀出來、併進去、寫回去」整段鎖住，兩個視窗輪流做；三個值在同一個交易裡寫，不會只寫到一半
const dyLock = (fn) => (navigator.locks ? navigator.locks.request('om-daily', fn) : fn());
async function dyPull(st, key) {   // 另一個視窗寫過就併進來
  const gen = (await kvGet('daily-gen')) || 0;
  if (gen === st.gen) return;
  const rec = await kvGet('daily');
  if (rec) dyAbsorb(st, JSON.parse(td.decode(await open_(rec, key))));
  st.gen = gen;
}
function dyPersist() {
  const st = DY, key = KEY;
  const job = dyWrites.then(() => dyLock(async () => {
    if (!key || !st) throw new Error('已上鎖，這次沒有存');
    await dyPull(st, key);
    st.gen++;
    const n = dyPending(st), g = st.gen;
    const ct = await seal(te.encode(JSON.stringify(st)), key);
    const d = await db();
    const tx = d.transaction('kv', 'readwrite'), kv = tx.objectStore('kv');
    kv.put(ct, 'daily'); kv.put(g, 'daily-gen'); kv.put(n, 'daily-pending');
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
  }));
  dyWrites = job.catch(() => {});
  return job;
}
// 放進這台的內容。同一則在這台只留一份：別的月份有舊的就拿掉（那個月也要重送），有更新的就不放
function dyPlace(st, m, e) {
  for (const [k, items] of Object.entries(st.own)) {
    const old = items[e.id];
    if (!old) continue;
    if (dyT(old) >= dyT(e)) return false;
    if (k !== m) { delete items[e.id]; st.dirty[k] = ++st.rev; }
  }
  (st.own[m] = st.own[m] || {})[e.id] = e;
  return true;
}
function dyAbsorb(st, v) {
  st.rev = Math.max(st.rev, v.rev || 0);
  for (const [m, items] of Object.entries(v.own || {})) {
    for (const e of Object.values(items)) if (dyPlace(st, m, e) && e._r) { e._r = ++st.rev; st.dirty[m] = st.rev; }
  }
  for (const m of Object.keys(v.dirty || {})) if (!st.dirty[m]) st.dirty[m] = ++st.rev;
  for (const [m, items] of Object.entries(v.extra || {})) st.extra[m] = Object.assign({}, items, st.extra[m]);
  for (const [k, d] of Object.entries(v.drafts || {})) if (!st.drafts[k] || d.at > st.drafts[k].at) st.drafts[k] = d;
  if (!st.lastPay) st.lastPay = v.lastPay || null;
  dyMerged = null;
}
// 還沒送出的則數：變動序號比上次送出的新
function dyPending(st = DY) {
  if (!st) return 0;
  let n = 0;
  for (const items of Object.values(st.own)) for (const e of Object.values(items)) if (e._r) n++;
  return n;
}
const dyConfig = () => Object.assign({}, DY_DEFAULTS, (DY && DY.config) || {});

/* ── 合併 ── */
function dyValid(e) {
  if (!e || typeof e !== 'object' || !DY_ID.test(e.id || '') || !DY_KINDS.has(e.kind) || !DY_DAY.test(e.day || '')) return false;
  if (Number.isNaN(Date.parse(e.at || e.created_at))) return false;
  if (e.deleted) return true;
  if (e.kind === 'expense') return typeof e.amount === 'number' && Number.isFinite(e.amount) && e.amount > 0;
  if (e.kind === 'daily') return typeof e.field === 'string' && (typeof e.value === 'string' || typeof e.value === 'boolean' || (Array.isArray(e.value) && e.value.every((x) => typeof x === 'string')));
  return typeof e.text === 'string';
}
const dyT = (e) => Date.parse(e.at || e.created_at);
function dySame(a, b) {
  const pick = (e) => JSON.stringify([!!e.deleted, e.day, e.text || '', e.value == null ? '' : e.value, e.amount || 0, e.cat || '', e.pay || '', e.title || '']);
  return pick(a) === pick(b);
}
function dyMerge(versions) {   // [[裝置, 內容], …] → Map(id → { e, rivals })
  const by = new Map();
  for (const [dev, e] of versions) {
    if (!dyValid(e)) continue;
    if (!by.has(e.id)) by.set(e.id, new Map());
    const devs = by.get(e.id), had = devs.get(dev);   // 同一台只看最新的那一份
    if (!had || dyT(e) > dyT(had)) devs.set(dev, e);
  }
  const out = new Map();
  for (const [id, devs] of by) {
    const list = [...devs];
    list.sort((a, b) => dyT(b[1]) - dyT(a[1]) || (b[1].deleted ? 1 : 0) - (a[1].deleted ? 1 : 0) || (a[0] < b[0] ? 1 : -1));
    const win = list[0][1];
    const saw = win.seen || {};
    const rivals = list.slice(1).filter(([dev, e]) => !(dyT(e) <= Date.parse(saw[dev])) && !dySame(e, win)).map((x) => x[1]);
    out.set(id, { e: win, rivals, list });
  }
  return out;
}
const dyFrom = (path) => (path.startsWith('log/') ? path.slice(12, -5) : 'inbox');
function dyAll() {
  if (!dyMerged) {
    const v = [];
    for (const items of Object.values(DY.own)) for (const e of Object.values(items)) v.push([DY.device, e]);
    for (const [p, f] of Object.entries(DY.remote)) for (const e of Object.values(f.items)) v.push([dyFrom(p), e]);
    dyMerged = dyMerge(v);
  }
  return dyMerged;
}
// 看得到的內容：刪掉的不列；但「一邊刪、一邊改」要列出來讓使用者選
const dyList = (pred) => [...dyAll().values()].filter((x) => (!x.e.deleted || x.rivals.length) && pred(x.e));

/* ── 新增、修改、刪除 ── */
const dyNewId = (kind) => `${kind}-${dyDay().replace(/-/g, '')}-${dyRand(6)}`;
// 現在看得到的是各台的哪一版。打開來改的時候先記下，存檔時才知道中間有沒有別的版本進來
function dyBase(id) {
  const cur = dyAll().get(id), seen = {};
  const saw = (dev, at) => { if (!(Date.parse(seen[dev]) >= Date.parse(at))) seen[dev] = at; };
  for (const [dev, e] of cur ? cur.list : []) { saw(dev, e.at || e.created_at); for (const [d, at] of Object.entries(e.seen || {})) saw(d, at); }
  return seen;
}
const dyMonth = (iso) => new Date(iso).toISOString().slice(0, 7);   // 放進哪個月的檔：固定用 UTC，人到別的時區也不會換檔
const dyWarned = new Set();
// base＝開始改的時候看到的版本（dyBase 的結果）；沒給就當作看著最新的內容改
async function dySave(e, base) {
  await dyLoad();
  const st = DY, key = KEY;
  if (key && st) await dyLock(() => dyPull(st, key));
  if (!KEY || !DY) throw new Error('已上鎖，這次沒有存');
  const cur = dyAll().get(e.id);
  const mine = cur && (cur.list.find(([dev]) => dev === DY.device) || [])[1];
  const now = Date.now();
  const rec = Object.assign({}, e);
  rec.v = 1;
  rec.created_at = (cur && cur.e.created_at) || e.created_at || new Date(now).toISOString();
  // 時鐘比別台慢時，仍要排在自己看過的版本之後
  rec.at = new Date(Math.max(now, (cur ? dyT(cur.e) : 0) + 1)).toISOString();
  const { [DY.device]: own, ...seen } = base || dyBase(e.id);
  // 這台只留一份，所以另一個視窗剛改過的會被取代：先講，再按一次才存
  if (base && mine && !(dyT(mine) <= Date.parse(own)) && !dySame(mine, rec) && !dyWarned.has(e.id + mine.at)) {
    dyWarned.add(e.id + mine.at);
    throw new Error(`這一則剛在${HERE}的另一個視窗改過。再按一次，就用這裡的內容取代。`);
  }
  if (Object.keys(seen).length) rec.seen = seen; else delete rec.seen;
  rec._r = ++DY.rev;
  if (!dyValid(rec)) throw new Error('內容不完整，沒有存');
  const m = dyMonth(rec.created_at);
  dyPlace(DY, m, rec);
  DY.dirty[m] = DY.rev;
  dyMerged = null;
  await dyPersist();
  dySoon();
  dyNotify();
  return rec;
}
const dyDelete = (e, base) => dySave({ id: e.id, kind: e.kind, day: e.day, field: e.field, created_at: e.created_at, deleted: true }, base);

/* ── 草稿：打到一半上鎖或被系統關掉，回來還在 ── */
// 每份草稿記著時間（兩個視窗比新舊）和開始改時看到的版本（base）；清掉的也先留一筆空的，才不會被另一個視窗帶回來
let dyDraftTimer = null;
const dyDraftOf = (key) => { const d = DY.drafts[key]; return d && d.t ? d : null; };
function dyDraft(key, value, base) {
  if (!DY || (!value && !DY.drafts[key])) return;
  DY.drafts[key] = value ? { t: value, at: Date.now(), base } : { t: '', at: Date.now() };
  clearTimeout(dyDraftTimer);
  dyDraftTimer = setTimeout(() => { if (DY && KEY) dyPersist().catch(() => {}); }, 500);
}

/* ── GitHub ── */
async function dyConn() {
  const c = (await kvGet('daily-conn')) || {};
  return { repo: c.repo || '', token: c.tok && KEY ? td.decode(await open_(c.tok)) : null };
}
async function dySetConn(repo, token) { await kvSet('daily-conn', { repo, tok: token ? await seal(te.encode(token)) : null }); }
const dyB64 = (s) => { let b = ''; for (const c of te.encode(s)) b += String.fromCharCode(c); return btoa(b); };
class DailyRepo {
  constructor(repo, token) {
    this.repo = repo; this.token = token;
    // 開發用：只在 localhost，改打同源的假 API
    this.base = repo === 'local/daily' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? './dev-gh' : 'https://api.github.com';
  }
  async api(path, opt = {}) {
    const headers = { Accept: opt.accept || 'application/vnd.github+json', Authorization: 'Bearer ' + this.token, 'X-GitHub-Api-Version': '2022-11-28' };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30000);
    try {
      const res = await fetch(`${this.base}/repos/${this.repo}${path}`, { method: opt.method || 'GET', headers, body: opt.body, signal: ctl.signal,
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) {
        const err = new Error(`GitHub HTTP ${res.status}`);
        err.status = res.status;
        err.rateLimited = (res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0';
        throw err;
      }
      return opt.raw ? await res.text() : await res.json();
    } finally { clearTimeout(timer); }
  }
  // 寫入前一定先確認 repo 是私有的
  async check() {
    const r = await this.api('');
    if (r.private !== true) throw new Error('這個 repo 是公開的，日記和記帳不會寫進去。請換成私有 repo。');
    return r.default_branch || 'main';
  }
  async tree(branch) {
    try {
      const t = await this.api(`/git/trees/${encodeURIComponent(branch)}?recursive=1`);
      if (t.truncated) throw new Error('檔案太多，清單被截斷');
      return t.tree.filter((e) => e.type === 'blob');
    } catch (e) { if (e.status === 409 || e.status === 404) return []; throw e; }   // 空的 repo
  }
  async blob(sha) { return this.api(`/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json', raw: true }); }
  async put(path, text, sha) {
    const body = { message: 'sync', content: dyB64(text) };
    if (sha) body.sha = sha;
    return (await this.api(`/contents/${enc(path)}`, { method: 'PUT', body: JSON.stringify(body) })).content.sha;
  }
}
function dyParse(text, path) {
  let d = null;
  try { d = JSON.parse(text); } catch (e) { return null; }
  const list = path.startsWith('inbox/') ? [['', d]] : d && d.format === 'om-daily' && d.version === 1 && d.items ? Object.entries(d.items) : null;
  if (!list) return null;
  const items = {}, extra = {};
  for (const [k, e] of list) { if (dyValid(e)) items[e.id] = e; else extra[k] = e; }
  return { items, extra, bad: Object.keys(extra).length };
}
const dyBody = (month) => {
  const own = DY.own[month] || {};
  // 不認得的項目原樣送回；同一則這台後來有改過的，用改過的
  const keep = Object.entries(DY.extra[month] || {}).filter(([k, e]) => !own[k] || !(e && dyT(e) < dyT(own[k])));
  const all = Object.assign({}, own, Object.fromEntries(keep));
  return JSON.stringify({ format: 'om-daily', version: 1, device: DY.device, month,
    items: Object.fromEntries(Object.keys(all).sort().map((k) => { const e = all[k]; if (!e || typeof e !== 'object' || Array.isArray(e)) return [k, e]; const { _r, ...rest } = e; return [k, rest]; })) }, null, 1) + '\n';
};

async function dySyncOnce() {
  if (!KEY) return null;
  const st = await dyLoad();
  const alive = () => KEY && DY === st;
  const c = await dyConn();
  if (!c.repo || !c.token || !alive()) return (DYS.last = { off: true });
  const own = (m) => `log/${m}/${st.device}.json`;
  try {
    const gh = new DailyRepo(c.repo, c.token);
    const tree = await gh.tree(await gh.check());
    if (!alive()) return null;
    const paths = new Map(tree.map((e) => [e.path, e.sha]));
    const bad = [];
    // 讀：別台與捷徑的檔，只抓有變的
    const want = tree.filter((e) => DY_FILE.test(e.path) && !e.path.endsWith(`/${st.device}.json`) && (st.remote[e.path] || {}).sha !== e.sha);
    let next = 0, fail = null;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (!fail && next < want.length) {
        const e = want[next++];
        try {
          const p = dyParse(await gh.blob(e.sha), e.path);
          // 讀不懂的檔：留著上一份讀得懂的，不當成空的
          if (!p) bad.push(e.path); else { if (p.bad) bad.push(e.path); st.remote[e.path] = { sha: e.sha, items: p.items }; }
        } catch (err) { fail = err; }
      }
    }));
    if (fail) throw fail;
    if (!alive()) return null;
    // 讀過的檔從 repo 拿掉了：裡面的內容在別的檔都找得到（例如收件匣整理進月份檔）才放掉，不然留著，不讓它默默消失
    const there = new Set();
    for (const [p, f] of Object.entries(st.remote)) if (paths.has(p)) for (const id of Object.keys(f.items)) there.add(id);
    for (const items of Object.values(st.own)) for (const id of Object.keys(items)) there.add(id);
    for (const [p, f] of Object.entries(st.remote)) if (!paths.has(p) && Object.keys(f.items).every((id) => there.has(id))) delete st.remote[p];
    const cs = paths.get('config.json');
    if (cs && cs !== st.configSha) {
      try { const v = JSON.parse(await gh.blob(cs)); st.config = v; st.configSha = cs; } catch (e) { if (e.status) throw e; bad.push('config.json'); }
    }
    // 自己的檔被同一台的另一個視窗寫過：也併進來
    for (const e of tree) {
      const m = (/^log\/(\d{4}-\d{2})\//.exec(e.path) || [])[1];
      if (!m || e.path !== own(m) || st.dirty[m] || st.ownSha[m] === e.sha) continue;
      const p = dyParse(await gh.blob(e.sha), e.path);
      if (!p) { bad.push(e.path); continue; }
      if (p.bad) bad.push(e.path);
      st.extra[m] = p.extra;
      dyAbsorb(st, { own: { [m]: p.items } });
      st.ownSha[m] = e.sha;
    }
    dyMerged = null;
    // 寫：每個月一個檔，依序送
    for (let m; (m = Object.keys(st.dirty)[0]);) {   // 送的途中也可能多出要送的月份
      for (let tries = 0; ; tries++) {
        if (!alive()) return null;
        const rev = st.rev;
        let sha = paths.get(own(m)) || null;
        if (sha && sha !== st.ownSha[m]) {   // 遠端的自己的檔和記得的不同（回應沒收到、另一個視窗寫過）：先併進來再寫
          const p = dyParse(await gh.blob(sha), own(m));
          if (!p) throw new Error('遠端的檔案讀不懂，先不覆蓋：' + own(m));
          if (!alive()) return null;
          st.extra[m] = p.extra;
          dyAbsorb(st, { own: { [m]: p.items } });
        }
        try {
          sha = await gh.put(own(m), dyBody(m), sha);
        } catch (e) {
          if ((e.status === 409 || e.status === 422) && tries < 3) {
            for (const t of await gh.tree(await gh.check())) paths.set(t.path, t.sha);
            continue;
          }
          throw e;
        }
        if (!alive()) return null;
        st.ownSha[m] = sha; paths.set(own(m), sha);
        for (const e of Object.values(st.own[m] || {})) if (e._r && e._r <= rev) delete e._r;
        if (st.dirty[m] <= rev) { delete st.dirty[m]; break; }   // 送的途中又改了：再送一次
      }
    }
    st.at = Date.now();
    await dyPersist();
    // 行程另外存；讀不到不算日記同步失敗，下次再試
    if (alive()) await calPull(gh, tree).catch(() => {});
    if (!alive()) return null;
    DYS.last = { ok: true, at: st.at, bad };
  } catch (e) {
    if (!alive()) return null;
    await dyPersist().catch(() => {});
    DYS.last = { ok: false, at: Date.now(), msg: e.status === 401 ? 'token 無效或已過期，請到「同步」貼上新的。'
      : e.status === 404 ? '找不到日記的 repo：名稱錯了，或 token 沒有授權。'
        : e.rateLimited ? 'GitHub 這一小時的額度用完了，晚點會再送。'
          : e.status >= 500 ? 'GitHub 暫時沒有回應，晚點會再送。'
          : e.status === 403 ? 'token 沒有寫入權限（Contents 要選 Read and write）。'
            : e instanceof TypeError || e.name === 'AbortError' ? '現在連不上網路，連上後會再送。' : e.message || String(e) };
  }
  return DYS.last;
}
async function dySync() {
  if (dyRunning) { dyAgain = true; return dyRunning; }
  clearTimeout(dyTimer);
  dyRunning = dySyncOnce().finally(() => { dyRunning = null; dyNotify(); });
  const r = await dyRunning;
  if (dyAgain) { dyAgain = false; return dySync(); }
  return r;
}
function dySoon(ms = 1500) { clearTimeout(dyTimer); dyTimer = setTimeout(() => { if (KEY) dySync().catch(() => {}); }, ms); }
window.addEventListener('online', () => dySoon(500));
document.addEventListener('visibilitychange', () => {
  if (!KEY || !DY) return;
  if (document.visibilityState === 'hidden') { clearTimeout(dyDraftTimer); dyPersist().catch(() => {}); if (Object.keys(DY.dirty).length) dySync().catch(() => {}); } else dySoon(500);
});
