// V3.3 / V3.3.1 人物選擇：保留原始 20:9 選角美術，只把中央展示區與右側資料改為動態圖層
// - 中央最多三名球手（第一順位 = 目前使用球手），KOF 式滑入、順位交換、退出演出
// - 右側面板：名稱、介紹、五項能力、專屬球技、球技預覽，隨「查看中」的人物即時更新
// - 新指令立即中斷舊演出（不累積佇列）；只用 CSS transform/opacity，GPU 合成
import { CHARACTERS, CharDef, SKILLS } from '../data/gameData';

type Rect = [number, number, number, number];
export interface SelectCtx {
  st: HTMLElement; W: number; H: number;
  lineup: string[]; focus: string;
  onConfirm: (lineup: string[]) => void;
  toast: (m: string) => void;
  sfx: { tick: (hi?: boolean) => void; chime: (f: number[], step?: number, peak?: number) => void };
  reduceFx: boolean;
}

// 原始選角圖（1870×841）上的版位
const CARD: Record<string, [number, number]> = {
  haneu: [148, 200], sena: [275, 200], ruri: [400, 200], yukine: [525, 200],
  alice: [148, 368], shalin: [275, 368], shota: [400, 368], kain: [525, 368],
  soma: [148, 524], leo: [275, 524], leon: [400, 524], futo: [525, 524],
};
const CARD_H = [155, 142, 144];
// 展示台站位：[腳底中心 x, 腳底 y, 人物高度, 圖層]
const SLOTS: Record<number, [number, number, number, number][]> = {
  1: [[985, 692, 672, 3]],
  2: [[1040, 694, 640, 3], [835, 650, 520, 2]],
  3: [[990, 698, 628, 3], [832, 650, 500, 2], [1165, 650, 500, 1]],
};
const SAFE_L = 668, SAFE_R = 1332;   // 不可越過左側頭像、右側面板
const STAT_KEYS: [keyof CharDef['stats'], string][] = [['power', '#ff6fae'], ['control', '#4fc3ff'], ['accuracy', '#46e08a'], ['spin', '#ffd23f'], ['curve', '#b07cff']];
const RANK = ['1st', '2nd', '3rd'];

const portraitAspect: Record<string, number> = {};
const imgCache: Record<string, HTMLImageElement> = {};
function preload(c: CharDef) {
  if (imgCache[c.id]) return imgCache[c.id];
  const im = new Image(); im.decoding = 'async'; im.src = c.portrait;
  im.onload = () => { portraitAspect[c.id] = im.naturalWidth / im.naturalHeight; };
  imgCache[c.id] = im; return im;
}

export function buildSelect(ctx: SelectCtx) {
  const { st, W, H } = ctx;
  const pct = (x: number, total: number) => `${x / total * 100}%`;
  const place = (e: HTMLElement, r: Rect) => { e.style.left = pct(r[0], W); e.style.top = pct(r[1], H); e.style.width = pct(r[2], W); e.style.height = pct(r[3], H); };
  const mk = (cls: string, parent: HTMLElement = st, html = '') => { const d = document.createElement('div'); d.className = cls; if (html) d.innerHTML = html; parent.appendChild(d); return d; };
  st.classList.add('sel33');
  if (ctx.reduceFx) st.classList.add('reduce-fx');

  // 頭像優先載入，目前與相鄰人物立繪預載
  CHARACTERS.forEach(c => { const i = new Image(); i.src = c.avatar; });
  let lineup = ctx.lineup.filter(id => CHARACTERS.some(c => c.id === id)).slice(0, 3);
  if (!lineup.length) lineup = ['haneu'];
  let focus = ctx.focus;
  const byId = (id: string) => CHARACTERS.find(c => c.id === id)!;
  const preloadNear = (id: string) => { const i = CHARACTERS.findIndex(c => c.id === id); for (const d of [0, -1, 1]) preload(CHARACTERS[(i + d + 12) % 12]); };
  lineup.forEach(id => preload(byId(id))); preloadNear(focus);

  // ---------- 中央展示區 ----------
  const show = mk('sel-show'); place(show, [SAFE_L, 0, SAFE_R - SAFE_L, 760]);
  const speed = mk('sel-speed', show);           // 斜向速度光線
  const bag = document.createElement('img'); bag.className = 'sel-bag'; bag.src = 'art/screens/select_bag.webp'; show.appendChild(bag);
  const cat = mk('sel-cat', show);
  const actors = new Map<string, { el: HTMLElement; img: HTMLImageElement; ring: HTMLElement; badge: HTMLElement }>();
  const toShow = (x: number, y: number) => [(x - SAFE_L) / (SAFE_R - SAFE_L) * 100, y / 760 * 100];
  function actorFor(id: string) {
    let a = actors.get(id);
    if (a) return a;
    const c = byId(id);
    const el = mk('sel-actor', show); el.style.setProperty('--cc', c.color);
    const ring = mk('sel-ring', el);
    const img = document.createElement('img'); img.className = 'sel-portrait'; img.alt = c.name; img.draggable = false;
    img.src = c.portrait; el.appendChild(img);
    const badge = mk('sel-badge', el);
    el.addEventListener('pointerup', (e) => { e.stopPropagation(); if (!dragMoved) choose(id, 'stage'); });
    a = { el, img, ring, badge }; actors.set(id, a);
    return a;
  }
  function layout(enterDir = 1, entering: string | null = null) {
    const slots = SLOTS[lineup.length];
    lineup.forEach((id, i) => {
      const a = actorFor(id), [fx, fy, h, z] = slots[i];
      const asp = portraitAspect[id] || (a.img.naturalWidth ? a.img.naturalWidth / a.img.naturalHeight : 0.42);
      let w = h * asp; let x = fx;
      // 安全範圍：不遮擋左側頭像與右側面板
      x = Math.min(Math.max(x, SAFE_L + w / 2 + 4), SAFE_R - w / 2 - 4);
      const [px, py] = toShow(x, fy);
      a.el.style.setProperty('--x', px + '%'); a.el.style.setProperty('--y', py + '%');
      a.el.style.setProperty('--h', (h / 760 * 100) + '%');
      a.el.style.zIndex = String(10 + z);
      a.el.dataset.rank = String(i + 1);
      a.badge.textContent = RANK[i]; a.badge.className = 'sel-badge r' + (i + 1);
      a.el.classList.toggle('front', i === 0);
      a.el.classList.remove('leaving');
      if (id === entering) {
        // 新人物：從側面滑入、半透明 → 完整、腳底魔法光圈
        a.el.classList.remove('in'); a.el.style.setProperty('--from', (enterDir * 30) + '%');
        void a.el.offsetWidth; a.el.classList.add('in');
        a.ring.classList.remove('burst'); void a.ring.offsetWidth; a.ring.classList.add('burst');
      } else a.el.classList.add('in');
    });
    // 退場：滑出展示區並淡出，完成後移除（下一個指令可直接取消）
    for (const [id, a] of actors) if (!lineup.includes(id)) {
      a.el.classList.add('leaving'); a.el.style.setProperty('--to', (-enterDir * 32) + '%');
      const el = a.el; actors.delete(id);
      setTimeout(() => el.remove(), 320);
    }
    // 球袋、可可依人數移位
    const n = lineup.length;
    bag.className = 'sel-bag n' + n; cat.className = 'sel-cat n' + n;
  }
  function flashSpeed(dir: number) {
    if (ctx.reduceFx) return;
    speed.classList.remove('go', 'l', 'r'); void speed.offsetWidth; speed.classList.add('go', dir > 0 ? 'r' : 'l');
  }

  // ---------- 左側頭像：選中框（金色流光 + 角色色彩） ----------
  const cursor = mk('sel-cursor');
  const nameplate = mk('sel-plate0', st, '晴羽');   // 晴羽名牌（原圖選中狀態已移除，名稱改由程式顯示）
  { const [x, y] = CARD.haneu; place(nameplate, [x + 12, y + 120, 94, 30]); }
  const inLine = new Map<string, HTMLElement>();
  CHARACTERS.forEach((c, ci) => {
    const [x, y] = CARD[c.id]; const r: Rect = [x, y, 118, CARD_H[Math.floor(ci / 4)]];
    const tag = mk('sel-tag'); place(tag, [x + 4, y + 4, 34, 22]); inLine.set(c.id, tag);
    const dim = mk('sel-dim'); place(dim, r); dim.dataset.g = c.gender;
  });
  function moveCursor(id: string) {
    const ci = CHARACTERS.findIndex(c => c.id === id), [x, y] = CARD[id];
    place(cursor, [x - 5, y - 5, 128, CARD_H[Math.floor(ci / 4)] + 10]);
    cursor.style.setProperty('--cc', byId(id).color);
  }
  function updateTags() {
    for (const [id, t] of inLine) { const i = lineup.indexOf(id); t.textContent = i >= 0 ? RANK[i] : ''; t.className = 'sel-tag' + (i >= 0 ? ' on r' + (i + 1) : ''); }
  }

  // ---------- 右側資料面板 ----------
  const pName = mk('sel-name'); place(pName, [1368, 54, 290, 58]);
  const pIntro = mk('sel-intro'); place(pIntro, [1378, 120, 330, 98]);
  const pType = mk('sel-type'); place(pType, [1560, 64, 100, 26]);
  const bars: HTMLElement[] = [], nums: HTMLElement[] = [];
  STAT_KEYS.forEach(([, col], i) => {
    const y = 232 + i * 27.2;
    const tr = mk('sel-bar'); place(tr, [1522, y + 2, 146, 17]);
    const f = mk('sel-fill', tr); f.style.setProperty('--bc', col); bars.push(f);
    const n = mk('sel-num'); place(n, [1676, y - 3, 30, 26]); nums.push(n);
  });
  const pSkill = mk('sel-skill'); place(pSkill, [1468, 410, 240, 34]);
  const pSkillD = mk('sel-skilld'); place(pSkillD, [1468, 446, 244, 48]);
  const pPrev = mk('sel-prev'); place(pPrev, [1373, 504, 333, 156]);
  const prevFig = mk('sel-prevfig', pPrev); const prevArc = mk('sel-prevarc', pPrev);
  let panelTimer = 0;
  function updatePanel(id: string) {
    const c = byId(id), sk = SKILLS.find(s => s.id === c.skill) || SKILLS.find(s => s.id.startsWith(c.skill))!;
    st.style.setProperty('--cc', c.color);
    pName.innerHTML = `<i class="gem"></i><b>${c.name}</b>`;
    pName.classList.remove('arcade'); void pName.offsetWidth; pName.classList.add('arcade');
    pType.textContent = c.type;
    pIntro.innerHTML = c.intro.split('|').map(s => `<div>${s}</div>`).join('');
    // 能力條依序填充
    clearTimeout(panelTimer);
    bars.forEach((b, i) => { b.style.transition = 'none'; b.style.width = '0%'; nums[i].textContent = String(c.stats[STAT_KEYS[i][0]]); });
    void pName.offsetWidth;
    bars.forEach((b, i) => { b.style.transition = `width 260ms cubic-bezier(.2,.9,.3,1) ${ctx.reduceFx ? 0 : i * 55}ms`; b.style.width = c.stats[STAT_KEYS[i][0]] * 10 + '%'; });
    const skName = c.skill === 'cyclone' ? '旋風月刃' : sk.name;
    pSkill.textContent = skName; pSkillD.textContent = sk.desc;
    // 球技預覽：碧海晴灣球場 + 該人物收桿格 + 專屬色彩彈道
    prevFig.style.backgroundImage = `url(art/char/${c.id}/swing.webp)`;
    prevArc.style.setProperty('--sc', sk.color);
    pPrev.classList.remove('go'); void pPrev.offsetWidth; pPrev.classList.add('go');
  }

  // ---------- 選擇與順位規則 ----------
  let dragMoved = false;
  function choose(id: string, from: 'card' | 'stage' | 'key') {
    const c = byId(id);
    focus = id; moveCursor(id); updatePanel(id); preloadNear(id);
    if (!c.artReady) { ctx.toast(`${c.name}：揮桿動畫尚未提供，暫時無法上場`); ctx.sfx.tick(); return; }
    const i = lineup.indexOf(id);
    let entering: string | null = null, dir = 1;
    if (i === 0) { ctx.sfx.tick(true); updateTags(); return; }
    if (i > 0) { lineup.splice(i, 1); lineup.unshift(id); dir = i === 1 ? 1 : -1; }      // 已登場：移到第一順位
    else if (lineup.length < 3) { lineup.push(id); entering = id; dir = lineup.length === 2 ? -1 : 1; }  // 未滿三人：加入後方
    else { lineup.pop(); lineup.unshift(id); entering = id; dir = 1; }                    // 已滿：新人物成為第一順位，原第三順位退出
    void from;
    preload(c);
    const go = () => { layout(dir, entering); flashSpeed(dir); updateTags(); };
    const im = imgCache[id];
    if (im && !im.complete) { im.onload = () => { portraitAspect[id] = im.naturalWidth / im.naturalHeight; if (lineup.includes(id)) go(); }; go(); } else go();
    ctx.sfx.chime(entering ? [880, 1320] : [990, 1480], 0.045, 0.12);
  }
  function rotate(dir: number) {
    if (lineup.length < 2) {   // 只有一人：左右箭頭直接瀏覽相鄰人物
      const i = CHARACTERS.findIndex(c => c.id === lineup[0]);
      for (let k = 1; k <= 12; k++) { const c = CHARACTERS[(i + dir * k + 12) % 12]; if (c.artReady) { lineup = []; actorsReplace(c.id, dir); return; } }
      return;
    }
    if (dir > 0) lineup.push(lineup.shift()!); else lineup.unshift(lineup.pop()!);
    focus = lineup[0]; moveCursor(focus); updatePanel(focus); layout(dir, null); flashSpeed(dir); updateTags();
    ctx.sfx.chime([990, 1480], 0.045, 0.12);
  }
  function actorsReplace(id: string, dir: number) {
    lineup = [id]; focus = id; preloadNear(id);
    moveCursor(id); updatePanel(id); layout(dir, id); flashSpeed(dir); updateTags();
    ctx.sfx.chime([880, 1320], 0.045, 0.12);
  }

  // 展示區左右滑動
  let sx = 0, sy = 0, down = false;
  show.addEventListener('pointerdown', e => { down = true; dragMoved = false; sx = e.clientX; sy = e.clientY; });
  show.addEventListener('pointermove', e => { if (down && Math.abs(e.clientX - sx) > 12) dragMoved = true; });
  show.addEventListener('pointerup', e => {
    if (!down) return; down = false;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) rotate(dx < 0 ? 1 : -1);
    setTimeout(() => { dragMoved = false; }, 0);
  });
  const onKey = (e: KeyboardEvent) => {
    if (!document.body.contains(st)) { removeEventListener('keydown', onKey); return; }
    if (e.key === 'ArrowLeft') rotate(-1); else if (e.key === 'ArrowRight') rotate(1);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const i = CHARACTERS.findIndex(c => c.id === focus), n = (i + (e.key === 'ArrowDown' ? 4 : -4) + 12) % 12; choose(CHARACTERS[n].id, 'key');
    } else if (e.key === 'Enter') confirm();
  };
  addEventListener('keydown', onKey);

  // 分類頁籤
  let filter: 'all' | 'F' | 'M' = 'all';
  const tabHi = mk('sel-tabhi');
  const TAB: Record<string, Rect> = { all: [143, 130, 137, 44], F: [297, 130, 150, 44], M: [460, 130, 160, 44] };
  function setFilter(f: 'all' | 'F' | 'M') {
    filter = f; place(tabHi, TAB[f]); tabHi.classList.toggle('alt', f !== 'all');
    st.querySelectorAll<HTMLElement>('.sel-dim').forEach(d => d.classList.toggle('on', f !== 'all' && d.dataset.g !== f));
  }

  // 確認演出（約 0.65 秒）
  let confirming = false;
  function confirm() {
    if (confirming) return;
    const c = byId(lineup[0]);
    if (!c.artReady) { ctx.toast(`${c.name} 尚無揮桿動畫，請選擇其他球手`); return; }
    confirming = true;
    st.classList.add('confirming');
    const a = actors.get(lineup[0]);
    a?.el.classList.add('chosen');
    const fx = mk('sel-confirm', show, `<div class="wave"></div><div class="sel-cname">${c.name}</div><div class="sel-ok">SELECTED<small>角色確認</small></div>`);
    fx.style.setProperty('--cc', c.color);
    ctx.sfx.chime([660, 990, 1320, 1760], 0.06, 0.2);
    setTimeout(() => ctx.onConfirm(lineup.slice()), ctx.reduceFx ? 300 : 680);
  }

  // 初始畫面
  focus = lineup.includes(focus) ? focus : lineup[0];
  moveCursor(focus); updatePanel(focus); layout(1, null); updateTags(); setFilter('all');
  const settle = () => layout(1, null);
  lineup.forEach(id => { const im = imgCache[id]; if (im && !im.complete) im.addEventListener('load', settle, { once: true }); });

  return {
    choose: (id: string) => choose(id, 'card'), rotate, confirm, setFilter,
    get lineup() { return lineup.slice(); }, get focus() { return focus; }, get filter() { return filter; },
  };
}
