import { loadChargeDef } from './game/charge_load';
import './fonts.css';
import './style.css';
import { initSaves, writeSave, flushSave, store, resetGuestSlot, SaveData, expToNext, titleFor, defaultSave } from './save';
import { bgm } from './bgm';
import { services } from './net/services';
import { CHARACTERS, charById } from './data/gameData';
import { buildSelect } from './ui/select';
import { loadCourse } from './game/course';
import type { Round, HoleResult, VersusConfig, VersusResult, CpuLevel } from './game/round';
import { GP } from './data/balance';
import { PROG, LEVELUP_ART, charNeed, rankArt, acctTier, computeMatchExp, applyMatchExp, type ExpMode, type MatchExp, type GrantResult } from './data/progression';
// 電腦程度名稱（與 round.ts 的 CPU_LEVEL 一致；此處不靜態匯入 round 以保留分包載入）
const CPU_LEVEL_NAME = (l: CpuLevel | 'online') => ({ easy: '簡單', normal: '普通', hard: '困難', online: '線上' })[l];
import type { OnlineRoom, Snapshot } from './net/online';
// 線上功能是否已設定（只讀環境變數，不在這裡載入 Supabase，以保持首頁輕量；線上模組按需載入）
const ONLINE_READY = !!(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
let onlineRoom: OnlineRoom | null = null;
import type { AtlasDef } from './game/sprite';
import * as A from './audio';
import { assets } from './assets';

const app = document.getElementById('app')!;
let save: SaveData = defaultSave();   // 開機時由 initSaves() 從 IndexedDB 載入
let round: Round | null = null;
let swReg: ServiceWorkerRegistration | null = null;   // 宣告於最前：startHole 在模組初始化期間就可能呼叫 disposeRound

// ---------- 全螢幕：點擊畫面即進入 ----------
function goFullscreen() {
  const el: any = document.documentElement;
  const doc: any = document;
  if (doc.fullscreenElement || doc.webkitFullscreenElement) return;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (req) {
    try {
      const p = req.call(el, { navigationUI: 'hide' });
      if (p && p.then) p.then(() => { (screen.orientation as any)?.lock?.('landscape').catch(() => { }); }).catch(() => { });
    } catch { /* not allowed */ }
  }
}
const isField = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]');
document.addEventListener('pointerdown', (e) => {
  // 點輸入框時不切換全螢幕：切換會改變視窗大小並讓手機鍵盤失去焦點，造成無法打字
  if (!isField(e.target)) goFullscreen();
  A.unlockAudio(); bgm.unlock();
}, { capture: true });
// ---------- 全域介面音效：遊戲中任何可點擊的操作都有音效（已有專屬音效的操作不重複） ----------
const SFX_SEL = 'button, .pbtn, .spot, [data-a], [data-b], [data-c], [data-q], [data-code], [data-t], .net-item, .tr-av, .tr-arrow, summary, label, select, a, .rb, .vb, .lobby-fig';
function sfxKind(t: HTMLElement): A.UiSfx {
  if (t.matches('[disabled], [aria-disabled="true"], .off, .disabled') || (t as HTMLButtonElement).disabled) return 'error';
  const txt = (t.textContent || '').trim();
  if (t.matches('.close, .back, [data-a="back"], [data-a="cancel"], [data-a="close"], [data-b="lobby"], [data-q="no"]') || /^(返回|關閉|取消|◀)/.test(txt)) return 'back';
  if (t.matches('.mi, [data-d="-1"]')) return 'minus';
  if (t.matches('.pl, [data-d="1"]')) return 'plus';
  if (t.matches('.rs-tabs b, .vsr-tabs b, [data-t], summary, .sel-tab')) return 'tab';
  if (t.matches('label, select') || t.querySelector?.('input[type=checkbox]')) return 'toggle';
  if (t.matches('.gold, .ok, .b2, .again, [data-a="ok"], [data-a="train"], [data-a="grow"], .rsb.gold')) return 'confirm';
  if (t.matches('[data-a="detail"], .sel-detail, .sel-train, [data-a="auto"]')) return 'open';
  return 'click';
}
function pointerTarget(e: Event): HTMLElement | null {
  const tg = e.target as HTMLElement | null;
  if (!tg?.closest || tg.closest('[data-sfx="tap"], canvas, input[type=text], input:not([type]), input[type=email], input[type=password], textarea')) return null;
  const hit = tg.closest(SFX_SEL) as HTMLElement | null;
  if (hit) return hit;
  // 沒有標記的元素：沿父層找可點擊（cursor: pointer）的元素
  for (let n: HTMLElement | null = tg, i = 0; n && i < 4; n = n.parentElement, i++) if (getComputedStyle(n).cursor === 'pointer') return n;
  return null;
}
document.addEventListener('pointerup', (e) => { const t = pointerTarget(e); if (t) A.uiAuto(sfxKind(t)); }, { capture: true });
document.addEventListener('change', (e) => { const t = e.target as HTMLInputElement; if (t.matches?.('input[type=checkbox], select')) A.uiAuto('toggle'); }, { capture: true });
let slideT = 0;
document.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (t.type === 'range' && performance.now() - slideT > 70) { slideT = performance.now(); A.sfxUi('slide'); } }, { capture: true });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && isField(e.target)) A.uiAuto('confirm'); }, { capture: true });

// 手機鍵盤彈出時把輸入框捲到可見位置（橫向螢幕鍵盤會蓋住大半畫面）
document.addEventListener('focusin', (e) => {
  const t = e.target as HTMLElement;
  if (!isField(t) || (t as HTMLInputElement).type === 'checkbox' || (t as HTMLInputElement).type === 'range') return;
  setTimeout(() => t.scrollIntoView({ block: 'center', inline: 'nearest' }), 320);
});
document.addEventListener('dblclick', e => e.preventDefault());
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('contextmenu', e => e.preventDefault());

// ---------- 共用：參考美術畫面 + 可點擊熱區（依螢幕比例自動選用加寬版本，全螢幕顯示）----------
type Variant = { ar: number; img: string; w: number; h: number; spots: Record<string, [number, number, number, number]>; ui?: Record<string, [string, string]>; clean?: boolean };
let screensData: Record<string, Variant[]> | null = null;
async function loadScreens() { if (!screensData) screensData = await (await fetch('data/screens.json')).json(); return screensData!; }
type Spot = { id: string; on: () => void; label?: string; round?: boolean };
let curStage: { name: string; v: Variant; st: HTMLElement } | null = null;
function pickVariant(name: string) {
  const vs = screensData![name]; const ar = innerWidth / innerHeight;
  let best = vs[0], bd = 1e9;
  for (const v of vs) { const d = Math.abs(Math.log(v.ar / ar)); if (d < bd) { bd = d; best = v; } }
  return best;
}
/**
 * 無 UI 底圖（clean）的畫面改用「自適應版面」：舞台填滿整個螢幕、背景以 cover 鋪滿（不再有上下模糊邊條），
 * 按鈕依位置分成上／中／下（或左／中／右）三組錨定，平板等較高的螢幕多出來的空間平均分配在組與組之間。
 */
function adaptMap(st: HTMLElement) {
  const v = (st as any)._v as Variant, W = v.w, H = v.h, vw = st.clientWidth || innerWidth, vh = st.clientHeight || innerHeight;
  const s = Math.min(vw / W, vh / H), ex = vw - W * s, ey = vh - H * s;
  return { s, ex, ey, W, H };
}
function placeAdaptive(d: HTMLElement, st: HTMLElement, r: [number, number, number, number]) {
  const { s, ex, ey, W, H } = adaptMap(st);
  const cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2;
  const ay = cy < H * 0.15 ? 0 : cy > H * 0.85 ? 1 : 0.5, ax = cx < W * 0.3 ? 0 : cx > W * 0.7 ? 1 : 0.5;
  d.style.left = `${r[0] * s + ex * ax}px`; d.style.top = `${r[1] * s + ey * ay}px`;
  if (r[2]) d.style.width = `${r[2] * s}px`;
  d.style.height = `${r[3] * s}px`;
}
function relayoutAdaptive(st: HTMLElement) {
  st.style.setProperty('--as', String(adaptMap(st).s));
  st.querySelectorAll<HTMLElement>('[data-r]').forEach(d => placeAdaptive(d, st, JSON.parse(d.dataset.r!)));
}
function layoutStage(st: HTMLElement, v: Variant) {
  const vw = innerWidth, vh = innerHeight;
  if (v.clean) { st.style.width = vw + 'px'; st.style.height = vh + 'px'; (st as any)._v = v; st.classList.add('adaptive'); relayoutAdaptive(st); return; }
  // 一般畫面（按鈕畫在底圖上）：盡量滿版（cover），但保證所有按鈕都在螢幕內；
  // 只有在按鈕分布太廣、滿版會切到按鈕時，才縮小並以模糊背景補邊
  const sc = Math.min(vw / v.w, vh / v.h), sv = Math.max(vw / v.w, vh / v.h);
  const rs = Object.values(v.spots), m = 12;
  const x0 = Math.max(0, Math.min(...rs.map(r => r[0])) - m), y0 = Math.max(0, Math.min(...rs.map(r => r[1])) - m);
  const x1 = Math.min(v.w, Math.max(...rs.map(r => r[0] + r[2])) + m), y1 = Math.min(v.h, Math.max(...rs.map(r => r[1] + r[3])) + m);
  const s = Math.max(sc, Math.min(sv, vw / (x1 - x0), vh / (y1 - y0)));
  let left = (vw - v.w * s) / 2, top = (vh - v.h * s) / 2;
  if (left + x0 * s < 0) left = -x0 * s; if (left + x1 * s > vw) left = vw - x1 * s;
  if (top + y0 * s < 0) top = -y0 * s; if (top + y1 * s > vh) top = vh - y1 * s;
  if (v.w * s <= vw) left = (vw - v.w * s) / 2; if (v.h * s <= vh) top = (vh - v.h * s) / 2;
  st.style.position = 'absolute'; st.style.left = left + 'px'; st.style.top = top + 'px';
  st.style.width = v.w * s + 'px'; st.style.height = v.h * s + 'px';
}
function screenStage(name: string, spots: Spot[]) {
  app.innerHTML = '';
  const v = pickVariant(name);
  const wrap = el('div', 'screen', app);
  // 一般畫面在螢幕比例不同時以模糊背景補邊；自適應畫面直接滿版，不需要模糊層（也較省電）
  if (!v.clean) { const bg = el('div', 'screen-bg', wrap); bg.style.backgroundImage = `url(${v.img})`; }
  const st = el('div', 'stage', wrap);
  layoutStage(st, v);
  const im = el('img', 'stage-img', st) as HTMLImageElement; im.src = v.img; im.draggable = false;
  for (const sp of spots) {
    const r = v.spots[sp.id]; if (!r) continue;
    // 無 UI 底圖（clean）上的按鈕由程式繪製：ui[id] = [文字, 樣式]
    const ui = v.ui?.[sp.id];
    const b = el('button', 'spot' + (sp.round ? ' round' : '') + (ui ? ' ui-btn ' + ui[1] : ''), st, ui ? `<span>${ui[0]}</span>` : '');
    setRect(b, v, r);
    b.setAttribute('aria-label', sp.label || sp.id);
    b.addEventListener('pointerup', (e) => { e.preventDefault(); b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 150); A.sfxTick(true); sp.on(); });
  }
  if (new URLSearchParams(location.search).has('debug')) st.classList.add('debug');
  curStage = { name, v, st };
  return { wrap, st, v };
}
function setRect(d: HTMLElement, v: Variant, r: [number, number, number, number]) {
  const st = d.closest('.stage.adaptive') as HTMLElement | null;
  if (st && v.clean) { d.dataset.r = JSON.stringify(r); placeAdaptive(d, st, r); return; }
  d.style.left = `${r[0] / v.w * 100}%`; d.style.top = `${r[1] / v.h * 100}%`; d.style.width = `${r[2] / v.w * 100}%`; d.style.height = `${r[3] / v.h * 100}%`;
}
let lastScreen: (() => void) | null = null;
window.addEventListener('resize', () => {
  if (!curStage || !document.body.contains(curStage.st)) return;
  // 手機鍵盤彈出會觸發 resize：輸入中不重建畫面，避免輸入框被移除而中斷打字
  if (isField(document.activeElement)) return;
  const v = pickVariant(curStage.name);
  if (v !== curStage.v && lastScreen && !document.querySelector('.overlay')) lastScreen();
  else layoutStage(curStage.st, curStage.v);
});
function el(tag: string, cls: string, parent: HTMLElement, html = '') { const d = document.createElement(tag); d.className = cls; if (html) d.innerHTML = html; parent.appendChild(d); return d; }
function toast(msg: string, ms = 2000) {
  let t = document.getElementById('gtoast');
  if (!t) { t = el('div', 'toast', document.body); t.id = 'gtoast'; }
  t.textContent = msg; t.classList.add('on');
  clearTimeout((t as any)._t); (t as any)._t = setTimeout(() => t!.classList.remove('on'), ms);
}
function overlayLabel(st: HTMLElement, v: Variant, id: string, html: string, cls: string) {
  const d = el('div', 'ovl ' + cls, st, html);
  setRect(d, v, v.spots[id]);
  return d;
}
const soon = (n: string) => () => toast(`「${n}」將於下一階段開發（本版為第一關試玩）`);

// ---------- 標題 ----------
function showTitle() {
  disposeRound();
  lastScreen = showTitle;
  bgm.play('hall');
  // 開始遊戲：直接進入（訪客身分在背景自動建立／恢復，不強制註冊）
  const { st } = screenStage('title', [
    { id: 'enter', label: '進入遊戲', on: () => save.created ? showLobby() : showSelect() },
    { id: 'guest', label: '訪客遊玩', on: () => save.created ? showLobby() : showSelect() },
    { id: 'login', label: '帳號登入', on: () => openAccountUI() },
    { id: 'settings', label: '遊戲設定', on: () => showSettings() },
  ]);
  accountChip(st, 'title');
}
// ---------- 帳號入口（右上角小頭像＋身分標籤；點擊開啟登入／帳號管理）----------
function accountChip(st: HTMLElement, where: 'title' | 'lobby') {
  const b = el('button', 'acct-chip on-' + where, st) as HTMLButtonElement;
  const render = () => {
    const kind = authMod?.acct.kind ?? 'none';
    const pending = authMod?.acct.pendingEmail && kind !== 'account';
    b.innerHTML = `<img src="${charById(save.charId).avatar}" alt=""><span><b>${esc(save.name)}</b><small class="${kind}">${kind === 'account' ? '已登入' : pending ? '等待信箱認證' : authBooted ? '訪客' : '連線中…'}</small></span>`;
  };
  render(); chipRender = render;
  b.addEventListener('pointerup', e => { e.stopPropagation(); A.sfxTick(true); openAccountUI(); });
}
let chipRender: (() => void) | null = null;
const esc = (x: string) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
// 帳號模組（含 Supabase SDK）按需載入；開機後於背景載入並建立／恢復訪客身分
let authMod: typeof import('./net/auth') | null = null; let authBooted = false;
let authLoading: Promise<typeof import('./net/auth') | null> | null = null;
function loadAuth() {
  return authLoading ??= (async () => {
    if (!ONLINE_READY) { services.set('auth', 'down', '伺服器設定未完成'); authBooted = true; return null; }
    try {
      const m = await import('./net/auth'); authMod = m;
      m.hooks.toast = (t) => toast(t, 3500);
      m.hooks.onSaveReplaced = (ns) => { const changed = ns !== save; save = ns; A.vol.sfx = save.settings.sfx; bgm.setVolume(save.settings.bgm); if (changed) { atlasCache = null; refreshScreen(); } };
      m.hooks.onIdentityChange = () => { if (onlineRoom) { onlineRoom.close(); onlineRoom = null; } };
      m.onAccount(() => chipRender?.());
      const notice = await m.bootAuth();
      authBooted = true; chipRender?.();
      if (notice) handleNotice(notice);
      return m;
    } catch (e) { authBooted = true; services.set('auth', 'down', (e as Error).message); chipRender?.(); return null; }
  })();
}
function refreshScreen() { if (!round && lastScreen && !document.querySelector('.overlay:not(.acct-ov)')) lastScreen(); else chipRender?.(); }
async function openAccountUI(view?: Parameters<typeof import('./ui/account').openAccount>[1]) {
  if (!ONLINE_READY) { toast('帳號服務設定未完成（單人遊戲不受影響）'); return; }
  toast('讀取帳號服務…', 900);
  await loadAuth();
  const ui = await import('./ui/account');
  ui.openAccount({ toast, onReplaced: () => { if (authMod) authMod.hooks.onSaveReplaced(store.data!); chipRender?.(); }, sfx: () => A.sfxTick() }, view);
}
function handleNotice(n: import('./net/auth').Notice) {
  if (n.type === 'recovery') openAccountUI('reset');
  else if (n.type === 'bind-done') { toast('電子信箱認證成功', 3000); openAccountUI('setpw'); }
  else if (n.type === 'email-changed') toast('電子信箱已更新', 3000);
  else if (n.type === 'link-error') { toast(n.msg, 4500); openAccountUI(); }
}

// ---------- 選角（V3.3 動態人物、最多三人順位展示） ----------
function showSelect(focusId?: string, train = false) {
  lastScreen = () => showSelect();
  let sel: ReturnType<typeof buildSelect> | null = null;
  const spots: Spot[] = [];
  CHARACTERS.forEach((c, i) => spots.push({ id: 'c' + i, label: c.name, on: () => sel?.choose(c.id) }));
  spots.push(
    { id: 'back', label: '返回', on: () => (save.created ? showLobby() : showTitle()) },
    { id: 'confirm', label: '確定選擇', on: () => sel?.confirm() },
    { id: 'dice', label: '隨機名稱', on: () => { input.value = randName(); } },
    { id: 'prev', label: '上一位', on: () => sel?.rotate(-1) },
    { id: 'next', label: '下一位', on: () => sel?.rotate(1) },
    { id: 'voice', label: '語音', on: () => toast('角色語音待補充（見美術/音效需求清單）') },
    { id: 'fAll', label: '全部', on: () => sel?.setFilter('all') },
    { id: 'fF', label: '女球手', on: () => sel?.setFilter('F') },
    { id: 'fM', label: '男球手', on: () => sel?.setFilter('M') },
  );
  const { st, v } = screenStage('select', spots);
  const nameBox = overlayLabel(st, v, 'oName', '', 'namebox');
  const input = document.createElement('input'); input.maxLength = 10; input.value = save.name; input.enterKeyHint = 'done'; input.autocomplete = 'off'; input.spellcheck = false; nameBox.appendChild(input);
  sel = buildSelect({
    st, W: v.w, H: v.h, lineup: save.lineup || [save.charId], focus: focusId || save.charId,
    progOf: (id) => save.chars?.[id],
    onTrain: (id, p) => { save.chars[id] = p; writeSave(save, true); void authMod?.sync('train'); toast('能力培養完成，已寫入存檔', 2200); },
    openTrain: train && focusId ? focusId : undefined,
    toast, reduceFx: save.settings.shortFx,
    sfx: { tick: (hi) => A.sfxTick(hi), chime: (f, s, p) => A.chime(f, s, p) },
    onConfirm: (lineup) => {
      const n = input.value.trim() || save.name || '飛天球手';
      save.name = n; save.lineup = lineup; save.charId = lineup[0]; save.created = true; writeSave(save, true);
      atlasCache = null;
      showLobby();
    },
  });
  (window as any).__select = sel;
}
function randName() {
  const a = ['蒼空', '晴天', '彩虹', '流星', '海風', '星光', '櫻花', '飛翔'], b = ['球手', '小將', '旅人', '之星', '少女', '高手', '新星'];
  return a[Math.floor(Math.random() * a.length)] + b[Math.floor(Math.random() * b.length)];
}

// ---------- 大廳 ----------
function showLobby() {
  disposeRound();
  // 快速開始（V4.0）：記憶玩家最後玩的模式；首次登入的帳號預設為練習場
  const play = () => {
    const lm = save.lastMode || { kind: 'practice' };
    if (lm.kind === 'solo') startHole();
    else if (lm.kind === 'cpu' && lm.cpuId && CHARACTERS.some(c => c.id === lm.cpuId && c.artReady)) startHole(false, { cpuId: lm.cpuId, level: (lm.level as CpuLevel) || 'normal' });
    else if (lm.kind === 'online') { toast('上次遊玩：線上對戰', 1500); showVersusMenu(); }
    else startHole(true);
  };
  lastScreen = showLobby;
  bgm.play('hall');
  void flushSave(); void authMod?.sync('lobby');   // 返回大廳：寫入本機存檔、正式帳號同步雲端
  const { st, v } = screenStage('lobby', [
    { id: 'quick', label: '快速開始', on: play },
    { id: 'tour', label: '單人巡迴賽', on: soon('單人巡迴賽') },
    { id: 'multi', label: '多人對戰', on: () => showVersusMenu() },
    { id: 'tourn', label: '錦標賽', on: soon('錦標賽') },
    { id: 'chal', label: '球場挑戰', on: soon('球場挑戰') },
    { id: 'match', label: '比洞賽', on: () => showVersusMenu() },
    { id: 'team', label: '團隊對戰', on: soon('團隊對戰') },
    { id: 'hio', label: '一桿進洞', on: soon('一桿進洞挑戰') },
    { id: 'practice', label: '練習場', on: () => startHole(true) },
    { id: 'task', label: '任務', on: soon('每日任務') },
    { id: 'ach', label: '成就', on: () => showRecords() },
    { id: 'rank', label: '排行榜', on: soon('排行榜') },
    { id: 'friend', label: '好友', on: soon('好友系統') },
    { id: 'mail', label: '郵件', on: soon('郵件') },
    { id: 'event', label: '活動', on: soon('活動') },
    { id: 'nLobby', label: '大廳', on: () => { } },
    { id: 'nChar', label: '人物', on: () => showSelect() },
    { id: 'nOutfit', label: '服裝', on: soon('服裝衣櫃') },
    { id: 'nClub', label: '球桿', on: soon('球桿管理') },
    { id: 'nCaddie', label: '球僮', on: soon('球僮管理') },
    { id: 'nBag', label: '背包', on: () => toast(`道具：精準藥劑×${save.items.acc}　無風羽毛×${save.items.feather}　力量飲料×${save.items.drink}`, 3000) },
    { id: 'nShop', label: '商城', on: () => showShop() },
    { id: 'nRecord', label: '紀錄', on: () => showRecords() },
    { id: 'nCareer', label: '生涯', on: soon('冒險生涯') },
    { id: 'tMail', label: '郵件', on: soon('郵件'), round: true },
    { id: 'tFriend', label: '好友', on: soon('好友系統'), round: true },
    { id: 'tBell', label: '通知', on: soon('通知'), round: true },
    { id: 'tSet', label: '設定', on: () => showSettings(), round: true },
    { id: 'profile', label: '個人資料', on: () => openAccountUI(), round: true },
  ]);
  accountChip(st, 'lobby');
  const need = expToNext(save.level);
  overlayLabel(st, v, 'oLv', `<b>Lv.${save.level}</b><span class="xp"><i style="width:${save.exp / need * 100}%"></i></span><small>${(save.exp / need * 100).toFixed(1)}%</small>`, 'lvpatch');
  overlayLabel(st, v, 'oCoin', `${save.coins.toLocaleString()}`, 'coinpatch');
  overlayLabel(st, v, 'oName', `${save.name}`, 'namepatch');
  if (v.clean) {
    st.classList.add('clean');
    const pf = st.querySelector('[aria-label="個人資料"]') as HTMLElement | null;
    const ch = charById(save.charId);
    if (pf) { pf.classList.add('ui-btn', 'avatar'); pf.innerHTML = `<img src="${ch.avatar}" alt="">`; }
    overlayLabel(st, v, 'oCoin', '', 'coinicon');
    // 大廳人物：目前使用球手的正式立繪（點擊進入選角），與「更換球手」按鈕
    const fig = el('button', 'lobby-fig', st, `<img src="${ch.portrait}" alt="${ch.name}"><i class="fig-hit"></i>`) as HTMLButtonElement;
    fig.style.setProperty('--cc', ch.color);
    const fx = 560, fy = 800, fh = 760;
    setRect(fig, v, [fx, fy - fh, 0, fh]);
    fig.addEventListener('pointerup', () => { A.sfxTick(true); showSelect(); });
    // 人物腳部擋到下方選單時：重疊的部分改成半透明，且點擊會穿透到選單按鈕
    const im = fig.querySelector('img') as HTMLImageElement;
    const fadeFeet = () => {
      if (!fig.isConnected) { removeEventListener('resize', fadeFeet); return; }
      const r = im.getBoundingClientRect(); if (!r.height) return;
      let cut = Infinity;
      st.querySelectorAll<HTMLElement>('.spot').forEach(b => {
        if (b === fig || b.classList.contains('lobby-change')) return;
        const q = b.getBoundingClientRect();
        if (q.right > r.left + r.width * 0.2 && q.left < r.right - r.width * 0.2 && q.top < r.bottom && q.bottom > r.top + r.height * 0.5) cut = Math.min(cut, q.top);
      });
      const frac = cut === Infinity ? 1 : Math.max(0.5, (cut - r.top) / r.height);
      fig.classList.toggle('feet-fade', frac < 1); fig.style.setProperty('--cut', String(frac));
    };
    if (im.complete) fadeFeet(); else im.addEventListener('load', fadeFeet, { once: true });
    addEventListener('resize', fadeFeet);
    const chg = el('button', 'spot ui-btn gold lobby-change', st, '<span>更換球手</span>');
    setRect(chg, v, [132, 690, 190, 58]);
    chg.addEventListener('pointerup', () => { A.sfxTick(true); showSelect(); });
  }
}

// ---------- 簡易面板（設定 / 商城 / 紀錄）----------
function modal(title: string, body: string, bind?: (m: HTMLElement) => void) {
  const ov = el('div', 'overlay', app);
  ov.innerHTML = `<div class="gpanel"><h3>${title}</h3>${body}<div class="pbtn close">關閉</div></div>`;
  A.uiAuto('open');
  ov.addEventListener('pointerup', e => { if ((e.target as HTMLElement).classList.contains('close') || e.target === ov) { A.uiAuto('back'); ov.remove(); } });
  bind?.(ov);
}
function showSettings() {
  const s = save.settings;
  modal('遊戲設定', `
    <label class="opt">畫質與省電 <select id="q">${(['auto', 'saver', 'balanced', 'high'] as const).map(v => `<option value="${v}" ${s.quality === v ? 'selected' : ''}>${{ auto: '自動（依裝置效能調整）', saver: '省電模式', balanced: '平衡模式', high: '高畫質模式' }[v]}</option>`).join('')}</select></label>
    <p class="note">省電：降低 3D 更新頻率與解析度，力量條維持流暢。平衡：一般手機預設，操作與球體飛行最高 60 FPS。高畫質：提高解析度與環境效果，最高 60 FPS。四種模式人物立繪與介面清晰度相同。</p>
    <label class="opt"><input type="checkbox" id="pp" ${s.perfPanel ? 'checked' : ''}> 開發者效能診斷面板（球場中顯示）</label>
    <label class="opt">音效音量 <input type="range" min="0" max="1" step="0.05" value="${s.sfx}" id="sfx"></label>
    <label class="opt">音樂音量 <input type="range" min="0" max="1" step="0.05" value="${s.bgm}" id="bgmv"></label>
    <label class="opt"><input type="checkbox" id="fx" ${s.shortFx ? 'checked' : ''}> 縮短特效演出</label>
    <label class="opt"><input type="checkbox" id="hap" ${s.haptics ? 'checked' : ''}> 震動回饋</label>
    <div class="row2"><div class="pbtn gold" id="acct">帳號管理</div><div class="pbtn" id="export">匯出存檔</div></div>
    ${authMod?.acct.kind === 'account' ? '' : '<div class="row2"><div class="pbtn" id="reset">重置訪客存檔</div></div>'}
    <p class="note">操作：空白鍵擊球・A/D 方向・Q/E 換桿・方向鍵輸入球技・拖曳旋轉視角・滾輪縮放・Tab 俯視・R 重置・Esc 暫停</p>`,
    (m) => {
      const sv = () => { s.quality = (m.querySelector('#q') as HTMLSelectElement).value as any; s.perfPanel = (m.querySelector('#pp') as HTMLInputElement).checked; round?.setPowerMode(s.quality); round?.togglePerfPanel(s.perfPanel); s.sfx = +(m.querySelector('#sfx') as HTMLInputElement).value; s.shortFx = (m.querySelector('#fx') as HTMLInputElement).checked; s.haptics = (m.querySelector('#hap') as HTMLInputElement).checked; A.vol.sfx = s.sfx; s.bgm = +(m.querySelector('#bgmv') as HTMLInputElement).value; bgm.setVolume(s.bgm); writeSave(save); };
      m.addEventListener('change', sv); m.addEventListener('input', sv);
      m.querySelector('#export')!.addEventListener('pointerup', () => {
        const blob = new Blob([JSON.stringify(save, null, 1)], { type: 'application/json' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'skygolf_save.json'; a.click();
      });
      m.querySelector('#acct')!.addEventListener('pointerup', () => { m.remove(); openAccountUI(); });
      m.querySelector('#reset')?.addEventListener('pointerup', async () => { if (confirm('重置後，這台裝置的訪客進度（等級、金幣、道具、紀錄）將永久消失且無法復原。確定要重置嗎？')) { save = await resetGuestSlot(); m.remove(); showTitle(); } });
    });
}
function showShop() {
  const list = [{ id: 'acc', n: '精準藥劑', p: 150 }, { id: 'feather', n: '無風羽毛', p: 200 }, { id: 'drink', n: '力量飲料', p: 120 }];
  modal(`商城　<small>金幣 ${save.coins.toLocaleString()}</small>`, `<div class="grid items">${list.map(i => `<div class="cell" data-buy="${i.id}"><b>${i.n}</b><small>持有 ${save.items[i.id] || 0}</small><span class="price">🪙 ${i.p}</span></div>`).join('')}</div><p class="note">角色、服裝、球桿、球僮商品待美術補齊後上架</p>`,
    (m) => m.addEventListener('pointerup', e => {
      const c = (e.target as HTMLElement).closest('[data-buy]') as HTMLElement; if (!c) return;
      const it = list.find(i => i.id === c.dataset.buy)!;
      if (save.coins < it.p) { toast('金幣不足'); return; }
      save.coins -= it.p; save.items[it.id] = (save.items[it.id] || 0) + 1; writeSave(save, true); void authMod?.sync('purchase');
      c.querySelector('small')!.textContent = `持有 ${save.items[it.id]}`; m.querySelector('h3 small')!.textContent = `金幣 ${save.coins.toLocaleString()}`; toast(`購買 ${it.n}`);
    }));
}
function showRecords() {
  const s = save.stats;
  const best = s.best['bihai-1'];
  modal('個人紀錄', `<div class="stats">
    <div><span>玩家</span><b>${save.name}</b></div><div><span>稱號</span><b>${titleFor(save.level)}</b></div>
    <div><span>帳號等級</span><b>Lv.${save.level} / ${PROG.acctMaxLevel}</b></div><div><span>金幣</span><b>${save.coins.toLocaleString()}</b></div>
    <div><span>完成球洞</span><b>${s.holes}</b></div><div><span>總擊球</span><b>${s.shots}</b></div>
    <div><span>完美擊球率</span><b>${s.shots ? (s.perfect / s.shots * 100).toFixed(1) : 0}%</b></div><div><span>一桿進洞</span><b>${s.holeInOne}</b></div>
    <div><span>碧海晴灣 H1 最佳</span><b>${best ? best + ' 桿' : '—'}</b></div><div><span>最遠開球</span><b>${s.longest ? (s.longest * 1.0936).toFixed(0) + ' yd' : '—'}</b></div>
    ${CHARACTERS.map(c => { const p = save.chars[c.id]; return `<div><span>${c.name}</span><b>Lv.${p?.level ?? 1}${p?.unspent ? `（可分配 ${p.unspent}）` : ''}・${p?.holes ?? 0} 洞</b></div>`; }).join('')}</div>`);
}

// ---------- 對戰電腦選單 ----------
function showVersusMenu() {
  const me = charById(save.charId);
  const pool = CHARACTERS.filter(c => c.artReady && c.id !== me.id);
  let level: CpuLevel = (save.settings as any).cpuLevel || 'normal';
  let cpuId = 'random';
  modal('多人對戰', `
    <div class="vs-modes">
      <div class="vs-card on"><b>對戰電腦</b><small>與電腦球手輪流擊球，桿數少者獲勝（同桿比技巧獎金）</small></div>
      <div class="vs-card net ${ONLINE_READY ? '' : 'dis'}"><b>線上對戰</b><small>${ONLINE_READY ? '與真人玩家輪流擊球（建立或加入房間）' : '伺服器設定未完成（單人模式不受影響）'}</small></div>
    </div>
    <h4 class="vs-h">電腦程度</h4>
    <div class="row4 vs-level">${(['easy', 'normal', 'hard'] as CpuLevel[]).map(l => `<div class="pbtn ${l === level ? 'sel' : ''}" data-lv="${l}">${CPU_LEVEL_NAME(l)}</div>`).join('')}<div class="pbtn gold" id="vs-go">開始對戰</div></div>
    <h4 class="vs-h">對手</h4>
    <div class="vs-opp">
      <div class="vs-av sel" data-cpu="random"><span>隨機</span></div>
      ${pool.map(c => `<div class="vs-av" data-cpu="${c.id}" title="${c.name}"><img src="${c.avatar}" alt=""><span>${c.name}</span></div>`).join('')}
    </div>`,
    (m) => {
      m.addEventListener('pointerup', e => {
        const t = e.target as HTMLElement;
        const lv = t.closest('[data-lv]') as HTMLElement | null;
        if (lv) { level = lv.dataset.lv as CpuLevel; m.querySelectorAll('[data-lv]').forEach(x => x.classList.toggle('sel', x === lv)); A.sfxTick(); return; }
        const op = t.closest('[data-cpu]') as HTMLElement | null;
        if (op) { cpuId = op.dataset.cpu!; m.querySelectorAll('[data-cpu]').forEach(x => x.classList.toggle('sel', x === op)); A.sfxTick(); return; }
        if (t.closest('.vs-card.net')) { m.remove(); showOnlineLobby(); return; }
        if (t.closest('#vs-go')) {
          (save.settings as any).cpuLevel = level; writeSave(save);
          const id = cpuId === 'random' ? pool[Math.floor(Math.random() * pool.length)].id : cpuId;
          m.remove(); A.sfxTick(true);
          startHole(false, { cpuId: id, level });
        }
      });
    });
}

// ---------- 比賽 ----------
let atlasCache: AtlasDef | null = null; let atlasFor = '';
/** 地圖 → 背景音樂。新增地圖時只要在這裡加一行 */
const COURSE_BGM: Record<string, 'bay' | 'hall'> = { bihai: 'bay' };
/** 本場地圖（目前只有碧海晴灣；線上房間依伺服器紀錄） */
const courseOf = (online?: OnlineRoom): string => (online?.snap?.room as any)?.course_id || 'bihai';
let lastMode: { practice: boolean; vs?: VersusConfig } = { practice: false };
async function startHole(practice = false, vs?: VersusConfig, online?: OnlineRoom) {
  disposeRound();
  lastMode = { practice, vs };
  // 記憶最後遊玩的模式（快速開始使用；存於存檔，正式帳號會隨存檔同步）
  save.lastMode = online ? { kind: 'online' } : vs ? { kind: 'cpu', level: vs.level, cpuId: vs.cpuId } : practice ? { kind: 'practice' } : { kind: 'solo' };
  writeSave(save);
  // 背景音樂依「地圖」決定，與模式無關：練習場、單人、對戰電腦、線上多人、日後的錦標賽，在同一張地圖都播同一首
  const track = COURSE_BGM[courseOf(online)] ?? null;
  if (track) { bgm.prefetch(track); bgm.play(track); } else bgm.stop();
  const title = online ? `線上對戰：房間 ${online.snap!.room.code}` : vs ? `對戰電腦：${charById(vs.cpuId).name}（${CPU_LEVEL_NAME(vs.level)}）` : practice ? '練習場' : '訓練模式';
  app.innerHTML = `<div class="loading" style="background-image:linear-gradient(180deg,rgba(0,0,0,0) 70%,rgba(6,30,70,.45)),url(art/ui/loading_bihai.webp)"><div class="ld-glow"><div class="ld-logo" style="background-image:url(art/ui/logo_mid.webp)"></div></div><div class="ld-bar"><i></i></div><p>${title}　正在前往 碧海晴灣…</p></div>`;
  const [{ Round }, course] = await Promise.all([import('./game/round'), loadCourse('bihai')]);
  // 本場人物：載入該角色專屬動畫設定，並在進入球場前預先下載揮桿圖集（揮桿期間不臨時下載）
  // 線上：使用伺服器記錄的出戰角色
  const myOnline = online?.snap?.players?.find(p => p.user_id === online.uid);
  const ch = charById(myOnline?.char_id || save.charId);
  if (!atlasCache || atlasFor !== ch.id) { atlasCache = await (await fetch(ch.anim)).json(); atlasFor = ch.id; }
  // 只預載本場出戰角色（不預載全部 12 名角色動畫）；經資源管理器去重
  await assets.init();
  // 對戰電腦：同時預載對手角色的動畫（只載入雙方實際出戰角色）
  let cpuAtlas: AtlasDef | null = null;
  if (vs) cpuAtlas = await (await fetch(charById(vs.cpuId).anim)).json();
  // 線上：預載雙方實際出戰角色
  const netAtlases: Record<string, AtlasDef> = {};
  if (online) for (const p of online.snap!.players || []) if (p.user_id !== online.uid && !netAtlases[p.char_id]) netAtlases[p.char_id] = await (await fetch(charById(p.char_id).anim)).json();
  await assets.preload([atlasCache!.atlas, ...(cpuAtlas ? [cpuAtlas.atlas] : []), ...Object.values(netAtlases).map(a => a.atlas)], 'hole');
  // 第八批：球技聚氣圖集——同樣只載入本場出戰角色（不解碼全部 12 名）；載入失敗的角色照常揮桿
  const withCharge: [AtlasDef, string][] = [[atlasCache!, ch.anim], ...(cpuAtlas && vs ? [[cpuAtlas, charById(vs.cpuId).anim] as [AtlasDef, string]] : []),
    ...Object.entries(netAtlases).map(([id, a]) => [a, charById(id).anim] as [AtlasDef, string])];
  await Promise.all(withCharge.map(async ([a, anim]) => { const cd = await loadChargeDef(anim); if (cd) a.charge = cd; else delete a.charge; }));
  await new Promise(r => setTimeout(r, 30));
  app.innerHTML = '';
  const canvas = el('canvas', 'game-canvas', app) as HTMLCanvasElement;
  const hudHost = el('div', 'hud-host', app);
  round = new Round(canvas, hudHost, course, 0, atlasCache!, save, (r) => showResult(r), () => { if (online) { online.leave(); onlineRoom = null; } showLobby(); });
  if (practice) round.enablePractice();
  if (vs && cpuAtlas) round.setupVersus(vs, cpuAtlas);
  if (online) round.setupOnline(online, netAtlases);
  (window as any).__round = round;
}
(window as any).__skygolfRestart = () => setTimeout(() => startHole(lastMode.practice, lastMode.vs), 0);
(window as any).__skygolfVersus = (cpuId: string, level: CpuLevel = 'normal') => startHole(false, { cpuId, level });
(window as any).__skygolfLobby = () => showLobby();
function disposeRound() { if (round) { round.dispose(); round = null; assets.release('hole'); swTrySkip(); } document.querySelectorAll('.overlay').forEach(o => o.remove()); }

function showResult(r: HoleResult) {
  const diff = r.strokes - r.par;
  let coins = 80 + Math.max(0, -diff) * 120 + r.perfects * 15 + r.skillUsed * 20 + (r.holeInOne ? 1000 : 0);
  if (r.name === 'GIVE UP') coins = 20;
  // 對戰電腦獎勵：勝利依難度加成，平手少量
  const vsr = r.versus;
  // 對戰電腦獎勵在本機計算；線上對戰獎勵一律由伺服器確認勝負後發放（不信任本機數值）
  const isOnline = vsr?.level === 'online';
  const vsBonus = vsr && !isOnline ? (vsr.outcome === 'win' ? ({ easy: 100, normal: 200, hard: 350 } as Record<string, number>)[vsr.level] ?? 0 : vsr.outcome === 'draw' ? 60 : 0) : 0;
  coins += vsBonus;
  if (vsr) { const st = save.stats as any; const k = isOnline ? 'onlineVs' : 'vs'; st[k] = st[k] || { win: 0, lose: 0, draw: 0 }; st[k][vsr.outcome]++; }
  const matchId = isOnline ? onlineRoom?.snap?.match?.id : undefined;
  // 技巧獎金 GP 依經濟系統轉換金幣（每 10 GP＝1 金幣，上限 300）；線上對戰的轉換由伺服器確認後發放
  const gpCoins = isOnline ? 0 : Math.min(GP.coinCapPerMatch, Math.floor((r.stats?.gp || 0) * GP.coinPerGp));
  coins += gpCoins;
  // V4.0 成長：單人 70%、對戰電腦 80%（本機依正式擊球事件計算）；線上 100% 由伺服器計算後發放；練習場在每桿即時發放
  const mode: ExpMode = isOnline ? 'online' : vsr ? 'cpu' : lastMode.practice ? 'training' : 'solo';
  let gx: MatchExp | null = null, levels: GrantResult | null = null;
  if (mode === 'solo' || mode === 'cpu') {
    gx = computeMatchExp({ mode, holes: [{ completed: r.holed, shots: r.shotLog }] });
    const played = [...new Set(r.shotLog.map(x => x.charId))];
    levels = applyMatchExp(save, gx, Object.fromEntries(played.map(id => [id, r.holed ? 1 : 0])), played);
  }
  const exp = gx?.account ?? 0;
  const up = levels ? levels.account.to - levels.account.from : 0;
  save.coins += coins;
  save.stats.holes++; save.stats.rounds++;
  if (r.holeInOne) save.stats.holeInOne++;
  if (r.longest > save.stats.longest) save.stats.longest = r.longest;
  const key = 'bihai-1';
  const newBest = r.name !== 'GIVE UP' && (!save.stats.best[key] || r.strokes < save.stats.best[key]);
  if (newBest) save.stats.best[key] = r.strokes;
  writeSave(save, true);
  const firstMatch = save.stats.holes === 1;
  void authMod?.sync('result');
  if (matchId && authMod) authMod.claimOnlineReward(matchId).then(c => {
    if (!c) { setGrowth(null, null, '伺服器暫時無法確認經驗，稍後回到大廳會重新同步'); return; }
    if (c.granted > 0) toast(`伺服器已確認對戰結果與技巧獎金：獲得 ${c.granted} 金幣`, 3500);
    setGrowth(c.grant?.exp || null, c.levels || null, c.grant?.exp ? '' : c.grant ? '本場不計經驗（中止或中途離開）' : '');
    if (c.levels) showLevelUps(c.levels);
  });
  if (vsr) { showVersusResult(r, vsr, { coins, exp, up, gpCoins, isOnline, gx, levels }); if (levels) showLevelUps(levels); return; }
  // 單人／練習：比賽結算（成長頁）
  const ov = rsOverlay('solo');
  ov.querySelector('.rs-stage')!.innerHTML = growthPage({ r, mode: 'solo', coins, gpCoins, newBest, gx, levels, isOnline: false })
    + (firstMatch && authMod?.acct.kind !== 'account' && ONLINE_READY ? `<div class="rs-bind" style="${P(560, 806, 760, 30)}">綁定電子信箱，即可在更換手機後恢復遊戲進度。<b id="bindhint">綁定帳號</b></div>` : '');
  rsCount(ov);
  bindRsButtons(ov, {
    lobby: () => { disposeRound(); showLobby(); },
    again: () => startHole(lastMode.practice, lastMode.vs),
    cont: () => { disposeRound(); showSelect(); },
  });
  ov.querySelector('#bindhint')?.addEventListener('pointerup', () => openAccountUI('register'));
  if (levels) showLevelUps(levels);
}

// ---------- V4.0 角色成長：結算成長區與升級演出 ----------
/** 結算成長資訊：本場帳號經驗、帳號等級變化、各出戰角色經驗（基礎／技巧）、等級變化、新取得能力點數、名次倍率 */
function growthHtml(gx: MatchExp | null, lv: GrantResult | null, note = '') {
  if (!gx) return `<summary>角色成長</summary><div class="gr-note">${note || '本模式不計比賽經驗（練習場依每桿發放）'}</div>`;
  const rank = ['1st', '2nd', '3rd'];
  const rows = Object.entries(gx.perChar).map(([id, v], i) => {
    const c = charById(id), l = lv?.chars[id], cp = save.chars?.[id];
    const L = cp?.level ?? l?.to ?? 1, maxed = L >= PROG.charMaxLevel, need = charNeed(L), ex = cp?.exp ?? 0;
    const up = !!l && l.to > l.from;
    return `<div class="gr-row" style="--cc:${c.color}"><div class="gr-av"><img src="${c.avatar}" alt=""><i>${rank[i] ?? ''}</i><b>${c.name}</b></div>
      <div class="gr-mid"><div class="gr-lv">${l ? `Lv.${l.from}${up ? `<i>»»</i><em>Lv.${l.to}</em>` : '<small>（未升級）</small>'}` : `Lv.${L}`}<span>${maxed ? '已滿級' : `+${v.total.toLocaleString()} EXP`}</span></div>
        <div class="gr-bar"><i style="width:${maxed ? 100 : ex / need * 100}%"></i><small>${maxed ? 'MAX' : `${ex.toLocaleString()} / ${need.toLocaleString()}`}</small></div></div>
      ${l?.points ? `<div class="gr-pt"><small>獲得能力點數</small><b>+${l.points}<u>PT</u></b></div>` : ''}</div>`;
  }).join('');
  const bonus = gx.total - Math.round(gx.base + gx.skill);
  const aL = save.level, aNeed = expToNext(aL), aUp = lv && lv.account.to > lv.account.from;
  return `<summary>角色成長　<b>+${gx.account.toLocaleString()} EXP</b>${aUp ? `　帳號 Lv.${lv!.account.from} → ${lv!.account.to}` : ''}</summary>
    <div class="gr-grid"><div class="gr-chars"><h5>出戰角色經驗成長</h5>${rows}</div>
    <div class="gr-side"><h5>經驗獲得明細</h5><ul class="gr-det">
      <li><span>比賽基礎經驗</span><b>+${Math.round(gx.base).toLocaleString()}</b></li>
      <li><span>技巧額外經驗</span><b>+${gx.skill.toLocaleString()}</b></li>
      ${bonus > 0 ? `<li><span>${gx.multLabel || '名次加成'}</span><b>+${bonus.toLocaleString()}</b></li>` : ''}
      <li class="sum"><span>總獲得角色經驗</span><b>+${gx.total.toLocaleString()}</b></li></ul>
      <h5>帳號經驗獲得</h5><div class="gr-acct"><img src="${rankArt(acctTier(aL))}" alt=""><div><div class="gr-lv"><small>${titleFor(aL)}</small> ${aUp ? `Lv.${lv!.account.from}<i>»»</i><em>Lv.${lv!.account.to}</em>` : `Lv.${aL}`}<span>+${gx.account.toLocaleString()} EXP</span></div>
        <div class="gr-bar"><i style="width:${aL >= PROG.acctMaxLevel ? 100 : save.exp / aNeed * 100}%"></i><small>${save.exp.toLocaleString()} / ${aNeed.toLocaleString()}</small></div></div></div></div></div>`;
}
function setGrowth(gx: MatchExp | null, lv: GrantResult | null, note: string) {
  document.querySelectorAll<HTMLElement>('[data-growth]').forEach(e => { e.innerHTML = growthHtml(gx, lv, note); });
  document.querySelectorAll<HTMLElement>('[data-growth2]').forEach(e => { e.innerHTML = growthInner(gx, lv, note); });
  document.querySelectorAll<HTMLElement>('[data-growlabel]').forEach(e => { e.innerHTML = gx ? growLabel(gx, false) : `角色成長　${note || ''} ▶`; });
}
/** LEVEL UP 演出：結算畫面出現後依序顯示（不打斷擊球或回合）；支援一次跨越多級 */
function showLevelUps(lv: GrantResult) {
  const ups = Object.entries(lv.chars).filter(([, v]) => v.to > v.from);
  if (!ups.length) return;
  let i = 0;
  const next = () => {
    if (i >= ups.length) return;
    const [id, v] = ups[i++], c = charById(id), cp = save.chars[id];
    const ov = el('div', 'overlay lvup', app);
    ov.innerHTML = `<div class="lvup-art"><img src="${LEVELUP_ART}" alt="LEVEL UP 角色升級成功">
        <div class="p1">Lv.${v.from}<i>»»</i><b>Lv.${v.to}</b></div><div class="p2">+${v.points}<small>PT</small></div></div>
      <div class="lvup-info" style="--cc:${c.color}"><div class="who"><img src="${c.avatar}" alt=""><span>${c.name}　剩餘可分配點數 <b>${cp?.unspent ?? v.points}</b></span></div>
      <div class="lvup-btns"><button class="rb lobby" data-a="ok">確定</button><button class="rb again" data-a="train">前往培養</button></div></div>`;
    ov.addEventListener('pointerup', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null; if (!a) return;
      ov.remove();
      if (a.dataset.a === 'train') { disposeRound(); showSelect(id, true); return; }
      next();
    });
  };
  setTimeout(next, 1200);
}

/** 對戰結算（第六批 E06 版面參考）：雙方角色立繪、名稱、桿數、技巧獎金與統計全部動態填入 */
function showVersusResult(r: HoleResult, v: VersusResult, rw: { coins: number; exp: number; up: number; gpCoins: number; isOnline: boolean; gx: MatchExp | null; levels: GrantResult | null }) {
  const me = r.stats, op = v.cpuStats;
  const myName = v.myName || save.name || '玩家';
  const opName = v.level === 'online' ? v.cpuName : `電腦・${v.cpuName}`;
  const opOutcome = v.outcome === 'win' ? 'lose' : v.outcome === 'lose' ? 'win' : 'draw';
  const yd = (m: number) => m > 0 ? `${Math.round(m * 1.0936)}<small>yd</small>` : '—';
  const mt = (m: number) => m > 0 ? `${m.toFixed(1)}<small>m</small>` : '—';
  const rows: [string, string, string, string][] = [
    ['優異擊球', '🏆', String(me.perfects), String(op.perfects)],
    ['特殊球技', '✦', String(me.specials + me.spinShots), String(op.specials + op.spinShots)],
    ['最長開球', '⛳', yd(me.longestDrive), yd(op.longestDrive)],
    ['最長進洞', '◎', mt(me.longestHoled), mt(op.longestHoled)],
    ['最長推桿進洞', '◉', mt(me.longestPutt), mt(op.longestPutt)],
    ['鳥球 Birdie', '🐦', String(me.birdies), String(op.birdies)],
    ['老鷹 Eagle', '🦅', String(me.eagles), String(op.eagles)],
    ['一桿進洞', '★', String(me.hio), String(op.hio)],
  ];
  const CAT: [string, string][] = [['perfect', '優異擊球'], ['spin', '旋轉球'], ['special', '特殊球技'], ['drive', '遠距離開球'], ['landing', '精準落點'], ['pin', '碰旗桿'], ['around', '繞過障礙'], ['lucky', '遠距離進洞'], ['bunker', '沙坑進洞'], ['score', '成績獎金']];
  const winner = v.outcome === 'win' ? myName : v.outcome === 'lose' ? opName : '';
  const loser = v.outcome === 'win' ? opName : myName;
  const reason = v.decided === 'forfeit' ? `${loser} 中途離開，${winner} 獲勝` : v.decided === 'gp' ? `桿數相同，${winner} 以較高的技巧獎金獲勝！`
    : v.decided === 'draw' ? '桿數與技巧獎金完全相同，雙方平手！' : `${winner} 以較少的桿數獲勝（${v.outcome === 'win' ? r.strokes : v.cpuStrokes} 比 ${v.outcome === 'win' ? v.cpuStrokes : r.strokes} 桿）`;
  const score = (st: number, res: string) => res === 'GIVE UP' || res === '—' && !st ? '棄' : String(st);
  const ov = rsOverlay('vs');
  const stage = ov.querySelector('.rs-stage') as HTMLElement;
  const myCh = r.charId, opCh = v.cpuCharId;
  const panel = (who: 'me' | 'op', name: string, strokes: string, result: string, gp: number, o: 'win' | 'lose' | 'draw', x: number) => `
    <div class="rs-ribbon r-${o}" style="${P(x + 20, 236, 340, 110)}"><span>${o === 'win' ? 'WIN' : o === 'lose' ? 'LOSE' : 'DRAW'}</span></div>
    <div class="rs-npanel ${who} o-${o}" style="${P(x, 350, 380, 340)}">
      <div class="np-name"><i>${o === 'win' ? '👑' : '👤'}</i>${esc(name)}</div>
      <div class="np-lab">總桿數</div><b class="np-strokes">${strokes}</b><small class="np-res">${result}</small>
      <div class="np-lab">技巧獎金</div><b class="np-gp"><i class="coin"></i>${gp.toLocaleString()}<small>GP</small></b>
    </div>`;
  stage.innerHTML = `
    <div class="rs-frame" style="${P(150, 128, 1570, 640)}"></div>
    ${upperBody(myCh, 'left' + (v.outcome === 'lose' ? ' dim' : ''), -20, 40, 500, 801)}
    ${upperBody(opCh, 'right flip' + (v.outcome === 'win' ? ' dim' : ''), 1390, 40, 500, 801)}
    ${rsTitle('對戰結算', true)}
    ${panel('me', myName, score(r.strokes, r.name), r.name === 'GIVE UP' ? '棄權' : r.name, me.gp, v.outcome, 300)}
    ${panel('op', opName, score(v.cpuStrokes, v.cpuResult), v.cpuResult === 'GIVE UP' ? '棄權' : v.cpuResult, op.gp, opOutcome, 1190)}
    <div class="rs-mh" style="${P(735, 262, 400, 70)}"><span>比賽結果</span></div>
    <div class="rs-tabs" style="${P(735, 340, 400, 44)}"><b class="on" data-t="stats">詳細數據</b><b data-t="gp">獎金明細</b></div>
    <div class="rs-tbl-wrap" style="${P(700, 390, 470, 300)}">
      <table class="rs-tbl t-stats">${rows.map(([l, ic, a, b]) => `<tr><td>${a}</td><th><i>${ic}</i>${l}</th><td>${b}</td></tr>`).join('')}</table>
      <table class="rs-tbl t-gp" hidden>${CAT.map(([k, l]) => `<tr><td>${(me.byCat[k] || 0).toLocaleString()}</td><th>${l}</th><td>${(op.byCat[k] || 0).toLocaleString()}</td></tr>`).join('')}
        <tr class="sum"><td>${me.gp.toLocaleString()}</td><th>總技巧獎金</th><td>${op.gp.toLocaleString()}</td></tr></table>
    </div>
    <div class="rs-reason" style="${P(330, 700, 1210, 58)}"><i>🏆</i>${reason}</div>
    <button class="rs-growbtn" data-a="grow" style="${P(1380, 140, 330, 52)}" data-growlabel>${growLabel(rw.gx, rw.isOnline)}</button>
    ${rsButtons(v.level === 'online' ? '同場續戰' : '更換對手', '再戰一場')}`;
  // 角色成長頁（比賽結算）：由「角色成長」按鈕切換，可隨時返回對戰結果
  const gpg = el('div', 'rs-stage rs-growth-page', ov) as HTMLElement; gpg.hidden = true;
  gpg.innerHTML = growthPage({ r, mode: 'vs', outcome: v.outcome, coins: rw.coins, gpCoins: rw.gpCoins, newBest: false, gx: rw.gx, levels: rw.levels, isOnline: rw.isOnline })
    + `<button class="rs-growbtn back" data-a="back" style="${P(1490, 30, 270, 52)}">◀ 對戰結果</button>`;
  rsFit(ov);
  rsCount(ov);
  ov.addEventListener('pointerup', (e) => {
    const t = e.target as HTMLElement;
    const tab = t.closest('.rs-tabs b') as HTMLElement | null;
    if (tab) {
      A.sfxTick(true);
      ov.querySelectorAll('.rs-tabs b').forEach(x => x.classList.toggle('on', x === tab));
      (ov.querySelector('.t-stats') as HTMLElement).hidden = tab.dataset.t !== 'stats';
      (ov.querySelector('.t-gp') as HTMLElement).hidden = tab.dataset.t !== 'gp';
      return;
    }
    const a = (t.closest('[data-a]') as HTMLElement | null)?.dataset.a;
    if (a === 'grow' || a === 'back') { A.sfxTick(a === 'grow'); stage.hidden = a === 'grow'; gpg.hidden = a !== 'grow'; }
  });
  const room = v.level === 'online' ? onlineRoom : null;
  bindRsButtons(ov, {
    lobby: () => { disposeRound(); showLobby(); },
    again: async () => {
      if (v.level !== 'online') { startHole(false, lastMode.vs); return; }
      if (!room) { showLobby(); return; }
      // 線上：回到同一房間並立即準備（房主由房間畫面開始下一場）
      disposeRound(); showLobby(); showOnlineRoom(room);
      if (!room.isHost) { const rr = await room.ready(true, save.charId); if (!rr.ok) toast('準備失敗，請在房間畫面重試'); }
    },
    cont: () => {
      if (v.level !== 'online') { disposeRound(); showLobby(); showVersusMenu(); return; }
      if (!room) { showLobby(); return; }
      disposeRound(); showLobby(); showOnlineRoom(room);    // 回到同一房間（可換角色、聊天後再開始）
    },
  });
}

// ---------- 結算畫面共用（依結算美術稿：設計座標 1870×841，等比縮放填滿螢幕） ----------
/** 設計座標 → 樣式（--r 為每個設計單位的實際像素） */
const P = (x: number, y: number, w: number, h: number) => `left:calc(${x}*var(--r));top:calc(${y}*var(--r));width:calc(${w}*var(--r));height:calc(${h}*var(--r))`;
function rsOverlay(kind: 'solo' | 'vs') {
  document.querySelectorAll('.overlay.rs2').forEach(o => o.remove());
  const ov = el('div', `overlay result rs2 k-${kind}`, app);
  el('div', 'rs-stage', ov);
  rsFit(ov);
  return ov;
}
function rsFit(ov: HTMLElement) {
  const r = Math.min(innerWidth / 1870, innerHeight / 841);
  ov.querySelectorAll<HTMLElement>('.rs-stage').forEach(st => { st.style.setProperty('--r', r + 'px'); st.style.width = 1870 * r + 'px'; st.style.height = 841 * r + 'px'; });
}
window.addEventListener('resize', () => document.querySelectorAll<HTMLElement>('.overlay.rs2').forEach(rsFit));
/** 人物上半身：使用正式立繪，只顯示上半身（頭部完整、不裁切），身體中心依各角色量測值置中 */
const BODY_CX: Record<string, number> = { alice: .35, futo: .47, haneu: .514, kain: .463, leo: .513, leon: .467, ruri: .476, sena: .447, shalin: .464, shota: .489, soma: .464, yukine: .484 };
function upperBody(id: string, cls: string, x: number, y: number, w: number, h: number) {
  const c = charById(id);
  return `<div class="rs-ub ${cls}" style="${P(x, y, w, h)};--cx:${BODY_CX[id] ?? .5};--cc:${c.color}"><img src="${c.portrait}" alt="${c.name}"></div>`;
}
function rsTitle(t: string, logo: boolean) {
  return `<div class="rs-title" style="${P(585, 0, 700, 150)}"><i class="wing l"></i><i class="wing r"></i><span>${t}</span>${logo ? '<img class="rs-logo" src="art/ui/logo_mid.webp" alt="飛天高球">' : ''}</div>`;
}
function rsButtons(contLabel: string, againLabel: string) {
  return `<div class="rs-btns" style="${P(190, 768, 1490, 70)}">
    <button class="rsb blue" data-b="lobby"><i class="ic home"></i>返回大廳</button>
    <button class="rsb blue off" data-b="replay" aria-disabled="true"><i class="ic play"></i>觀看回放</button>
    <button class="rsb gold" data-b="again"><i class="ic cross"></i>${againLabel}</button>
    <button class="rsb blue" data-b="cont"><i class="ic team"></i>${contLabel}</button></div>`;
}
function bindRsButtons(ov: HTMLElement, h: { lobby: () => void; again: () => void; cont: () => void }) {
  ov.querySelectorAll<HTMLElement>('[data-b]').forEach(b => b.addEventListener('pointerup', (e) => {
    e.stopPropagation();
    const k = b.dataset.b!;
    if (k === 'replay') { A.sfxTick(false); toast('回放功能尚未開放', 1600); return; }
    A.sfxTick(true);
    (h as any)[k]?.();
  }));
}
function rsCount(ov: HTMLElement) {
  ov.querySelectorAll<HTMLElement>('[data-to]').forEach(b => {
    const to = +b.dataset.to!, t0 = performance.now(), pre = b.dataset.pre ?? '+';
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 900); b.textContent = pre + Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString(); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
const growLabel = (gx: MatchExp | null, online: boolean) => gx ? `角色成長 <b>+${gx.account.toLocaleString()} EXP</b> ▶` : online ? '角色成長　伺服器確認中… ▶' : '角色成長 ▶';
/** 比賽結算（成長頁）：主角上半身、勝負／成績、總桿數、技巧獎金、出戰角色經驗成長、技巧紀錄、經驗明細、帳號經驗 */
function growthPage(o: { r: HoleResult; mode: 'solo' | 'vs'; outcome?: 'win' | 'lose' | 'draw'; coins: number; gpCoins: number; newBest: boolean; gx: MatchExp | null; levels: GrantResult | null; isOnline: boolean }) {
  const { r } = o, st = r.stats, diff = r.strokes - r.par;
  const banner = o.mode === 'vs' ? (o.outcome === 'win' ? 'WIN' : o.outcome === 'lose' ? 'LOSE' : 'DRAW') : r.name === 'GIVE UP' ? 'GIVE UP' : r.name;
  const good = o.mode === 'vs' ? o.outcome === 'win' : r.name !== 'GIVE UP' && diff <= 0;
  const cnt = (cat: string, key?: string) => r.shotLog.reduce((n, s) => n + s.events.filter(e => e.cat === cat && (!key || e.key === key)).length, 0);
  const rec: [string, string, number][] = [
    ['🎯', '優異擊球', st?.perfects ?? r.perfects],
    ['🔮', '特殊球技', (st?.specials ?? r.skillUsed) + (st?.spinShots ?? 0)],
    ['🐦', 'Birdie', st?.birdies ?? 0],
    ['🦅', 'Eagle', st?.eagles ?? 0],
    ['⛳', '長距進洞', cnt('lucky') || ((st?.byCat?.lucky || 0) > 0 ? 1 : 0)],
  ];
  return `
    <img class="rs-logo2" src="art/ui/logo_mid.webp" alt="飛天高球" style="${P(90, 8, 260, 96)}">
    <div class="rs-frame" style="${P(315, 104, 1478, 612)}"></div>
    ${upperBody(r.charId, 'left big', -40, 70, 520, 771)}
    ${rsTitle('比賽結算', false)}
    <div class="rs-ribbon big r-${good ? 'win' : o.mode === 'vs' && o.outcome === 'draw' ? 'draw' : 'lose'}" style="${P(370, 112, 410, 118)}"><span>${banner}</span></div>
    ${o.newBest ? `<div class="rs-best" style="${P(400, 226, 340, 30)}">★ 新紀錄 NEW RECORD</div>` : ''}
    <div class="rs-box sbox" style="${P(800, 126, 430, 96)}"><div class="bx-h">${o.mode === 'vs' ? '對戰結果' : `碧海晴灣 HOLE 1・PAR ${r.par}`}</div>
      <div class="bx-v"><span>總桿數</span><b>${r.name === 'GIVE UP' ? '—' : r.strokes}</b><em class="${diff < 0 ? 'neg' : ''}">${r.name === 'GIVE UP' ? '' : `(${diff === 0 ? 'E' : (diff > 0 ? '+' : '') + diff})`}</em></div></div>
    <div class="rs-box gp" style="${P(1262, 120, 510, 100)}"><span>技巧獎金</span><i class="coins"></i><b data-to="${st?.gp || 0}">+0</b><small>GP</small>
      <div class="bx-coin">金幣 <b data-to="${o.coins}">+0</b>${o.gpCoins ? `（含技巧獎金轉換 +${o.gpCoins}）` : o.isOnline ? '（伺服器確認後發放）' : ''}</div></div>
    <div data-growth2 class="rs-gwrap">${growthInner(o.gx, o.levels, o.isOnline ? '伺服器確認中…' : '')}</div>
    <div class="rs-rec" style="${P(330, 606, 930, 104)}"><div class="rec-h"><i>🏅</i>本場主要<br>技巧紀錄</div>
      ${rec.map(([ic, l, n]) => `<div class="rec-i"><i>${ic}</i><span>${l} <b>×${n}</b></span></div>`).join('')}</div>
    ${rsButtons(o.mode === 'vs' ? (r.versus?.level === 'online' ? '同場續戰' : '更換對手') : '更換球手', o.mode === 'vs' ? '再戰一場' : '再打一次')}`;
}
/** 成長頁中會隨伺服器確認更新的部分：出戰角色經驗成長、經驗獲得明細、帳號經驗獲得 */
function growthInner(gx: MatchExp | null, lv: GrantResult | null, note = '') {
  const rank = ['1st', '2nd', '3rd'];
  const chars = gx ? Object.entries(gx.perChar).slice(0, 3).map(([id, v], i) => {
    const c = charById(id), l = lv?.chars[id], cp = save.chars?.[id];
    const L = cp?.level ?? l?.to ?? 1, maxed = L >= PROG.charMaxLevel, need = charNeed(L), ex = cp?.exp ?? 0;
    const up = !!l && l.to > l.from;
    return `<div class="gc-row" style="--cc:${c.color}"><div class="gc-av"><img src="${c.avatar}" alt=""><i>${rank[i]}</i><b>${c.name}</b></div>
      <div class="gc-mid"><div class="gc-lv">${l ? `Lv.${l.from}${up ? `<i>»»</i><em>Lv.${l.to}</em>` : '<small>（未升級）</small>'}` : `Lv.${L}`}</div>
        <div class="gc-ex"><span>經驗值　${maxed ? 'MAX' : `${ex.toLocaleString()} / ${need.toLocaleString()}`}</span><b>${maxed ? '已滿級' : `+${v.total.toLocaleString()} EXP`}</b></div>
        <div class="gc-bar"><i style="width:${maxed ? 100 : ex / need * 100}%"></i></div></div>
      ${l?.points ? `<div class="gc-pt"><small>獲得能力點數</small><b>+${l.points}<u>PT</u></b></div>` : '<div></div>'}</div>`;
  }).join('') : `<div class="gc-note">${note || '練習場的經驗依每一桿即時發放'}</div>`;
  const bonus = gx ? gx.total - Math.round(gx.base + gx.skill) : 0;
  const aL = save.level, aNeed = expToNext(aL), aUp = !!lv && lv.account.to > lv.account.from;
  return `
    <div class="rs-pan chars" style="${P(330, 236, 930, 362)}"><div class="pan-h"><i>⛳</i>出戰角色經驗成長</div>${chars}</div>
    <div class="rs-pan det" style="${P(1272, 236, 500, 250)}"><div class="pan-h"><i class="expi">EXP</i>經驗獲得明細</div>
      ${gx ? `<ul><li><i>🏆</i><span>比賽基礎經驗</span><b>+${Math.round(gx.base).toLocaleString()}</b></li>
        ${bonus > 0 ? `<li><i>✨</i><span>${gx.multLabel ? gx.multLabel.replace(/ ×([\d.]+)/, (_, m) => `加成（${Math.round(+m * 100)}%）`) : '名次加成'}</span><b>+${bonus.toLocaleString()}</b></li>` : ''}
        <li><i>⭐</i><span>技巧額外經驗</span><b>+${gx.skill.toLocaleString()}</b></li></ul>
        <div class="det-sum"><span>總獲得角色經驗</span><b>+${gx.total.toLocaleString()}</b></div>` : `<div class="gc-note">${note || '本場不計比賽經驗'}</div>`}</div>
    <div class="rs-pan acct" style="${P(1272, 498, 500, 212)}"><div class="pan-h"><i class="expi">EXP</i>帳號經驗獲得</div>
      <div class="ac-row"><img src="${rankArt(acctTier(aL))}" alt=""><div><div class="ac-lv"><small>${titleFor(aL)}</small>${aUp ? `Lv.${lv!.account.from}<i>»»</i><em>Lv.${lv!.account.to}</em>` : `Lv.${aL}`}</div>
        <div class="gc-ex"><span>經驗值　${save.exp.toLocaleString()} / ${aNeed.toLocaleString()}</span><b>${gx ? `+${gx.account.toLocaleString()} EXP` : ''}</b></div>
        <div class="gc-bar"><i style="width:${aL >= PROG.acctMaxLevel ? 100 : save.exp / aNeed * 100}%"></i></div></div></div></div>`;
}
// ---------- 啟動 ----------
const params = new URLSearchParams(location.search);
(async () => {
  // 1) 本機存檔（IndexedDB）  2) 網址帶有認證回呼時，先處理認證再初始化遊戲路由  3) 其餘情況背景建立／恢復訪客
  save = await initSaves();
  services.set('local', store.idbOk ? 'ok' : 'limited', store.idbOk ? '' : '使用備用儲存');
  A.vol.sfx = save.settings.sfx; bgm.setVolume(save.settings.bgm);
  const authCallback = /[?&]auth=|access_token=|error_code=|[#&]error=/.test(location.search + location.hash);
  if (authCallback) await loadAuth();
  await loadScreens();
  if (params.has('play')) { save.created = true; startHole(); }
  else if (params.has('lobby')) showLobby();
  else if (params.has('select')) showSelect();
  else showTitle();
  if (!authCallback) setTimeout(() => void loadAuth(), 400);
})();

// 網頁背景休眠：音效引擎隨頁面可見性暫停／恢復（3D 渲染由 PerfManager 處理）
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { A.suspendAudio(); void flushSave(); void authMod?.sync('hidden'); }   // 切到背景：立即寫入本機存檔、正式帳號同步
  else A.resumeAudio();
});
addEventListener('pagehide', () => { void flushSave(); });

// Service Worker：版本化快取（版本＝美術清單雜湊）。新版本等到「沒有在擊球」時才接管，對戰／擊球期間延後更新
function swTrySkip() {
  const w = swReg?.waiting; if (!w) return;
  const busy = round && ['bar', 'swing', 'flight'].includes((round as any).state);
  if (!busy) w.postMessage({ type: 'SKIP_WAITING' });
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', async () => {
    try {
      await assets.init();
      swReg = await navigator.serviceWorker.register(`sw.js?v=${assets.build}`);
      swReg.addEventListener('updatefound', () => swReg?.installing?.addEventListener('statechange', swTrySkip));
      swTrySkip();
    } catch { /* 內嵌預覽等環境不允許 Service Worker：直接走網路 */ }
  });
}

// ---------- 線上對戰：大廳／房間 ----------
const ERR = (e: any) => onlineRoom?.errText(e) || e?.message || '連線失敗';
async function showOnlineLobby(code?: string) {
  if (!ONLINE_READY) { toast('線上對戰伺服器設定未完成'); return; }
  if (!navigator.onLine) { toast('網路未連線：可先進行離線單人遊戲'); return; }
  if (services.maintenance.has('rooms')) { toast('多人房間服務維護中，單人遊戲與帳號功能不受影響'); return; }
  await loadAuth();
  const { OnlineRoom: OR } = await import('./net/online');
  if (onlineRoom) { showOnlineRoom(onlineRoom); return; }
  // 重新整理後自動回到原房間（伺服器辨識同一玩家，不會佔新座位）
  if (!code) { const r = await OR.resume(save.name, save.charId); if (r) { onlineRoom = r; showOnlineRoom(r); return; } }
  modal('線上對戰', `
    <p class="note">${authMod?.acct.kind === 'account' ? `以正式帳號連線（${authMod.maskEmail(authMod.acct.email)}）` : '以訪客身分連線（綁定信箱後可跨裝置使用同一個玩家）'}。出戰角色：<b>${charById(save.charId).name}</b>　暱稱：<b>${esc(save.name)}</b></p>
    <div class="row4 net-row"><div class="pbtn gold" id="n-create">建立房間</div><label class="opt"><input type="checkbox" id="n-pub"> 公開房間</label>
      <input id="n-code" class="net-code" maxlength="6" placeholder="房間代碼" value="${code || ''}" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go"><div class="pbtn" id="n-join">加入</div></div>
    <h4 class="vs-h">公開房間 <span class="pbtn mini" id="n-ref">重新整理</span></h4>
    <div class="net-list" id="n-list"><small>讀取中…</small></div>`,
    (m) => {
      const list = m.querySelector('#n-list') as HTMLElement;
      const loadList = async () => {
        const { call } = await import('./net/api');
        const r = await call<any[]>('sg-room', { action: 'list' });
        list.innerHTML = !r.ok ? `<small>${r.error.message}</small>` : r.data.length ? r.data.map(x => `<div class="net-item" data-code="${x.code}"><b>${x.code}</b><span>${x.host} 的房間</span><i>${x.players}/${x.max}</i></div>`).join('') : '<small>目前沒有公開房間</small>';
      };
      loadList();
      const enter = async (kind: 'create' | 'join', c?: string) => {
        toast(kind === 'create' ? '建立房間中…' : '加入房間中…');
        const r = await OR.enter(kind, { code: c, nickname: save.name, charId: save.charId, isPublic: (m.querySelector('#n-pub') as HTMLInputElement).checked });
        if (r.error) { toast(ERR(r.error)); return; }
        onlineRoom = r.room!; m.remove(); showOnlineRoom(onlineRoom);
      };
      m.addEventListener('pointerup', e => {
        const t = e.target as HTMLElement;
        if (t.closest('#n-create')) enter('create');
        else if (t.closest('#n-join')) enter('join', (m.querySelector('#n-code') as HTMLInputElement).value.trim());
        else if (t.closest('#n-ref')) loadList();
        else { const it = t.closest('[data-code]') as HTMLElement | null; if (it) enter('join', it.dataset.code); }
      });
      // 鍵盤上的「前往」直接加入房間
      (m.querySelector('#n-code') as HTMLInputElement).addEventListener('keydown', (e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); enter('join', (e.target as HTMLInputElement).value.trim()); } });
      if (code) enter('join', code);
    });
}
function showOnlineRoom(room: OnlineRoom) {
  document.querySelectorAll('.overlay.net-room').forEach(o => o.remove());
  const ov = el('div', 'overlay net-room', app);
  const render = (s: Snapshot) => {
    const me = s.members.find(x => x.user_id === room.uid);
    const all = s.members.length >= 2 && s.members.every(x => x.ready || x.user_id === s.room.host_id);
    const link = `${location.origin}${location.pathname}#room=${s.room.code}`;
    ov.innerHTML = `<div class="gpanel"><h3>線上房間 <small>${s.room.status === 'playing' ? '比賽中' : s.room.status === 'finished' ? '比賽結束' : '等待中'}</small></h3>
      <div class="net-codebox"><span>房間代碼</span><b>${s.room.code}</b><div class="pbtn mini" id="r-copy">複製邀請連結</div></div>
      <div class="net-members">${[0, 1].map(seat => { const x = s.members.find(mm => mm.seat === seat); return x ? `<div class="net-mem ${x.ready || x.user_id === s.room.host_id ? 'ok' : ''}"><img src="${charById(x.char_id).avatar}"><b>${x.nickname}</b><small>${x.user_id === s.room.host_id ? '房主' : x.ready ? '已準備' : '未準備'}${x.user_id === room.uid ? '（你）' : ''}</small></div>` : '<div class="net-mem empty"><b>等待對手加入…</b><small>分享房間代碼或邀請連結</small></div>'; }).join('<i class="net-vs">VS</i>')}</div>
      <div class="row4">
        ${room.isHost ? `<div class="pbtn gold ${all ? '' : 'off'}" id="r-start">${s.room.status === 'finished' ? '再戰一場' : '開始比賽'}</div>` : `<div class="pbtn gold" id="r-ready">${me?.ready ? '取消準備' : '準備'}</div>`}
        <div class="pbtn" id="r-leave">離開房間</div>
      </div>
      <p class="note">連線狀態：<span id="r-conn">${({ online: '已連線', connecting: '連線中…', reconnecting: '重新連線中…', offline: '離線' } as any)[room.state]}</span>　線上對戰不開放特殊球技與道具，桿數少者獲勝。</p></div>`;
    (ov as any)._link = link;
  };
  room.onSnapshot = render;
  room.onConn = (st) => { const c = ov.querySelector('#r-conn'); if (c) c.textContent = ({ online: '已連線', connecting: '連線中…', reconnecting: '重新連線中…', offline: '離線' } as any)[st]; };
  room.onEvent = (e) => {
    if (e.type === 'match_start') { ov.remove(); room.refresh().then(() => startHole(false, undefined, room)); return; }
    if (['member_join', 'member_leave', 'member_ready', 'host_change', 'match_finish'].includes(e.type)) room.refresh();
  };
  render(room.snap!);
  ov.addEventListener('pointerup', async e => {
    const t = e.target as HTMLElement;
    if (t.closest('#r-copy')) { try { await navigator.clipboard.writeText((ov as any)._link); toast('已複製邀請連結'); } catch { toast((ov as any)._link, 5000); } }
    else if (t.closest('#r-ready')) { const me = room.me; const r = await room.ready(!me?.ready, save.charId); if (!r.ok) toast(ERR(r.error)); }
    else if (t.closest('#r-start')) { const r = await room.startMatch(); if (!r.ok) toast(ERR(r.error)); }
    else if (t.closest('#r-leave')) { await room.leave(); onlineRoom = null; ov.remove(); toast('已離開房間'); }
  });
  // 比賽進行中（重新整理後回來）→ 直接回到球場
  if (room.snap?.room.status === 'playing') room.refresh().then(() => { if (room.snap?.match?.status === 'active') { ov.remove(); startHole(false, undefined, room); } });
}
// 邀請連結：#room=CODE
addEventListener('load', () => { const m = /#room=([A-Z0-9]{6})/i.exec(location.hash); if (m) setTimeout(() => showOnlineLobby(m[1].toUpperCase()), 800); });
