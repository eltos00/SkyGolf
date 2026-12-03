// 比賽 HUD：依實戰參考美術版面配置；圖示按鈕直接取自參考美術裁切
import { ARROW_GLYPH, Arrow } from '../data/gameData';

type Anchor = 'tl' | 'tr' | 'bl' | 'br' | 'tc' | 'bc';
const DW = 1672, DH = 941;
export function place(el: HTMLElement, a: Anchor, x: number, y: number, w?: number, h?: number) {
  const s = el.style; s.position = 'absolute';
  const u = (n: number) => `calc(var(--u) * ${n})`;
  if (w !== undefined) s.width = u(w);
  if (h !== undefined) s.height = u(h);
  if (a === 'tl' || a === 'bl') s.left = u(x);
  if (a === 'tr' || a === 'br') s.right = u(DW - x - (w || 0));
  if (a === 'tc' || a === 'bc') s.left = `calc(50% + var(--u) * ${x - DW / 2})`;
  if (a === 'tl' || a === 'tr' || a === 'tc') s.top = u(y);
  if (a === 'bl' || a === 'br' || a === 'bc') s.bottom = u(DH - y - (h || 0));
}
function div(cls: string, parent: HTMLElement, html = '') { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; parent.appendChild(d); return d; }
function imgBtn(src: string, parent: HTMLElement, cls = 'imgbtn') { const d = div(cls, parent); d.style.backgroundImage = `url(${src})`; return d; }

const SCORE_ART: Record<string, string> = { 'HOLE IN ONE': 'holeinone', ALBATROSS: 'albatross', EAGLE: 'eagle', BIRDIE: 'birdie', PAR: 'par', BOGEY: 'bogey' };
const CLUB_ICON_ORDER = ['1W', '3W', '5W', '3I', '4I', '5I', '6I', '7I', '8I', '9I', 'PW', 'SW', 'LW', 'PT'];
export class Hud {
  root: HTMLElement;
  course: HTMLElement; wind: HTMLElement; windArrow: HTMLElement; windVal: HTMLElement;
  dist: HTMLElement; minimap: HTMLElement; mmBall: HTMLElement; mmAim: HTMLElement; mmLand: HTMLElement; mmImg: HTMLElement;
  board: HTMLElement;
  shot: HTMLElement; view: HTMLElement; skip: HTMLElement; skillBtn: HTMLElement; itemBtn: HTMLElement; itemBadge: HTMLElement;
  club: HTMLElement; clubLabel: HTMLElement; clubIcon!: HTMLElement; arrowL: HTMLElement; arrowR: HTMLElement;
  icons: Record<string, HTMLElement> = {};
  barWrap: HTMLElement;
  bar: HTMLElement; barFill: HTMLElement; cursor: HTMLElement; lockMark: HTMLElement; zoneP: HTMLElement; zoneG: HTMLElement; zoneGood: HTMLElement;
  guide: HTMLElement; barInfo: HTMLElement; steps: HTMLElement[] = [];
  energy: HTMLElement; energySegs: HTMLElement[] = [];
  cmdBox: HTMLElement; dpad: HTMLElement;
  center: HTMLElement; marker: HTMLElement; markerTxt: HTMLElement; pin: HTMLElement;
  lie: HTMLElement; toastEl: HTMLElement; easyBtn: HTMLElement; logo: HTMLElement;

  constructor(parent: HTMLElement) {
    const r = this.root = div('hud', parent);
    // logo
    const logo = this.logo = imgBtn('art/ui/logo_small.webp', r, 'imgdeco logo'); place(logo, 'tl', 18, 2, 255, 86);
    this.course = div('pill course', r); place(this.course, 'tl', 295, 20, 434, 50);
    this.wind = div('pill wind', r); place(this.wind, 'tc', 780, 22, 372, 50);
    this.wind.innerHTML = `<span class="sock"></span><span>風速</span><b class="wv">0.0</b><span class="unit">m/s</span><span class="warr">➜</span>`;
    this.windArrow = this.wind.querySelector('.warr')!; this.windVal = this.wind.querySelector('.wv')!;
    // top-right icons
    const icoBox = div('icons', r); place(icoBox, 'tr', 1366, 12, 300, 66);
    ['camera', 'chat', 'emote', 'settings'].forEach(n => { const b = imgBtn(`art/ui/icon_${n}.webp`, icoBox, 'imgbtn round ico'); this.icons[n] = b; });
    this.board = div('board', r); place(this.board, 'tl', 20, 100, 300, 240);
    this.dist = div('panel dist', r); place(this.dist, 'tr', 1172, 100, 278);
    this.minimap = div('minimap', r); place(this.minimap, 'tr', 1470, 92, 162, 400);
    this.mmImg = div('mmimg', this.minimap);
    this.mmAim = div('mm-aim', this.minimap); this.mmLand = div('mm-land', this.minimap); this.mmBall = div('mm-ball', this.minimap);
    // left buttons
    this.energy = div('energy', r); place(this.energy, 'tl', 28, 432, 116, 14);
    for (let i = 0; i < 3; i++) this.energySegs.push(div('seg', this.energy, '<i></i>'));
    this.skillBtn = imgBtn('art/ui/btn_skill.webp', r, 'imgbtn round'); place(this.skillBtn, 'tl', 28, 447, 112, 112);
    this.itemBtn = imgBtn('art/ui/btn_item.webp', r, 'imgbtn round'); place(this.itemBtn, 'tl', 30, 564, 112, 112);
    this.itemBadge = div('badge', this.itemBtn, '3');
    this.club = imgBtn('art/ui/club_frame.webp', r, 'imgbtn round clubbadge');
    this.clubIcon = div('clubicon', this.club, ''); place(this.club, 'bl', 38, 716, 196, 196);
    this.clubLabel = div('clublabel', this.club, '1W');
    this.arrowL = imgBtn('art/ui/arrow_l.webp', r, 'imgbtn round arrowbtn'); place(this.arrowL, 'bl', 0, 852, 76, 76);
    this.arrowR = imgBtn('art/ui/arrow_r.webp', r, 'imgbtn round arrowbtn arrowR'); place(this.arrowR, 'bl', 228, 852, 76, 76);
    // power bar
    const barWrap = this.barWrap = div('barwrap', r); place(barWrap, 'bc', 305, 788, 925, 132);
    ['① 啟動', '② 力量鎖定', '③ 精準擊球'].forEach((t, i) => { const s = div('step', barWrap, t); s.style.left = ['13%', '40%', '68%'][i]; this.steps.push(s); });
    this.bar = div('bar', barWrap);
    this.barFill = div('barfill', this.bar);
    div('overzone', this.bar);
    this.zoneGood = div('zone good', this.bar); this.zoneG = div('zone great', this.bar); this.zoneP = div('zone perfect', this.bar);
    this.guide = div('guide', this.bar);
    this.lockMark = div('lockmark', this.bar);
    this.cursor = div('cursor', this.bar);
    [0, 20, 50, 75, 100].forEach(v => { const t = div('tick', barWrap, v + '%'); t.style.left = `calc(${v}% * 0.94 + 3%)`; });
    this.barInfo = div('barinfo', barWrap);
    // right buttons
    this.shot = imgBtn('art/ui/btn_shot.webp', r, 'imgbtn round shotbtn'); place(this.shot, 'br', 1394, 700, 212, 212);
    this.view = imgBtn('art/ui/btn_view.webp', r, 'imgbtn round'); place(this.view, 'br', 1290, 800, 100, 100);
    this.skip = imgBtn('art/ui/btn_skip.webp', r, 'imgbtn round'); place(this.skip, 'br', 1578, 818, 96, 96);
    this.lie = div('pill lie', r); place(this.lie, 'tl', 330, 100, 200, 40);
    this.easyBtn = div('easybtn', r, '<i></i><span>輕鬆模式</span>'); place(this.easyBtn, 'tl', 330, 148, 170, 44);
    this.cmdBox = div('cmdbox', r); place(this.cmdBox, 'tc', 586, 150, 500, 90);
    this.dpad = div('dpad', r); place(this.dpad, 'bl', 250, 470, 250, 250);
    (['U', 'L', 'R', 'D'] as Arrow[]).forEach(a => { const b = div('dk dk' + a, this.dpad, ARROW_GLYPH[a]); b.dataset.k = a; });
    this.center = div('centertext', r);
    this.marker = div('marker', r, '<b></b><i></i>'); this.markerTxt = this.marker.querySelector('b')!;
    this.pin = div('pinmark', r, '<span class="pf"></span><span class="pp"></span>');
    this.toastEl = div('toast', r);
    this.layoutControls();
    const onRs = () => this.layoutControls();
    addEventListener('resize', onRs); addEventListener('orientationchange', onRs);
    this.unbindLayout = () => { removeEventListener('resize', onRs); removeEventListener('orientationchange', onRs); };
  }
  unbindLayout: () => void = () => {};
  /**
   * 操作按鍵版面（實際像素計算）：
   * - 所有按鍵離螢幕邊緣至少 16px（並加上瀏海安全區），按鍵彼此至少間隔 10px。
   * - 設計尺寸以 --u 換算，但手機上會套用最小觸控尺寸，因此位置也依「實際大小」重新排列，避免放大後互相重疊或貼邊。
   * - 力量條夾在左右兩組按鍵之間，空間不足時自動縮短寬度。
   */
  layoutControls() {
    const W = innerWidth, H = innerHeight;
    const u = Math.min(W / DW, H / DH);
    const S = (w: number, min: number) => Math.max(w * u, min);
    const m = Math.max(16, 30 * u), gap = Math.max(10, 22 * u);
    const L = 'env(safe-area-inset-left)', Rt = 'env(safe-area-inset-right)', B = 'env(safe-area-inset-bottom)';
    const put = (el: HTMLElement, side: 'l' | 'r', x: number, bottom: number, w: number, h = w) => {
      const st = el.style; st.position = 'absolute'; st.top = ''; st.width = w + 'px'; st.height = h + 'px';
      st.bottom = `calc(${B} + ${bottom}px)`;
      if (side === 'l') { st.left = `calc(${L} + ${x}px)`; st.right = ''; } else { st.right = `calc(${Rt} + ${x}px)`; st.left = ''; }
    };
    // 左下：‹ 球桿 ›
    const club = S(168, 76), arr = S(84, 50);
    put(this.arrowL, 'l', m, m + (club - arr) / 2, arr);
    put(this.club, 'l', m + arr + gap, m, club);
    put(this.arrowR, 'l', m + arr + gap + club + gap, m + (club - arr) / 2, arr);
    const leftEdge = m + arr * 2 + club + gap * 2;
    // 左側直排：道具、球技、能量條
    const sb = S(104, 50);
    put(this.itemBtn, 'l', m, m + club + gap * 1.5, sb);
    put(this.skillBtn, 'l', m, m + club + gap * 2.5 + sb, sb);
    put(this.energy, 'l', m + (sb - S(104, 50)) / 2, m + club + gap * 3 + sb * 2, sb, Math.max(6, 12 * u));
    // 右下：視角、SHOT；跳過放在 SHOT 上方
    const shot = S(196, 88), view = S(92, 48), skip = S(88, 48);
    put(this.shot, 'r', m, m, shot);
    put(this.view, 'r', m + shot + gap, m + (shot - view) / 2, view);
    put(this.skip, 'r', m + (shot - skip) / 2, m + shot + gap * 1.5, skip);
    const rightEdge = m + shot + gap + view;
    // 力量條：置中，但不得碰到左右按鍵
    const want = 925 * u, lo = leftEdge + gap * 2, hi = W - rightEdge - gap * 2;
    let bw = Math.min(want, Math.max(160, hi - lo));
    let bl = (W - bw) / 2; bl = Math.max(lo, Math.min(bl, hi - bw));
    const bs = this.barWrap.style; bs.left = bl + 'px'; bs.width = bw + 'px'; bs.right = '';
    bs.bottom = `calc(${B} + ${Math.max(m - 6 * u, 10)}px)`; bs.top = '';
  }
  setCourse(name: string, hole: number, par: number, stroke: number) {
    this.course.innerHTML = `<b>${name}</b><span>HOLE ${hole} / 18</span><span>PAR ${par}</span><span class="stk">第 ${stroke} 桿</span>`;
  }
  setWind(speed: number, relAngle: number) {
    const v = speed.toFixed(1), t = `rotate(${Math.round(relAngle - 90)}deg)`;
    if (v + t === this.lastWind) return;
    this.lastWind = v + t; this.windVal.textContent = v; this.windArrow.style.transform = t;
  }
  setBoard(rows: { name: string; avatar: string; score: string; me?: boolean; cur?: boolean; cpu?: boolean }[]) {
    const multi = rows.length > 1;
    const html = rows.map((r, i) => `<div class="row ${r.me ? 'me' : ''} ${r.cpu ? 'cpu' : ''} ${multi ? (r.cur ? 'cur' : 'idle') : ''}"><span class="rk">${i + 1}</span><span class="av"><img src="${r.avatar}"></span><span class="nm">${r.name}</span><b>${r.score}</b>${multi && r.cur ? '<i class="turn-tag">出手</i>' : ''}</div>`).join('');
    if (html !== this.lastBoard) { this.lastBoard = html; this.board.innerHTML = html; }
  }
  private lastBoard = '';
  setDist(toHole: number, elev: number, rec: string, est: number, unitYd = true) {
    const k = unitYd ? 1.0936 : 1, u = unitYd ? 'yd' : 'm';
    this.dist.innerHTML = `<div class="r1"><span>距離球洞</span><b>${(toHole * k).toFixed(0)}<small>${u}</small></b></div>
      <div class="r"><span>⬆ 高低差</span><b>${elev >= 0 ? '+' : ''}${(elev * k).toFixed(1)}${u}</b></div>
      <div class="r"><span>⛳ 建議球桿</span><b>${rec}</b></div>
      <div class="r"><span>➶ 預估距離</span><b>${(est * k).toFixed(0)}${u}</b></div>`;
  }
  setZones(z: { perfect: number; great: number; good: number }, center: number) {
    const pct = (v: number) => `calc(${v}% * 0.94 + 3%)`;
    const set = (el: HTMLElement, half: number) => { el.style.left = pct(Math.max(-3, center - half)); el.style.width = `calc(${half * 2}% * 0.94)`; };
    set(this.zoneP, z.perfect); set(this.zoneG, z.great); set(this.zoneGood, z.good);
  }
  setCursor(v: number, visible = true) { this.cursor.style.left = `calc(${v}% * 0.94 + 3%)`; this.cursor.style.opacity = visible ? '1' : '0'; this.barFill.style.width = `calc(${Math.max(0, v)}% * 0.94 + 3%)`; }
  setLock(v: number | null) { this.lockMark.style.display = v === null ? 'none' : 'block'; if (v !== null) this.lockMark.style.left = `calc(${v}% * 0.94 + 3%)`; }
  setGuide(v: number | null) { this.guide.style.display = v === null ? 'none' : 'block'; if (v !== null) this.guide.style.left = `calc(${v}% * 0.94 + 3%)`; }
  setStep(i: number) { this.steps.forEach((s, k) => s.classList.toggle('on', k === i)); }
  setEnergy(e: number) { this.energySegs.forEach((s, i) => { (s.firstChild as HTMLElement).style.width = `${Math.max(0, Math.min(1, (e - i * 100) / 100)) * 100}%`; s.classList.toggle('full', e >= (i + 1) * 100); }); }
  setMinimap(url: string) { this.mmImg.style.backgroundImage = `url(${url})`; }
  setClub(id: string) {
    this.clubLabel.textContent = id;
    const i = Math.max(0, CLUB_ICON_ORDER.indexOf(id));
    this.clubIcon.style.backgroundPosition = `${i / 13 * 100}% 0`; // clubs.png：14 格橫排
  }
  setEasy(on: boolean) { this.easyBtn.classList.toggle('on', on); }
  clearCenter() { this.center.innerHTML = ''; this.toastEl.classList.remove('on'); }
  /** 進洞演出：放射光芒 + 緞帶字樣 + 桿數資訊，獨立圖層不與其他文字重疊 */
  showHoleOut(name: string, cls: string, strokes: number, diff: number, ms = 3200) {
    this.clearCenter();
    // 有正式成績字樣美術則使用圖片（第02批：ALBATROSS/EAGLE/BIRDIE/PAR/BOGEY），其餘沿用緞帶文字
    const art = SCORE_ART[name];
    const title = art ? `<img class="ho-art" src="art/ui/text/${art}.webp" alt="${name}">` : `<div class="ho-ribbon"><span>${name}</span></div>`;
    const d = div('holeout ' + cls + (art ? ' has-art' : ''), this.root, `<div class="ho-rays"></div>${title}
      <div class="ho-sub"><b>${strokes}</b><small>桿</small><i>${diff === 0 ? 'E' : (diff > 0 ? '+' : '') + diff}</i></div>`);
    setTimeout(() => d.classList.add('out'), ms - 400);
    setTimeout(() => d.remove(), ms);
  }
  showText(html: string, cls: string, ms = 1400) {
    const d = div('ctext ' + cls, this.center, html);
    setTimeout(() => d.remove(), ms);
  }
  toast(msg: string, ms = 2000) {
    this.toastEl.textContent = msg; this.toastEl.classList.add('on');
    clearTimeout((this.toastEl as any)._t); (this.toastEl as any)._t = setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }
  setPin(x: number | null, y = 0) {
    if (x === null) { this.pin.style.display = 'none'; return; }
    this.pin.style.display = 'block'; this.pin.style.left = x + 'px'; this.pin.style.top = y + 'px';
  }
  /** hue：落點與球洞距離換算的色相（近＝青綠、遠＝橘紅），每 6° 一階，只有變化時才寫入 */
  setMarker(x: number | null, y = 0, text = '', sub = '', hue = 40) {
    if (x === null) { this.marker.style.display = 'none'; return; }
    this.marker.style.display = 'block'; this.marker.style.left = x + 'px'; this.marker.style.top = y + 'px';
    const hq = Math.round(hue / 6) * 6;
    if (hq !== this.lastHue) { this.lastHue = hq; this.marker.style.setProperty('--h', String(hq)); }
    const html = text + (sub ? `<small>${sub}</small>` : '');
    if (html !== this.lastMarker) { this.lastMarker = html; this.markerTxt.innerHTML = html; }   // 內容不變不重寫 DOM，避免每幀重排
  }
  private lastMarker = ''; private lastWind = ''; private lastHue = -1;
}
