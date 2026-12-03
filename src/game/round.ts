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
import { ShotMeter, zonesFor, planShot, BAR, Grade, Zones } from './shot';
import { FxSprites } from './fx';
import { SpriteActor, AtlasDef, SimpleBillboard } from './sprite';
import { CLUBS, CHARACTERS, charById, SKILLS, SkillDef, Arrow, ARROW_GLYPH, ClubDef, ITEMS, YD } from '../data/gameData';
import { Hud } from '../ui/hud';
import { SaveData, writeSave } from '../save';
import * as A from '../audio';

export interface HoleResult { strokes: number; par: number; name: string; perfects: number; longest: number; skillUsed: number; holeInOne: boolean }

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
  itemOn = { acc: false, feather: false };
  camYawOff = 0; camPitch = 0; camDist = 0; lookMode = false; camMode: 'normal' | 'low' | 'top' | 'free' = 'normal';
  freeF = new Vector3(); freeYaw = 0; freeDist = 70; freePitch = 0.75;
  easyPlan: { power: number; heading: number; skill: SkillDef | null } | null = null;
  skillChoice: SkillDef | null | undefined = undefined;
  camPos = new Vector3(); camTgt = new Vector3();
  camCfg = { back: 2.75, up: 1.42, side: 0.3, pitch: 11, putBack: 2.6, putUp: 1.25, putPitch: 14 };
  play: { res: SimResult; t: number; grade: Grade; skill: SkillDef | null; landed: boolean; evIdx: number } | null = null;
  perfects = 0; longest = 0; skillUsed = 0;
  puttRange = 30;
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
  }

  get ch() { return charById(this.save.charId); }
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
    const pm = 1 + (this.ch.stats.power - 5) * 0.018;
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
    this.cmd = [];
    this.easyPlan = null; this.skillChoice = undefined;
    if (this.easy) this.computeEasy();
    this.updateZones();
    this.refreshHud();
    this.previewDirty = true;
    this.showSlope(this.lie === Mat.GREEN);
    if (this.tutorial) this.hud.cmdBox.innerHTML = `<div class="tip">按 <b>SHOT</b>（或空白鍵）開始 → 再按一次鎖定力量 → 游標回到左側<b class="gold">金色精準區</b>時按第三次</div>`;
    else this.renderCmd();
  }
  private updateZones() {
    this.zones = zonesFor(this.club, this.ch, this.lie, false, this.itemOn.acc);
    this.hud.setZones(this.zones, BAR.center);
    this.hud.setGuide(this.easyPlan ? this.easyPlan.power : this.club.type === 'putter' ? Math.min(100, this.toCup() / this.puttRange * 100) : null);
  }

  shotPress(ts: number) {
    A.unlockAudio();
    if (this.state === 'flight') { return; }
    if (this.state === 'aim') {
      if (this.camMode === 'free' || this.camMode === 'top') { this.camMode = 'normal'; this.hud.toast('返回擊球視角', 800); return; }
      this.state = 'bar'; this.meter.start(ts); this.hud.setStep(0); A.sfxTick();
      this.lookMode = false; this.camYawOff = 0;
      if (this.easy && this.easyPlan?.skill) { this.armed = this.easyPlan.skill; this.cmd = [...this.armed.cmd]; }
      if (this.armed) this.renderCmd();
      this.haptic(10);
      return;
    }
    if (this.state !== 'bar') return;
    if (this.meter.phase === 1) {
      this.meter.lock(ts); this.hud.setLock(this.meter.power); this.hud.setStep(1); A.sfxTick(true); this.haptic(10);
      this.previewDirty = true;
      const over = this.meter.power > BAR.overStart;
      if (over) { this.zones = zonesFor(this.club, this.ch, this.lie, true, this.itemOn.acc); this.hud.setZones(this.zones, BAR.center); }
      return;
    }
    if (this.meter.phase === 2) {
      if (this.meter.rising(ts)) return; // 游標仍在前往 100% 途中，忽略誤觸
      this.meter.impact(ts); this.doImpact();
    }
  }

  private doImpact() {
    this.hud.setStep(2);
    const off = this.meter.accPos - BAR.center;
    let skill: SkillDef | null = null;
    const sk = this.armed;
    if (sk && this.club.type !== 'putter') {
      const ok = this.cmd.length === sk.cmd.length && this.cmd.every((c, i) => c === sk.cmd[i]);
      if (ok && this.meter.power >= 80 && this.save.energy >= sk.cost) skill = sk;
    }
    // 輕鬆模式：GREAT 以上也能發動球技
    const easyOff = this.easy && skill && Math.abs(off) <= this.zones.great ? Math.sign(off) * Math.min(Math.abs(off), this.zones.perfect) : off;
    const plan = planShot({
      pos: this.ballPos, heading: this.heading, club: this.club, ch: this.ch, lie: this.lie,
      power: this.meter.power, accOffset: skill ? easyOff : off, zones: this.zones, skill, windFeather: this.itemOn.feather,
    });
    const usedSkill = skill && plan.grade === 'PERFECT' ? skill : null;
    const wind: [number, number] = [Math.sin(this.wind.dir) * this.wind.speed, Math.cos(this.wind.dir) * this.wind.speed];
    const res = simulate({ pos: [...this.ballPos], vel: plan.vel, spin: plan.spin, wind, fx: plan.fx, terrain: this.hole });
    this.state = 'swing';
    this.prevPos = [...this.ballPos];
    // 揮桿動畫 → 接觸事件才發球
    const anim = this.club.type === 'putter' ? 'putt' : 'swing';
    this.actor.play(anim, (e) => {
      if (e === 'contact') this.launch(res, plan.grade, usedSkill);
    });
  }

  private launch(res: SimResult, grade: Grade, skill: SkillDef | null) {
    this.strokes++;
    this.save.stats.shots++;
    if (this.tutorial && this.save.stats.shots >= 3) this.tutorial = false;
    const isPutt = this.club.type === 'putter';
    this.save.energy = Math.min(300, this.save.energy + (grade === 'PERFECT' ? 30 : 10));
    if (skill) { this.save.energy -= skill.cost; this.skillUsed++; }
    if (grade === 'PERFECT') this.perfects++, this.save.stats.perfect++;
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
    if (grade === 'PERFECT' && !isPutt) {
      this.hud.showText('<img class="skyshot-art" src="art/ui/text/skyshot.webp" alt="SKY SHOT!">', 'skyshot', this.save.settings.shortFx ? 900 : 1600);
      this.burst(gp.add(new Vector3(0, 0.2, 0)), '#ffd86b', 180, 0.6, 9);
      this.haptic([20, 30, 40]);
    } else this.hud.showText(label[grade], 'grade g-' + grade.toLowerCase(), 1100);
    if (skill) {
      this.hud.showText(`<span>${skill.name}</span>`, 'skillname', 1500);
      this.burst(gp.add(new Vector3(0, 0.5, 0)), skill.color, 260, 0.9, 14);
    }
    this.play = { res, t: 0, grade, skill, landed: false, evIdx: 0 };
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
    this.renderCmd();
    this.refreshHud();
  }

  private finishFlight() {
    const p = this.play!; const res = p.res;
    this.trail?.stop();
    const dist = Math.hypot(res.final[0] - this.prevPos[0], res.final[2] - this.prevPos[2]);
    if (this.club.id === '1W' && res.end === 'rest') this.longest = Math.max(this.longest, dist);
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
    this.state = 'done';
    this.save.energy = Math.min(300, this.save.energy + 40);
    writeSave(this.save);
    this.onFinish({ strokes: this.strokes, par: this.hole.d.par, name, perfects: this.perfects, longest: this.longest, skillUsed: this.skillUsed, holeInOne: holed && this.strokes === 1 });
  }
  private after(sec: number, fn: () => void) { this.state = 'wait'; this.waitT = sec; this.waitNext = fn; }


  get easy() { return !!this.save.settings.easy; }
  toggleEasy() {
    this.save.settings.easy = !this.save.settings.easy; writeSave(this.save);
    this.hud.setEasy(this.easy);
    this.hud.toast(this.easy ? '輕鬆模式：自動瞄準、建議力量、自動球技' : '已關閉輕鬆模式', 1600);
    if (this.state === 'aim') { this.easyPlan = null; this.armed = null; this.cmd = []; if (this.easy) this.computeEasy(); this.updateZones(); this.previewDirty = true; this.renderCmd(); this.refreshHud(); }
  }
  cycleClub(d: number) {
    if (this.state !== 'aim') return;
    this.clubIdx = (this.clubIdx + d + CLUBS.length) % CLUBS.length;
    if (this.easy) this.computeEasy(true);
    this.previewDirty = true; this.updateZones(); this.refreshHud();
    this.hud.toast(this.club.name, 700);
    if (this.actor.animName === 'address' || this.actor.animName === 'puttAddress') this.actor.play(this.idleAnim());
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
    const reach = putt ? dist : club.maxDist * (1 + (this.ch.stats.power - 5) * 0.018) * this.lieMul();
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
    if (!putt && this.skillChoice === undefined && this.save.energy >= 100) {
      const hd = Math.atan2(target[0] - b[0], target[1] - b[2]);
      const head = -(wind[0] * Math.sin(hd) + wind[1] * Math.cos(hd));
      const pick = (id: string) => SKILLS.find(s => s.id === id) || null;
      if (toPin && dist > 50) skill = pick('comet');
      else if (head > 2.5) skill = pick('thunder');
      else if (!toPin && lie === Mat.TEE) skill = pick('dragon');
    }
    const zones = zonesFor(club, this.ch, lie, false, false);
    let heading = Math.atan2(target[0] - b[0], target[1] - b[2]);
    const tDist = Math.hypot(target[0] - b[0], target[1] - b[2]);
    let power = Math.min(100, Math.max(5, tDist / reach * 100 * (putt ? 1.05 : 1)));
    let best = { err: 1e9, heading, power };
    for (let it = 0; it < 6; it++) {
      const pl = planShot({ pos: b, heading, club, ch: this.ch, lie, power, accOffset: 0, zones, skill, windFeather: false });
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
      if (dir !== 0 && s === 'aim') {
        this.headHoldT += dt; this.easyPlan = null;
        const rate = (this.onGreen ? 10 : 18) * Math.min(4, 1 + this.headHoldT * 2) * Math.PI / 180;
        this.heading += dir * rate * dt; this.previewDirty = true;
      } else this.headHoldT = 0;
    }
    if (s === 'swing' || s === 'aim' || s === 'bar' || s === 'flight' || s === 'wait') this.actor.update(dt * 1000);
    this.fx.update(dt);
    if (s === 'flight' && this.play) this.updateFlight(dt);
    if (s === 'wait') { this.waitT -= dt; if (this.waitT <= 0 && this.waitNext) { const f = this.waitNext; this.waitNext = null; f(); } }
    if ((s === 'aim' || s === 'bar') && this.previewDirty && now - this.previewT > 90) { this.previewT = now; this.previewDirty = false; this.buildPreview(); this.refreshHud(); }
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
    const plan = planShot({ pos: this.ballPos, heading: this.heading, club, ch: this.ch, lie: this.lie, power, accOffset: 0, zones: this.zones, skill: sk, windFeather: this.itemOn.feather });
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
    const col = Color3.FromHexString(sk ? sk.color : '#8ff4ff');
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
    this.hud.setMarker(p.x * sc, p.y * sc, `${(this.landDist * YD).toFixed(0)}yd`, Math.abs(e) >= 0.5 ? `${e > 0 ? '↑' : '↓'}${Math.abs(e).toFixed(1)}yd` : '');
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
    h.setBoard([{ name: this.save.name || this.ch.name, avatar: this.ch.avatar || 'art/ui/av_haneu.webp', score: `${this.strokes}`, me: true }]);
    const est = this.club.type === 'putter' ? this.puttRange : this.club.maxDist * (1 + (this.ch.stats.power - 5) * 0.018) * (this.lie === Mat.BUNKER && this.club.id === 'SW' ? 0.9 : ({ 0: 1 } as any)[0] * (this.lieMul()));
    h.setDist(this.toCup(), c.y - (b[1] - R), CLUBS[this.recommendClub()].id, est);
    h.setClub(this.club.id);
    h.setEnergy(this.save.energy);
    h.itemBadge.textContent = String(Object.values(this.save.items).reduce((a, v) => a + v, 0));
    const tags: string[] = [MAT_NAME[this.lie]];
    if (this.lie !== Mat.TEE && this.lie !== Mat.FAIRWAY && this.lie !== Mat.GREEN) tags.push(`力量 ${Math.round(this.lieMul() * 100)}%`);
    if (this.itemOn.acc) tags.push('精準藥劑'); if (this.itemOn.feather) tags.push('無風');
    if (this.club.type === 'putter') tags.push(`推桿範圍 ${(this.puttRange * YD).toFixed(0)}yd`);
    h.lie.textContent = tags.join('・');
    h.barInfo.textContent = this.club.type === 'putter' ? `指引線＝到洞平地力量 ${Math.min(100, this.toCup() / this.puttRange * 100).toFixed(0)}%` : `${this.club.name}　最大 ${(est * YD).toFixed(0)}yd`;
  }
  private lieMul() { const m = this.lie; return m === Mat.ROUGH ? 0.86 : m === Mat.DEEP ? 0.72 : m === Mat.BUNKER ? 0.62 : m === Mat.BEACH ? 0.65 : m === Mat.FRINGE ? 0.97 : 1; }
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
  renderCmd() {
    const sk = this.armed;
    if (!sk) { this.hud.cmdBox.innerHTML = ''; this.hud.dpad.classList.remove('on'); return; }
    const seq = sk.cmd.map((a, i) => `<i class="${i < this.cmd.length ? (this.cmd[i] === a ? 'ok' : 'ng') : ''}">${ARROW_GLYPH[a]}</i>`).join('');
    this.hud.cmdBox.innerHTML = `<div class="sk" style="--c:${sk.color}"><b>${sk.name}</b><span class="seq">${seq}</span><small>${this.easy ? '輕鬆模式：已自動輸入指令・力量 80%↑ ＋ GREAT 以上發動' : '力量 80%↑ ＋ PERFECT 發動'}　能量 ${sk.cost}</small></div>`;
    this.hud.dpad.classList.toggle('on', !this.easy);
  }
  inputArrow(a: Arrow) {
    if (!this.armed || (this.state !== 'bar' && this.state !== 'aim')) return;
    if (this.cmd.length >= this.armed.cmd.length) this.cmd = [];
    this.cmd.push(a); A.sfxTick(this.cmd[this.cmd.length - 1] === this.armed.cmd[this.cmd.length - 1]);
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
    const c = this.ch; if (!c.animBack) return;
    const id = c.id;
    try {
      const def = await (await fetch(c.animBack)).json() as AtlasDef;
      await assets.load(def.atlas, 'hole').catch(() => null);
      if (this.ch.id !== id || this.actorBack) return;
      this.actorBack = new SpriteActor(this.scene, def);
      this.actorBack.setVisible(false);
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
    if (this.state === 'aim' && this.backWanted !== this.backOn) {
      const now = performance.now(); if (!this.backHold) this.backHold = now;
      if (now - this.backHold > 150) {
        this.backOn = this.backWanted; this.backHold = 0;
        const from = this.actor, to = this.backOn ? back : this.actorFront;
        to.play(from.animName || this.idleAnim()); from.setVisible(false); to.setVisible(true); to.setOpacity(1);
        this.actor = to;
      }
    } else this.backHold = 0;
  }
  private resumeIfPaused() { if (this.state === 'paused') this.state = 'aim'; }
  openClubs() {
    if (this.state !== 'aim') return;
    this.panel(`<h3>選擇球桿</h3><div class="grid clubs">${CLUBS.map((c, i) => `<div class="cell ${i === this.clubIdx ? 'sel' : ''}" data-v="${i}"><b>${c.id}</b><small>${c.type === 'putter' ? '推桿' : (c.maxDist * YD).toFixed(0) + 'yd'}</small></div>`).join('')}</div>`,
      (el) => { this.clubIdx = +el.dataset.v!; this.previewDirty = true; this.updateZones(); this.refreshHud(); });
  }
  openSkills() {
    if (this.state !== 'aim') return;
    const e = this.save.energy;
    this.panel(`<h3>特殊球技　<small>能量 ${e}/300</small></h3><div class="grid skills">${SKILLS.map(s => `<div class="cell sk ${s.cost > e ? 'dis' : ''} ${this.armed?.id === s.id ? 'sel' : ''}" data-v="${s.id}" style="--c:${s.color}"><b>${s.name}${s.id === this.ch.skill || (this.ch.skill === 'cyclone' && s.id.startsWith('cyclone')) ? ' ★' : ''}</b><span>${s.cmd.map(a => ARROW_GLYPH[a]).join(' ')}</span><small>${s.desc}</small></div>`).join('')}<div class="cell" data-v="none"><b>取消球技</b></div></div>`,
      (el) => {
        const id = el.dataset.v!;
        if (id === 'none') { this.armed = null; this.skillChoice = null; if (this.easy) this.computeEasy(true); this.renderCmd(); this.previewDirty = true; this.updateZones(); return; }
        const s = SKILLS.find(x => x.id === id)!;
        if (s.cost > this.save.energy) { this.hud.toast('特殊能量不足'); return; }
        this.armed = s; this.cmd = []; this.skillChoice = s;
        if (this.easy) { this.computeEasy(true); this.updateZones(); this.previewDirty = true; }
        this.renderCmd();
        if (!this.easy) this.hud.toast(`擊球時依序輸入 ${s.cmd.map(a => ARROW_GLYPH[a]).join('')}（方向鍵或畫面方向盤）`, 2600);
      });
  }
  openItems() {
    if (this.state !== 'aim') return;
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
    const tap = (el: HTMLElement, fn: (e: PointerEvent) => void) => on(el, 'pointerdown', (e: PointerEvent) => { e.preventDefault(); e.stopPropagation(); el.classList.add('press'); setTimeout(() => el.classList.remove('press'), 120); fn(e); });
    tap(h.shot, (e) => this.shotPress(e.timeStamp));
    tap(h.view, () => { this.resetCamera(); this.hud.toast('視角已重置', 900); });
    tap(h.skip, () => this.skipFlight());
    tap(h.skillBtn, () => this.openSkills());
    tap(h.itemBtn, () => this.openItems());
    // 球桿：點一下切換下一支，長按開啟選單
    let clubTimer: any = 0, clubLong = false;
    on(h.club, 'pointerdown', (e: PointerEvent) => { e.preventDefault(); e.stopPropagation(); clubLong = false; h.club.classList.add('press'); clubTimer = setTimeout(() => { clubLong = true; h.club.classList.remove('press'); this.openClubs(); }, 450); });
    const clubUp = (e: PointerEvent) => { e.preventDefault(); clearTimeout(clubTimer); h.club.classList.remove('press'); if (!clubLong && e.type === 'pointerup') this.cycleClub(1); clubLong = true; };
    on(h.club, 'pointerup', clubUp); on(h.club, 'pointercancel', clubUp); on(h.club, 'pointerleave', (e: PointerEvent) => { if (!clubLong) { clearTimeout(clubTimer); h.club.classList.remove('press'); clubLong = true; } void e; });
    const hold = (el: HTMLElement, d: number) => {
      on(el, 'pointerdown', (e: PointerEvent) => { e.preventDefault(); e.stopPropagation(); if (this.state === 'aim') { this.heading += d * 0.3 * Math.PI / 180; this.previewDirty = true; this.easyPlan = null; } this.headHold = d; el.classList.add('press'); });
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
      if (arr[e.code]) { e.preventDefault(); this.inputArrow(arr[e.code]); }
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

  togglePerfPanel(on = !this.perfPanel) {
    if (on && !this.perfPanel) this.perfPanel = new PerfPanel(this.hud.root, this.perf);
    if (!on && this.perfPanel) { this.perfPanel.close(); this.perfPanel = null; }
  }
  setPowerMode(m: PowerMode) { this.perf.setMode(m); }

  dispose() {
    this.disposers.forEach(d => d()); this.disposers = [];
    this.perfPanel?.close(); this.perfPanel = null;
    this.perf.dispose();
    this.engine.stopRenderLoop();
    // 主動釋放 WebGL Context：避免反覆進出球場時舊 Context 等待 GC 才回收（手機 Context 數量有上限）
    const gl = (this.engine as any)._gl as WebGLRenderingContext | undefined;
    this.scene.dispose(); this.engine.dispose();
    try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* 已釋放 */ }
    this.hud.unbindLayout(); this.hud.root.remove();
  }
}
