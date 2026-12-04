// 單洞比賽控制器：鏡頭、輸入、三段式擊球、球體重播、規則與結算
import { assets } from '../assets';
import { PerfManager, PerfPanel, isMobileDevice, type PerfState, type PowerMode } from './perf';
import {
  Engine, Scene, FreeCamera, Vector3, HemisphericLight, DirectionalLight, Color3, Color4, MeshBuilder, StandardMaterial,
  Mesh, TrailMesh, ParticleSystem, DynamicTexture, Matrix, Scalar, DefaultRenderingPipeline,
} from './bjs';
import { Hole, Mat, MAT_NAME, CourseData } from './course';
import { CourseView, QUALITY, SUN_DIR } from './scene';
import { simulate, SimResult, V3, R } from './physics';
import { ShotMeter, zonesFor, planShot, BAR, Grade, Zones, type TalentCtx, lieInfo, spinStrength, spinLabel, spinShotFor, clampSpin, SPIN_CENTER, type SpinPoint, type LieInfo } from './shot';
import { evalShotBonus, accumulate, curvedAround, luckyValue, newStats, normStats, compareSides, type BonusEvent, type MatchStats, type BonusCtx } from './bonus';
import { SPIN, GP, ONLINE_RULE, SPIN_SHOTS, MATCH_RULES, type SpinShotDef, type MatchKind } from '../data/balance';
import { practiceShotExp, applyMatchExp, EXP, type ShotRecord, type MatchExp } from '../data/progression';
import { abilityMul, effStats, autoAlloc, CPU_LEVEL as CPU_PROG_LEVEL, TALENTS, TALENT_RULE } from '../data/progression';
import { FxSprites } from './fx';
import { ChargeGlow } from './charge_fx';
import { acceptChargeEvent, type ChargeEvent, type ChargeEventType } from './charge';
import { loadChargeDef } from './charge_load';
import { SpriteActor, AtlasDef, SimpleBillboard } from './sprite';
import { CLUBS, CHARACTERS, charById, charWithStats, SKILLS, SkillDef, Arrow, ARROW_GLYPH, ClubDef, ITEMS, YD, type CharDef } from '../data/gameData';
import { Hud, ART6 } from '../ui/hud';
import { SaveData, writeSave } from '../save';
import * as A from '../audio';
import type { OnlineRoom, MatchEvent, Snapshot } from '../net/online';
import type { ShotInput } from './rules';

export interface HoleResult { strokes: number; par: number; name: string; perfects: number; longest: number; skillUsed: number; holeInOne: boolean; versus?: VersusResult; stats: MatchStats; charId: string;
  shotLog: ShotRecord[];    // 玩家每一桿實際出戰角色與正式技巧事件（本機經驗計算用；線上由伺服器計算）
  holed: boolean }
// ---------- 對戰電腦 ----------
export type CpuLevel = 'easy' | 'normal' | 'hard';
export interface VersusConfig { cpuId: string; level: CpuLevel }
export interface VersusResult {
  outcome: 'win' | 'lose' | 'draw'; level: CpuLevel | 'online'; cpuName: string; cpuAvatar: string; cpuStrokes: number; cpuResult: string; forfeit: boolean;
  cpuCharId: string; cpuStats: MatchStats; myName: string;
  decided: 'strokes' | 'gp' | 'draw' | 'forfeit';      // 勝負判定原因
}
/** 電腦程度：力量相對誤差、精準偏移（以精準區寬度為單位）、方向誤差（度）、思考時間 */
const CPU_LEVEL: Record<CpuLevel, { name: string; power: number; acc: 'perfect' | 'great' | 'good'; accK: number; head: number; think: number }> = {
  easy: { name: '簡單', power: 0.06, acc: 'good', accK: 0.75, head: 2.0, think: 1.1 },
  normal: { name: '普通', power: 0.035, acc: 'great', accK: 0.6, head: 1.1, think: 0.9 },
  hard: { name: '困難', power: 0.018, acc: 'perfect', accK: 0.9, head: 0.45, think: 0.7 },
};
export const CPU_LEVEL_NAME = (l: CpuLevel) => CPU_LEVEL[l].name;
interface Side {
  cpu: boolean; char: CharDef; name: string;
  remote?: boolean; uid?: string;                 // 線上對戰：對手（遠端玩家）與 Auth UID
  actor: SpriteActor; actorFront: SpriteActor; actorBack: SpriteActor | null;
  ballPos: V3; prevPos: V3; strokes: number; perfects: number; longest: number; skillUsed: number;
  done: boolean; result: string; holed: boolean;
  stats: MatchStats;                              // 本場技巧獎金 GP 與統計（線上以伺服器為準）
}
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

type State = 'aim' | 'bar' | 'swing' | 'flight' | 'wait' | 'done' | 'paused';
const PERF_STATE: Record<State, PerfState> = { aim: 'aimIdle', bar: 'bar', swing: 'swing', flight: 'flight', wait: 'stopped', done: 'result', paused: 'paused' };
export function normalizePower(q: string): PowerMode { return q === 'low' ? 'saver' : q === 'mid' ? 'balanced' : (['auto', 'saver', 'balanced', 'high'].includes(q) ? q as PowerMode : 'auto'); }
const PUTT_RANGES = [5, 10, 18, 30];

export class Round {
  engine: Engine; scene: Scene; cam: FreeCamera; view!: CourseView; hud: Hud;
  hole: Hole; course: CourseData; save: SaveData;
  actor!: SpriteActor; actorFront!: SpriteActor; actorBack: SpriteActor | null = null; caddie!: SimpleBillboard; fx!: FxSprites; ball!: Mesh; ballShadow!: Mesh; trail: TrailMesh | null = null;
  arc: Mesh | null = null; arcMat!: StandardMaterial;
  state: State = 'aim';
  ballPos: V3; prevPos: V3; heading = 0; clubIdx = 0; strokes = 0;
  wind = { dir: 0, speed: 0 };
  meter = new ShotMeter();
  zones!: Zones; lie: Mat = Mat.TEE;
  armed: SkillDef | null = null; cmd: Arrow[] = [];
  // ---------- 第八批：球技聚氣 ----------
  glow!: ChargeGlow;
  /** 線上對手的聚氣狀態（只由事件改變，不連續傳送） */
  private remoteCharge: { uid: string; skillId: string | null } | null = null;
  private chargeLastSeq = new Map<string, number>();
  /** 事件序號：以時間起算，重新整理頁面後仍然遞增 */
  private chargeSeq = Date.now();
  itemOn = { acc: false, feather: false };
  camYawOff = 0; camPitch = 0; camDist = 0; lookMode = false; camMode: 'normal' | 'low' | 'top' | 'free' = 'normal';
  freeF = new Vector3(); freeYaw = 0; freeDist = 70; freePitch = 0.75;
  easyPlan: { power: number; heading: number; skill: SkillDef | null } | null = null;
  skillChoice: SkillDef | null | undefined = undefined;
  camPos = new Vector3(); camTgt = new Vector3();
  camCfg = { back: 2.75, up: 1.42, side: 0.3, pitch: 11, putBack: 2.6, putUp: 1.25, putPitch: 14 };
  play: { res: SimResult; t: number; grade: Grade; skill: SkillDef | null; landed: boolean; evIdx: number; spinShot: SpinShotDef | null } | null = null;
  perfects = 0; longest = 0; skillUsed = 0;
  puttRange = 30;
  // ---------- V3.9 進階擊球 ----------
  spin: SpinPoint = { x: 0, y: 0 };               // 擊球點（本機玩家的選擇記憶於 save.spin）
  cmdFail = false;                                 // 方向指令輸入錯誤：取消本次特殊球資格，仍可普通擊球
  stats: MatchStats = newStats();                  // 目前出手者的本場技巧獎金與統計
  private shotBonus: { events: BonusEvent[]; gp: number; stats: MatchStats; early: number; startDist: number; isPutt: boolean; strokesAfter: number } | null = null;
  private lucky: { kind: 'putt' | 'chip'; cap: number; showR: number; val: number; on: boolean } | null = null;
  private spinSaveT = 0;
  /** 本機玩家自己的回合（非電腦、非線上對手） */
  get ownTurn() { return !this.isCpu && !this.isRemote; }
  shotLog: ShotRecord[] = [];                      // 玩家（本機、非電腦）每一桿的角色與技巧事件
  private lastPractice: { club: string; power: number; heading: number; t: number } | null = null;
  private keys = new Set<string>();
  private headHold = 0; private headHoldT = 0;
  private previewDirty = true; private previewT = 0; private landPt: Vector3 | null = null; private landDist = 0;
  private slopeDots: Mesh | null = null; private slopeGrid: Mesh | null = null; private dotState: Float32Array | null = null;
  private ptrs = new Map<number, { x: number; y: number; sx: number; sy: number }>(); private pinch0 = 0; private dragMoved = false;
  private disposers: (() => void)[] = [];
  perf!: PerfManager; private perfPanel: PerfPanel | null = null;
  private particleTex!: DynamicTexture;
  private onFinish: (r: HoleResult) => void; private onExit: () => void;
  private waitT = 0; private waitNext: (() => void) | null = null;
  private tutorial: boolean;

  constructor(canvas: HTMLCanvasElement, hudParent: HTMLElement, course: CourseData, holeIdx: number, atlas: AtlasDef, save: SaveData,
    onFinish: (r: HoleResult) => void, onExit: () => void) {
    this.course = course; this.save = save; this.onFinish = onFinish; this.onExit = onExit;
    this.tutorial = save.stats.shots < 3;
    const mobile = isMobileDevice();
    const power = normalizePower(save.settings.quality);
    // 手機不要求 high-performance GPU（避免雙顯示卡裝置強制啟用高功耗 GPU）；DPR 由 PerfManager 統一設定一次
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: false, antialias: !mobile, powerPreference: mobile ? 'default' : 'high-performance' }, false);
    const scene = this.scene = new Scene(this.engine);
    scene.clearColor = new Color4(0.62, 0.84, 0.98, 1);
    const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, -0.3), scene);
    hemi.intensity = 0.78; hemi.groundColor = new Color3(0.35, 0.45, 0.3); hemi.specular = new Color3(0.1, 0.1, 0.1);
    const sun = new DirectionalLight('sun', SUN_DIR.clone(), scene); sun.intensity = 0.95; sun.diffuse = new Color3(1, 0.96, 0.88);
    hemi.diffuse = new Color3(0.86, 0.93, 1.0);
    this.cam = new FreeCamera('cam', new Vector3(0, 5, -10), scene);
    this.cam.minZ = 0.05; this.cam.maxZ = 9000; this.cam.fov = 50 * Math.PI / 180; this.cam.inputs.clear();

    this.hole = new Hole(course.holes[holeIdx]);
    // 球場美術品質：省電與平衡同為 mid（不刪減景觀），高畫質為 high；自動依裝置
    const qk = power === 'high' || (power === 'auto' && !mobile) ? 'high' : 'mid';
    // 手機（非高畫質模式）載入球場圖集 1024 分級版本：顯示尺寸本來就遠小於 2048，GPU 記憶體約減為 1/4
    assets.tier = mobile && qk !== 'high' ? 'mobile' : 'full';
    this.view = new CourseView(scene, this.hole, QUALITY[qk]);
    this.hole.d.minimap = { img: this.view.minimap.url, w: this.view.minimap.w, h: this.view.minimap.h, ox: this.view.minimap.ox, oy: this.view.minimap.oy, scale: this.view.minimap.scale };
    if (QUALITY[qk].bloom) {
      const pp = new DefaultRenderingPipeline('pp', false, scene, [this.cam]);
      pp.imageProcessingEnabled = false; pp.fxaaEnabled = true;
      pp.bloomEnabled = true; pp.bloomThreshold = 0.93; pp.bloomWeight = 0.18; pp.bloomKernel = 48; pp.bloomScale = 0.5;
    }
    this.hud = new Hud(hudParent);
    const d = this.hole.d;
    this.ballPos = [d.tee[0], this.hole.height(d.tee[0], d.tee[1]) + R, d.tee[1]];
    this.prevPos = [...this.ballPos];
    // 風向（球場資料範圍內，確定性種子：日期）
    const seed = new Date().getDate() * 31 + holeIdx * 7;
    const rr = (n: number) => { const x = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
    this.wind = { dir: rr(1) * Math.PI * 2, speed: d.wind.min + rr(2) * (d.wind.max - d.wind.min) };

    this.buildActors(atlas);
    this.buildFx();
    this.heading = this.autoHeading();
    this.clubIdx = this.recommendClub();
    this.bindInput(canvas);
    this.hud.setEasy(this.easy);
    this.hud.setMinimap(this.view.minimap.url);
    this.refreshHud();
    this.resetCamera(true);
    this.enterAim();
    setTimeout(() => this.hud.root.classList.add('logo-fade'), 15000);

    // 統一由 PerfManager 排程：依狀態限制 FPS、頁面隱藏停止、DPR 上限、自適應解析度
    this.perf = new PerfManager(this.engine, scene, power, (dt, now) => this.update(dt, now));
    this.perf.info = () => ({
      physics: this.state === 'flight' ? '回放（擊球時已用固定步長一次算完）' : '休眠（球靜止，不執行任何物理）',
      animations: (this.actor.animName === 'swing' || this.actor.animName === 'putt' ? 1 : 0) + (this.state === 'flight' ? 1 : 0),
    });
    // 任何操作都喚醒：暫時提高瞄準階段 FPS，並立即渲染一幀（不增加輸入延遲）
    const poke = () => this.perf.poke();
    for (const t of [canvas, hudParent] as EventTarget[]) { t.addEventListener('pointerdown', poke, true); t.addEventListener('pointermove', poke, true); this.disposers.push(() => { t.removeEventListener('pointerdown', poke, true); t.removeEventListener('pointermove', poke, true); }); }
    window.addEventListener('keydown', poke); this.disposers.push(() => window.removeEventListener('keydown', poke));
    this.perf.start();
    if (save.settings.perfPanel || new URLSearchParams(location.search).has('perf')) this.togglePerfPanel(true);
    // 擊球點面板、方向鍵與 PERFECT 演出：進場後空檔預先解碼（其餘獎金特效按需載入）
    const pre = ['art/ui/spin/spin_panel.webp', 'art/ui/spin/spin_dot.webp', 'art/ui/spin/dir_buttons.webp', 'art/ui/spin/cmd_header.webp', 'art/fx/bonus/perfect_shot.webp'];
    const pt = setTimeout(() => pre.forEach(u => { const im = new Image(); im.decoding = 'async'; im.src = u; }), 1500);
    this.disposers.push(() => clearTimeout(pt));
  }

  get ch(): CharDef { return this.sides.length ? this.sides[this.turn].char : this.playerChar(); }
  /** 玩家角色的實際能力（內定＋自由配點）；能力變更後下一次取得即同步到預估距離與擊球參數 */
  playerChar(id = this.save.charId): CharDef { return charWithStats(charById(id), effStats(id, (this.save as any).chars?.[id])); }
  /** 天賦判定用狀態：連續優異擊球數、是否攻向果嶺 */
  private talCtx(club = this.club): TalentCtx {
    const reach = club.maxDist * abilityMul(this.ch.stats).power * TALENT_RULE.senaReach;
    return { streak: this.stats.streak, toGreen: club.type !== 'putter' && this.toCup() <= reach };
  }
  // 對戰電腦：sides[0] 為玩家、sides[1] 為電腦；目前出手者的資料放在 Round 既有欄位（ballPos、strokes、actor…）
  vs: VersusConfig | null = null; sides: Side[] = []; turn = 0;
  private otherBall: Mesh | null = null; private cpuT = 0; private cpuStage = 0; private forfeit = false;
  get isCpu() { return !!this.sides.length && this.sides[this.turn].cpu; }
  get isRemote() { return !!this.sides.length && !!this.sides[this.turn].remote; }
  /** 電腦或遠端玩家的回合：本機不能操作 */
  get locked() { return this.isCpu || this.isRemote; }
  // ---------- 線上對戰 ----------
  net: OnlineRoom | null = null;
  private netQueue: MatchEvent[] = []; private netApplied = new Set<string>(); private netPending: any = null;
  private netWaitFinish = false; private netNeedsResync = false;
  get club(): ClubDef {
    const c = CLUBS[this.clubIdx];
    if (c.type === 'putter') return { ...c, maxDist: this.puttRange };
    return c;
  }
  get onGreen() { return this.lie === Mat.GREEN; }

  // ---------- 建構 ----------
  private buildActors(atlas: AtlasDef) {
    const sc = this.scene;
    this.actor = this.actorFront = new SpriteActor(sc, atlas);
    this.actor.play(this.idleAnim());
    void this.loadBackActor();
    this.caddie = new SimpleBillboard(sc, 'art/caddie/coco.webp', 0.72, 320 / 400, 4);
    this.fx = new FxSprites(sc);
    this.glow = new ChargeGlow(sc);
    const ball = this.ball = MeshBuilder.CreateSphere('ball', { diameter: 1, segments: 16 }, sc);
    const bm = new StandardMaterial('ballMat', sc); bm.diffuseColor = new Color3(1, 1, 1); bm.emissiveColor = new Color3(0.35, 0.35, 0.38); bm.specularColor = new Color3(0.6, 0.6, 0.6);
    ball.material = bm; ball.isPickable = false;
    this.ballShadow = MeshBuilder.CreateDisc('bshadow', { radius: 1, tessellation: 16 }, sc);
    this.ballShadow.rotation.x = Math.PI / 2;
    const sm = new StandardMaterial('bsm', sc); sm.diffuseColor = Color3.Black(); sm.alpha = 0.35; sm.disableLighting = true; sm.zOffset = -3;
    this.ballShadow.material = sm; this.ballShadow.isPickable = false;
    this.arcMat = new StandardMaterial('arcMat', sc);
    this.arcMat.emissiveColor = new Color3(0.75, 0.95, 1); this.arcMat.disableLighting = true; this.arcMat.alpha = 0.75; this.arcMat.fogEnabled = false;
  }
  private buildFx() {
    const t = this.particleTex = new DynamicTexture('star', { width: 64, height: 64 }, this.scene, false);
    const c = t.getContext() as CanvasRenderingContext2D;
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,240,180,0.9)'); g.addColorStop(1, 'rgba(255,200,80,0)');
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
    c.fillStyle = 'rgba(255,255,255,0.9)'; c.fillRect(30, 2, 4, 60); c.fillRect(2, 30, 60, 4);
    t.update(); t.hasAlpha = true;
  }
  private burst(p: Vector3, color: string, n = 160, size = 0.5, power = 8) {
    const ps = new ParticleSystem('burst', n, this.scene);
    ps.particleTexture = this.particleTex; ps.emitter = p.clone();
    ps.minSize = size * 0.3; ps.maxSize = size; ps.minLifeTime = 0.4; ps.maxLifeTime = 1.1;
    ps.emitRate = n * 20; ps.manualEmitCount = n; ps.minEmitPower = power * 0.4; ps.maxEmitPower = power;
    ps.createSphereEmitter(0.2); ps.gravity = new Vector3(0, -6, 0);
    const c = Color3.FromHexString(color);
    ps.color1 = new Color4(c.r, c.g, c.b, 1); ps.color2 = new Color4(1, 1, 1, 1); ps.colorDead = new Color4(c.r, c.g, c.b, 0);
    ps.blendMode = ParticleSystem.BLENDMODE_ADD; ps.disposeOnStop = true; ps.targetStopDuration = 1.2;
    ps.start();
  }

  // ---------- 輔助 ----------
  private toCup() { const c = this.hole.cup; return Math.hypot(c.x - this.ballPos[0], c.z - this.ballPos[2]); }
  private autoHeading() {
    const b = this.ballPos, c = this.hole.cup, dist = this.toCup();
    if (this.lie === Mat.GREEN || this.lie === Mat.FRINGE || dist < 120) return Math.atan2(c.x - b[0], c.z - b[2]);
    // 沿中心線找目標點
    const p = this.hole.project(b[0], b[2]);
    const reach = Math.min(CLUBS[this.recommendClub()].maxDist * 0.95, dist);
    let best = 0, bd = 1e9;
    for (let s = p.s; s < this.hole.L; s += 2) {
      const q = this.hole.pointAt(s + 12, 0); const dd = Math.abs(Math.hypot(q[0] - b[0], q[1] - b[2]) - reach);
      if (dd < bd) { bd = dd; best = Math.atan2(q[0] - b[0], q[1] - b[2]); }
    }
    return best;
  }
  private recommendClub() {
    const dist = this.toCup();
    const lie = this.hole.material(this.ballPos[0], this.ballPos[2]);
    if (lie === Mat.GREEN) return CLUBS.length - 1;
    if (lie === Mat.FRINGE && dist < 12) return CLUBS.length - 1;
    const pm = abilityMul(this.ch.stats).power;
    let pick = 0;
    for (let i = 0; i < CLUBS.length - 1; i++) {
      if (lie !== Mat.TEE && CLUBS[i].id === '1W') continue;
      if (CLUBS[i].maxDist * pm >= dist * 1.0) pick = i;
    }
    if (pick === 0 && lie !== Mat.TEE) pick = 1;
    if (lie === Mat.BUNKER && dist < 90) pick = CLUBS.findIndex(c => c.id === 'SW');
    return pick;
  }
  private groundPt() { return new Vector3(this.ballPos[0], this.ballPos[1] - R, this.ballPos[2]); }
  private fwd(h = this.heading) { return new Vector3(Math.sin(h), 0, Math.cos(h)); }
  private right(h = this.heading) { return new Vector3(Math.cos(h), 0, -Math.sin(h)); }

  // ---------- 狀態 ----------
  private enterAim() {
    this.state = 'aim';
    this.lie = this.hole.material(this.ballPos[0], this.ballPos[2]);
    if (this.lie === Mat.GREEN) {
      const d = this.toCup();
      this.puttRange = PUTT_RANGES.find(r => r >= d * 1.3) || 30;
    }
    this.meter.phase = 0;
    this.hud.setLock(null); this.hud.setCursor(0, false); this.hud.setStep(-1);
    this.actor.play(this.idleAnim()); this.actor.setVisible(true);
    if (this.actor.charge?.anim.committed) this.actor.charge.anim.shotStage('IDLE');   // 收桿完成 → 待機
    this.cmd = []; this.cmdFail = false;
    // 擊球點（V4.0）：玩家選定後一直記憶（跨桿、跨洞、跨場，存於存檔），直到玩家自己改變；
    // 推桿不使用擊球點（本桿視為中央，但不覆蓋記憶）；電腦與對手回合使用中央
    this.spin = this.ownTurn && this.club.type !== 'putter' ? clampSpin(this.save.spin || { x: 0, y: 0 }) : { x: 0, y: 0 };
    this.hud.closeSpinPanel(); this.hud.setShotSpin(this.spin.x, this.spin.y, this.spinR);
    this.easyPlan = null; this.skillChoice = undefined;
    if (this.easy && this.ownTurn) this.computeEasy();
    this.updateZones();
    this.refreshHud();
    this.previewDirty = true;
    this.showSlope(this.lie === Mat.GREEN);
    this.setCpuControls();
    if (this.isRemote) { this.hud.cmdBox.innerHTML = `<div class="tip">等待 <b>${this.sides[this.turn].name}</b> 擊球…</div>`; }
    else if (this.netWaitFinish) { this.hud.cmdBox.innerHTML = `<div class="tip">雙方完成，結算中…</div>`; }
    else if (this.isCpu) { this.cpuStage = 0; this.cpuT = CPU_LEVEL[this.vs!.level].think; this.hud.cmdBox.innerHTML = `<div class="tip">電腦 <b>${this.sides[this.turn].name}</b> 思考中…</div>`; }
    else if (this.tutorial) this.hud.cmdBox.innerHTML = `<div class="tip">按 <b>SHOT</b>（或空白鍵）開始 → 再按一次鎖定力量 → 游標回到左側<b class="gold">金色精準區</b>時按第三次</div>`;
    else this.renderCmd();
  }
  /** 目前球位（地形、埋入、坡度、球桿適性）：可重現，與伺服器相同 */
  lieNow(): LieInfo { return lieInfo(this.hole, this.ballPos, this.heading, this.club); }
  get spinR() { return this.club.type === 'putter' ? 0 : spinStrength(this.spin); }
  private updateZones() {
    this.zones = zonesFor(this.club, this.ch, this.lieNow(), false, this.itemOn.acc, this.spinR, this.talCtx());
    this.hud.setZones(this.zones, BAR.center);
    this.hud.setGuide(this.easyPlan ? this.easyPlan.power : this.club.type === 'putter' ? Math.min(100, this.toCup() / this.puttRange * 100) : null);
  }

  shotPress(ts: number) {
    A.unlockAudio();
    if (this.locked) return;   // 電腦／對手回合不接受擊球輸入
    if (this.state === 'flight') { return; }
    if (this.state === 'aim') {
      if (this.camMode === 'free' || this.camMode === 'top') { this.camMode = 'normal'; this.hud.toast('返回擊球視角', 800); return; }
      this.state = 'bar';
      this.meter.speed = abilityMul(this.ch.stats).bar * (this.ch.id === 'soma' && this.club.type === 'putter' ? 1 - TALENTS.soma.value : 1);   // 控制能力／蒼真推桿天賦
      this.meter.start(ts); this.hud.setStep(0); A.sfxTick();
      this.lookMode = false; this.camYawOff = 0;
      this.hud.closeSpinPanel();
      if (this.easy && this.easyPlan?.skill) { this.armed = this.easyPlan.skill; this.cmd = [...this.armed.cmd]; }
      // 輕鬆模式：擊球點達到旋轉球條件時自動輸入方向指令
      else if (this.easy && !this.armed) { const d = spinShotFor(this.spin); if (d && this.club.type !== 'putter') this.cmd = [...d.cmd]; }
      this.renderCmd();
      this.haptic(10);
      return;
    }
    if (this.state !== 'bar') return;
    if (this.meter.phase === 1) {
      this.meter.lock(ts); this.hud.setLock(this.meter.power); this.hud.setStep(1); A.sfxTick(true); this.haptic(10);
      this.previewDirty = true;
      const over = this.meter.power > BAR.overStart;
      if (over) { this.zones = zonesFor(this.club, this.ch, this.lieNow(), true, this.itemOn.acc, this.spinR, this.talCtx()); this.hud.setZones(this.zones, BAR.center); }
      this.renderCmd();
      return;
    }
    if (this.meter.phase === 2) {
      if (this.meter.rising(ts)) return; // 游標仍在前往 100% 途中，忽略誤觸
      this.meter.impact(ts); this.doImpact();
    }
  }

  private doImpact() {
    this.hud.setStep(2); this.hud.dpad.classList.remove('on');
    if (this.net) { this.netShoot(); return; }
    const off = this.meter.accPos - BAR.center;
    let skill: SkillDef | null = null;
    const sk = this.armed;
    if (sk && this.club.type !== 'putter' && !this.cmdFail) {
      const ok = this.cmd.length === sk.cmd.length && this.cmd.every((c, i) => c === sk.cmd[i]);
      if (ok && this.meter.power >= 80 && this.save.energy >= sk.cost) skill = sk;
    }
    // 輕鬆模式：GREAT 以上也能發動球技
    const easyOff = this.easy && skill && Math.abs(off) <= this.zones.great ? Math.sign(off) * Math.min(Math.abs(off), this.zones.perfect) : off;
    const li = this.lieNow();
    const plan = planShot({
      pos: this.ballPos, heading: this.heading, club: this.club, ch: this.ch, lie: this.lie,
      power: this.meter.power, accOffset: skill ? easyOff : off, zones: this.zones, skill, windFeather: this.itemOn.feather,
      li, spin: this.spin, spinCmd: sk || this.cmdFail ? undefined : this.cmd, easy: this.easy, tal: this.talCtx(),
    });
    const usedSkill = plan.skill;
    const wind: [number, number] = [Math.sin(this.wind.dir) * this.wind.speed, Math.cos(this.wind.dir) * this.wind.speed];
    const res = simulate({ pos: [...this.ballPos], vel: plan.vel, spin: plan.spin, wind, fx: plan.fx, terrain: this.hole });
    // 技巧獎金：與伺服器相同的規則（本機／對戰電腦）；起始距離取擊球前球位
    const isPutt = this.club.type === 'putter';
    const penalty = res.end === 'water' || res.end === 'ob' ? 1 : 0;
    const curve = !!plan.spinShot && (plan.spinShot.kind === 'curve' || plan.spinShot.kind === 'compound') || usedSkill?.id === 'cycloneL' || usedSkill?.id === 'cycloneR';
    const ctx: BonusCtx = {
      shotNo: this.strokes + 1, par: this.hole.d.par, isPutt, startLie: li.mat, finalLie: res.end === 'rest' ? this.hole.material(res.final[0], res.final[2]) : null,
      startDist: this.toCup(), moved: Math.hypot(res.final[0] - this.ballPos[0], res.final[2] - this.ballPos[2]), grade: plan.grade, streakBefore: this.stats.streak,
      spinShot: plan.spinShot, skill: usedSkill?.id || null, end: res.end, events: res.events,
      finalCupDist: Math.hypot(res.final[0] - this.hole.cup.x, res.final[2] - this.hole.cup.z), strokesAfter: this.strokes + 1 + penalty,
      curveAround: curvedAround(this.hole, this.ballPos, res, curve, GP.curveAroundSide), holeGpBefore: this.stats.gp,
    };
    const b = evalShotBonus(ctx);
    this.shotBonus = { events: b.events, gp: b.gp, stats: accumulate(this.stats, ctx, b), early: 0, startDist: ctx.startDist, isPutt, strokesAfter: ctx.strokesAfter };
    this.state = 'swing';
    this.prevPos = [...this.ballPos];
    // 揮桿動畫 → 接觸事件才發球
    const anim = this.club.type === 'putter' ? 'putt' : 'swing';
    const onEv = (e: string) => { if (e === 'contact') this.launch(res, plan.grade, usedSkill, plan.spinShot); };
    // 已聚氣：從上桿頂點接續下桿；否則照常完整揮桿
    if (this.actor.commitCharge(anim, onEv)) this.onChargeCommit(); else this.actor.play(anim, onEv);
  }

  private launch(res: SimResult, grade: Grade, skill: SkillDef | null, spinShot: SpinShotDef | null = null) {
    this.strokes++;
    const cpu = this.locked;   // 電腦與遠端玩家的擊球不影響本機存檔
    if (!cpu) this.save.stats.shots++;
    if (this.tutorial && this.save.stats.shots >= 3) this.tutorial = false;
    const isPutt = this.club.type === 'putter';
    if (!cpu && !this.net) this.save.energy = Math.min(300, this.save.energy + (grade === 'PERFECT' ? 30 : 10));
    if (skill) { if (!cpu && !this.net) this.save.energy -= skill.cost; this.skillUsed++; }
    if (grade === 'PERFECT') { this.perfects++; if (!cpu) this.save.stats.perfect++; }
    this.itemOn = { acc: false, feather: false };
    this.armed = null; this.cmd = [];
    const gp = this.groundPt();
    A.sfxHit(isPutt ? 'putt' : grade === 'PERFECT' ? 'perfect' : this.club.type === 'wood' ? 'wood' : 'iron');
    const label: Record<Grade, string> = { PERFECT: 'PERFECT', GREAT: 'GREAT', GOOD: 'GOOD', MISS: 'MISS', BAD: 'BAD SHOT' };
    if (!isPutt) {
      const lie = this.hole.material(gp.x, gp.z);
      if (lie === Mat.BUNKER) this.fx.play('sand', gp, 1.6, 0.55);
      else if (lie !== Mat.TEE && lie !== Mat.GREEN) this.fx.play('grass', gp, 0.9, 0.45);
      if (grade === 'PERFECT') this.fx.play('ring', gp, 1.8, 0.5);
    }
    // 擊球當下即可確認的技巧獎金（優異擊球、旋轉球、特殊球技）：立即顯示並計入 GP 欄
    const sb = this.shotBonus;
    const early = sb ? sb.events.filter(e => e.cat === 'perfect' || e.cat === 'spin' || e.cat === 'special') : [];
    const perfGp = early.find(e => e.cat === 'perfect')?.gp || 0;
    if (sb) { sb.early = Math.min(sb.gp, early.reduce((a, e) => a + e.gp, 0)); this.stats = { ...this.stats, gp: this.stats.gp + sb.early }; }
    if (grade === 'PERFECT' && !isPutt) {
      this.hud.perfectArt(perfGp, this.save.settings.shortFx ? 1000 : 1700);
      this.burst(gp.add(new Vector3(0, 0.2, 0)), '#ffd86b', 180, 0.6, 9);
      this.haptic([20, 30, 40]);
    } else this.hud.showText(label[grade], 'grade g-' + grade.toLowerCase(), 1100);
    if (skill) {
      this.hud.showText(`<span>${skill.name}</span>`, 'skillname', 1500);
      this.burst(gp.add(new Vector3(0, 0.5, 0)), skill.color, 260, 0.9, 14);
    } else if (spinShot) {
      this.hud.showText(`<span>${spinShot.name}</span>`, 'skillname spinshot', 1300);
      this.burst(gp.add(new Vector3(0, 0.4, 0)), '#8fe3ff', 140, 0.6, 9);
    }
    const pops = early.filter(e => e.cat !== 'perfect');
    if (pops.length) this.hud.bonusPops(pops, this.turnRow(), this.popName());
    // 遠距離推桿／遠距離直接進洞：待確認獎金上限在擊球開始時決定
    const lk = sb ? luckyValue(isPutt, sb.startDist) : null;
    this.lucky = lk ? { kind: lk.kind, cap: lk.gp, showR: lk.kind === 'putt' ? Math.max(2.5, Math.min(8, sb!.startDist * 0.45)) : 14, val: 0, on: false } : null;
    this.play = { res, t: 0, grade, skill, landed: false, evIdx: 0, spinShot };
    this.state = 'flight';
    this.trail?.dispose();
    if (!isPutt) {
      this.trail = new TrailMesh('trail', this.ball, this.scene, 0.12, 90, true);
      const tm = new StandardMaterial('trailMat', this.scene);
      tm.emissiveColor = Color3.FromHexString(skill ? skill.color : grade === 'PERFECT' ? '#fff2a8' : '#dff6ff'); tm.disableLighting = true; tm.alpha = 0.7; tm.fogEnabled = false;
      this.trail.material = tm;
    }
    this.showSlope(false);
    this.arc?.dispose(); this.arc = null; this.hud.setMarker(null);
    this.hud.dpad.classList.remove('on'); this.hud.cmdBox.innerHTML = '';
    this.refreshHud();
  }
  /** 目前出手者在 GP 欄的列 */
  private turnRow() { return this.sides.length ? this.turn : 0; }
  private popName() { return this.sides.length > 1 ? this.sides[this.turn].name : ''; }
  /** 球停止（或進洞、落水、OB）後：正式寫入本桿技巧獎金，並處理待確認獎金 */
  private settleBonus(end: SimResult['end']) {
    const sb = this.shotBonus; this.shotBonus = null;
    const lk = this.lucky; this.lucky = null;
    if (!sb) { this.hud.pendingClear(); return; }
    this.stats = sb.stats;
    // 經驗紀錄：只記錄本機玩家自己的擊球（電腦與遠端對手不記錄）
    if (!this.locked) {
      if (this.practice) this.practiceExp(end);
      else this.shotLog.push({ charId: this.ch.id, events: sb.events });
    }
    const luckyEv = sb.events.find(e => e.cat === 'lucky');
    if (end === 'cup' && luckyEv) this.hud.pendingConfirm(luckyEv.gp, sb.strokesAfter === 1 ? 'hio' : luckyEv.key === 'putt' ? 'putt' : 'chip', this.turnRow());
    else if (lk?.on) this.hud.pendingFail();
    else this.hud.pendingClear();
    const late = sb.events.filter(e => e.cat !== 'perfect' && e.cat !== 'spin' && e.cat !== 'special' && e.cat !== 'lucky');
    if (late.length) this.hud.bonusPops(late, this.turnRow(), this.popName());
    this.refreshHud();
  }

  /** 練習場：每個有效擊球 1～3 EXP（移動距離過短、與上一桿操作幾乎相同且間隔太短不計，每日上限 150） */
  private practiceExp(end: SimResult['end']) {
    const p = this.play; if (!p) return;
    const moved = Math.hypot(p.res.final[0] - this.prevPos[0], p.res.final[2] - this.prevPos[2]);
    const now = performance.now(), lp = this.lastPractice;
    const same = !!lp && lp.club === this.club.id && Math.abs(lp.power - this.meter.power) < 2 && Math.abs(lp.heading - this.heading) < 0.01 && now - lp.t < EXP.practice.repeatMs;
    this.lastPractice = { club: this.club.id, power: this.meter.power, heading: this.heading, t: now };
    let x = end === 'rest' || end === 'cup' ? practiceShotExp(p.grade, moved, same) : 0;
    const day = new Date().toISOString().slice(0, 10);
    const pr = this.save.practice && this.save.practice.day === day ? this.save.practice : { day, exp: 0 };
    x = Math.max(0, Math.min(x, EXP.practice.dailyCap - pr.exp));
    if (!x) return;
    this.save.practice = { day, exp: pr.exp + x };
    const id = this.ch.id;
    const me: MatchExp = { base: 0, skill: x, mult: 1, total: x, perChar: { [id]: { base: 0, skill: x, total: x } }, account: x, events: [], multLabel: '練習場' };
    const g = applyMatchExp(this.save, me);
    writeSave(this.save);
    const c = g.chars[id];
    if (c && c.to > c.from) this.hud.toast(`LEVEL UP！${this.ch.name} Lv.${c.from} → ${c.to}（+${c.points} 能力點，可在人物畫面培養）`, 3000);
    else this.hud.toast(`練習經驗 +${x} EXP`, 900);
    if (g.account.to > g.account.from) setTimeout(() => this.hud.toast(`帳號等級提升！Lv.${g.account.to}`, 2200), 1200);
    this.updateZones();
  }

  private finishFlight() {
    const p = this.play!; const res = p.res;
    this.trail?.stop();
    this.settleBonus(res.end);
    const dist = Math.hypot(res.final[0] - this.prevPos[0], res.final[2] - this.prevPos[2]);
    if (this.club.id === '1W' && res.end === 'rest') this.longest = Math.max(this.longest, dist);
    const np = this.netPending;
    if (np) {
      // 線上：正式球位、桿數、完成狀態一律以伺服器結果為準
      if (res.end === 'cup') { this.strokes = np.strokes; this.holeOut(); return; }
      if (res.end === 'water') { this.hud.showText('WATER HAZARD<small>罰一桿</small>', 'penalty', 1800); A.sfxSplash(); this.caddie.react('sad'); this.actor.play('sad'); }
      else if (res.end === 'ob') { this.hud.showText('OB<small>罰一桿・回原位</small>', 'penalty', 1800); this.caddie.react('sad'); this.actor.play('sad'); }
      else { this.hud.toast(`球位：${MAT_NAME[this.hole.material(np.outcome.final[0], np.outcome.final[2])]}　移動 ${(dist * YD).toFixed(0)} yd`); if (p.grade === 'PERFECT') this.caddie.react('clap'); }
      this.ballPos = [...np.outcome.final] as V3; this.strokes = np.strokes;
      if (np.done && !np.holed) { this.hud.showText('GIVE UP', 'penalty', 1500); this.after(1.6, () => this.complete(false)); return; }
      this.after(1.4, () => this.nextShot()); return;
    }
    if (res.end === 'cup') { this.holeOut(); return; }
    if (res.end === 'water' || res.end === 'ob') {
      this.strokes++;
      if (res.end === 'water') {
        this.hud.showText('WATER HAZARD<small>罰一桿</small>', 'penalty', 1800); A.sfxSplash();
        this.burst(new Vector3(res.final[0], 0.2, res.final[2]), '#bff3ff', 120, 0.5, 5);
        this.ballPos = this.dropPoint(res.lastLand);
      } else {
        this.hud.showText('OB<small>罰一桿・回原位</small>', 'penalty', 1800);
        this.ballPos = [...this.prevPos];
      }
      this.caddie.react('sad'); this.actor.play('sad');
    } else {
      this.ballPos = [...res.final];
      const m = this.hole.material(this.ballPos[0], this.ballPos[2]);
      this.hud.toast(`球位：${MAT_NAME[m]}　移動 ${(dist * YD).toFixed(0)} yd`);
      if (p.grade === 'PERFECT') this.caddie.react('clap');
    }
    if (this.strokes >= this.hole.d.par + 6) { this.hud.showText('GIVE UP', 'penalty', 1500); this.after(1.6, () => this.complete(false)); return; }
    this.after(1.4, () => this.nextShot());
  }
  private dropPoint(last: V3): V3 {
    let x = last[0], z = last[2];
    for (let i = 0; i < 80; i++) {
      const h = this.hole.height(x, z); const m = this.hole.material(x, z);
      if (h > 1.2 && m !== Mat.BEACH && m !== Mat.WATER) break;
      const pj = this.hole.project(x, z); const q = this.hole.pointAt(pj.s + 12, 0);
      const dx = q[0] - x, dz = q[1] - z, l = Math.hypot(dx, dz) || 1; x += dx / l * 1.5; z += dz / l * 1.5;
    }
    return [x, this.hole.height(x, z) + R, z];
  }
  private nextShot() {
    this.play = null;
    this.trail?.dispose(); this.trail = null;
    if (this.sides.length) {
      this.stash();
      if (this.netPending) this.netApplyPending();
      const nx = this.net ? this.netTurnIdx() : this.pickTurn();
      if (nx !== this.turn) { this.loadSide(nx); }
      const sd = this.sides[this.turn];
      this.hud.showText(`<div class="tb-bar"></div><div class="tb-in"><small>${sd.cpu ? 'CPU TURN' : 'YOUR TURN'}</small><span>${sd.cpu ? `電腦・${sd.name}` : sd.name}</span><em>的回合</em></div>`, 'turnbanner', 1500);
    }
    this.clubIdx = this.recommendClub();
    this.lie = this.hole.material(this.ballPos[0], this.ballPos[2]);
    this.heading = this.autoHeading();
    this.resetCamera(true);
    this.enterAim();
  }
  private holeOut() {
    A.sfxCup();
    const diff = this.strokes - this.hole.d.par;
    const name = this.strokes === 1 ? 'HOLE IN ONE' : diff <= -3 ? 'ALBATROSS' : diff === -2 ? 'EAGLE' : diff === -1 ? 'BIRDIE' : diff === 0 ? 'PAR' : diff === 1 ? 'BOGEY' : diff === 2 ? 'DOUBLE BOGEY' : diff === 3 ? 'TRIPLE BOGEY' : `+${diff}`;
    const cls = this.strokes === 1 ? 'hio' : diff < 0 ? 'under' : diff === 0 ? 'par' : 'over';
    this.hud.setMarker(null); this.hud.setPin(null);
    this.hud.showHoleOut(name, 's-' + cls, this.strokes, diff, 3200);
    const cp = new Vector3(this.hole.cup.x, this.hole.cup.y + 0.3, this.hole.cup.z);
    this.fx.play('cup', new Vector3(this.hole.cup.x, this.hole.cup.y, this.hole.cup.z), 1.4, 0.8);
    if (diff <= 0) { this.burst(cp, '#ffe066', diff < 0 ? 400 : 200, 0.7, 10); A.sfxCheer(); this.haptic([30, 40, 60]); }
    if (diff < 0) { this.caddie.react('cheer'); this.actor.play('cheer'); } else if (diff === 0) this.caddie.react('clap'); else { this.caddie.react('sad'); if (diff >= 2) this.actor.play('sad'); }
    if (this.strokes === 1) { this.burst(cp, '#ff7eb8', 500, 1.0, 16); }
    this.after(3.2, () => this.complete(true, name));
  }
  private complete(holed: boolean, name = 'GIVE UP') {
    if (this.sides.length) {
      const sd = this.sides[this.turn]; this.stash();
      sd.done = true; sd.result = name; sd.holed = holed;
      if (this.net) { this.after(0.4, () => this.nextShot()); return; }   // 線上：勝負由伺服器的 match_finish 事件決定
      if (this.sides.some(x => !x.done)) { this.after(0.4, () => this.nextShot()); return; }
      this.finishVersus(); return;
    }
    this.state = 'done';
    this.save.energy = Math.min(300, this.save.energy + 40);
    writeSave(this.save);
    this.onFinish({ strokes: this.strokes, par: this.hole.d.par, name, perfects: this.perfects, longest: this.longest, skillUsed: this.skillUsed, holeInOne: holed && this.strokes === 1, stats: this.stats, charId: this.ch.id, shotLog: this.shotLog, holed });
  }
  private after(sec: number, fn: () => void) { this.state = 'wait'; this.waitT = sec; this.waitNext = fn; }


  /** 線上對戰使用房間共同規則（標準模式），不套用本機輕鬆模式 */
  /** 比賽種類：目前只有自由對戰／單人／電腦；錦標賽開放後由比賽設定帶入 */
  tournament = false;
  get matchKind(): MatchKind { return this.tournament ? 'tournament' : 'free'; }
  /** 輕鬆模式：單人、對戰電腦、線上多人都可自由開啟；錦標賽不可使用（球技仍可使用） */
  get easy() { return !!this.save.settings.easy && MATCH_RULES[this.matchKind].easy; }
  toggleEasy() {
    if (!MATCH_RULES[this.matchKind].easy) { this.hud.toast('錦標賽不可使用輕鬆模式（可以使用球技）', 2200); return; }
    this.save.settings.easy = !this.save.settings.easy; writeSave(this.save);
    this.hud.setEasy(this.easy);
    this.hud.toast(this.easy ? '輕鬆模式：自動瞄準、建議力量、自動球技' : '已關閉輕鬆模式', 1600);
    if (this.state === 'aim' && !this.locked) { this.easyPlan = null; this.armed = null; this.cmd = []; if (this.easy) this.computeEasy(); this.updateZones(); this.previewDirty = true; this.renderCmd(); this.refreshHud(); }
  }
  cycleClub(d: number) {
    if (this.state !== 'aim' || this.locked) return;
    this.clubIdx = (this.clubIdx + d + CLUBS.length) % CLUBS.length;
    this.syncSpinToClub();
    if (this.easy) this.computeEasy(true);
    this.previewDirty = true; this.updateZones(); this.refreshHud();
    this.hud.toast(this.club.name, 700);
    if (this.actor.animName === 'address' || this.actor.animName === 'puttAddress') this.actor.play(this.idleAnim());
  }
  /** 換桿：推桿本桿用中央；換回一般球桿時恢復記憶的擊球點 */
  private syncSpinToClub() {
    if (!this.ownTurn) return;
    this.spin = this.club.type === 'putter' ? { x: 0, y: 0 } : clampSpin(this.save.spin || { x: 0, y: 0 });
    this.hud.setShotSpin(this.spin.x, this.spin.y, this.spinR);
  }
  private idleAnim() { return this.club.type === 'putter' ? 'puttAddress' : 'address'; }
  cycleCam() {
    const order: ('normal' | 'free' | 'top' | 'low')[] = this.onGreen ? ['normal', 'low', 'free'] : ['normal', 'free', 'top'];
    const i = order.indexOf(this.camMode as any);
    this.camMode = order[(i + 1) % order.length]; this.lookMode = false;
    if (this.camMode === 'free') {
      const t = this.landPt || new Vector3(this.hole.cup.x, 0, this.hole.cup.z);
      this.freeF.copyFrom(t); this.freeYaw = this.heading; this.freeDist = 80; this.freePitch = 0.7;
    }
    this.hud.toast({ normal: '標準擊球視角', low: '果嶺低角度視角', top: '球場俯視', free: '攝影模式：拖曳移動視角・雙指/滾輪縮放・‹ › 調整落點左右' }[this.camMode], this.camMode === 'free' ? 2600 : 900);
    this.hud.root.classList.toggle('freecam', this.camMode === 'free');
  }
  /** 輕鬆模式：以相同物理試算，自動決定方向、建議力量與球技 */
  computeEasy(keepClub = false) {
    const b = this.ballPos, cup = this.hole.cup;
    const lie = this.hole.material(b[0], b[2]);
    const dist = this.toCup();
    if (!keepClub) this.clubIdx = this.recommendClub();
    const club = this.club; const putt = club.type === 'putter';
    const reach = putt ? dist : club.maxDist * abilityMul(this.ch.stats).power * lieInfo(this.hole, b, Math.atan2(cup.x - b[0], cup.z - b[2]), club).powerF;
    let target: [number, number];
    let toPin = putt || reach >= dist * 0.97;
    if (toPin) target = [cup.x, cup.z];
    else {
      const p = this.hole.project(b[0], b[2]); let best = 1e9; target = [cup.x, cup.z];
      for (let s = p.s; s < this.hole.L; s += 2) { const q = this.hole.pointAt(s + 12, 0); const dd = Math.abs(Math.hypot(q[0] - b[0], q[1] - b[2]) - reach * 0.97); if (dd < best) { best = dd; target = q; } }
    }
    // 自動球技
    let skill: SkillDef | null = this.skillChoice !== undefined ? this.skillChoice : null;
    const wind: [number, number] = [Math.sin(this.wind.dir) * this.wind.speed, Math.cos(this.wind.dir) * this.wind.speed];
    if (!putt && this.skillChoice === undefined && this.energyNow >= 100) {
      const hd = Math.atan2(target[0] - b[0], target[1] - b[2]);
      const head = -(wind[0] * Math.sin(hd) + wind[1] * Math.cos(hd));
      const pick = (id: string) => SKILLS.find(s => s.id === id) || null;
      if (toPin && dist > 50) skill = pick('comet');
      else if (head > 2.5) skill = pick('thunder');
      else if (!toPin && lie === Mat.TEE) skill = pick('dragon');
    }
    let heading = Math.atan2(target[0] - b[0], target[1] - b[2]);
    const zones = zonesFor(club, this.ch, lieInfo(this.hole, b, heading, club), false, false, putt ? 0 : spinStrength(this.spin), this.talCtx(club));
    const tDist = Math.hypot(target[0] - b[0], target[1] - b[2]);
    let power = Math.min(100, Math.max(5, tDist / reach * 100 * (putt ? 1.05 : 1)));
    let best = { err: 1e9, heading, power };
    for (let it = 0; it < 6; it++) {
      const pl = planShot({ pos: b, heading, club, ch: this.ch, lie, power, accOffset: 0, zones, skill, windFeather: false, li: lieInfo(this.hole, b, heading, club), spin: this.spin, easy: true, tal: this.talCtx(club), spinCmd: skill ? undefined : spinShotFor(this.spin)?.cmd });
      const r = simulate({ pos: [...b], vel: pl.vel, spin: pl.spin, wind, fx: pl.fx, terrain: this.hole, maxT: 25 });
      const ex = r.final[0] - b[0], ez = r.final[2] - b[2];
      const err = r.end === 'cup' ? 0 : Math.hypot(r.final[0] - target[0], r.final[2] - target[1]) + (r.end === 'water' || r.end === 'ob' ? 80 : 0);
      if (err < best.err) best = { err, heading, power };
      if (err < (putt ? 0.05 : 2)) break;
      const got = Math.hypot(ex, ez) || 0.1;
      heading += Math.atan2(target[0] - b[0], target[1] - b[2]) - Math.atan2(ex, ez);
      power = Math.min(100, Math.max(3, power * Math.pow(tDist / got, putt ? 0.55 : 0.85)));
    }
    this.heading = best.heading;
    this.easyPlan = { power: best.power, heading: best.heading, skill };
    this.armed = skill; this.cmd = skill ? [...skill.cmd] : [];
    this.renderCmd();
  }

  // ---------- 每幀 ----------
  private update(dt: number, now: number) {
    const s = this.state;
    this.perf.setState(PERF_STATE[s]);
    if (s === 'bar') {
      const ev = this.meter.tick(now);
      if (ev === 'cancel') { this.hud.toast(this.meter.t2 > this.meter.t1 ? '未按第三下，已取消，可重新擊球' : '未鎖定力量，已取消'); this.enterAim(); }
      else this.hud.setCursor(this.meter.cursor(now));
    }
    if (s === 'aim' || (s === 'bar' && this.meter.phase === 1)) {
      // 方向調整
      const dir = (this.keys.has('KeyA') ? -1 : 0) + (this.keys.has('KeyD') ? 1 : 0) + this.headHold;
      // 任何視角（含攝影/俯視模式）左右箭頭都直接調整落點左右；觀看位置由拖曳畫面控制
      if (dir !== 0 && s === 'aim' && !this.locked) {
        this.headHoldT += dt; this.easyPlan = null;
        const rate = (this.onGreen ? 10 : 18) * Math.min(4, 1 + this.headHoldT * 2) * Math.PI / 180;
        this.heading += dir * rate * dt; this.previewDirty = true;
      } else this.headHoldT = 0;
    }
    if (s === 'aim' && this.isCpu) this.updateCpu(dt);
    if (this.net && s === 'aim') this.netProcess();
    if (s === 'swing' || s === 'aim' || s === 'bar' || s === 'flight' || s === 'wait') this.actor.update(dt * 1000);
    this.updateCharge(dt);
    this.fx.update(dt);
    if (s === 'flight' && this.play) this.updateFlight(dt);
    if (s === 'wait') { this.waitT -= dt; if (this.waitT <= 0 && this.waitNext) { const f = this.waitNext; this.waitNext = null; f(); } }
    if ((s === 'aim' || s === 'bar') && this.previewDirty && now - this.previewT > (this.hud.spinPanelOpen ? SPIN.previewMs : 90)) { this.previewT = now; this.previewDirty = false; this.buildPreview(); this.refreshHud(); }
    this.updateCamera(dt);
    this.updateActors(dt);
    this.updateBallVisual();
    this.updateSlope(dt);
    this.view.update(dt, this.wind.dir, this.wind.speed);
    this.hud.setWind(this.wind.speed, (this.wind.dir - this.camYaw()) * 180 / Math.PI);
    this.updateMarker();
    this.updatePin();
    this.updateMinimap();
  }
  private updateFlight(dt: number) {
    const p = this.play!; const r = p.res;
    p.t += dt;
    const n = r.samples.length / 3 - 1;
    const f = Math.min(n, p.t / r.sampleDt);
    const i = Math.floor(f), k = f - i, j = Math.min(n, i + 1);
    const s = r.samples;
    this.ballPos = [Scalar.Lerp(s[i * 3], s[j * 3], k), Scalar.Lerp(s[i * 3 + 1], s[j * 3 + 1], k), Scalar.Lerp(s[i * 3 + 2], s[j * 3 + 2], k)];
    while (p.evIdx < r.events.length && r.events[p.evIdx].t <= p.t) {
      const e = r.events[p.evIdx++];
      if (e.type === 'bounce') { A.sfxLand(e.mat === Mat.BUNKER || e.mat === Mat.BEACH || (e.speed || 0) < 4); if (!p.landed) { p.landed = true; const lp = new Vector3(e.p[0], this.hole.height(e.p[0], e.p[2]), e.p[2]); if (e.mat === Mat.BUNKER) this.fx.play('sand', lp, 1.8, 0.6); else if ((e.speed || 0) > 6 && e.mat !== Mat.GREEN) this.fx.play('grass', lp, 1.0, 0.45); } }
      if (e.type === 'tree') A.sfxLand(false);
      if (e.type === 'lip') this.hud.showText('擦洞！', 'grade g-miss', 900);
      if (e.type === 'skip') { A.sfxSplash(); this.burst(new Vector3(e.p[0], 0.1, e.p[2]), '#bff3ff', 50, 0.3, 4); }
    }
    // 待確認獎金：球接近球洞時金色數字逐步增加（上限擊球時已決定，只增不減，不會重複累積）
    const lk = this.lucky;
    if (lk) {
      const d = Math.hypot(this.ballPos[0] - this.hole.cup.x, this.ballPos[2] - this.hole.cup.z);
      const near = d < lk.showR && (lk.kind === 'putt' || this.ballPos[1] - this.hole.height(this.ballPos[0], this.ballPos[2]) < 4);
      if (near) {
        if (!lk.on) { lk.on = true; this.hud.pendingShow(lk.kind); }
        const v = lk.cap * Math.pow(Math.max(0, Math.min(1, 1 - d / lk.showR)), 0.6);
        if (v > lk.val) { lk.val = v; this.hud.pendingSet(v); }
      }
    }
    if (f >= n) this.finishFlight();
  }
  skipFlight() {
    if (this.state !== 'flight' || !this.play) return;
    this.play.t = this.play.res.duration + 1;
    this.play.evIdx = this.play.res.events.length;
  }

  private camYaw() { return this.heading + this.camYawOff; }
  resetCamera(snap = false) {
    this.camYawOff = 0; this.lookMode = false; this.camMode = 'normal';
    this.camPitch = 0; this.camDist = 0;
    if (snap) { const t = this.aimCam(); this.camPos.copyFrom(t.pos); this.camTgt.copyFrom(t.tgt); }
  }
  private aimCam() {
    const g = this.groundPt();
    const putt = this.onGreen;
    const yaw = this.camYaw();
    const f = this.fwd(yaw);
    if (this.camMode === 'top') {
      const c = this.hole.cup;
      const mid = new Vector3((g.x + c.x) / 2, Math.max(g.y, c.y), (g.z + c.z) / 2);
      const dist = Math.max(40, this.toCup() * 0.9);
      return { pos: mid.add(new Vector3(0, dist, 0)).subtract(this.fwd().scale(dist * 0.35)), tgt: mid };
    }
    // 標準擊球構圖：FOV 50°、俯角約 11°、人物約佔畫面 2/3、球位於畫面約 (44%, 80%)
    const C = this.camCfg;
    let back = putt ? C.putBack : C.back, up = putt ? C.putUp : C.up, pitch = (putt ? C.putPitch : C.pitch) * Math.PI / 180;
    if (this.camMode === 'low') { back = 1.5; up = 0.3; pitch = 3 * Math.PI / 180; }
    back += this.camDist; up += this.camDist * 0.35 + this.camPitch * back;
    const side = this.camMode === 'low' ? 0.2 : C.side;
    const rr = this.right(yaw);
    const pos = g.subtract(f.scale(back)).add(new Vector3(0, up, 0)).add(rr.scale(side));
    const tgt = pos.add(f.scale(30)).add(new Vector3(0, -30 * Math.tan(pitch) + this.camPitch * 12, 0));
    const gh = this.hole.height(pos.x, pos.z);
    if (pos.y < gh + 0.3) pos.y = gh + 0.3;
    return { pos, tgt };
  }
  private updateCamera(dt: number) {
    let pos: Vector3, tgt: Vector3, k = 1 - Math.exp(-dt * 6);
    if (this.state === 'flight' && this.play) {
      const b = new Vector3(...this.ballPos);
      const r = this.play.res; const i = Math.min(r.samples.length / 3 - 1, Math.floor(this.play.t / r.sampleDt) + 6);
      const ahead = new Vector3(r.samples[i * 3], r.samples[i * 3 + 1], r.samples[i * 3 + 2]);
      let v = ahead.subtract(b); v.y = 0;
      if (v.length() < 0.05) v = this.camTgt.subtract(this.camPos).normalize(); else v.normalize();
      v.y = 0; v.normalize();
      const putt = this.club.type === 'putter';
      if (this.play.t < (putt ? 0.0 : 0.35)) { const a = this.aimCam(); pos = a.pos; tgt = b; k = 1 - Math.exp(-dt * 3); }
      else {
        const back = putt ? 3.2 : 13, up = putt ? 1.3 : 4.5;
        pos = b.subtract(v.scale(back)).add(new Vector3(0, up, 0));
        tgt = b.add(v.scale(putt ? 2 : 6));
        k = 1 - Math.exp(-dt * (putt ? 4 : 2.6));
      }
      const gh = this.hole.height(pos.x, pos.z); if (pos.y < gh + 1.2) pos.y = gh + 1.2;
    } else if (this.camMode === 'free') {
      const F = this.freeF.clone(); F.y = Math.max(0, this.hole.height(F.x, F.z));
      const cp = Math.cos(this.freePitch), sp = Math.sin(this.freePitch);
      pos = F.add(new Vector3(-Math.sin(this.freeYaw) * cp * this.freeDist, sp * this.freeDist + 2, -Math.cos(this.freeYaw) * cp * this.freeDist));
      tgt = F; k = 1 - Math.exp(-dt * 10);
      const gh = this.hole.height(pos.x, pos.z); if (pos.y < gh + 2) pos.y = gh + 2;
    } else if (this.lookMode) {
      const g = this.groundPt();
      const yaw = this.camYaw(); const dist = 6 + Math.max(0, this.camDist) * 5; const pitch = this.camPitch;
      pos = g.add(new Vector3(-Math.sin(yaw) * Math.cos(pitch) * dist, 1.2 + Math.sin(pitch) * dist, -Math.cos(yaw) * Math.cos(pitch) * dist));
      tgt = g.add(new Vector3(Math.sin(yaw) * 20, 1.5 - pitch * 8, Math.cos(yaw) * 20));
      const gh = this.hole.height(pos.x, pos.z); if (pos.y < gh + 0.4) pos.y = gh + 0.4;
      k = 1 - Math.exp(-dt * 12);
    } else {
      const a = this.aimCam(); pos = a.pos; tgt = a.tgt; k = 1 - Math.exp(-dt * 8);
    }
    this.camPos = Vector3.Lerp(this.camPos, pos, k);
    this.camTgt = Vector3.Lerp(this.camTgt, tgt, k);
    this.cam.position.copyFrom(this.camPos);
    this.cam.setTarget(this.camTgt);
  }
  private updateActors(dt: number) {
    const g = this.state === 'flight' || this.state === 'wait' || this.state === 'swing' ? new Vector3(this.prevPos[0], this.prevPos[1] - R, this.prevPos[2]) : this.groundPt();
    const rH = this.right(this.heading), fH = this.fwd(this.heading);
    // 人物是面向攝影機的 Billboard：接觸點的左右偏移必須沿「攝影機右方向」計算，
    // 才能在任何旋轉角度下讓桿頭都貼在球上（舊版用擊球方向計算，轉視角後桿頭會脫離）
    const cd = this.cam.getTarget().subtract(this.cam.position); cd.y = 0;
    if (cd.lengthSquared() < 1e-6) cd.copyFrom(fH);
    cd.normalize();
    const cR = new Vector3(cd.z, 0, -cd.x);
    this.updateBackView(cd, rH);
    // 球桿維持在球的後方一點點：錨點往擊球反方向退 7 公分（正後方視角時與球重疊，側面視角時桿頭在球後）
    const anchor = g.subtract(fH.scale(0.07));
    const blockedNoBack = !this.actorBack && this.backWanted;
    this.actor.setOpacity(this.camMode === 'top' || blockedNoBack ? 0.4 : 1);
    const feet = this.actor.place(anchor, cR, cd);
    // 球僮站在畫面上球手的左側、稍微往後（遠離鏡頭），任何視角都不會擋在球手或球線前面
    const cpt = feet.subtract(cR.scale(0.6)).add(cd.scale(0.35));
    cpt.y = this.hole.height(cpt.x, cpt.z);
    this.caddie.update(dt, cpt);
  }
  private updateBallVisual() {
    const b = new Vector3(...this.ballPos);
    const camD = Vector3.Distance(this.cam.position, b);
    const vr = 0.045 * Math.max(1, Math.min(22, camD / 9));
    const gh = this.hole.height(b.x, b.z);
    const lift = Math.max(0, vr - R);
    this.ball.scaling.setAll(vr * 2);
    this.ball.position.set(b.x, b.y + lift, b.z);
    const hgt = b.y - gh;
    this.ballShadow.isVisible = hgt < 60 && gh > -0.2;
    this.ballShadow.position.set(b.x, Math.max(gh, 0) + 0.04, b.z);
    this.ballShadow.scaling.setAll(vr * (1 + hgt * 0.02));
    (this.ballShadow.material as StandardMaterial).alpha = Math.max(0.08, 0.38 - hgt * 0.01);
    if (this.trail && this.play && this.play.landed) (this.trail.material as StandardMaterial).alpha *= 0.97;
    // 對手的球：停在原位顯示（已進洞或與目前的球重疊時隱藏）
    if (this.otherBall) {
      const o = this.sides[1 - this.turn];
      const near = Math.hypot(o.ballPos[0] - this.ballPos[0], o.ballPos[2] - this.ballPos[2]) < 0.25 && this.state !== 'flight';
      this.otherBall.isVisible = !o.holed && !near;
      if (this.otherBall.isVisible) {
        const ob = new Vector3(...o.ballPos); const d2 = Vector3.Distance(this.cam.position, ob);
        const r2 = 0.045 * Math.max(1, Math.min(22, d2 / 9));
        this.otherBall.scaling.setAll(r2 * 2); this.otherBall.position.set(ob.x, ob.y + Math.max(0, r2 - R), ob.z);
      }
    }
  }

  // ---------- 預估落點與弧線 ----------
  private landRing: Mesh | null = null; private arcGlow: Mesh | null = null; private landElev = 0;
  private ensureRing() {
    if (this.landRing) return this.landRing;
    const t = new DynamicTexture('ringTex', { width: 256, height: 256 }, this.scene, true);
    const c = t.getContext() as CanvasRenderingContext2D;
    c.clearRect(0, 0, 256, 256);
    const g = c.createRadialGradient(128, 128, 60, 128, 128, 126);
    g.addColorStop(0, 'rgba(120,240,255,0)'); g.addColorStop(0.55, 'rgba(160,250,255,0.9)'); g.addColorStop(0.7, 'rgba(255,255,255,1)'); g.addColorStop(0.85, 'rgba(120,230,255,0.6)'); g.addColorStop(1, 'rgba(120,230,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, 256, 256);
    c.fillStyle = 'rgba(160,250,255,0.25)'; c.beginPath(); c.arc(128, 128, 64, 0, Math.PI * 2); c.fill();
    t.update(); t.hasAlpha = true;
    const m = new StandardMaterial('ringMat', this.scene); m.diffuseTexture = t; m.useAlphaFromDiffuseTexture = true; m.emissiveColor = Color3.White(); m.disableLighting = true; m.fogEnabled = false; m.zOffset = -4;
    const r = MeshBuilder.CreateGround('landRing', { width: 1, height: 1 }, this.scene); r.material = m; r.isPickable = false;
    this.landRing = r; return r;
  }
  private buildPreview() {
    this.arc?.dispose(); this.arc = null; this.arcGlow?.dispose(); this.arcGlow = null; this.landPt = null;
    const ring = this.ensureRing(); ring.isVisible = false;
    const club = this.club;
    if (club.type === 'putter') {
      const f = this.fwd(), g = this.groundPt();
      const L = this.toCup() + 1.5;
      const pts: Vector3[] = [];
      for (let i = 0; i <= 24; i++) { const p = g.add(f.scale(L * i / 24)); p.y = this.hole.height(p.x, p.z) + 0.03; pts.push(p); }
      this.arc = MeshBuilder.CreateTube('arc', { path: pts, radius: 0.015, tessellation: 6 }, this.scene); this.arc.material = this.arcMat; this.arc.isPickable = false;
      this.landDist = this.puttRange; return;
    }
    // 依球桿、預估力量、風向（保留不確定性：風力以 60% 估算）與實際物理計算
    const locked = this.state === 'bar' && this.meter.phase >= 2;
    const power = locked ? this.meter.power : this.easyPlan ? this.easyPlan.power : 100;
    const sk = this.armed && (this.easy || this.cmd.length === this.armed.cmd.length) ? this.armed : null;
    const ex = this.expectedCmd();
    const plan = planShot({ pos: this.ballPos, heading: this.heading, club, ch: this.ch, lie: this.lie, power, accOffset: 0, zones: this.zones, skill: sk, windFeather: this.itemOn.feather,
      li: this.lieNow(), spin: this.spin, easy: this.easy, tal: this.talCtx(), spinCmd: !sk && ex && !this.cmdFail && (this.easy || this.cmd.length === ex.cmd.length) ? ex.cmd : undefined });
    const w = this.itemOn.feather ? 0 : 0.6;
    const wind: [number, number] = [Math.sin(this.wind.dir) * this.wind.speed * w, Math.cos(this.wind.dir) * this.wind.speed * w];
    const res = simulate({ pos: [...this.ballPos], vel: plan.vel, spin: plan.spin, wind, fx: plan.fx, terrain: this.hole, maxT: 15 });
    const b0 = res.events.find(e => e.type === 'bounce' || e.type === 'water' || e.type === 'ob' || e.type === 'tree' || e.type === 'cup');
    const endT = b0 ? b0.t : res.duration;
    const pts: Vector3[] = [];
    const n = Math.min(res.samples.length / 3, Math.ceil(endT / res.sampleDt) + 1);
    for (let i = 0; i < n; i += 2) pts.push(new Vector3(res.samples[i * 3], res.samples[i * 3 + 1], res.samples[i * 3 + 2]));
    if (pts.length < 2) return;
    const last = pts[pts.length - 1];
    this.landPt = last; this.landDist = Math.hypot(last.x - this.ballPos[0], last.z - this.ballPos[2]);
    this.landElev = this.hole.height(last.x, last.z) - (this.ballPos[1] - R);
    if (!this.save.settings.showAim) return;
    const col = Color3.FromHexString(sk ? sk.color : plan.spinShot ? '#b6f0ff' : '#8ff4ff');
    this.arcMat.emissiveColor = col.scale(1.05); this.arcMat.alpha = 0.85;
    this.arc = MeshBuilder.CreateTube('arc', { path: pts, radiusFunction: (_i, d) => 0.018 + d * 0.0006, tessellation: 6 }, this.scene);
    this.arc.material = this.arcMat; this.arc.isPickable = false;
    if (!this.arcGlowMat) { this.arcGlowMat = new StandardMaterial('arcGlowMat', this.scene); this.arcGlowMat.disableLighting = true; this.arcGlowMat.fogEnabled = false; this.arcGlowMat.alpha = 0.22; }
    this.arcGlowMat.emissiveColor = col;
    this.arcGlow = MeshBuilder.CreateTube('arcGlow', { path: pts, radiusFunction: (_i, d) => 0.06 + d * 0.0022, tessellation: 8 }, this.scene);
    this.arcGlow.material = this.arcGlowMat; this.arcGlow.isPickable = false;
    const nrm = this.hole.normal(last.x, last.z);
    const size = Math.max(1.6, this.landDist * 0.03);
    ring.isVisible = true; ring.position.set(last.x, this.hole.height(last.x, last.z) + 0.05, last.z); ring.scaling.set(size, 1, size);
    ring.rotation.set(Math.atan2(nrm[2], nrm[1]), 0, -Math.atan2(nrm[0], nrm[1]));
    (ring.material as StandardMaterial).emissiveColor = col;
  }
  private arcGlowMat: StandardMaterial | null = null;
  private updatePin() {
    const c = this.hole.cup;
    if (this.state === 'flight' || this.camMode === 'top' || this.onGreen && this.camMode !== 'free') { this.hud.setPin(null); return; }
    const p = Vector3.Project(new Vector3(c.x, c.y + 2.6, c.z), Matrix.Identity(), this.scene.getTransformMatrix(), this.cam.viewport.toGlobal(this.engine.getRenderWidth(), this.engine.getRenderHeight()));
    const sc = this.engine.getHardwareScalingLevel();
    if (p.z < 0 || p.z > 1) { this.hud.setPin(null); return; }
    this.hud.setPin(p.x * sc, p.y * sc);
  }
  private updateMarker() {
    if (!this.landPt || this.state !== 'aim' && this.state !== 'bar') { this.hud.setMarker(null); if (this.landRing) this.landRing.isVisible = false; return; }
    if (this.landRing) { const k = 1 + 0.08 * Math.sin(performance.now() / 260); this.landRing.scaling.x = this.landRing.scaling.z = Math.max(1.6, this.landDist * 0.03) * k; }
    const p = Vector3.Project(this.landPt.add(new Vector3(0, 1.5, 0)), Matrix.Identity(), this.scene.getTransformMatrix(), this.cam.viewport.toGlobal(this.engine.getRenderWidth(), this.engine.getRenderHeight()));
    const sc = this.engine.getHardwareScalingLevel();
    if (p.z < 0 || p.z > 1) { this.hud.setMarker(null); return; }
    const e = this.landElev * YD;
    // 落點與球洞的距離決定字色：≤3yd 青綠 → 30yd 金黃 → ≥80yd 橘紅
    const toCup = Math.hypot(this.landPt.x - this.hole.cup.x, this.landPt.z - this.hole.cup.z) * YD;
    const hue = toCup <= 3 ? 165 : toCup <= 30 ? 165 - (toCup - 3) / 27 * 120 : Math.max(4, 45 - (toCup - 30) / 50 * 41);
    this.hud.setMarker(p.x * sc, p.y * sc, `${(this.landDist * YD).toFixed(0)}yd`, Math.abs(e) >= 0.5 ? `${e > 0 ? '↑' : '↓'}${Math.abs(e).toFixed(1)}yd` : '', hue);
  }

  // ---------- 果嶺坡度 ----------
  private showSlope(on: boolean) {
    this.slopeDots?.dispose(); this.slopeGrid?.dispose(); this.slopeDots = null; this.slopeGrid = null;
    if (!on) return;
    const g = this.hole.d.green, sc = this.scene;
    const lines: Vector3[][] = [];
    const R0 = Math.max(g.rx, g.rz) + 3;
    for (let a = -R0; a <= R0; a += 1.5) {
      const l1: Vector3[] = [], l2: Vector3[] = [];
      for (let b = -R0; b <= R0; b += 0.75) {
        const x1 = g.center[0] + a, z1 = g.center[1] + b, x2 = g.center[0] + b, z2 = g.center[1] + a;
        if (this.hole.greenQ(x1, z1) < 1.12) l1.push(new Vector3(x1, this.hole.height(x1, z1) + 0.025, z1)); else if (l1.length > 1) { lines.push(l1.splice(0)); } else l1.length = 0;
        if (this.hole.greenQ(x2, z2) < 1.12) l2.push(new Vector3(x2, this.hole.height(x2, z2) + 0.025, z2)); else if (l2.length > 1) { lines.push(l2.splice(0)); } else l2.length = 0;
      }
      if (l1.length > 1) lines.push(l1); if (l2.length > 1) lines.push(l2);
    }
    const grid = MeshBuilder.CreateLineSystem('slopeGrid', { lines }, sc);
    grid.color = new Color3(1, 1, 1); grid.alpha = 0.2; grid.isPickable = false; this.slopeGrid = grid;
    const dot = MeshBuilder.CreateDisc('dot', { radius: 0.06, tessellation: 8 }, sc);
    dot.rotation.x = Math.PI / 2; dot.bakeCurrentTransformIntoVertices();
    const dm = new StandardMaterial('dotM', sc); dm.emissiveColor = new Color3(1, 0.95, 0.5); dm.disableLighting = true; dot.material = dm;
    const N = 260; this.dotState = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) this.respawnDot(i, Math.random());
    dot.thinInstanceSetBuffer('matrix', new Float32Array(N * 16), 16, false);
    this.slopeDots = dot;
  }
  private respawnDot(i: number, life = 1) {
    const g = this.hole.d.green, s = this.dotState!;
    for (let k = 0; k < 20; k++) {
      const x = g.center[0] + (Math.random() * 2 - 1) * g.rx * 1.2, z = g.center[1] + (Math.random() * 2 - 1) * g.rz * 1.2;
      if (this.hole.greenQ(x, z) < 1) { s[i * 3] = x; s[i * 3 + 1] = z; s[i * 3 + 2] = life * 2.5; return; }
    }
  }
  private updateSlope(dt: number) {
    if (!this.slopeDots || !this.dotState) return;
    const s = this.dotState, N = s.length / 3, buf = new Float32Array(N * 16);
    const m = Matrix.Identity();
    for (let i = 0; i < N; i++) {
      const x = s[i * 3], z = s[i * 3 + 1];
      const n = this.hole.normal(x, z);
      const slope = Math.hypot(n[0], n[2]);
      const sp = slope * 60;
      s[i * 3] += n[0] / (slope || 1) * sp * dt; s[i * 3 + 1] += n[2] / (slope || 1) * sp * dt; s[i * 3 + 2] -= dt;
      if (s[i * 3 + 2] <= 0 || this.hole.greenQ(s[i * 3], s[i * 3 + 1]) > 1.05) this.respawnDot(i);
      const y = this.hole.height(s[i * 3], s[i * 3 + 1]) + 0.03;
      const sc = Math.min(1, s[i * 3 + 2]);
      Matrix.ScalingToRef(sc, 1, sc, m); m.setTranslationFromFloats(s[i * 3], y, s[i * 3 + 1]);
      m.copyToArray(buf, i * 16);
    }
    this.slopeDots.thinInstanceSetBuffer('matrix', buf, 16, false);
  }

  // ---------- HUD ----------
  refreshHud() {
    const h = this.hud, b = this.ballPos, c = this.hole.cup;
    h.setCourse(this.course.name, this.hole.d.number, this.hole.d.par, this.strokes + 1);
    const diff = this.strokes - 0;
    void diff;
    if (this.sides.length) {
      this.stash();
      h.setBoard(this.sides.map((sd, i) => ({ name: sd.cpu ? `電腦・${sd.name}` : sd.name, cur: i === this.turn, cpu: sd.cpu, avatar: sd.char.avatar, score: sd.done ? (sd.holed ? `${sd.strokes} ✓` : '棄') : `${sd.strokes}`, me: !sd.cpu && !sd.remote, gp: sd.stats.gp })));
    } else h.setBoard([{ name: this.save.name || this.ch.name, avatar: this.ch.avatar || 'art/ui/av_haneu.webp', score: `${this.strokes}`, me: true, gp: this.stats.gp }]);
    const li = this.lieNow();
    const est = this.club.type === 'putter' ? this.puttRange : this.club.maxDist * abilityMul(this.ch.stats).power * li.powerF;
    h.setDist(this.toCup(), c.y - (b[1] - R), CLUBS[this.recommendClub()].id, est);
    h.setClub(this.club.id);
    h.setEnergy(this.energyNow);
    h.itemBadge.textContent = String(Object.values(this.save.items).reduce((a, v) => a + v, 0));
    const tags: string[] = [MAT_NAME[this.lie]];
    // 地形：有效力量（含埋入、坡度、球桿適性），與預估距離及伺服器判定一致
    if (this.club.type !== 'putter' && li.powerF < 0.995) tags.push(`有效力量 ${Math.round(li.powerF * 100)}%`);
    if (this.club.type !== 'putter' && Math.abs(li.slopeUp) > 0.06) tags.push(li.slopeUp > 0 ? '上坡' : '下坡');
    if (this.club.type !== 'putter' && Math.abs(li.slopeSide) > 0.06) tags.push(li.slopeSide > 0 ? '球易右偏' : '球易左偏');
    if (this.spinR > 0) tags.push(`擊球點 ${spinLabel(this.spin)} ${Math.round(this.spinR * 100)}%`);
    if (this.itemOn.acc) tags.push('精準藥劑'); if (this.itemOn.feather) tags.push('無風');
    if (this.club.type === 'putter') tags.push(`推桿範圍 ${(this.puttRange * YD).toFixed(0)}yd`);
    h.lie.textContent = tags.join('・');
    h.barInfo.textContent = this.club.type === 'putter' ? `指引線＝到洞平地力量 ${Math.min(100, this.toCup() / this.puttRange * 100).toFixed(0)}%` : `${this.club.name}　最大 ${(est * YD).toFixed(0)}yd`;
  }
  private lieMul() { return this.lieNow().powerF; }
  /** 能量：本機使用存檔能量；線上對戰使用伺服器記錄的比賽內能量 */
  get energyNow() { return this.net ? this.stats.energy : this.save.energy; }
  private updateMinimap() {
    const mm = this.hole.d.minimap;
    const toPct = (x: number, z: number) => [((mm.ox + x / mm.scale) / mm.w) * 100, ((mm.oy - z / mm.scale) / mm.h) * 100];
    const [bx, by] = toPct(this.ballPos[0], this.ballPos[2]);
    const h = this.hud;
    h.mmBall.style.left = bx + '%'; h.mmBall.style.top = by + '%';
    h.mmAim.style.left = bx + '%'; h.mmAim.style.top = by + '%';
    h.mmAim.style.transform = `rotate(${this.heading * 180 / Math.PI}deg)`;
    if (this.landPt && this.state === 'aim') { const [lx, ly] = toPct(this.landPt.x, this.landPt.z); h.mmLand.style.display = 'block'; h.mmLand.style.left = lx + '%'; h.mmLand.style.top = ly + '%'; }
    else h.mmLand.style.display = 'none';
  }
  /** 本桿期待的方向指令：已選高階球技 → 該球技指令；否則依擊球點對應的旋轉球（強度未達門檻則沒有指令） */
  private expectedCmd(): { cmd: Arrow[]; name: string; color: string; skill: boolean } | null {
    if (this.club.type === 'putter') return null;
    if (this.armed) return { cmd: this.armed.cmd, name: this.armed.name, color: this.armed.color, skill: true };
    const d = spinShotFor(this.spin);
    return d ? { cmd: d.cmd, name: d.name, color: '#8fe3ff', skill: false } : null;
  }
  renderCmd() {
    const ex = this.expectedCmd();
    const h = this.hud;
    if (!ex) { if (this.state === 'bar' || this.state === 'aim') h.cmdBox.innerHTML = ''; h.dpad.classList.remove('on'); return; }
    const phase2 = this.state === 'bar' && this.meter.phase === 2;
    const slot = (a: Arrow, i: number) => {
      if (i < this.cmd.length) { const ok = this.cmd[i] === a; return `<i class="slot ${ok ? 'ok' : 'ng'}" style="--ix:${({ U: 0, D: 1, L: 2, R: 3 } as Record<Arrow, number>)[this.cmd[i]]};background-image:${ART6.dirs}"></i>`; }
      return `<i class="slot empty"><span>${this.easy ? ARROW_GLYPH[a] : ''}</span></i>`;
    };
    const req = ex.skill ? (this.easy ? '力量 80%↑＋GREAT 以上發動' : '力量 80%↑＋PERFECT 發動') + `・能量 ${this.armed!.cost}` : `擊球點強度 50%↑＋${this.easy ? 'GOOD' : 'GREAT'} 以上`;
    const hint = this.cmdFail ? '<small class="fail">指令錯誤：本次為普通擊球</small>'
      : phase2 && this.cmd.length === 0 && !this.easy ? '<img class="cmd-prompt" src="art/ui/spin/cmd_prompt.webp" alt="請輸入方向指令">'
      : `<small>${this.state === 'aim' ? `力量鎖定後輸入 ${ex.cmd.map(a => ARROW_GLYPH[a]).join('')}　` : ''}${req}</small>`;
    h.cmdBox.innerHTML = `<div class="cmdpanel ${this.cmdFail ? 'failed' : ''}" style="--c:${ex.color}"><div class="cmd-head"><img src="art/ui/spin/cmd_header.webp" alt="特殊球指令"><b>${ex.name}</b></div><div class="slots">${ex.cmd.map(slot).join('')}</div>${hint}</div>`;
    h.dpad.classList.toggle('on', phase2 && !this.easy && !this.cmdFail && !this.locked && this.cmd.length < ex.cmd.length);
  }
  /** 方向指令：只在力量鎖定後（第二階段）接受；精準擊球流程不中斷，輸入錯誤只取消特殊球資格 */
  inputArrow(a: Arrow) {
    if (this.locked || this.state !== 'bar' || this.meter.phase !== 2) return;
    const ex = this.expectedCmd();
    if (!ex || this.cmdFail || this.cmd.length >= ex.cmd.length) return;
    this.cmd.push(a);
    const ok = ex.cmd[this.cmd.length - 1] === a;
    if (!ok) { this.cmdFail = true; this.hud.toast('指令錯誤：本次以普通擊球進行', 1200); }
    A.sfxTick(ok);
    this.renderCmd();
  }

  // ---------- 面板 ----------
  private panel(html: string, onClick: (el: HTMLElement) => void) {
    const ov = document.createElement('div'); ov.className = 'overlay';
    ov.innerHTML = `<div class="gpanel">${html}<div class="pbtn close">關閉</div></div>`;
    this.hud.root.appendChild(ov);
    ov.addEventListener('pointerup', (e) => {
      const t = (e.target as HTMLElement).closest('[data-v]') as HTMLElement | null;
      if ((e.target as HTMLElement).classList.contains('close') || e.target === ov) { ov.remove(); this.resumeIfPaused(); return; }
      if (t) { onClick(t); ov.remove(); this.resumeIfPaused(); }
    });
    return ov;
  }
  // ---------- 練習模式：兩次擊球之間自由更換球手（正式比賽鎖定本場角色） ----------
  practice = false;
  enablePractice() {
    this.practice = true;
    const b = document.createElement('button'); b.className = 'practice-chg'; b.innerHTML = '<span>練習模式</span><b>更換球手</b>';
    this.hud.root.appendChild(b);
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (this.state !== 'aim') { this.hud.toast('球停止且尚未開始擊球時才能更換球手', 1200); return; }
      this.panel(`<h3>更換球手</h3><div class="grid chars">${CHARACTERS.map(c => `<div class="cell ${c.id === this.ch.id ? 'sel' : ''} ${c.artReady ? '' : 'dis'}" data-v="${c.id}" style="--c:${c.color}"><img src="${c.avatar}" alt=""><b>${c.name}</b><small>${c.type}</small></div>`).join('')}</div>`,
        (el) => { const id = el.dataset.v!; if (id !== this.ch.id) void this.swapCharacter(id); });
    });
  }
  async swapCharacter(id: string) {
    const c = charById(id); if (!c.artReady || this.state !== 'aim') return;
    const def = await (await fetch(c.anim)).json() as AtlasDef;
    await new Promise<void>(res => { const im = new Image(); im.onload = im.onerror = () => res(); im.src = def.atlas; });   // 先下載完成才替換，避免揮桿期間載入
    if (this.state !== 'aim') return;
    this.actorFront.dispose(); this.actorBack?.dispose(); this.actorBack = null; this.backOn = false; this.backWanted = false; this.backHold = 0;
    this.glow.update(0, 'IDLE', 0, null, true, 0);
    const cd = await loadChargeDef(c.anim);   // 換角色：只載入新角色的聚氣圖集
    if (cd) def.charge = cd;
    this.actor = this.actorFront = new SpriteActor(this.scene, def);
    this.actor.play(this.idleAnim());
    this.save.charId = c.id;
    await this.loadBackActor();
    this.save.charId = c.id; this.save.lineup = [c.id, ...(this.save.lineup || []).filter(x => x !== c.id)].slice(0, 3); writeSave(this.save);
    this.updateZones(); this.previewDirty = true; this.refreshHud();
    this.hud.toast(`${c.name} 上場！`, 1000);
  }
  // ---------- 背後打擊：只有在人物被遮擋的視角才切換 ----------
  private backOn = false; private backWanted = false; private backHold = 0;
  private async loadBackActor() {
    const c = charById(this.save.charId); if (!c.animBack) return;   // 背後視角只給玩家角色（電腦角色固定正面）
    const id = c.id;
    try {
      const def = await (await fetch(c.animBack)).json() as AtlasDef;
      await assets.load(def.atlas, 'hole').catch(() => null);
      if (charById(this.save.charId).id !== id) return;
      const sb = new SpriteActor(this.scene, def); sb.setVisible(false);
      if (this.sides.length) { this.sides[0].actorBack = sb; if (this.turn === 0) this.actorBack = sb; }
      else { if (this.actorBack) { sb.dispose(); return; } this.actorBack = sb; }
    } catch { /* 背後動畫載入失敗時維持一般視角 */ }
  }
  /** 依鏡頭與球手的相對角度選擇美術：
   *  球手站在球的左側、面向右方（擊球方向的右手邊）。鏡頭往球手背後轉超過約 27° → 背後打擊；
   *  正後方、正面、俯視 → 原本的正面打擊。加入遲滯區間避免在邊界來回切換。 */
  private updateBackView(camDir: Vector3, rH: Vector3) {
    const side = Vector3.Dot(camDir, rH);   // >0：鏡頭從球手背後看過去
    const th = this.backWanted ? 0.32 : 0.45;
    this.backWanted = this.camMode !== 'top' && side > th;
    const back = this.actorBack;
    if (!back) return;
    if (this.state === 'aim' && this.backWanted !== this.backOn && !this.actorFront.charge?.anim.showing && !this.actor.charge?.anim.showing) {
      const now = performance.now(); if (!this.backHold) this.backHold = now;
      if (now - this.backHold > 150) {
        this.backOn = this.backWanted; this.backHold = 0;
        const from = this.actor, to = this.backOn ? back : this.actorFront;
        to.play(from.animName || this.idleAnim()); from.setVisible(false); to.setVisible(true); to.setOpacity(1);
        this.actor = to;
      }
    } else this.backHold = 0;
  }
  // ---------- 對戰電腦 ----------
  /** 由 main 在建構後呼叫：建立電腦球手（獨立動畫圖集，預設隱藏），玩家先開球 */
  setupVersus(cfg: VersusConfig, cpuAtlas: AtlasDef) {
    this.vs = cfg;
    const cpuChar = charWithStats(charById(cfg.cpuId), autoAlloc(cfg.cpuId, CPU_PROG_LEVEL[cfg.level] ?? 25));   // 電腦：依難度的等級自動配點
    const cpuActor = new SpriteActor(this.scene, cpuAtlas); cpuActor.setVisible(false); cpuActor.play('address');
    const tee: V3 = [...this.ballPos];
    this.sides = [
      { cpu: false, char: this.playerChar(), name: this.save.name || charById(this.save.charId).name, actor: this.actor, actorFront: this.actorFront, actorBack: this.actorBack, ballPos: [...tee], prevPos: [...tee], strokes: 0, perfects: 0, longest: 0, skillUsed: 0, done: false, result: '', holed: false, stats: newStats() },
      { cpu: true, char: cpuChar, name: cpuChar.name, actor: cpuActor, actorFront: cpuActor, actorBack: null, ballPos: [...tee], prevPos: [...tee], strokes: 0, perfects: 0, longest: 0, skillUsed: 0, done: false, result: '', holed: false, stats: newStats() },
    ];
    this.turn = 0;
    const ob = this.otherBall = this.ball.clone('ball2');
    const m = new StandardMaterial('ball2Mat', this.scene); m.diffuseColor = Color3.FromHexString('#ffd3ea'); m.emissiveColor = new Color3(0.42, 0.3, 0.36); ob.material = m; ob.isVisible = false;
    this.hud.toast(`對戰電腦（${CPU_LEVEL[cfg.level].name}）：${cpuChar.name}　你先開球`, 2200);
    this.refreshHud();
  }
  /** 把目前出手者的資料存回 sides */
  private stash() {
    if (!this.sides.length) return;
    const sd = this.sides[this.turn];
    sd.ballPos = [...this.ballPos]; sd.prevPos = [...this.prevPos]; sd.strokes = this.strokes;
    sd.perfects = this.perfects; sd.longest = this.longest; sd.skillUsed = this.skillUsed; sd.stats = this.stats;
    sd.actor = this.actor; sd.actorFront = this.actorFront; sd.actorBack = this.actorBack;
  }
  private loadSide(i: number) {
    const cur = this.sides[this.turn];
    cur.actorFront.resetCharge(); cur.actorFront.setVisible(false); cur.actorBack?.setVisible(false);
    this.remoteCharge = null; this.glow?.update(0, 'IDLE', 0, null, true, 0);   // 換回合：不殘留聚氣與特效
    this.turn = i;
    const sd = this.sides[i];
    this.ballPos = [...sd.ballPos]; this.prevPos = [...sd.prevPos]; this.strokes = sd.strokes;
    this.perfects = sd.perfects; this.longest = sd.longest; this.skillUsed = sd.skillUsed; this.stats = sd.stats;
    this.actorFront = sd.actorFront; this.actorBack = sd.actorBack; this.actor = sd.actorFront;
    this.actor.resetCharge();
    this.backOn = false; this.backWanted = false; this.backHold = 0;
    this.actor.setVisible(true);
    this.itemOn = { acc: false, feather: false }; this.armed = null; this.cmd = []; this.cmdFail = false; this.skillChoice = undefined;
  }
  /** 依高爾夫規則：開球依順序；之後離洞較遠者先打；已完成者略過 */
  private pickTurn() {
    const live = this.sides.map((s, i) => ({ s, i })).filter(x => !x.s.done);
    if (!live.length) return this.turn;
    const teeing = live.filter(x => x.s.strokes === 0);
    if (teeing.length) return teeing[0].i;
    const c = this.hole.cup;
    live.sort((a, b) => Math.hypot(b.s.ballPos[0] - c.x, b.s.ballPos[2] - c.z) - Math.hypot(a.s.ballPos[0] - c.x, a.s.ballPos[2] - c.z));
    return live[0].i;
  }
  /** 電腦回合時停用玩家操作按鍵（半透明），回到玩家回合恢復 */
  private setCpuControls() {
    const off = this.locked, h = this.hud;
    for (const e of [h.shot, h.arrowL, h.arrowR, h.club, h.skillBtn, h.itemBtn] as HTMLElement[]) { e.style.opacity = off ? '0.45' : ''; e.style.pointerEvents = off ? 'none' : ''; }
  }
  /** 電腦出手：先用與輕鬆模式相同的瞄準計算找出理想球桿、方向與力量，再依難度加入人為誤差 */
  private updateCpu(dt: number) {
    this.cpuT -= dt; if (this.cpuT > 0) return;
    const L = CPU_LEVEL[this.vs!.level];
    if (this.cpuStage === 0) {
      this.skillChoice = null;                 // 電腦不使用特殊球技（不消耗玩家能量）
      this.computeEasy();
      this.heading += gauss() * L.head * Math.PI / 180 * (this.club.type === 'putter' ? 0.35 : 1);
      this.updateZones(); this.previewDirty = true; this.refreshHud();
      this.hud.cmdBox.innerHTML = `<div class="tip">電腦 <b>${this.sides[this.turn].name}</b> 使用 ${this.club.id} 瞄準中…</div>`;
      this.cpuStage = 1; this.cpuT = 0.8; return;
    }
    if (this.cpuStage === 1) {
      const ideal = this.easyPlan?.power ?? 70;
      // 推桿誤差較小（短距離的相對誤差若和長打相同，會讓電腦在果嶺上來回推不進）
      const putt = this.club.type === 'putter';
      const power = Math.max(2, Math.min(BAR.overStart, ideal * (1 + gauss() * L.power * (putt ? 0.6 : 1))));
      const w = this.zones[L.acc] * L.accK * (putt ? 0.35 : 1);
      const acc = BAR.center + Math.max(-w * 3, Math.min(w * 3, gauss() * w));
      this.meter.power = power; this.meter.accPos = acc;
      this.hud.setLock(power); this.hud.setStep(1); A.sfxTick(true);
      this.cpuStage = 2; this.cpuT = 0.45; return;
    }
    if (this.cpuStage === 2) { this.cpuStage = 3; this.doImpact(); }
  }
  private finishVersus() {
    this.state = 'done';
    const [p, c] = this.sides;
    // 勝負：先比總桿數，同桿再比技巧獎金 GP，兩者相同才平手（獎金不抵銷桿數）
    const cmp = compareSides({ strokes: p.strokes, holed: p.holed, gp: p.stats.gp, forfeit: this.forfeit }, { strokes: c.strokes, holed: c.holed, gp: c.stats.gp });
    const outcome: VersusResult['outcome'] = this.forfeit ? 'lose' : cmp < 0 ? 'win' : cmp > 0 ? 'lose' : 'draw';
    const sameScore = (p.holed ? p.strokes : 99 + p.strokes) === (c.holed ? c.strokes : 99 + c.strokes);
    const decided: VersusResult['decided'] = this.forfeit ? 'forfeit' : outcome === 'draw' ? 'draw' : sameScore ? 'gp' : 'strokes';
    this.save.energy = Math.min(300, this.save.energy + 40);
    writeSave(this.save);
    this.onFinish({
      strokes: p.strokes, par: this.hole.d.par, name: p.result || 'GIVE UP', perfects: p.perfects, longest: p.longest, skillUsed: p.skillUsed, holeInOne: p.holed && p.strokes === 1,
      stats: p.stats, charId: p.char.id, shotLog: this.shotLog, holed: p.holed,
      versus: { outcome, level: this.vs!.level, cpuName: c.name, cpuAvatar: c.char.avatar, cpuStrokes: c.strokes, cpuResult: c.result || '—', forfeit: this.forfeit,
        cpuCharId: c.char.id, cpuStats: c.stats, myName: p.name, decided },
    });
  }
  // ---------- 線上對戰 ----------
  /** 由 main 在進場後呼叫：依伺服器快照建立雙方（自己＋遠端對手），之後的回合與結果全部跟隨伺服器 */
  // ---------- 第八批：球技聚氣 ----------
  /** 目前出手者是否應該處於聚氣（每幀判斷；只在狀態改變時才觸發動畫與事件） */
  private chargeDesired(): boolean {
    const s = this.state;
    if (s !== 'aim' && s !== 'bar') return false;
    if (this.club.type === 'putter' || this.backOn) return false;
    if (this.isCpu || this.netWaitFinish) return false;            // 電腦不使用特殊球技
    if (this.isRemote) return !!this.remoteCharge && this.remoteCharge.uid === this.sides[this.turn].uid;
    return !!this.armed && this.energyNow >= this.armed.cost;
  }
  private updateCharge(dt: number) {
    const a = this.actor, c = a.charge;
    if (c) {
      const want = this.chargeDesired(), ph = c.anim.phase;
      if (want && (ph === 'IDLE' || ph === 'CANCELLING')) { if (c.anim.start()) this.onChargeChange(true); }
      else if (!want && (ph === 'CHARGING' || ph === 'CHARGED_HOLD')) { if (c.anim.cancel()) this.onChargeChange(false); }
      a.syncCharge(dt * 1000);
      if (c.anim.phase === 'IMPACT' && a.animName === 'swing' && a.idx >= 6) c.anim.shotStage('FOLLOW_THROUGH');
      if (c.anim.phase === 'CHARGING' || c.anim.phase === 'CANCELLING') this.perf.poke(400);
    }
    this.glow.low = this.perf.effective === 'saver';
    this.glow.update(dt, c?.anim.phase ?? 'IDLE', c?.anim.progress ?? 0, a.clubAnchorWorld(), c?.def.embeddedFx ?? true, a.h * 0.09);
  }
  /** 指定／取消球技（等同在球技選單點選；給輔助功能與自動測試使用） */
  armSkill(id: string | null) {
    if (this.state !== 'aim' || this.locked) return false;
    if (!id) { this.armed = null; this.skillChoice = null; this.cmd = []; this.renderCmd(); return true; }
    const s = SKILLS.find(k => k.id === id); if (!s || s.cost > this.energyNow) return false;
    this.armed = s; this.cmd = []; this.skillChoice = s; this.renderCmd(); return true;
  }
  private chargeSkill() { return this.isRemote ? SKILLS.find(k => k.id === this.remoteCharge?.skillId) || null : this.armed; }
  private onChargeChange(start: boolean) {
    if (start) { this.glow.setColor(this.chargeSkill()?.color || '#9fe6ff'); A.sfxUi('open'); this.haptic(8); }
    else A.sfxUi('back');
    this.sendCharge(start ? 'SKILL_CHARGE_START' : 'SKILL_CHARGE_CANCEL');
  }
  private onChargeCommit() { this.glow.burst(); this.sendCharge('SKILL_SHOT_COMMIT'); }
  /** 線上：只在狀態改變時送出一次事件（角色、球技、回合、序號、時間） */
  private sendCharge(type: ChargeEventType) {
    const room = this.net; if (!room || !this.ownTurn) return;
    const m = room.snap?.match;
    room.sendCharge({ type, uid: room.uid, charId: this.ch.id, skillId: this.armed?.id ?? null, turnId: m?.turn_id ?? null, seq: ++this.chargeSeq, at: Date.now() });
  }
  private onNetCharge(e: ChargeEvent) {
    const room = this.net; if (!room || this.disposed) return;
    if (e.type === 'SKILL_CHARGE_SYNC_REQ') {
      // 對手重新連線：若自己正在聚氣／保持，補送一次目前狀態
      const ph = this.actor.charge?.anim.phase;
      if (this.ownTurn && (ph === 'CHARGING' || ph === 'CHARGED_HOLD')) this.sendCharge('SKILL_CHARGE_START');
      return;
    }
    if (e.uid === room.uid) return;
    const m = room.snap?.match;
    if (!acceptChargeEvent(e, { turnId: m?.turn_id ?? null, turnUser: m?.turn_user ?? null, lastSeq: this.chargeLastSeq.get(e.uid) ?? -1 })) return;
    this.chargeLastSeq.set(e.uid, e.seq);
    if (e.type === 'SKILL_CHARGE_START') this.remoteCharge = { uid: e.uid, skillId: e.skillId };
    else if (e.type === 'SKILL_CHARGE_CANCEL') this.remoteCharge = null;
    // SKILL_SHOT_COMMIT：維持保持姿勢，等伺服器的正式擊球事件到達時才接續下桿（球只依權威結果飛行）
  }
  setupOnline(room: OnlineRoom, atlases: Record<string, AtlasDef>) {
    const snap = room.snap!, m = snap.match!;
    this.net = room;
    this.vs = { cpuId: '', level: 'normal' };
    this.wind = { dir: m.wind.dir, speed: m.wind.speed };
    const players = [...snap.players!].sort((a, b) => a.seat - b.seat);
    this.sides = players.map(pl => {
      const me = pl.user_id === room.uid;
      const actor = me ? this.actorFront : new SpriteActor(this.scene, atlases[pl.char_id]);
      if (!me) { actor.setVisible(false); actor.play('address'); }
      const ball = [...pl.ball] as V3;
      // 線上：角色能力使用開局時伺服器鎖定的能力快照（ability）
      return { cpu: false, remote: !me, uid: pl.user_id, char: charWithStats(charById(pl.char_id), (pl as any).ability), name: pl.nickname, actor, actorFront: actor, actorBack: me ? this.actorBack : null,
        ballPos: ball, prevPos: [...ball] as V3, strokes: pl.strokes, perfects: 0, longest: 0, skillUsed: 0, done: pl.done, result: pl.result || '', holed: pl.holed,
        stats: { ...normStats((pl as any).stats, ONLINE_RULE.energyStart), gp: (pl as any).gp ?? 0 } };
    });
    const mine = this.sides.findIndex(x => !x.remote);
    this.turn = mine;
    const t = this.netTurnIdx();
    if (t !== this.turn) this.loadSide(t); else { this.ballPos = [...this.sides[t].ballPos]; this.strokes = this.sides[t].strokes; this.stats = this.sides[t].stats; }
    const ob = this.otherBall = this.ball.clone('ball2');
    const mat = new StandardMaterial('ball2Mat', this.scene); mat.diffuseColor = Color3.FromHexString('#cfe6ff'); mat.emissiveColor = new Color3(0.3, 0.36, 0.45); ob.material = mat; ob.isVisible = false;
    room.onEvent = (e) => this.netQueue.push(e);
    room.onCharge = (e) => this.onNetCharge(e);
    room.onSnapshot = () => { this.netNeedsResync = true; };
    room.onConn = (st) => {
      const txt: Record<string, string> = { online: '已連線', connecting: '連線中…', reconnecting: '連線中斷，重新連線中…', offline: '網路已離線（恢復後自動同步）' };
      this.hud.toast(txt[st] || st, st === 'online' ? 1200 : 4000);
    };
    this.hud.toast(`線上對戰：房間 ${snap.room.code}（自由對戰：可自由開啟輕鬆模式）`, 2400);
    this.hud.setEasy(this.easy);
    this.clubIdx = this.recommendClub(); this.heading = this.autoHeading(); this.resetCamera(true);
    this.enterAim(); this.refreshHud();
  }
  private netTurnIdx() {
    const tu = this.net?.snap?.match?.turn_user;
    const i = this.sides.findIndex(x => x.uid === tu);
    this.netWaitFinish = !tu || this.net?.snap?.match?.status !== 'active';
    return i >= 0 ? i : this.turn;
  }
  /** 自己擊球：只送出操作，等伺服器算出正式結果後才播放揮桿與飛行 */
  private netShoot() {
    const room = this.net!;
    // 只送出玩家的操作（擊球點、方向指令、球技 ID）；球技是否成立、獎金金額一律由伺服器判定
    const input: ShotInput = { clubId: this.club.id, heading: this.heading, power: this.meter.power, accPos: this.meter.accPos, puttRange: this.puttRange,
      spinX: Math.round(this.spin.x * 1000) / 1000, spinY: Math.round(this.spin.y * 1000) / 1000, cmd: [...this.cmd], skillId: this.armed?.id ?? null, easy: this.easy };
    this.hud.cmdBox.innerHTML = '<div class="tip">送出擊球中…</div>';
    this.after(45, () => this.netResync(true));                     // 保險：長時間沒有回應就重新同步
    room.shoot(input).then(r => {
      if (this.disposed) return;
      if (r.ok && r.data.event) { this.playNetShot(r.data.event, r.data.version); return; }
      if (r.ok) { this.hud.toast('擊球已確認，正在同步…'); this.netResync(true); return; }
      this.hud.toast(room.errText(r.error), 2600);
      this.netResync(true);
    });
  }
  /** 播放一次正式擊球（自己或對手）：揮桿動畫 → 接觸影格時以伺服器軌跡取樣點發球 */
  private playNetShot(ev: any, version?: number) {
    if (this.netApplied.has(ev.shot_id)) return;
    this.netApplied.add(ev.shot_id);
    const room = this.net!;
    const idx = this.sides.findIndex(x => x.uid === ev.user_id);
    if (idx < 0) return;
    if (idx !== this.turn) { this.stash(); this.loadSide(idx); }
    this.ballPos = [...ev.start_pos] as V3;
    const ci = CLUBS.findIndex(c => c.id === ev.input.clubId); if (ci >= 0) this.clubIdx = ci;
    this.puttRange = ev.input.puttRange; this.heading = ev.input.heading;
    const o = ev.outcome;
    const res: SimResult = { ...o.res, samples: new Float32Array(o.res.samples) };
    this.netPending = ev;
    if (room.snap?.match) { const mm = room.snap.match; if (version) mm.version = version; mm.turn_user = ev.next_turn_user; mm.turn_id = ev.next_turn_id; }
    this.state = 'swing';
    this.prevPos = [...this.ballPos];
    this.resetCamera(true);
    this.actor.setVisible(true);
    const anim = this.club.type === 'putter' ? 'putt' : 'swing';
    const stBefore = this.stats;
    const stAfter = o.stats ? { ...normStats(o.stats, ONLINE_RULE.energyStart), gp: ev.gp ?? o.stats.gp } : stBefore;
    const startDist = Math.hypot(this.ballPos[0] - this.hole.cup.x, this.ballPos[2] - this.hole.cup.z);
    this.shotBonus = { events: o.bonus || [], gp: o.gpAdded || 0, stats: stAfter, early: 0, startDist, isPutt: this.club.type === 'putter', strokesAfter: ev.strokes };
    const sk = o.skill ? SKILLS.find(k => k.id === o.skill) || null : null;
    const ss = o.spinShot ? SPIN_SHOTS.find(k => k.id === o.spinShot) || null : null;
    const onEv = (e: string) => { if (e === 'contact') this.launch(res, o.grade as Grade, sk, ss); };
    if (this.actor.commitCharge(anim, onEv)) this.onChargeCommit(); else this.actor.play(anim, onEv);
    if (ev.user_id !== room.uid) this.remoteCharge = null;
  }
  /** 套用伺服器結果到該球員（下一桿前） */
  private netApplyPending() {
    const ev = this.netPending; this.netPending = null;
    const sd = this.sides.find(x => x.uid === ev.user_id); if (!sd) return;
    sd.ballPos = [...ev.outcome.final] as V3; sd.strokes = ev.strokes; sd.done = ev.done; sd.holed = ev.holed; sd.result = ev.result || sd.result;
    if (ev.outcome?.stats) sd.stats = { ...normStats(ev.outcome.stats, ONLINE_RULE.energyStart), gp: ev.gp ?? ev.outcome.stats.gp };
    if (sd === this.sides[this.turn]) { this.ballPos = [...sd.ballPos]; this.strokes = sd.strokes; this.stats = sd.stats; }
  }
  /** 閒置（瞄準）時依序處理伺服器事件 */
  private netProcess() {
    if (this.netNeedsResync && !this.netQueue.length) { this.netNeedsResync = false; this.netResync(false); return; }
    const e = this.netQueue.shift(); if (!e) return;
    if (e.type === 'shot') { if (!this.netApplied.has(e.payload.shot_id)) this.playNetShot(e.payload, e.version ?? undefined); return; }
    if (e.type === 'match_finish') { this.finishOnline(e.payload); return; }
    if (e.type === 'member_leave' && e.payload.user_id !== this.net!.uid) this.hud.toast('對手已離開房間', 2500);
  }
  /** 依權威快照重新同步（重連、逾時、版本跳號、回合衝突） */
  private netResync(fetch: boolean) {
    const room = this.net!;
    const go = () => {
      const snap = room.snap; if (!snap?.players || !snap.match) return;
      for (const pl of snap.players) {
        const sd = this.sides.find(x => x.uid === pl.user_id); if (!sd) continue;
        sd.ballPos = [...pl.ball] as V3; sd.strokes = pl.strokes; sd.done = pl.done; sd.holed = pl.holed; sd.result = pl.result || '';
        sd.stats = { ...normStats((pl as any).stats, ONLINE_RULE.energyStart), gp: (pl as any).gp ?? sd.stats.gp };   // 斷線重連：恢復正式獎金總額
      }
      if (snap.match.status !== 'active' && snap.result) { this.finishOnline({ winner: snap.result.winner, players: snap.result.summary.players, reason: snap.result.summary.reason, decided: snap.result.summary.decided }); return; }
      const i = this.netTurnIdx();
      // 斷線重連／權威快照：聚氣不屬於權威資料 → 對手聚氣歸零，再向對手要一次目前狀態（事件式，不輪詢）
      this.remoteCharge = null; for (const sd of this.sides) if (sd.remote) sd.actorFront.resetCharge();
      room.requestChargeSync();
      this.stash();
      if (i !== this.turn) this.loadSide(i);
      const sd = this.sides[this.turn]; this.ballPos = [...sd.ballPos]; this.strokes = sd.strokes; this.stats = sd.stats;
      this.clubIdx = this.recommendClub(); this.heading = this.autoHeading(); this.resetCamera(true); this.enterAim();
    };
    if (fetch) room.refresh().then(() => { if (!this.disposed) go(); }); else go();
  }
  private finishOnline(p: { winner: string | null; players: any[]; reason: string; decided?: string }) {
    if (this.state === 'done') return;
    this.state = 'done';
    this.hud.pendingClear();
    const room = this.net!;
    const me = p.players.find(x => x.user_id === room.uid) || {};
    const op = p.players.find(x => x.user_id !== room.uid) || {};
    const outcome: VersusResult['outcome'] = !p.winner ? 'draw' : p.winner === room.uid ? 'win' : 'lose';
    const sdMe = this.sides.find(x => !x.remote)!, sdOp = this.sides.find(x => x.remote);
    // 結算一律採用伺服器摘要中的 GP 與統計
    const myStats = { ...normStats(me.stats, 0), gp: me.gp ?? sdMe.stats.gp };
    const opStats = { ...normStats(op.stats, 0), gp: op.gp ?? sdOp?.stats.gp ?? 0 };
    const decided: VersusResult['decided'] = p.reason === 'forfeit' ? 'forfeit' : (p.decided as any) || (outcome === 'draw' ? 'draw' : 'strokes');
    this.onFinish({
      strokes: me.strokes ?? sdMe.strokes, par: this.hole.d.par, name: me.holed ? (me.result || 'PAR') : 'GIVE UP', perfects: myStats.perfects, longest: myStats.longestDrive, skillUsed: myStats.specials, holeInOne: !!me.holed && me.strokes === 1,
      stats: myStats, charId: me.char_id || sdMe.char.id, shotLog: this.shotLog, holed: !!me.holed,
      versus: { outcome, level: 'online', cpuName: op.nickname || '對手', cpuAvatar: charById(op.char_id || 'haneu').avatar, cpuStrokes: op.strokes ?? 0, cpuResult: op.holed ? (op.result || '') : 'GIVE UP', forfeit: p.reason === 'forfeit' && outcome === 'lose',
        cpuCharId: op.char_id || 'haneu', cpuStats: opStats, myName: me.nickname || sdMe.name, decided },
    });
  }
  private disposed = false;

  private resumeIfPaused() { if (this.state === 'paused') this.state = 'aim'; }
  openClubs() {
    if (this.state !== 'aim' || this.locked) return;
    this.panel(`<h3>選擇球桿</h3><div class="grid clubs">${CLUBS.map((c, i) => `<div class="cell ${i === this.clubIdx ? 'sel' : ''}" data-v="${i}"><b>${c.id}</b><small>${c.type === 'putter' ? '推桿' : (c.maxDist * YD).toFixed(0) + 'yd'}</small></div>`).join('')}</div>`,
      (el) => { this.clubIdx = +el.dataset.v!; this.syncSpinToClub(); this.previewDirty = true; this.updateZones(); this.refreshHud(); });
  }
  openSkills() {
    if (this.state !== 'aim' || this.locked) return;
    const e = this.energyNow;   // 線上：比賽內能量（伺服器記錄，雙方相同起始值）
    this.panel(`<h3>特殊球技　<small>能量 ${e}/300</small></h3><div class="grid skills">${SKILLS.map(s => `<div class="cell sk ${s.cost > e ? 'dis' : ''} ${this.armed?.id === s.id ? 'sel' : ''}" data-v="${s.id}" style="--c:${s.color}"><b>${s.name}${s.id === this.ch.skill || (this.ch.skill === 'cyclone' && s.id.startsWith('cyclone')) ? ' ★' : ''}</b><span>${s.cmd.map(a => ARROW_GLYPH[a]).join(' ')}</span><small>${s.desc}</small></div>`).join('')}<div class="cell" data-v="none"><b>取消球技</b></div></div>`,
      (el) => {
        const id = el.dataset.v!;
        if (id === 'none') { this.armed = null; this.skillChoice = null; if (this.easy) this.computeEasy(true); this.renderCmd(); this.previewDirty = true; this.updateZones(); return; }
        const s = SKILLS.find(x => x.id === id)!;
        if (s.cost > this.energyNow) { this.hud.toast('特殊能量不足'); return; }
        this.armed = s; this.cmd = []; this.skillChoice = s;
        if (this.easy) { this.computeEasy(true); this.updateZones(); this.previewDirty = true; }
        this.renderCmd();
        if (!this.easy) this.hud.toast(`力量鎖定後依序輸入 ${s.cmd.map(a => ARROW_GLYPH[a]).join('')}（方向鍵、WASD 或畫面方向鍵）`, 2600);
      });
  }
  openItems() {
    if (this.state !== 'aim' || this.locked) return;
    if (this.net) { this.hud.toast('線上對戰暫不開放道具（確保雙方公平）'); return; }
    this.panel(`<h3>道具（每洞限用）</h3><div class="grid items">${ITEMS.map(it => `<div class="cell ${(this.save.items[it.id] || 0) <= 0 ? 'dis' : ''}" data-v="${it.id}"><b>${it.name} ×${this.save.items[it.id] || 0}</b><small>${it.desc}</small></div>`).join('')}</div>`,
      (el) => {
        const id = el.dataset.v!; if ((this.save.items[id] || 0) <= 0) { this.hud.toast('數量不足'); return; }
        if (id === 'acc') { if (this.itemOn.acc) return; this.itemOn.acc = true; }
        if (id === 'feather') { if (this.itemOn.feather) return; this.itemOn.feather = true; }
        if (id === 'drink') this.save.energy = Math.min(300, this.save.energy + 100);
        this.save.items[id]--; writeSave(this.save); this.updateZones(); this.refreshHud();
        this.hud.toast(`使用 ${ITEMS.find(i => i.id === id)!.name}`);
      });
  }
  openPause() {
    const prev = this.state; if (prev === 'aim') this.state = 'paused';
    const st = this.save.settings;
    const ov = this.panel(`<h3>暫停</h3>
      <label class="opt">音效音量 <input type="range" min="0" max="1" step="0.05" value="${st.sfx}" id="o-sfx"></label>
      <label class="opt"><input type="checkbox" id="o-easy" ${st.easy ? 'checked' : ''}> 輕鬆模式（自動方向、建議力量、自動球技）</label>
      <label class="opt"><input type="checkbox" id="o-fx" ${st.shortFx ? 'checked' : ''}> 縮短特效演出</label>
      <label class="opt"><input type="checkbox" id="o-aim" ${st.showAim ? 'checked' : ''}> 顯示預估彈道</label>
      <label class="opt"><input type="checkbox" id="o-hap" ${st.haptics ? 'checked' : ''}> 震動回饋</label>
      <div class="row2"><div class="pbtn" data-v="restart">重新開始本洞</div><div class="pbtn" data-v="lobby">返回大廳</div></div>`,
      (el) => {
        if (el.dataset.v === 'restart') { this.onExit(); (window as any).__skygolfRestart?.(); }
        if (el.dataset.v === 'lobby') this.onExit();
      });
    const sv = () => { st.sfx = +(ov.querySelector('#o-sfx') as HTMLInputElement).value; st.shortFx = (ov.querySelector('#o-fx') as HTMLInputElement).checked; st.showAim = (ov.querySelector('#o-aim') as HTMLInputElement).checked; st.haptics = (ov.querySelector('#o-hap') as HTMLInputElement).checked; A.vol.sfx = st.sfx; const ez = (ov.querySelector('#o-easy') as HTMLInputElement).checked; if (ez !== this.easy) { this.toggleEasy(); } writeSave(this.save); this.previewDirty = true; };
    ov.addEventListener('input', sv); ov.addEventListener('change', sv);
  }

  private haptic(p: number | number[]) { if (this.save.settings.haptics && navigator.vibrate) try { navigator.vibrate(p); } catch { /* */ } }

  // ---------- 輸入 ----------
  private bindInput(canvas: HTMLCanvasElement) {
    const h = this.hud;
    const on = (el: EventTarget, ev: string, fn: (e: any) => void, opt?: any) => { el.addEventListener(ev, fn, opt); this.disposers.push(() => el.removeEventListener(ev, fn, opt)); };
    // 球場介面按鈕：按下即有音效（若該操作本身已有專屬音效則不重複）
    const tap = (el: HTMLElement, fn: (e: PointerEvent) => void) => (el.dataset.sfx = 'tap', on(el, 'pointerdown', (e: PointerEvent) => { A.uiAuto('click'); e.preventDefault(); e.stopPropagation(); el.classList.add('press'); setTimeout(() => el.classList.remove('press'), 120); fn(e); }));
    this.bindShotButton(on);
    this.bindSpinPanel(on);
    tap(h.view, () => { this.resetCamera(); this.hud.toast('視角已重置', 900); });
    tap(h.skip, () => this.skipFlight());
    tap(h.skillBtn, () => this.openSkills());
    tap(h.itemBtn, () => this.openItems());
    // 球桿：點一下切換下一支，長按開啟選單
    let clubTimer: any = 0, clubLong = false;
    h.club.dataset.sfx = 'tap'; on(h.club, 'pointerdown', (e: PointerEvent) => { A.uiAuto('click'); e.preventDefault(); e.stopPropagation(); clubLong = false; h.club.classList.add('press'); clubTimer = setTimeout(() => { clubLong = true; h.club.classList.remove('press'); this.openClubs(); }, 450); });
    const clubUp = (e: PointerEvent) => { e.preventDefault(); clearTimeout(clubTimer); h.club.classList.remove('press'); if (!clubLong && e.type === 'pointerup') this.cycleClub(1); clubLong = true; };
    on(h.club, 'pointerup', clubUp); on(h.club, 'pointercancel', clubUp); on(h.club, 'pointerleave', (e: PointerEvent) => { if (!clubLong) { clearTimeout(clubTimer); h.club.classList.remove('press'); clubLong = true; } void e; });
    const hold = (el: HTMLElement, d: number) => {
      el.dataset.sfx = 'tap';
      on(el, 'pointerdown', (e: PointerEvent) => { A.uiAuto('tab'); e.preventDefault(); e.stopPropagation(); if (this.state === 'aim') { this.heading += d * 0.3 * Math.PI / 180; this.previewDirty = true; this.easyPlan = null; } this.headHold = d; el.classList.add('press'); });
      const up = () => { this.headHold = 0; el.classList.remove('press'); };
      on(el, 'pointerup', up); on(el, 'pointercancel', up); on(el, 'pointerleave', up);
    };
    hold(h.arrowL, -1); hold(h.arrowR, 1);
    tap(h.icons.camera, () => this.cycleCam());
    tap(h.icons.chat, () => this.hud.toast('聊天於多人模式開放'));
    tap(h.easyBtn, () => this.toggleEasy());
    tap(h.icons.emote, () => { this.caddie.react('cheer'); this.hud.showText('♪', 'emote', 900); });
    tap(h.icons.settings, () => this.openPause());
    h.dpad.querySelectorAll('.dk').forEach(el => tap(el as HTMLElement, () => this.inputArrow((el as HTMLElement).dataset.k as Arrow)));
    tap(h.minimap, (e) => {
      if (this.state !== 'aim') return;
      const r = h.minimap.getBoundingClientRect(), mm = this.hole.d.minimap;
      const px = (e.clientX - r.left) / r.width * mm.w, py = (e.clientY - r.top) / r.height * mm.h;
      const x = (px - mm.ox) * mm.scale, z = (mm.oy - py) * mm.scale;
      this.heading = Math.atan2(x - this.ballPos[0], z - this.ballPos[2]); this.previewDirty = true;
    });
    // 鍵盤
    on(window, 'keydown', (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) this.shotPress(e.timeStamp); return; }
      if (e.code === 'Tab') { e.preventDefault(); this.cycleCam(); return; }
      if (e.repeat && !['KeyA', 'KeyD', 'KeyW', 'KeyS'].includes(e.code)) return;
      this.keys.add(e.code);
      const arr: Record<string, Arrow> = { ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R' };
      // 力量鎖定後：方向鍵與 WASD 都是方向指令（此時不調整方向與視角）
      const wasd: Record<string, Arrow> = { KeyW: 'U', KeyS: 'D', KeyA: 'L', KeyD: 'R' };
      if (this.state === 'bar' && this.meter.phase === 2 && (arr[e.code] || wasd[e.code])) { e.preventDefault(); if (!e.repeat) this.inputArrow(arr[e.code] || wasd[e.code]); return; }
      // 擊球點面板開啟時：方向鍵微調擊球點
      if (this.hud.spinPanelOpen && arr[e.code]) { e.preventDefault(); const k = 0.1, a = arr[e.code]; this.setSpin({ x: this.spin.x + (a === 'R' ? k : a === 'L' ? -k : 0), y: this.spin.y + (a === 'U' ? k : a === 'D' ? -k : 0) }); return; }
      if (e.code === 'KeyC' && this.state === 'aim') { this.setSpin({ x: 0, y: 0 }); this.hud.toast('擊球點已置中', 800); return; }
      if (e.code === 'KeyX' && this.state === 'aim') { if (this.hud.spinPanelOpen) this.closeSpin(); else this.openSpin(true); return; }
      if (arr[e.code]) e.preventDefault();
      if (e.code === 'KeyQ') this.cycleClub(-1);
      if (e.code === 'KeyE') this.cycleClub(1);
      if (e.code === 'KeyW') { this.camPitch = Math.min(0.9, this.camPitch + 0.05); }
      if (e.code === 'KeyS') { this.camPitch = Math.max(-0.25, this.camPitch - 0.05); }
      if (e.code === 'KeyR') this.resetCamera();
      if (e.code === 'Escape') this.openPause();
      if (e.code === 'Enter') this.skipFlight();
    });
    on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.code));
    // 觸控/滑鼠拖曳自由觀察、雙指縮放
    on(canvas, 'pointerdown', (e: PointerEvent) => { canvas.setPointerCapture(e.pointerId); this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY }); this.dragMoved = false; if (this.ptrs.size === 2) { const [a, b] = [...this.ptrs.values()]; this.pinch0 = Math.hypot(a.x - b.x, a.y - b.y); } });
    on(canvas, 'pointermove', (e: PointerEvent) => {
      const p = this.ptrs.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.camMode === 'free') this.freeDist = Math.max(12, Math.min(420, this.freeDist * (this.pinch0 / Math.max(1, d))));
        else this.camDist = Math.max(-1.5, Math.min(60, this.camDist - (d - this.pinch0) * 0.05));
        this.pinch0 = d; return;
      }
      if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 6) this.dragMoved = true;
      if (!this.dragMoved) return;
      if (this.camMode === 'free') {
        if (e.buttons === 2) { this.freeYaw += dx * 0.006; this.freePitch = Math.max(0.15, Math.min(1.45, this.freePitch + dy * 0.004)); return; }
        const k = this.freeDist / Math.max(300, innerHeight) * 1.6;
        const f = this.fwd(this.freeYaw), r = this.right(this.freeYaw);
        this.freeF.addInPlace(r.scale(-dx * k)).addInPlace(f.scale(dy * k));
        const b = this.hole.d.bounds; this.freeF.x = Math.max(b[0] - 100, Math.min(b[2] + 100, this.freeF.x)); this.freeF.z = Math.max(b[1] - 100, Math.min(b[3] + 100, this.freeF.z));
        return;
      }
      if (this.state === 'flight') return;
      this.lookMode = true;
      this.camYawOff += dx * 0.006;
      this.camPitch = Math.max(-0.3, Math.min(1.2, this.camPitch + dy * 0.004));
    });
    const up = (e: PointerEvent) => { this.ptrs.delete(e.pointerId); };
    on(canvas, 'pointerup', up); on(canvas, 'pointercancel', up);
    on(canvas, 'wheel', (e: WheelEvent) => { e.preventDefault(); if (this.camMode === 'free') this.freeDist = Math.max(12, Math.min(420, this.freeDist * Math.exp(e.deltaY * 0.0012))); else this.camDist = Math.max(-1.5, Math.min(60, this.camDist + e.deltaY * 0.01)); }, { passive: false });
    on(canvas, 'contextmenu', (e: Event) => e.preventDefault());
  }

  // ---------- 擊球點（SHOT 長按） ----------
  /** 設定擊球點：限制在單位圓內，更新 SHOT 準心、面板、精準區（外圍略縮小）與預估球路（節流更新） */
  setSpin(p: SpinPoint) {
    if (this.club.type === 'putter') p = { x: 0, y: 0 };
    this.spin = clampSpin(p);
    if (this.ownTurn && this.club.type !== 'putter' && this.state === 'aim') {
      const q = { x: Math.round(this.spin.x * 1000) / 1000, y: Math.round(this.spin.y * 1000) / 1000 };
      const o = this.save.spin;
      if (!o || o.x !== q.x || o.y !== q.y) {   // 只在玩家改變擊球點時寫入；拖曳中節流 600ms 寫一次本機存檔
        this.save.spin = q;
        clearTimeout(this.spinSaveT); this.spinSaveT = window.setTimeout(() => writeSave(this.save), 600);
      }
    }
    const r = this.spinR;
    this.hud.setShotSpin(this.spin.x, this.spin.y, r);
    const d = spinShotFor(this.spin);
    const hint = d ? `${d.name}：力量鎖定後輸入 ${d.cmd.map(a => ARROW_GLYPH[a]).join(' ')}` : r > 0 ? '強度 50% 以上可使用旋轉球指令' : '普通擊球';
    this.hud.setSpinPanel(this.spin.x, this.spin.y, r, r > 0 ? spinLabel(this.spin) : '中央', hint);
    if (this.state === 'aim') { this.updateZones(); this.previewDirty = true; if (!this.armed) this.renderCmd(); }
  }
  openSpin(sticky: boolean) {
    if (this.state !== 'aim' || this.locked) return;
    if (this.club.type === 'putter') { this.hud.toast('推桿不使用擊球點', 1000); return; }
    this.setSpin(this.spin);
    this.hud.openSpinPanel(sticky);
  }
  closeSpin() {
    if (!this.hud.spinPanelOpen) return;
    this.hud.closeSpinPanel();
    if (this.easy && this.state === 'aim') { this.easyPlan = null; this.computeEasy(true); this.updateZones(); }
    this.previewDirty = true; this.refreshHud();
  }
  /**
   * SHOT 按鈕：瞄準階段「放開時」才開始擊球（短按）；按住約 350ms 展開擊球點面板，並可直接拖曳準心。
   * 長按成立後不會觸發擊球。力量條進行中（第二、三下）一律在按下瞬間反應，不延遲判定。
   */
  private bindShotButton(on: (el: EventTarget, ev: string, fn: (e: any) => void, opt?: any) => void) {
    const b = this.hud.shot;
    let pid = -1, timer: any = 0, long = false, moved = false, sx = 0, sy = 0, base: SpinPoint = SPIN_CENTER;
    on(b, 'pointerdown', (e: PointerEvent) => {
      e.preventDefault(); e.stopPropagation();
      b.classList.add('press'); setTimeout(() => b.classList.remove('press'), 120);
      A.unlockAudio();
      if (this.state === 'aim' && !this.locked && this.club.type !== 'putter' && this.camMode !== 'free' && this.camMode !== 'top') {
        if (this.hud.spinPanelOpen) { this.closeSpin(); }
        pid = e.pointerId; long = false; moved = false; sx = e.clientX; sy = e.clientY; base = { ...this.spin };
        try { b.setPointerCapture(e.pointerId); } catch { /* 部分瀏覽器不支援 */ }
        clearTimeout(timer);
        timer = setTimeout(() => { if (pid !== e.pointerId) return; long = true; this.openSpin(false); this.haptic(15); }, 350);
        return;
      }
      this.shotPress(e.timeStamp);
    });
    on(b, 'pointermove', (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.hypot(dx, dy) > 6) moved = true;
      if (!long) return;
      const k = this.hud.spinScale();
      this.setSpin({ x: base.x + dx * k, y: base.y - dy * k });
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      pid = -1; clearTimeout(timer);
      try { b.releasePointerCapture(e.pointerId); } catch { /* */ }
      if (e.type === 'pointercancel') { if (long) this.closeSpin(); return; }
      if (!long) { this.shotPress(e.timeStamp); return; }
      // 有拖曳：放開即保存擊球點並收起；沒有拖曳：面板保持開啟，可點選球面或使用置中／確定
      if (moved) this.closeSpin(); else this.hud.openSpinPanel(true);
    };
    on(b, 'pointerup', end); on(b, 'pointercancel', end);
    on(b, 'contextmenu', (e: Event) => e.preventDefault());
  }
  /** 面板固定開啟時：直接點選／拖曳球面；置中、確定、關閉 */
  private bindSpinPanel(on: (el: EventTarget, ev: string, fn: (e: any) => void, opt?: any) => void) {
    const p = this.hud.spinPanel;
    let pid = -1;
    on(p, 'pointerdown', (e: PointerEvent) => {
      e.preventDefault(); e.stopPropagation();
      const a = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
      if (a) {
        if (a.dataset.a === 'center') { this.setSpin({ x: 0, y: 0 }); A.sfxTick(); return; }
        this.closeSpin(); A.sfxTick(true); return;
      }
      const q = this.hud.spinFromPoint(e.clientX, e.clientY);
      if (Math.hypot(q.x, q.y) > 1.35) return;
      pid = e.pointerId; try { p.setPointerCapture(e.pointerId); } catch { /* */ }
      this.setSpin(q);
    });
    on(p, 'pointermove', (e: PointerEvent) => { if (e.pointerId === pid) this.setSpin(this.hud.spinFromPoint(e.clientX, e.clientY)); });
    const up = (e: PointerEvent) => { if (e.pointerId === pid) pid = -1; };
    on(p, 'pointerup', up); on(p, 'pointercancel', up);
    on(p, 'contextmenu', (e: Event) => e.preventDefault());
  }

  togglePerfPanel(on = !this.perfPanel) {
    if (on && !this.perfPanel) this.perfPanel = new PerfPanel(this.hud.root, this.perf);
    if (!on && this.perfPanel) { this.perfPanel.close(); this.perfPanel = null; }
  }
  setPowerMode(m: PowerMode) { this.perf.setMode(m); }

  dispose() {
    this.disposed = true;
    this.disposers.forEach(d => d()); this.disposers = [];
    for (const sd of this.sides) if (sd.actorFront !== this.actorFront) { sd.actorFront.dispose(); sd.actorBack?.dispose(); }
    this.perfPanel?.close(); this.perfPanel = null;
    this.glow?.dispose();
    this.perf.dispose();
    this.engine.stopRenderLoop();
    // 主動釋放 WebGL Context：避免反覆進出球場時舊 Context 等待 GC 才回收（手機 Context 數量有上限）
    const gl = (this.engine as any)._gl as WebGLRenderingContext | undefined;
    this.scene.dispose(); this.engine.dispose();
    try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* 已釋放 */ }
    this.hud.unbindLayout(); this.hud.root.remove();
  }
}
