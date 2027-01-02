// OM Reader——外殼：設定與同步頁、開啟鎖畫面、路由、頂列與明暗，最後啟動。
'use strict';

async function wipeAll() {
  playerClose();
  gForget();
  await forgetKey().catch(() => {});
  lockNow();
  const d = await db(); d.close(); dbp = null;
  await new Promise((res) => { const r = indexedDB.deleteDatabase(DB_NAME); r.onsuccess = r.onerror = r.onblocked = res; });
}

// Google 雲端硬碟：狀態與登入鈕在上；啟用、用戶端 ID、用檔名測試收進「設定」（還沒填用戶端 ID 才自動展開）
async function googleSection() {
  const s = await gSettings();
  const out = h('p', { class: 'status', role: 'status' });
  if (G.lastReturn) { out.textContent = G.lastReturn.ok ? 'Google 登入成功。' : '登入沒有成功：' + G.lastReturn.error; G.lastReturn = null; }
  const enable = h('input', { type: 'checkbox', id: 'g-enable' });
  enable.checked = s.enabled;
  enable.addEventListener('change', async () => { await gSaveSettings({ enabled: enable.checked }); if (!enable.checked) { playerClose(); gForget(); } route(); });
  const enableRow = h('label', { class: 'check', for: 'g-enable' }, enable, '啟用：在 App 裡播放雲端硬碟的影音、讀講義原檔、同步學習紀錄');
  if (!s.enabled) return [secTitle('Google 雲端硬碟'), h('div', { class: 'card' }, enableRow,
    h('p', { class: 'muted' }, '關閉中。啟用後才會出現 Google 登入、播放器與學習紀錄同步；關閉時會丟掉記憶體裡的 Google 登入。'))];
  // 用戶端 ID 做成「帳號＋密碼」一組：iOS 的密碼管理才會問要不要存，重裝 App 後點這格就能用鑰匙圈填。
  // 帳號固定是「Google OAuth 用戶端 ID」，和資料 repo／token 那一筆分得開
  const clientUser = h('input', { id: 'g-client-user', type: 'text', name: 'username', autocomplete: 'username', readonly: true,
    class: 'keychain-user', value: 'Google OAuth 用戶端 ID', 'aria-label': '密碼管理裡這一筆的名稱' });
  const client = h('input', { id: 'g-client', type: 'password', name: 'password', autocomplete: 'current-password', autocapitalize: 'off', spellcheck: 'false',
    placeholder: s.client ? '（已存，留空表示不變）' : '….apps.googleusercontent.com' });
  const saveBtn = h('button', { type: 'submit', class: 'btn' }, '儲存用戶端 ID');
  const clientForm = h('form', { class: 'keychain-form', autocomplete: 'on' });
  clientForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = client.value.trim();
    if (!/\.apps\.googleusercontent\.com$/.test(v)) { out.textContent = '用戶端 ID 應該以 .apps.googleusercontent.com 結尾。'; return; }
    await gSaveSettings({ client: v }); client.value = ''; out.textContent = `已儲存（加密存在${HERE}）。`;
  });
  clientForm.append(clientUser, h('div', { class: 'field' }, h('label', { for: 'g-client' }, 'OAuth 用戶端 ID'), client), h('div', { class: 'row' }, saveBtn),
    h('p', { class: 'muted' }, `按「儲存用戶端 ID」時，${DEV_KIND} 會問要不要存進密碼；存了之後重裝 App，點這一格就能從鑰匙圈填入（選「Google OAuth 用戶端 ID」那一筆）。`));
  const loginBtn = h('button', { type: 'button', class: gHasToken() ? 'btn' : 'btn primary' }, gHasToken() ? '重新登入 Google' : '登入 Google');
  loginBtn.addEventListener('click', () => gLogin({ returnHash: '#/settings' }).catch((e) => { out.textContent = e.message; }));
  const state = h('p', { class: 'muted set-line' }, gHasToken() ? `已登入，約 ${gMinutesLeft()} 分鐘後失效。` : '還沒登入。登入約一小時失效，只存在記憶體。');
  // 「用檔名找一支來播」是開發時的除錯工具，日常用不到，2026-12-07 拿掉
  const more = h('details', { class: 'set-more', open: !s.client }, h('summary', null, '設定：啟用、OAuth 用戶端 ID'),
    enableRow,
    clientForm);
  return [secTitle('Google 雲端硬碟'), h('div', { class: 'card' }, state, h('div', { class: 'row' }, loginBtn), out, more)];
}

async function viewSettings() {
  const cfg = await getConfig();
  const repo = h('input', { id: 'cfg-repo', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'owner/repo', value: cfg.repo || '' });
  const token = h('input', { id: 'cfg-token', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: cfg.token ? '（已存，留空表示不變）' : 'github_pat_…' });
  const out = h('p', { class: 'status', role: 'status' });
  const quota = h('p', { class: 'muted quota', hidden: true });
  const showQuota = (rate) => {
    if (!rate || rate.remaining == null) return;
    quota.hidden = false;
    quota.textContent = `GitHub 額度：這一小時還剩 ${Number(rate.remaining).toLocaleString()} 次` +
      (rate.reset ? `，${new Date(rate.reset * 1000).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })} 重置` : '') + '（所有 token 共用）';
  };
  const prog = h('progress', { max: '100', value: '0', hidden: true });
  const checkBtn = h('button', { type: 'button', class: 'btn primary' }, svgIcon('sync'), '檢查更新');
  const choice = h('div', { class: 'row', hidden: true });
  const info = h('dl', { class: 'kv' });
  // 儲存空間合成一行（數字沒跟著變、和離線影音那區各寫一次）：已用（其中離線影音）／上限。
  // 上限是 iOS 給這個 App 的，平常不會變；已用在離線影音下載、刪除時重算
  const fillInfo = async () => {
    const rows = [];
    const add = (k, v) => rows.push(h('dt', null, k), h('dd', null, v));
    paintDataLine();
    if (window.caches) {
      const v = (await caches.keys().catch(() => [])).map((k) => /^om-reader-v(\d+)$/.exec(k)).filter(Boolean).map((m) => +m[1]);
      if (v.length) add('App 版本', String(Math.max(...v)));
    }
    if (navigator.storage && navigator.storage.estimate) {
      try {
        const e = await navigator.storage.estimate();
        const off = typeof offTotal === 'function' ? await offTotal().catch(() => 0) : 0;
        // 不顯示 quota：iOS 依裝置總容量算（約六成），不是剩餘空間，跟設定裡看到的對不上
        add('儲存空間', `這個 App 用了 ${fmtSize(e.usage || 0)}${off ? `（其中離線影音 ${fmtSize(off)}）` : ''}`);
      } catch (e) { /* 略過 */ }
    }
    if (navigator.storage && navigator.storage.persisted) {
      try { if (!(await navigator.storage.persisted())) add('持久儲存', `沒有：${DEV_KIND} 空間不夠時，iOS 可能清掉這個 App 的資料，之後要重新同步。`); } catch (e) { /* 略過 */ }
    }
    info.replaceChildren(...rows);
  };
  let infoTimer = null;   // 離線影音每下載一塊都會通知：最多 3 秒重算一次；離開這一頁就不再聽
  const onOff = () => {
    if (!document.contains(info)) { OFF_LISTENERS.delete(onOff); return; }
    if (!infoTimer) infoTimer = setTimeout(() => { infoTimer = null; fillInfo(); }, 3000);
  };
  if (typeof OFF_LISTENERS !== 'undefined') OFF_LISTENERS.add(onOff);
  const showProg = (p) => {
    prog.max = Math.max(1, p.totalBytes); prog.value = p.doneBytes;
    out.textContent = `下載中 ${p.doneFiles}／${p.totalFiles}（${fmtMB(p.doneBytes)}／${fmtMB(p.totalBytes)}）${p.failed ? `，失敗 ${p.failed}` : ''}。換到 App 的其他頁面會繼續下載；切到別的 App 或鎖螢幕會暫停。`;
    showQuota(p.rate);
  };
  const showResult = (res, plan, textOnly) => {
      showQuota(res.rate);
      const left = Math.max(0, (res.total || 0) - res.downloaded);
      const resume = (when) => `已下載的都保留了，還差 ${left} ${plan.packed ? '包' : '個檔'}，${when || ''}再按「檢查更新」會接著下載。`;
      const resetAt = res.rate && res.rate.reset ? new Date(res.rate.reset * 1000).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) + ' 後' : '稍後';
      if (res.complete) out.textContent = `同步完成：下載 ${res.downloaded} ${plan.packed ? '包' : '個檔'}，清掉 ${res.removed} 筆舊資料。${textOnly ? '圖片與附件留到下次。' : ''}`;
      else if (res.stopErr && res.stopErr.rateLimited) out.textContent = `GitHub 每小時額度用完。${resume(resetAt)}`;
      else if (res.stopErr && res.stopErr.locked) out.textContent = `下載途中 App 上鎖了（切到背景超過 5 分鐘）。${resume()}`;
      else if (res.stopErr) out.textContent = `同步中止：${res.stopErr.message}。${resume()}`;
      else out.textContent = `同步沒跑完：${res.failed} 個檔下載失敗。${resume()}`;
  };
  // 回到這一頁時下載還在跑：接上進度，跑完顯示結果
  const watch = () => {
    choice.hidden = true; checkBtn.disabled = true; prog.hidden = false;
    if (SYNC_NOW && SYNC_NOW.p) showProg(SYNC_NOW.p); else out.textContent = '下載中…換到 App 的其他頁面會繼續下載。';
    const timer = setInterval(() => {
      if (!document.contains(prog)) { clearInterval(timer); return; }
      if (SYNC_NOW && SYNC_NOW.p) { showProg(SYNC_NOW.p); return; }
      if (syncing) return;
      clearInterval(timer);
      checkBtn.disabled = false; prog.hidden = true;
      if (SYNC_LAST) showResult(SYNC_LAST.res, SYNC_LAST.plan, SYNC_LAST.textOnly);
      fillInfo();
    }, 500);
  };
  const doSync = async (plan, textOnly) => {
    let busy = false;
    choice.hidden = true; checkBtn.disabled = true; prog.hidden = false;
    try {
      const res = await runSync(plan, { textOnly }, showProg);
      if (res.busy) { busy = true; return; }
      showResult(res, plan, textOnly);
    } catch (e) {
      out.textContent = '同步失敗：' + (e.message || e);
    } finally {
      checkBtn.className = 'btn primary';
      if (busy) watch(); else { checkBtn.disabled = false; prog.hidden = true; fillInfo(); }
    }
  };
  checkBtn.addEventListener('click', async () => {
    const r = repo.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
    const tk = token.value.trim() || cfg.token;
    if (!(r === 'local' || /^[\w.-]+\/[\w.-]+$/.test(r)) || (!tk && r !== 'local')) { out.textContent = '請填 repo（擁有者/名稱）與 token。'; return; }
    await setConfig(r, tk);
    token.value = '';
    if (syncing) { watch(); return; }
    checkBtn.disabled = true; choice.hidden = true;
    out.textContent = '比對檔案清單…';
    try {
      const plan = await planSync();
      showQuota(plan.rate);
      const total = plan.textBytes + plan.mediaBytes;
      if (!plan.want.length && !plan.stale.length) { out.textContent = '已是最新，沒有要下載的。'; return; }
      out.textContent = `這次要下載 ${plan.want.length} ${plan.packed ? '包' : '個檔'}、共 ${fmtMB(total)}（約 ${plan.requests} 次請求）：文字與索引 ${fmtMB(plan.textBytes)}，圖片與附件 ${fmtMB(plan.mediaBytes)}。`;
      checkBtn.className = 'btn';
      choice.replaceChildren(h('button', { type: 'button', class: 'btn primary', onclick: () => doSync(plan, false) }, `全部下載（${fmtMB(total)}）`));
      if (plan.mediaFiles) choice.append(h('button', { type: 'button', class: 'btn', onclick: () => doSync(plan, true) }, `只下載文字（${fmtMB(plan.textBytes)}）`));
      choice.hidden = false;
    } catch (e) {
      out.textContent = e.status === 401 ? 'token 無效或已過期，請貼上新的 token。' : e.status === 404 ? '找不到 repo：名稱錯誤或 token 沒授權。' : '檢查失敗：' + (e.message || e);
    } finally { checkBtn.disabled = false; }
  });
  const lockBtn = h('button', { type: 'button', class: 'btn', onclick: async () => { const t = $('.dy-toast'); if (t) await t.dyEnd(); await forgetKey(); lockNow(); askNow = false; route(); } }, svgIcon('lock'), '立刻上鎖');
  const clearBtn = h('button', { type: 'button', class: 'btn quiet danger' }, `刪除${HERE} 上的全部資料`);
  clearBtn.addEventListener('click', async () => {
    if (!await askBox(`刪除${HERE} 上的全部資料、token 與開啟鎖設定？資料 repo 不受影響，之後可以重新同步。${await dyWipeWarning()}`, { ok: '全部刪除', danger: true })) return;
    await wipeAll();
    location.hash = '#/';
    route();
  });
  // 同步頁：每一區最上面是狀態與最常按的鈕；只設定一次的欄位收進各區的「設定」，
  // 還沒設定過才自動展開。順序：資料更新 → Google 雲端硬碟 → 學習紀錄同步 → 離線影音 → 這台裝置
  const dataLine = h('p', { class: 'muted set-line' });
  const paintDataLine = async () => {
    const s = (await kvGet('state')) || {};
    const partial = s.partialAt && (!s.syncedAt || s.partialAt > s.syncedAt) && !syncing;   // 上次下載沒跑完（重開 App 也看得到）
    dataLine.textContent = (s.syncedAt ? `上次同步 ${new Date(s.syncedAt).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })}・資料版本 ${s.commit ? s.commit.slice(0, 7) : '—'}${s.pendingMedia ? `・還有 ${s.pendingMedia} 個圖片與附件沒下載` : ''}` : '還沒同步過。先在下面「設定」填資料 repo 與唯讀 token，再按「檢查更新」。')
      + (partial ? `・${new Date(s.partialAt).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })} 那次下載沒跑完，按「檢查更新」會接著下載` : '');
  };
  const dataSet = h('details', { class: 'set-more', open: !(cfg.repo && cfg.token) }, h('summary', null, '設定：資料 repo 與唯讀 token'),
    h('div', { class: 'field' }, h('label', { for: 'cfg-repo' }, '資料 repo（擁有者/名稱）'), repo),
    h('div', { class: 'field' }, h('label', { for: 'cfg-token' }, '唯讀 token'), token),
    h('p', { class: 'muted' }, `repo 名稱與 token 只存在${HERE}，以 Face ID 導出的金鑰加密；token 到期後在這裡貼上新的。`));
  setView(h('h1', null, '同步與設定'),
    secTitle('資料更新'),
    h('div', { class: 'card' }, dataLine, h('div', { class: 'row' }, checkBtn), out, choice, prog, quota, dataSet),
    ...(await dailySection()),
    ...(await googleSection()),
    ...((await gSettings()).enabled ? await recSection() : []),
    ...(((await gSettings()).enabled || Object.keys(await offIndex()).length) ? await offSection() : []),
    ...(await resolverSection()),
    secTitle(HERE), h('div', { class: 'card' }, info, h('div', { class: 'row' }, lockBtn, clearBtn)));
  paintDataLine();
  fillInfo();
  if (location.hash === '#/settings?daily') $('#daily-set').scrollIntoView();
  if (syncing) watch();   // 下載途中離開又回來
  else if (SYNC_LAST && !SYNC_LAST.res.complete) showResult(SYNC_LAST.res, SYNC_LAST.plan, SYNC_LAST.textOnly);   // 不在這一頁時停掉的：說停在哪、怎麼接
}

let asking = null;   // 正在等的那一次 { stop, done }
let autoAsk = () => {};   // 解鎖畫面在等的時候，叫出 Face ID；換掉畫面就沒有作用
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { autoAsk.left = Date.now(); return; }
  if (!KEY && Date.now() - (autoAsk.left || Date.now()) > 3000) askNow = true;   // 系統視窗蓋一下不算離開
  autoAsk();
});
window.addEventListener('focus', () => autoAsk());
function lockScreen(title, text, btnLabel, action, extra, auto) {
  const out = h('p', { class: 'status', role: 'status' });
  const btn = h('button', { type: 'button', class: 'btn primary' }, svgIcon('lock'), btnLabel);
  const run = async (self) => {   // self＝自己叫的，不是按的：按鈕留著能按，取消了也不說出錯
    if (asking) { asking.stop.abort(); await Promise.race([asking.done, new Promise((r) => setTimeout(r, 1000))]); }   // 系統沒回應取消也照樣往下
    let end;
    const mine = asking = { stop: new AbortController(), done: new Promise((r) => { end = r; }) };
    btn.disabled = !self; out.textContent = '';
    // 顯示走到哪一步；20 秒還沒好就說停在哪一步，並給「重新開啟」（登入 Google 回來後解鎖卡住）
    let step = '';
    unlockStep = (t) => { step = t; out.textContent = t; };
    const watchdog = setTimeout(() => {
      if (!out.isConnected || (self && step === '等 Face ID…')) return;
      out.replaceChildren(`停在「${step || '開始'}」超過 20 秒。${dbBlocked ? `${DEV_KIND} 上的資料庫被另一個 App 視窗佔著。` : ''}`,
        h('br'), h('button', { type: 'button', class: 'btn', onclick: () => location.reload() }, '重新開啟'));
      btn.disabled = false;
    }, 20000);
    try { await action(mine.stop.signal); await route(); }
    catch (e) { out.textContent = self && /^(NotAllowed|Abort)Error$/.test(e.name) ? '' : '沒有成功：' + (e.name === 'NotAllowedError' ? '取消了，或逾時' : (e.message || e)); btn.disabled = false; }
    finally { clearTimeout(watchdog); unlockStep = () => {}; if (asking === mine) asking = null; end(); }
  };
  btn.addEventListener('click', () => { askNow = false; run(false); });
  setView(h('div', { class: 'lock' }, h('img', { src: 'icons/icon-192.png', alt: '' }), h('h1', null, title),
    text ? h('p', { class: 'muted' }, text) : null, btn, out, extra || null));
  quietFocus(btn);
  if (!auto) return;
  const left = autoAsk.left;
  autoAsk = () => {
    if (!askNow || KEY || asking || !btn.isConnected || document.visibilityState !== 'visible' || !document.hasFocus()) return;
    askNow = false;
    run(true);
  };
  autoAsk.left = left;
  // 剛打開時視窗可能還沒拿到焦點，這時叫會被系統擋掉：等到有焦點再叫
  for (let i = 0; i < 15; i++) setTimeout(() => autoAsk(), i * 200);
}
async function viewSetupLock() {
  lockScreen('先設定開啟鎖', `${DEV_KIND} 上的資料會用 Face ID 導出的金鑰加密，沒有你的臉就讀不到。接下來 iOS 會問你要不要把「OM Reader」的通行金鑰存進「密碼」，請同意。`,
    '用 Face ID 建立開啟鎖', async () => { await setupLock(); location.hash = '#/settings'; });
}
async function viewLock() {
  const reset = h('button', { type: 'button', class: 'btn quiet' }, `解不開？重設${HERE}`);
  reset.addEventListener('click', async () => {
    if (!await askBox(`找不到通行金鑰或一直解不開時才用：刪除${HERE} 上的全部資料，重新設定開啟鎖、重新同步。資料 repo 不受影響。${await dyWipeWarning()}`, { ok: '全部刪除', danger: true })) return;
    await wipeAll(); route();
  });
  lockScreen('OM Reader', null, '用 Face ID 解鎖', unlock, reset, true);
}

/* ════════ 路由 ════════ */
// 返回或切回分頁時停在原來的位置；點連結進來的從頭開始；同一頁重畫就留在原地。
// 分辨方法：走過的每一筆瀏覽紀錄都做記號，再遇到有記號的就是返回
const posKept = new Map();
LOCK_HOOKS.push(() => posKept.clear());
const POS_OWN = /^#\/(p\/|lesson\/|practice\/item\/|video\/|ledger|diary)/;   // 這幾頁自己記位置
let tabBack = false;
let routeNo = 0, routeDone = 0;   // 連點兩頁時，先點的那頁比較慢畫好會蓋掉後點的：發現了就重畫現在這一頁
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
function scrollBack(y) {   // 清單晚一點才長出來：等到夠高再捲；手指一碰就不再動
  let left = 60;
  const stop = () => { left = 0; };
  window.addEventListener('pointerdown', stop, { once: true });
  const go = () => {
    if (left-- <= 0) return;
    if (document.documentElement.scrollHeight - window.innerHeight >= y || !left) { window.scrollTo(0, y); window.removeEventListener('pointerdown', stop); } else requestAnimationFrame(go);
  };
  requestAnimationFrame(go);
}
async function route() {
  const hash = location.hash || '#/';
  const moved = curHash !== hash, y0 = window.scrollY, my = ++routeNo;
  try {
    if (view.contains(document.activeElement)) document.activeElement.blur();   // 正在打的字先存（daily.js dyInline）
    if (!window.PublicKeyCredential || !window.crypto || !crypto.subtle) {
      return setView(h('h1', null, '這個瀏覽器不支援'), h('p', null, '需要通行金鑰與 Web Crypto（iOS 18 的 Safari／主畫面 App 都有）。'));
    }
    const hasLock = !!(await kvGet('lock'));
    if (hasLock && !KEY && await reopen()) return route();   // 今天解鎖過：直接接回（接回時可能換了頁，重來一次）
    const locked = !hasLock || !KEY;
    document.body.classList.toggle('locked', locked);
    updateChrome(hash, locked);
    if (!hasLock) return viewSetupLock();
    if (!KEY) return viewLock();
    $('#q').value = hash.startsWith('#/s/') ? decodeURIComponent(hash.slice(4)) : '';
    if (curHash && moved) { dyLeave(curHash); posKept.set(curHash, y0); }
    routeMoved = moved;
    navAgain = moved && (tabBack || !!(history.state && history.state.om));
    tabBack = false;
    history.replaceState({ ...history.state, om: 1 }, '');
    stashView();
    curHash = hash;
    if (restoreView(hash)) return;
    if (typeof docKinds === 'function') await docKinds().catch(() => null);   // 課程頁的種類標示與連回課程（courses.js）
    if (hash.startsWith('#/browse')) await viewBrowse();
    else if (hash === '#/new') await viewNew();
    else if (hash.startsWith('#/history')) await viewHistory(hash.split('?')[1] || '');
    else if (hash.startsWith('#/courses')) { const cat = await catalog(); if (!cat) await emptyState(); else await viewCourses(cat, 'self/resources'); }
    else if (hash.startsWith('#/p/')) { const [p, qs] = hash.slice(4).split('?'); const u = new URLSearchParams(qs || ''); await viewPage(dec(p), u.get('q') || '', u.get('h') || ''); }
    else if (hash.startsWith('#/l/')) await viewLane(dec(hash.slice(4)));
    else if (hash.startsWith('#/videos')) await viewVideos(hash.split('?')[1] || '');
    else if (hash.startsWith('#/video/')) { const [id, qs] = hash.slice(8).split('?'); await viewVideo(decodeURIComponent(id), qs); }
    else if (hash.startsWith('#/practice/item/')) { const [id, qs] = hash.slice(16).split('?'); await viewPracticeItem(decodeURIComponent(id), qs); }
    else if (hash.startsWith('#/practice')) await viewPractice(hash.split('?')[1] || '');
    else if (hash.startsWith('#/course/')) { const [id, qs] = hash.slice(9).split('?'); await viewCourseById(decodeURIComponent(id), qs); }
    else if (hash.startsWith('#/lesson/')) { const [id, qs] = hash.slice(9).split('?'); await viewLesson(decodeURIComponent(id), qs); }
    else if (hash.startsWith('#/c/')) await viewCourse(+hash.slice(4));
    else if (hash.startsWith('#/s/')) await viewSearch(decodeURIComponent(hash.slice(4)));
    else if (hash.startsWith('#/today')) await viewToday(hash.split('?')[1] || '');
    else if (hash.startsWith('#/money')) await viewMoney(hash.split('?')[1] || '');
    else if (hash.startsWith('#/account/')) await viewAccount(hash.slice(10));
    else if (hash.startsWith('#/ledger')) await viewLedger();
    else if (hash.startsWith('#/month')) await viewMonth(hash.split('?')[1] || '');
    else if (hash.startsWith('#/diary')) await viewDiary();
    else if (hash.startsWith('#/week')) await viewWeek(hash.split('?')[1] || '');
    else if (hash.startsWith('#/settings')) await viewSettings();
    else await viewHome();
    const y = !moved ? y0 : navAgain ? posKept.get(hash) : 0;
    if (y && (location.hash || '#/') === hash && (!POS_OWN.test(hash) || placeBack === hash)) scrollBack(y);
    placeBack = null;
  } catch (e) {
    setView(h('h1', null, '出錯了'), h('pre', { class: 'raw wrap' }, String(e && e.stack || e)));
  } finally {
    if (my < routeDone) setTimeout(route, 0); else routeDone = my;
    newverShow();
    if (KEY) placeSave(hash, false);
  }
}
$('#qform').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#q').value.trim();
  if (q) location.hash = '#/s/' + encodeURIComponent(q);
  $('#q').blur();
});
// 頂列：深層頁（文章、清單、搜尋）顯示「上一頁」；底部分頁標出目前位置
let navDepth = 0;
window.addEventListener('hashchange', () => { navDepth++; route(); });
function updateChrome(hash, locked) {
  const deep = /^#\/(p|l|s|c|course|lesson|practice\/item|video|account)\/|^#\/(history|videos|diary|browse|new|settings)/.test(hash);
  $('#back').hidden = locked || !deep || navDepth === 0;
  $('#brand').hidden = !$('#back').hidden;
  // 課程頁、講次頁算「課程」分頁；分類、看過從首頁進，算首頁；同步在頂列右邊
  const tab = hash.startsWith('#/courses') || hash.startsWith('#/c/') || hash.startsWith('#/course/') || hash.startsWith('#/lesson/') || hash.startsWith('#/video') ? 'courses'
    : hash.startsWith('#/practice') ? 'practice'
    : /^#\/(today|diary|week)/.test(hash) ? 'today'
    : /^#\/(money|account|ledger|month)/.test(hash) ? 'money'
    : hash.startsWith('#/history') ? 'home'
      : hash.startsWith('#/settings') ? 'settings'
        : hash.startsWith('#/p/') || hash.startsWith('#/s/') ? null : 'home';
  document.querySelectorAll('.tabs a, #sync').forEach((a) => {
    if ((a.dataset.tab || 'settings') === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  curTab = tab;
  if (!locked && tab && TAB_MEMORY.has(tab) && !/[?&]q=/.test(hash)) tabLast[tab] = hash;   // 帶著搜尋字來的只看這一次
}
// 分頁記住上次停在哪一頁（點「課程」回不到正在聽的那一講）：從別的分頁點回來，回到上次那頁；
// 已經在這個分頁時再點一次，才回到分頁的首頁（iPhone App 的分頁習慣）。只記在記憶體
/* ── 重開或重新解鎖：離開不到 30 分鐘就回到剛才那一頁和位置，超過就到「今天」。
   停在哪一頁也算個人內容，加密後才存 ── */
const PLACE_MS = 30 * 60 * 1000;
let placeBack = null;   // 剛用記下的位置回到這一頁：自己記位置的那幾頁也照這個捲
let placeCold = true;   // 這次打開 App 還沒解鎖過
let placeJob = Promise.resolve();
const placeBare = () => !location.hash || location.hash === '#' || location.hash === '#/';
function placeSave(hash, y) {
  if (!KEY) return;
  const key = KEY, rec = { hash, y: y === false ? 0 : Math.round(y), at: Date.now(), keep: dyKept.get(hash), lg: hash === '#/ledger' ? lgF : undefined };
  placeJob = placeJob.then(async () => kvSet('place', await seal(te.encode(JSON.stringify(rec)), key))).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') placeSave(curHash || location.hash || '#/', window.scrollY); });
UNLOCK_HOOKS.push(async () => {
  const cold = placeCold;
  placeCold = false;
  if (cold && !placeBare()) return;   // 指定了頁面：重新載入、從 Google 登入回來、別處的連結
  if (!cold && typeof playerEl === 'function' && playerEl()) return;   // 播放器還開著：留在原頁
  const sealed = await kvGet('place');
  if (!sealed) return;
  const p = JSON.parse(td.decode(await open_(sealed)));
  const now = location.hash || '#/', hash = Date.now() - p.at > PLACE_MS ? '#/today' : cold ? p.hash : now;
  history.replaceState(history.state, '', hash);
  if (hash === '#/today' || hash !== p.hash) return;
  // 條件和展開的筆數也放回去（清單夠長才捲得到原位）；curHash 清掉，這樣算換頁，才會照返回的方式還原
  if (p.lg) lgF = Object.assign(lgNew(), p.lg);
  if (p.keep) dyKept.set(hash, { ...p.keep, y: p.y });
  curHash = null; tabBack = true;
  if (p.y) { posKept.set(hash, p.y); if (/^#\/p\//.test(hash)) placeBack = hash; }
});
/* ── 有新版：換頁時才出現在上面，不推動正在看的內容；按一下重新載入 ── */
let newver = false;
function newverShow() { if (newver) $('#newver').hidden = false; }
$('#newver').addEventListener('click', async () => { if (KEY && DY) await dyPersist().catch(() => {}); location.reload(); });
const TAB_MEMORY = new Set(['courses', 'practice']);
const tabLast = {};
let curTab = null;
document.querySelectorAll('.tabs a').forEach((a) => a.addEventListener('click', (e) => {
  const t = a.dataset.tab;
  // 已經在這一頁：再點一次回到最上面
  if (t === curTab && (location.hash || '#/').split('?')[0] === a.getAttribute('href')) { e.preventDefault(); window.scrollTo({ top: 0, behavior: location.hash.includes('?') ? 'auto' : dyCalmMotion() }); if (location.hash.includes('?')) location.hash = a.getAttribute('href'); return; }
  if (t === curTab || !tabLast[t] || tabLast[t] === location.hash) return;   // 照連結回分頁首頁
  e.preventDefault();
  tabBack = true;
  location.hash = tabLast[t];
}));
$('#back').addEventListener('click', () => { navDepth = Math.max(0, navDepth - 2); history.back(); });
// 回到頂端：捲過一個半畫面才出現
// HTML 文件在框裡捲、外層不動：框會回報自己捲到哪（viewer.js），捲過一個半框高同樣出現，按下去叫框捲回頂端
let frameScroll = null;   // { win, y, vh }：最後一次回報的框
const scrolledFrame = () => {
  if (!frameScroll) return null;
  const f = [...document.querySelectorAll('iframe.htmlview')].find((x) => x.contentWindow === frameScroll.win);
  return f && frameScroll.y >= frameScroll.vh * 1.5 ? f : null;
};
const showTop = () => { toTop.hidden = document.body.classList.contains('locked') || (window.scrollY < window.innerHeight * 1.5 && !scrolledFrame()); };
const toTop = h('button', { type: 'button', class: 'btn to-top', 'aria-label': '回到頂端', hidden: true, onclick: () => {
  const f = scrolledFrame();
  if (f) f.contentWindow.postMessage({ type: 'om-top' }, '*'); else window.scrollTo(0, 0);
} }, svgIcon('up'));
document.body.append(toTop);
window.addEventListener('scroll', showTop, { passive: true });
window.addEventListener('hashchange', () => setTimeout(showTop, 0));
window.addEventListener('message', (ev) => {
  const m = ev.data || {};
  if (m.type !== 'om-scroll') return;
  frameScroll = { win: ev.source, y: +m.y || 0, vh: +m.vh || 1 };
  showTop();
});
// 明暗：跟隨系統 → 淺色 → 深色（選擇只存在這台裝置）
const THEMES = [['auto', '跟隨系統'], ['light', '淺色'], ['dark', '深色']];
function applyTheme(t) {
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  try { if (t === 'auto') localStorage.removeItem('om-reader-theme'); else localStorage.setItem('om-reader-theme', t); } catch (e) { /* 略過 */ }
  const tc = { light: '#f8f6f1', dark: '#16171b' };
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    const media = m.getAttribute('data-media') || m.getAttribute('media');
    if (!m.getAttribute('data-media')) m.setAttribute('data-media', media);
    if (t === 'auto') { m.setAttribute('media', media); m.content = /dark/.test(media) ? tc.dark : tc.light; }
    else { m.removeAttribute('media'); m.content = tc[t]; }
  });
  const btn = $('#theme');
  btn.querySelector('use').setAttribute('href', '#i-' + (t === 'auto' ? 'auto' : t === 'light' ? 'sun' : 'moon'));
  btn.setAttribute('aria-label', '明暗：' + THEMES.find((x) => x[0] === t)[1]);
}
let themeNow = document.documentElement.getAttribute('data-theme') || 'auto';
applyTheme(themeNow);
$('#theme').addEventListener('click', () => {
  themeNow = THEMES[(THEMES.findIndex((x) => x[0] === themeNow) + 1) % THEMES.length][0];
  applyTheme(themeNow);
});

gTakeReturn();   // 從 Google 登入跳回來：先把 # 後面的 token 取下，路由才不會把它當成頁面
route();
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;   // 第一次安裝不算有新版
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) newver = true; });
  let seen = Date.now();
  navigator.serviceWorker.register('sw.js').then((reg) => {
    // App 一直留在背景時不會自己查新版：回到畫面、離上次超過半小時就查一次
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - seen > 30 * 60 * 1000) { seen = Date.now(); reg.update().catch(() => {}); } });
  }).catch(() => {});
}
