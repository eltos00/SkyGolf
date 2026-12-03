import './fonts.css';
import './style.css';
import { loadSave, writeSave, SaveData, expToNext, titleFor } from './save';
import { CHARACTERS, charById } from './data/gameData';
import { buildSelect } from './ui/select';
import { loadCourse } from './game/course';
import type { Round, HoleResult, VersusConfig, CpuLevel } from './game/round';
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
let save: SaveData = loadSave();
A.vol.sfx = save.settings.sfx;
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
document.addEventListener('pointerdown', () => { goFullscreen(); A.unlockAudio(); }, { capture: true });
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
function layoutStage(st: HTMLElement, v: Variant) {
  const vw = innerWidth, vh = innerHeight;
  const sc = Math.min(vw / v.w, vh / v.h), sv = Math.max(vw / v.w, vh / v.h);
  const s = sv / sc <= 1.035 ? sv : sc; // 差距小於 3.5% 直接滿版（裁切極少）
  st.style.width = v.w * s + 'px'; st.style.height = v.h * s + 'px';
}
function screenStage(name: string, spots: Spot[]) {
  app.innerHTML = '';
  const v = pickVariant(name);
  const wrap = el('div', 'screen', app);
  const bg = el('div', 'screen-bg', wrap); bg.style.backgroundImage = `url(${v.img})`;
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
  d.style.left = `${r[0] / v.w * 100}%`; d.style.top = `${r[1] / v.h * 100}%`; d.style.width = `${r[2] / v.w * 100}%`; d.style.height = `${r[3] / v.h * 100}%`;
}
let lastScreen: (() => void) | null = null;
window.addEventListener('resize', () => {
  if (!curStage || !document.body.contains(curStage.st)) return;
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
  screenStage('title', [
    { id: 'enter', label: '進入遊戲', on: () => save.created ? showLobby() : showSelect() },
    { id: 'guest', label: '訪客遊玩', on: () => save.created ? showLobby() : showSelect() },
    { id: 'login', label: '帳號登入', on: () => toast('線上帳號於多人伺服器階段開放，目前使用訪客本機存檔') },
    { id: 'settings', label: '遊戲設定', on: () => showSettings() },
  ]);
}

// ---------- 選角（V3.3 動態人物、最多三人順位展示） ----------
function showSelect() {
  lastScreen = showSelect;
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
  const input = document.createElement('input'); input.maxLength = 10; input.value = save.name; nameBox.appendChild(input);
  sel = buildSelect({
    st, W: v.w, H: v.h, lineup: save.lineup || [save.charId], focus: save.charId,
    toast, reduceFx: save.settings.shortFx,
    sfx: { tick: (hi) => A.sfxTick(hi), chime: (f, s, p) => A.chime(f, s, p) },
    onConfirm: (lineup) => {
      const n = input.value.trim() || save.name || '飛天球手';
      save.name = n; save.lineup = lineup; save.charId = lineup[0]; save.created = true; writeSave(save);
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
  const play = () => startHole();   // 快速開始＝訓練模式（單人）
  lastScreen = showLobby;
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
    { id: 'profile', label: '個人資料', on: () => showRecords(), round: true },
  ]);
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
    const fig = el('button', 'lobby-fig', st, `<img src="${ch.portrait}" alt="${ch.name}">`) as HTMLButtonElement;
    fig.style.setProperty('--cc', ch.color);
    const fx = 560, fy = 800, fh = 760;
    fig.style.left = `${fx / v.w * 100}%`; fig.style.top = `${(fy - fh) / v.h * 100}%`; fig.style.height = `${fh / v.h * 100}%`;
    fig.addEventListener('pointerup', () => { A.sfxTick(true); showSelect(); });
    const chg = el('button', 'spot ui-btn gold lobby-change', st, '<span>更換球手</span>');
    setRect(chg, v, [132, 690, 190, 58]);
    chg.addEventListener('pointerup', () => { A.sfxTick(true); showSelect(); });
  }
}

// ---------- 簡易面板（設定 / 商城 / 紀錄）----------
function modal(title: string, body: string, bind?: (m: HTMLElement) => void) {
  const ov = el('div', 'overlay', app);
  ov.innerHTML = `<div class="gpanel"><h3>${title}</h3>${body}<div class="pbtn close">關閉</div></div>`;
  ov.addEventListener('pointerup', e => { if ((e.target as HTMLElement).classList.contains('close') || e.target === ov) ov.remove(); });
  bind?.(ov);
}
function showSettings() {
  const s = save.settings;
  modal('遊戲設定', `
    <label class="opt">畫質與省電 <select id="q">${(['auto', 'saver', 'balanced', 'high'] as const).map(v => `<option value="${v}" ${s.quality === v ? 'selected' : ''}>${{ auto: '自動（依裝置效能調整）', saver: '省電模式', balanced: '平衡模式', high: '高畫質模式' }[v]}</option>`).join('')}</select></label>
    <p class="note">省電：降低 3D 更新頻率與解析度，力量條維持流暢。平衡：一般手機預設，操作與球體飛行最高 60 FPS。高畫質：提高解析度與環境效果，最高 60 FPS。四種模式人物立繪與介面清晰度相同。</p>
    <label class="opt"><input type="checkbox" id="pp" ${s.perfPanel ? 'checked' : ''}> 開發者效能診斷面板（球場中顯示）</label>
    <label class="opt">音效音量 <input type="range" min="0" max="1" step="0.05" value="${s.sfx}" id="sfx"></label>
    <label class="opt"><input type="checkbox" id="fx" ${s.shortFx ? 'checked' : ''}> 縮短特效演出</label>
    <label class="opt"><input type="checkbox" id="hap" ${s.haptics ? 'checked' : ''}> 震動回饋</label>
    <div class="row2"><div class="pbtn" id="export">匯出存檔</div><div class="pbtn" id="reset">重置存檔</div></div>
    <p class="note">操作：空白鍵擊球・A/D 方向・Q/E 換桿・方向鍵輸入球技・拖曳旋轉視角・滾輪縮放・Tab 俯視・R 重置・Esc 暫停</p>`,
    (m) => {
      const sv = () => { s.quality = (m.querySelector('#q') as HTMLSelectElement).value as any; s.perfPanel = (m.querySelector('#pp') as HTMLInputElement).checked; round?.setPowerMode(s.quality); round?.togglePerfPanel(s.perfPanel); s.sfx = +(m.querySelector('#sfx') as HTMLInputElement).value; s.shortFx = (m.querySelector('#fx') as HTMLInputElement).checked; s.haptics = (m.querySelector('#hap') as HTMLInputElement).checked; A.vol.sfx = s.sfx; writeSave(save); };
      m.addEventListener('change', sv); m.addEventListener('input', sv);
      m.querySelector('#export')!.addEventListener('pointerup', () => {
        const blob = new Blob([JSON.stringify(save, null, 1)], { type: 'application/json' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'skygolf_save.json'; a.click();
      });
      m.querySelector('#reset')!.addEventListener('pointerup', () => { if (confirm('確定要清除所有進度？')) { localStorage.removeItem('skygolf_save'); save = loadSave(); m.remove(); showTitle(); } });
    });
}
function showShop() {
  const list = [{ id: 'acc', n: '精準藥劑', p: 150 }, { id: 'feather', n: '無風羽毛', p: 200 }, { id: 'drink', n: '力量飲料', p: 120 }];
  modal(`商城　<small>金幣 ${save.coins.toLocaleString()}</small>`, `<div class="grid items">${list.map(i => `<div class="cell" data-buy="${i.id}"><b>${i.n}</b><small>持有 ${save.items[i.id] || 0}</small><span class="price">🪙 ${i.p}</span></div>`).join('')}</div><p class="note">角色、服裝、球桿、球僮商品待美術補齊後上架</p>`,
    (m) => m.addEventListener('pointerup', e => {
      const c = (e.target as HTMLElement).closest('[data-buy]') as HTMLElement; if (!c) return;
      const it = list.find(i => i.id === c.dataset.buy)!;
      if (save.coins < it.p) { toast('金幣不足'); return; }
      save.coins -= it.p; save.items[it.id] = (save.items[it.id] || 0) + 1; writeSave(save);
      c.querySelector('small')!.textContent = `持有 ${save.items[it.id]}`; m.querySelector('h3 small')!.textContent = `金幣 ${save.coins.toLocaleString()}`; toast(`購買 ${it.n}`);
    }));
}
function showRecords() {
  const s = save.stats;
  const best = s.best['bihai-1'];
  modal('個人紀錄', `<div class="stats">
    <div><span>玩家</span><b>${save.name}</b></div><div><span>稱號</span><b>${titleFor(save.level)}</b></div>
    <div><span>等級</span><b>Lv.${save.level}</b></div><div><span>金幣</span><b>${save.coins.toLocaleString()}</b></div>
    <div><span>完成球洞</span><b>${s.holes}</b></div><div><span>總擊球</span><b>${s.shots}</b></div>
    <div><span>完美擊球率</span><b>${s.shots ? (s.perfect / s.shots * 100).toFixed(1) : 0}%</b></div><div><span>一桿進洞</span><b>${s.holeInOne}</b></div>
    <div><span>碧海晴灣 H1 最佳</span><b>${best ? best + ' 桿' : '—'}</b></div><div><span>最遠開球</span><b>${s.longest ? (s.longest * 1.0936).toFixed(0) + ' yd' : '—'}</b></div></div>`);
}

// ---------- 對戰電腦選單 ----------
function showVersusMenu() {
  const me = charById(save.charId);
  const pool = CHARACTERS.filter(c => c.artReady && c.id !== me.id);
  let level: CpuLevel = (save.settings as any).cpuLevel || 'normal';
  let cpuId = 'random';
  modal('多人對戰', `
    <div class="vs-modes">
      <div class="vs-card on"><b>對戰電腦</b><small>與電腦球手輪流擊球，桿數少者獲勝</small></div>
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
let lastMode: { practice: boolean; vs?: VersusConfig } = { practice: false };
async function startHole(practice = false, vs?: VersusConfig, online?: OnlineRoom) {
  disposeRound();
  lastMode = { practice, vs };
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
  const vsBonus = vsr ? (vsr.outcome === 'win' ? ({ easy: 100, normal: 200, hard: 350, online: 300 }[vsr.level] ?? 0) : vsr.outcome === 'draw' ? 60 : 0) : 0;
  coins += vsBonus;
  if (vsr) { const st = save.stats as any; st.vs = st.vs || { win: 0, lose: 0, draw: 0 }; st.vs[vsr.outcome]++; }
  const exp = 40 + Math.max(0, -diff) * 30 + r.perfects * 5 + (diff <= 0 ? 20 : 0);
  save.coins += coins; save.exp += exp;
  let up = 0;
  while (save.exp >= expToNext(save.level) && save.level < 100) { save.exp -= expToNext(save.level); save.level++; up++; }
  save.stats.holes++; save.stats.rounds++;
  if (r.holeInOne) save.stats.holeInOne++;
  if (r.longest > save.stats.longest) save.stats.longest = r.longest;
  const key = 'bihai-1';
  const newBest = r.name !== 'GIVE UP' && (!save.stats.best[key] || r.strokes < save.stats.best[key]);
  if (newBest) save.stats.best[key] = r.strokes;
  writeSave(save);
  const cls = r.name === 'GIVE UP' ? 'over' : r.holeInOne ? 'hio' : diff < 0 ? 'under' : diff === 0 ? 'par' : 'over';
  const need = expToNext(save.level);
  const ov = el('div', 'overlay result', app);
  ov.innerHTML = `<div class="res-card s-${cls}">
    <div class="res-left">
      <div class="res-course">碧海晴灣<span>HOLE 1</span><span>PAR ${r.par}</span></div>
      <div class="res-badge"><div class="ho-rays"></div><div class="ho-ribbon"><span>${r.name}</span></div></div>
      <div class="res-strokes"><b>${r.strokes}</b><small>桿</small><i>${r.name === 'GIVE UP' ? '—' : diff === 0 ? 'E' : (diff > 0 ? '+' : '') + diff}</i></div>
      ${newBest ? '<div class="res-best">★ 新紀錄 NEW RECORD</div>' : ''}
      ${vsr ? `<div class="res-vs o-${vsr.outcome}"><b>${{ win: 'WIN 勝利', lose: 'LOSE 落敗', draw: 'DRAW 平手' }[vsr.outcome]}</b>
        <div class="vs-line"><span>${save.name}</span><i>${r.name === 'GIVE UP' ? '棄權' : r.strokes + ' 桿'}</i></div>
        <div class="vs-line"><img src="${vsr.cpuAvatar}" alt=""><span>${vsr.level === 'online' ? vsr.cpuName + '（線上）' : `電腦 ${vsr.cpuName}（${CPU_LEVEL_NAME(vsr.level)}）`}</span><i>${vsr.cpuResult === 'GIVE UP' ? '棄權' : vsr.cpuStrokes + ' 桿'}</i></div>
        ${vsBonus ? `<small>對戰獎勵 +${vsBonus} 金幣</small>` : ''}</div>` : ''}
    </div>
    <div class="res-right">
      <div class="res-stats">
        <div><span>完美擊球</span><b>${r.perfects}</b></div>
        <div><span>特殊球技</span><b>${r.skillUsed}</b></div>
        <div><span>最遠開球</span><b>${r.longest ? (r.longest * 1.0936).toFixed(0) + '<small>yd</small>' : '—'}</b></div>
      </div>
      <div class="res-rewards">
        <div class="rw coin"><i></i><span>金幣</span><b data-to="${coins}">+0</b></div>
        <div class="rw exp"><i></i><span>經驗值</span><b data-to="${exp}">+0</b></div>
      </div>
      <div class="res-level"><span class="lv">Lv.${save.level}${up ? '<em>LEVEL UP!</em>' : ''}</span><div class="lvbar"><i style="width:${save.exp / need * 100}%"></i></div><small>${save.exp} / ${need}</small></div>
      <div class="res-btns"><button class="rb again" id="again">再打一次</button><button class="rb lobby" id="lobby">返回大廳</button></div>
    </div></div>`;
  ov.querySelectorAll<HTMLElement>('[data-to]').forEach(b => {
    const to = +b.dataset.to!, t0 = performance.now();
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 900); b.textContent = '+' + Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString(); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  ov.querySelector('#again')!.addEventListener('pointerup', () => startHole(lastMode.practice, lastMode.vs));
  if (vsr) (ov.querySelector('#again') as HTMLElement).textContent = vsr.level === 'online' ? '回到房間' : '再戰一場';
  if (vsr?.level === 'online' && onlineRoom) {
    const again = ov.querySelector('#again') as HTMLElement;
    const fresh = again.cloneNode(true) as HTMLElement; again.replaceWith(fresh);
    fresh.addEventListener('pointerup', () => { disposeRound(); showLobby(); showOnlineRoom(onlineRoom!); });
  }
  ov.querySelector('#lobby')!.addEventListener('pointerup', () => showLobby());
}

// ---------- 啟動 ----------
const params = new URLSearchParams(location.search);
loadScreens().then(() => {
if (params.has('play')) { save.created = true; startHole(); }
else if (params.has('lobby')) showLobby();
else if (params.has('select')) showSelect();
else showTitle();
});

// 網頁背景休眠：音效引擎隨頁面可見性暫停／恢復（3D 渲染由 PerfManager 處理）
document.addEventListener('visibilitychange', () => { if (document.hidden) A.suspendAudio(); else A.resumeAudio(); });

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
  const { OnlineRoom: OR } = await import('./net/online');
  if (onlineRoom) { showOnlineRoom(onlineRoom); return; }
  // 重新整理後自動回到原房間（伺服器辨識同一玩家，不會佔新座位）
  if (!code) { const r = await OR.resume(save.name, save.charId); if (r) { onlineRoom = r; showOnlineRoom(r); return; } }
  modal('線上對戰', `
    <p class="note">以訪客身分連線（每台裝置是獨立玩家）。出戰角色：<b>${charById(save.charId).name}</b>　暱稱：<b>${save.name}</b></p>
    <div class="row4 net-row"><div class="pbtn gold" id="n-create">建立房間</div><label class="opt"><input type="checkbox" id="n-pub"> 公開房間</label>
      <input id="n-code" class="net-code" maxlength="6" placeholder="房間代碼" value="${code || ''}"><div class="pbtn" id="n-join">加入</div></div>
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
