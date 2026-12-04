// V3.3 / V3.3.1 人物選擇：保留原始 20:9 選角美術，只把中央展示區與右側資料改為動態圖層
// - 中央最多三名球手（第一順位 = 目前使用球手），KOF 式滑入、順位交換、退出演出
// - 右側面板：名稱、介紹、五項能力、專屬球技、球技預覽，隨「查看中」的人物即時更新
// - 新指令立即中斷舊演出（不累積佇列）；只用 CSS transform/opacity，GPU 合成
import { CHARACTERS, CharDef, SKILLS } from '../data/gameData';
import { PROG, STAT_ZH, STAT_EN, TALENTS, baseOf, charNeed, effStats, setAlloc, autoFill, newCharProg, charTier, rankArt, type CharProg, type Stat5 } from '../data/progression';

/** 以選角背景圖本身做切片（重用原圖的能力圖示、標題等），w/h 由元素版位決定，sw/sh 為原圖區域 */
function bgSprite(el: HTMLElement, sx: number, sy: number, sw: number, sh: number) {
  el.style.backgroundImage = 'url(art/screens/select_bg.webp)';
  el.style.backgroundRepeat = 'no-repeat';
  // 元素寬度（舞台座標）÷ 原圖區域寬度 = 縮放；尺寸以 --px（舞台 1px）計算
  const w = parseFloat(el.dataset.w || '') || sw, k = w / sw;
  el.style.backgroundSize = `calc(${1870 * k} * var(--px)) calc(${841 * k} * var(--px))`;
  void sh;
  el.style.backgroundPosition = `calc(${-sx * k} * var(--px)) calc(${-sy * k} * var(--px))`;
}

type Rect = [number, number, number, number];
export interface SelectCtx {
  st: HTMLElement; W: number; H: number;
  lineup: string[]; focus: string;
  onConfirm: (lineup: string[]) => void;
  toast: (m: string) => void;
  sfx: { tick: (hi?: boolean) => void; chime: (f: number[], step?: number, peak?: number) => void };
  reduceFx: boolean;
  /** V4.0 角色成長：讀取各角色獨立的成長存檔 */
  progOf: (id: string) => CharProg | undefined;
  /** 確認能力培養（已通過 applyAlloc 驗證），由呼叫端寫入存檔並同步 */
  onTrain: (id: string, p: CharProg) => void;
  /** 進入選角後直接開啟某角色的能力培養視窗（LEVEL UP 演出的「前往培養」） */
  openTrain?: string;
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
  const place = (e: HTMLElement, r: Rect) => { e.dataset.w = String(r[2]); e.style.left = pct(r[0], W); e.style.top = pct(r[1], H); e.style.width = pct(r[2], W); e.style.height = pct(r[3], H); };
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
  const inLine = new Map<string, HTMLElement>(), lvTags = new Map<string, HTMLElement>();
  CHARACTERS.forEach((c, ci) => {
    const [x, y] = CARD[c.id]; const r: Rect = [x, y, 118, CARD_H[Math.floor(ci / 4)]];
    const tag = mk('sel-tag'); place(tag, [x + 84, y + 4, 30, 20]); inLine.set(c.id, tag);
    const lv = mk('sel-lvtag'); place(lv, [x + 3, y + 3, 60, 22]); lvTags.set(c.id, lv);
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

  // ---------- 右側資料面板（V4.0：依成長系統版面重排；原圖右側面板由程式面板覆蓋，原圖示以同一張背景圖切片重用） ----------
  const pName = mk('sel-name'); place(pName, [1368, 54, 290, 58]);
  const pType = mk('sel-type'); place(pType, [1560, 64, 100, 26]);
  const cover = mk('sel-cover'); place(cover, [1349, 112, 372, 570]);
  // 等級列：等級徽章、Lv.x/99、經驗值、經驗條
  const pBadge = mk('sel-lvbadge'); place(pBadge, [1366, 116, 52, 52]);
  const pLv = mk('sel-lv'); place(pLv, [1422, 116, 150, 44]);
  const pExpT = mk('sel-expt'); place(pExpT, [1560, 120, 150, 40]);
  const pExpBar = mk('sel-expbar'); place(pExpBar, [1374, 168, 334, 12]);
  const pExpFill = mk('', pExpBar);
  // 能力值：標題、總計、五項能力（上限 30）
  const pStatHead = mk('sel-stathead'); place(pStatHead, [1368, 188, 342, 28]);
  const statBox = mk('sel-statbox'); place(statBox, [1364, 218, 350, 140]);
  const bars: HTMLElement[] = [], nums: HTMLElement[] = [], allocBars: HTMLElement[] = [];
  STAT_KEYS.forEach(([, col], i) => {
    const y = 224 + i * 26.5;
    const lb = mk('sel-statlb'); place(lb, [1370, y, 142, 24]); bgSprite(lb, 1374, 230 + i * 27.2, 142, 24);
    const tr = mk('sel-bar'); place(tr, [1514, y + 5, 126, 14]);
    const f = mk('sel-fill', tr); f.style.setProperty('--bc', col); bars.push(f);
    const fa = mk('sel-fill alloc', tr); fa.style.setProperty('--bc', col); allocBars.push(fa);
    const n = mk('sel-num'); place(n, [1642, y - 1, 70, 26]); nums.push(n);
  });
  // 按鈕：能力培養（有未分配點數時顯示驚嘆號）、角色詳情
  const pTrain = document.createElement('button'); pTrain.className = 'sel-train'; st.appendChild(pTrain); place(pTrain, [1368, 366, 168, 42]);
  pTrain.addEventListener('pointerup', (e) => { e.preventDefault(); e.stopPropagation(); openTraining(focus); });
  const pDetail = document.createElement('button'); pDetail.className = 'sel-detail'; pDetail.innerHTML = '<i></i>角色詳情'; st.appendChild(pDetail); place(pDetail, [1544, 366, 166, 42]);
  pDetail.addEventListener('pointerup', (e) => { e.preventDefault(); e.stopPropagation(); openDetail(focus); });
  // 專屬球技：原圖標題與球技圖示切片
  const skHead = mk('sel-skhead'); place(skHead, [1366, 414, 140, 28]); bgSprite(skHead, 1373, 378, 140, 28);
  const skOrb = mk('sel-skorb'); place(skOrb, [1370, 444, 58, 58]); bgSprite(skOrb, 1375, 415, 75, 75);
  const pSkill = mk('sel-skill'); place(pSkill, [1436, 440, 272, 30]);
  const pSkillD = mk('sel-skilld'); place(pSkillD, [1436, 470, 276, 30]);
  const pPrev = mk('sel-prev'); place(pPrev, [1373, 506, 333, 160]);
  const prevFig = mk('sel-prevfig', pPrev); const prevArc = mk('sel-prevarc', pPrev);
  const pTalent = mk('sel-talent'); place(pTalent, [1380, 612, 320, 50]);
  let panelTimer = 0;
  function updatePanel(id: string) {
    const c = byId(id), sk = SKILLS.find(s => s.id === c.skill) || SKILLS.find(s => s.id.startsWith(c.skill))!;
    st.style.setProperty('--cc', c.color);
    pName.innerHTML = `<i class="gem"></i><b>${c.name}</b>`;
    pName.classList.remove('arcade'); void pName.offsetWidth; pName.classList.add('arcade');
    pType.textContent = c.type;
    // 等級／經驗／未分配點數／天賦（每名角色獨立）
    const pg = ctx.progOf(id) || newCharProg();
    const maxed = pg.level >= PROG.charMaxLevel, need = charNeed(pg.level);
    pBadge.style.backgroundImage = `url(${rankArt(charTier(pg.level))})`;
    pLv.innerHTML = `Lv.<b>${pg.level}</b><small>/${PROG.charMaxLevel}</small>`;
    pExpT.innerHTML = `<small>經驗值</small>${maxed ? 'MAX' : `${pg.exp.toLocaleString()} / ${need.toLocaleString()}`}`;
    pExpFill.style.width = (maxed ? 100 : pg.exp / need * 100) + '%';
    const base = baseOf(id), eff = effStats(id, pg);
    pStatHead.innerHTML = `<b>能力值</b><small>（上限 ${PROG.statCap}）</small><span>總計 <em>${eff.reduce((a, v) => a + v, 0)}</em> / ${PROG.budget}</span>`;
    pTrain.innerHTML = `<i></i>能力培養${pg.unspent ? '<em>!</em>' : ''}`;
    pTrain.classList.toggle('has', pg.unspent > 0);
    const tl = TALENTS[id];
    pTalent.innerHTML = tl ? `<b>天賦</b><span>${tl.name}</span><small>${tl.desc}</small>` : '';
    // 能力條依序填充：內定能力（深色）＋自由配點（亮色），上限 30
    clearTimeout(panelTimer);
    bars.forEach((b, i) => { b.style.transition = allocBars[i].style.transition = 'none'; b.style.width = allocBars[i].style.width = '0%'; nums[i].innerHTML = `${eff[i]}<small>/${PROG.statCap}</small>`; });
    void pName.offsetWidth;
    bars.forEach((b, i) => {
      const tr = `width 260ms cubic-bezier(.2,.9,.3,1) ${ctx.reduceFx ? 0 : i * 55}ms`;
      b.style.transition = allocBars[i].style.transition = tr;
      b.style.width = base[i] / PROG.statCap * 100 + '%';
      allocBars[i].style.width = (eff[i] - base[i]) / PROG.statCap * 100 + '%';
    });
    const skName = c.skill === 'cyclone' ? '旋風月刃' : sk.name;
    pSkill.textContent = skName; pSkillD.textContent = sk.desc;
    // 球技預覽：碧海晴灣球場 + 該人物收桿格 + 專屬色彩彈道
    prevFig.style.backgroundImage = `url(art/char/${c.id}/swing.webp)`;
    prevArc.style.setProperty('--sc', sk.color);
    pPrev.classList.remove('go'); void pPrev.offsetWidth; pPrev.classList.add('go');
    updateCardLv();
  }
  /** 左側頭像卡片：各角色等級標籤 */
  function updateCardLv() { for (const [id, t] of lvTags) t.innerHTML = `Lv.<b>${(ctx.progOf(id) || newCharProg()).level}</b>`; }

  // ---------- 角色詳情 ----------
  function openDetail(id: string) {
    closeTraining();
    const c = byId(id), pg = ctx.progOf(id) || newCharProg(), tl = TALENTS[id];
    const sk = SKILLS.find(s => s.id === c.skill) || SKILLS.find(s => s.id.startsWith(c.skill))!;
    const ov = mk('sel-trainov sel-detailov'); trainEl = ov; ov.style.setProperty('--cc', c.color);
    ov.innerHTML = `<div class="sd-box"><div class="sd-head"><img src="${c.avatar}" alt=""><div><b>${c.name}</b><small>${c.type}・${c.role}</small></div><img class="sd-badge" src="${rankArt(charTier(pg.level))}" alt=""><span>Lv.<b>${pg.level}</b>/${PROG.charMaxLevel}</span></div>
      <div class="sd-intro">${c.intro.split('|').join('')}</div>
      <div class="sd-grid"><div><h4>★ 專屬球技</h4><b>${c.skill === 'cyclone' ? '旋風月刃' : sk.name}</b><p>${sk.desc}</p></div>
        <div><h4>★ 專屬天賦</h4><b>${tl?.name ?? ''}</b><p>${tl?.desc ?? ''}</p></div></div>
      <div class="sd-rec"><span>完成球洞<b>${pg.holes}</b></span><span>參賽場數<b>${pg.matches}</b></span><span>未分配點數<b>${pg.unspent}</b></span></div>
      <div class="tr-btns"><button data-a="train">能力培養</button><button data-a="close" class="ok">關閉</button></div></div>`;
    ov.addEventListener('pointerup', (e) => {
      e.stopPropagation();
      const a = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
      if (e.target === ov || a?.dataset.a === 'close') closeTraining();
      else if (a?.dataset.a === 'train') openTraining(id);
    });
  }

  // ---------- V4.0 角色能力培養（全畫面） ----------
  // 可增加或收回自由點數（不可低於內定能力）；「重置配點」把自由點數全部收回；「自動分配」依角色特色分配剩餘點數
  // 所有變更在按「確認配點」前都只是預覽，返回或切換角色會詢問是否放棄
  let trainEl: HTMLElement | null = null;
  function openTraining(id: string) {
    closeTraining();
    const ov = mk('sel-trainov tr-full'); trainEl = ov;
    const bgImg = document.createElement('img'); bgImg.className = 'tr-bg'; bgImg.src = 'art/screens/train_bg.webp'; bgImg.alt = ''; ov.appendChild(bgImg);
    const title = mk('tr-title', ov, '<span>角色能力培養</span>');
    const list = mk('tr-list', ov);
    const up = document.createElement('button'); up.className = 'tr-arrow up'; list.appendChild(up);
    const scroller = mk('tr-scroll', list);
    const down = document.createElement('button'); down.className = 'tr-arrow down'; list.appendChild(down);
    const fig = document.createElement('img'); fig.className = 'tr-fig'; fig.alt = ''; ov.appendChild(fig);
    const plate = mk('tr-plate', ov);
    const main = mk('tr-main', ov);
    const btns = mk('tr-foot', ov, `<button data-a="back" class="b1"><i class="ic back"></i>返回</button><button data-a="reset" class="b1"><i class="ic reset"></i>重置配點</button><button data-a="auto" class="b1"><i class="ic auto"></i>自動分配</button><button data-a="ok" class="b2"><i class="ic ok"></i>確認配點</button>`);
    void title;
    let cid = id, cur = ctx.progOf(id) || newCharProg(), draft = [...cur.alloc] as Stat5;
    const dirty = () => draft.some((v, i) => v !== cur.alloc[i]);
    const renderList = () => {
      scroller.innerHTML = CHARACTERS.map(c => `<button class="tr-av${c.id === cid ? ' on' : ''}" data-c="${c.id}" style="--cc:${c.color}"><img src="${c.avatar}" alt="${c.name}"><span>Lv.${(ctx.progOf(c.id) || newCharProg()).level}</span></button>`).join('');
      scroller.querySelector<HTMLElement>('.tr-av.on')?.scrollIntoView({ block: 'center' });
    };
    const render = () => {
      const c = byId(cid), base = baseOf(cid), tl = TALENTS[cid];
      ov.style.setProperty('--cc', c.color);
      const used = draft.reduce((a, v) => a + v, 0), left = cur.level - 1 - used;
      const eff = base.map((b, i) => b + draft[i]);
      const total = eff.reduce((a, v) => a + v, 0);
      const maxed = cur.level >= PROG.charMaxLevel, need = charNeed(cur.level);
      fig.src = c.portrait;
      plate.innerHTML = `<img src="${rankArt(charTier(cur.level))}" alt=""><b>${c.name}</b><small>${c.role}</small>`;
      main.innerHTML = `<div class="tr-top"><img class="tr-badge" src="${rankArt(charTier(cur.level))}" alt="">
          <div class="tr-lvbox"><div class="tr-lv">Lv.<b>${cur.level}</b><small>/${PROG.charMaxLevel}</small><span>經驗值　${maxed ? 'MAX' : `${cur.exp.toLocaleString()} / ${need.toLocaleString()}`}</span></div>
          <div class="tr-exp"><i style="width:${maxed ? 100 : cur.exp / need * 100}%"></i></div></div>
          <div class="tr-left"><small>剩餘能力點數</small><b>${left}</b><em>PT</em></div></div>
        <div class="tr-stats"><div class="tr-shead"><b>能力值分配</b><small>（單項上限 ${PROG.statCap}）</small><span>目前總和 <em>${total}</em> / ${PROG.budget}</span></div>
        ${eff.map((v, i) => `<div class="tr-row" style="--bc:${STAT_KEYS[i][1]}"><i class="tr-ic" data-i="${i}"></i><span class="tr-lb">${STAT_ZH[i]}<small>${STAT_EN[i]}</small></span>
          <span class="tr-bd">基礎 <b>${base[i]}</b>　+加成 <b>${draft[i]}</b>${draft[i] !== cur.alloc[i] ? `<em>${draft[i] > cur.alloc[i] ? '+' : ''}${draft[i] - cur.alloc[i]}</em>` : ''}</span>
          <div class="tr-bar"><i class="b" style="width:${base[i] / PROG.statCap * 100}%"></i><i class="a" style="width:${Math.min(draft[i], cur.alloc[i]) / PROG.statCap * 100}%"></i><i class="n" style="width:${Math.max(0, draft[i] - cur.alloc[i]) / PROG.statCap * 100}%"></i></div>
          <span class="tr-v">${v}<small>/${PROG.statCap}</small></span>
          <button class="mi" data-d="-1" data-i="${i}" ${draft[i] > 0 ? '' : 'disabled'}>－</button><button class="pl" data-d="1" data-i="${i}" ${left > 0 && v < PROG.statCap ? '' : 'disabled'}>＋</button></div>`).join('')}</div>
        <div class="tr-bottom"><div class="tr-tal"><h4>★ 專屬天賦</h4><div><i class="tr-talic"></i><b>${tl?.name ?? ''}</b><p>${tl?.desc ?? ''}</p></div></div>
          <div class="tr-help"><h4>！配點說明</h4><p>◆ 每提升 1 個等級獲得 1 點能力點數。</p><p>◆ 所有能力單項上限為 ${PROG.statCap} 點，內定能力不可降低。</p><p>◆ 角色滿級（Lv.${PROG.charMaxLevel}）總能力為 ${PROG.budget} 點（${PROG.baseTotal} 基礎 + ${PROG.charMaxLevel - 1} 自由）。</p></div></div>`;
      main.querySelectorAll<HTMLElement>('.tr-ic').forEach(e => { const i = +e.dataset.i!; e.dataset.w = '40'; bgSprite(e, 1378, 231 + i * 27.2, 22, 22); });
      btns.querySelector<HTMLButtonElement>('[data-a="ok"]')!.disabled = !dirty();
      btns.querySelector<HTMLButtonElement>('[data-a="reset"]')!.disabled = !draft.some(v => v > 0);
      btns.querySelector<HTMLButtonElement>('[data-a="auto"]')!.disabled = left <= 0 || eff.every(v => v >= PROG.statCap);
    };
    const doSwitch = (nid: string) => { cid = nid; cur = ctx.progOf(nid) || newCharProg(); draft = [...cur.alloc] as Stat5; renderList(); render(); ctx.sfx.tick(true); };
    const switchTo = (nid: string) => { if (nid !== cid) guard(() => doSwitch(nid)); };
    /** 有未確認的配點時，先在遊戲內詢問是否放棄（不使用瀏覽器原生對話框） */
    const guard = (go: () => void) => {
      if (!dirty()) { go(); return; }
      const ask = mk('tr-ask', ov, `<div><p>尚未確認的配點將會放棄，確定嗎？</p><div class="tr-btns"><button data-q="no">繼續配點</button><button data-q="yes" class="ok">放棄變更</button></div></div>`);
      ask.addEventListener('pointerup', (e) => { e.stopPropagation(); const q = (e.target as HTMLElement).closest('[data-q]') as HTMLElement | null; if (!q && e.target !== ask) return; ask.remove(); if (q?.dataset.q === 'yes') go(); });
    };
    renderList(); render();
    const step = (d: number) => { const i = CHARACTERS.findIndex(c => c.id === cid); switchTo(CHARACTERS[(i + d + 12) % 12].id); };
    ov.addEventListener('pointerup', (e) => {
      e.stopPropagation();
      const t = e.target as HTMLElement;
      if (t.closest('.tr-arrow')) { step(t.closest('.up') ? -1 : 1); return; }
      const av = t.closest('[data-c]') as HTMLElement | null; if (av) { switchTo(av.dataset.c!); return; }
      const b = t.closest('button') as HTMLButtonElement | null; if (!b || b.disabled) return;
      if (b.dataset.i != null) {
        const i = +b.dataset.i, d = +b.dataset.d!;
        draft[i] = Math.max(0, draft[i] + d); ctx.sfx.tick(d > 0); render(); return;
      }
      const a = b.dataset.a;
      if (a === 'back') { guard(() => { closeTraining(); updatePanel(focus); }); return; }
      if (a === 'reset') { draft = [0, 0, 0, 0, 0]; ctx.sfx.tick(); render(); return; }
      if (a === 'auto') { const left = cur.level - 1 - draft.reduce((x, v) => x + v, 0); draft = autoFill(cid, draft, left); ctx.sfx.chime([880, 1320], 0.04, 0.1); render(); return; }
      if (a === 'ok') {
        const n = setAlloc(cid, cur, draft);
        if (!n) { ctx.toast('配點不合法，請重新分配'); draft = [...cur.alloc] as Stat5; render(); return; }
        ctx.onTrain(cid, n); cur = n; draft = [...n.alloc] as Stat5;
        ctx.sfx.chime([880, 1320, 1760], 0.05, 0.15);
        renderList(); render();
        if (cid === focus) updatePanel(focus); else updateCardLv();
      }
    });
  }
  function closeTraining() { trainEl?.remove(); trainEl = null; }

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
    if (trainEl) { if (e.key === 'Escape') closeTraining(); return; }
    // 正在輸入名稱時，方向鍵與 Enter 交給輸入框（Enter 收起鍵盤，不直接確定選擇）
    if ((e.target as HTMLElement)?.closest?.('input, textarea')) { if (e.key === 'Enter') (e.target as HTMLElement).blur(); return; }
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
  if (ctx.openTrain) { const t = ctx.openTrain; if (t !== focus) { focus = t; moveCursor(t); updatePanel(t); } setTimeout(() => openTraining(t), ctx.reduceFx ? 0 : 400); }
  const settle = () => layout(1, null);
  lineup.forEach(id => { const im = imgCache[id]; if (im && !im.complete) im.addEventListener('load', settle, { once: true }); });

  return {
    choose: (id: string) => choose(id, 'card'), rotate, confirm, setFilter, openTraining, closeTraining,
    get lineup() { return lineup.slice(); }, get focus() { return focus; }, get filter() { return filter; },
  };
}
