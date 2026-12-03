// 全域效能管理器（Performance Manager）
// 職責：
//  1. 依遊戲狀態決定 FPS 上限，並以自有排程取代 Babylon runRenderLoop（低 FPS 時用 setTimeout 休眠，不讓 rAF 每秒空轉 60～120 次）
//  2. 頁面隱藏時完全停止排程；回到前景時重設時間基準，不補算背景經過的時間
//  3. DPR 上限（手機 1.5／桌面 2.0，依省電模式調整），3D 與 2D UI 分離：只調整 WebGL 畫布解析度，DOM 介面不受影響
//  4. 自適應渲染比例 100%／85%／75%／65%：依持續幀率判斷、有冷卻時間，擊球操作期間（力量條、揮桿、飛行）不切換
//  5. 收集診斷數據（Draw Calls、三角形、貼圖、CPU 幀時間、GPU 幀時間〔裝置支援時〕），供診斷面板每秒讀取
import { Engine, Scene } from './bjs';
import { EngineInstrumentation } from '@babylonjs/core/Instrumentation/engineInstrumentation';
import '@babylonjs/core/Engines/Extensions/engine.query';   // GPU 計時查詢（EXT_disjoint_timer_query）

export type PowerMode = 'auto' | 'saver' | 'balanced' | 'high';
export type PerfState = 'aimIdle' | 'aimActive' | 'bar' | 'swing' | 'flight' | 'stopped' | 'paused' | 'waitOpponent' | 'result';

/** 各模式、各狀態的 FPS 上限（初始值依任務規格；力量條與飛行在所有模式維持流暢） */
const FPS: Record<Exclude<PowerMode, 'auto'>, Record<PerfState, number>> = {
  balanced: { aimIdle: 15, aimActive: 30, bar: 60, swing: 30, flight: 60, stopped: 15, paused: 10, waitOpponent: 10, result: 15 },
  saver: { aimIdle: 10, aimActive: 24, bar: 60, swing: 30, flight: 30, stopped: 10, paused: 5, waitOpponent: 5, result: 10 },
  high: { aimIdle: 30, aimActive: 60, bar: 60, swing: 60, flight: 60, stopped: 30, paused: 15, waitOpponent: 15, result: 30 },
};
const SCALES = [1, 0.85, 0.75, 0.65];

export const isMobileDevice = () => matchMedia('(pointer:coarse)').matches || Math.min(innerWidth, innerHeight) < 600;

export interface PerfSnapshot {
  mode: PowerMode; effectiveMode: string; state: PerfState; targetFps: number;
  fps: number; frameMsAvg: number; cpuMsAvg: number; gpuMs: number | '裝置不支援' | '未開啟';
  drawCalls: number; triangles: number; activeMeshes: number;
  renderW: number; renderH: number; cssW: number; cssH: number; dpr: number; dprCap: number; renderScale: number;
  textures: number; gpuTextures: number; textureMB: number; geometries: number; materials: number;
  physics: string; animations: number; realtimeChannels: number | '未使用'; netRequests: number;
  hidden: boolean; renders: number; skippedWakeups: number;
}

export class PerfManager {
  readonly mobile = isMobileDevice();
  mode: PowerMode; state: PerfState = 'aimIdle';
  renders = 0; private wakeups = 0; skipped = 0;
  private running = false; private last = 0; private lastRender = 0;
  private timer: any = 0; private raf = 0;
  private activeUntil = 0;
  private scaleIdx = 0; private pendingScale = -1; private lastScaleChange = 0;
  private winStart = 0; private winFrames = 0; private winCpu = 0; private lowWin = 0; private goodWin = 0;
  private cpuAvg = 0; private frameAvg = 0; private fpsNow = 0; private fpsWinT = 0; private fpsWinN = 0;
  private gpuUnsupported = false;
  private dc = 0; private tri = 0; private active = 0; private gpuTextures = 0;
  private instr: EngineInstrumentation | null = null;
  private disposers: (() => void)[] = [];
  /** 由外部提供：物理（擊球模擬）狀態與動畫數量，僅用於診斷顯示 */
  info: () => { physics: string; animations: number } = () => ({ physics: '—', animations: 0 });

  constructor(private engine: Engine, private scene: Scene, mode: PowerMode, private tick: (dt: number, now: number) => void) {
    this.mode = mode;
    this.applyDpr();
    const vis = () => { if (document.hidden) this.sleep(); else this.wake(); };
    document.addEventListener('visibilitychange', vis);
    const rs = () => { this.applyDpr(); this.engine.resize(); this.requestRender(); };
    addEventListener('resize', rs);
    this.disposers.push(() => document.removeEventListener('visibilitychange', vis), () => removeEventListener('resize', rs));
  }

  // ---------- 模式與解析度 ----------
  get effective(): Exclude<PowerMode, 'auto'> { return this.mode === 'auto' ? (this.mobile ? 'balanced' : 'high') : this.mode; }
  get dprCap() {
    const e = this.effective;
    if (e === 'saver') return this.mobile ? 1.0 : 1.25;
    if (e === 'high') return 2.0;
    return this.mobile ? 1.5 : 2.0;
  }
  get renderScale() { return SCALES[this.scaleIdx]; }
  /** 只設定一次 hardwareScaling（不與 CSS 尺寸重複套用 DPR，避免解析度異常放大） */
  private applyDpr() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);
    this.engine.setHardwareScalingLevel(1 / (dpr * this.renderScale));
  }
  setMode(m: PowerMode) { this.mode = m; this.scaleIdx = 0; this.applyDpr(); this.engine.resize(); this.requestRender(); }

  // ---------- 狀態 ----------
  setState(s: PerfState) { if (this.state !== s) { this.state = s; this.requestRender(); } }
  /** 玩家操作（拖曳、調整方向、換桿等）：瞄準階段暫時提高到 aimActive 的 FPS */
  poke(ms = 1500) { this.activeUntil = performance.now() + ms; this.requestRender(); }
  get targetFps() {
    let s = this.state;
    if (s === 'aimIdle' && performance.now() < this.activeUntil) s = 'aimActive';
    return FPS[this.effective][s];
  }
  private get interactive() { return this.state === 'bar' || this.state === 'swing' || this.state === 'flight'; }

  // ---------- 排程 ----------
  start() { if (this.running) return; this.running = true; this.last = this.lastRender = performance.now(); this.schedule(); }
  private sleep() { clearTimeout(this.timer); cancelAnimationFrame(this.raf); this.timer = 0; this.raf = 0; }
  private wake() { if (!this.running) return; this.last = this.lastRender = performance.now(); this.sleep(); this.schedule(true); }
  /** 立即安排下一幀（例如狀態改變、輸入），不必等到原本的休眠結束 */
  requestRender() { if (!this.running || document.hidden) return; if (this.timer) { clearTimeout(this.timer); this.timer = 0; this.schedule(true); } }
  private schedule(now = false) {
    if (!this.running || document.hidden || this.raf) return;
    const interval = 1000 / this.targetFps;
    const wait = now ? 0 : Math.max(0, this.lastRender + interval - performance.now() - 6);
    // 高 FPS 直接接 rAF；低 FPS 先以 setTimeout 休眠，接近到期才要求 rAF，減少喚醒次數
    if (wait > 8) this.timer = setTimeout(() => { this.timer = 0; this.raf = requestAnimationFrame(this.frame); }, wait);
    else this.raf = requestAnimationFrame(this.frame);
  }
  private frame = (t: number) => {
    this.raf = 0; this.wakeups++;
    if (!this.running || document.hidden) return;
    const now = performance.now(); void t;
    const interval = 1000 / this.targetFps;
    if (now - this.lastRender < interval - 4) { this.skipped++; this.schedule(); return; }
    // 不補算：dt 上限 0.1 秒（10 FPS），背景回來或卡頓時不會一次推進大量時間
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.frameAvg = this.frameAvg * 0.9 + (now - this.lastRender) * 0.1;
    this.last = now; this.lastRender = now;
    const eng = this.engine as any;
    const dc0 = eng._drawCalls ? eng._drawCalls.current : 0;
    this.engine.beginFrame();
    this.tick(dt, now);
    this.scene.render();
    this.engine.endFrame();
    const cpu = performance.now() - now;
    this.cpuAvg = this.cpuAvg * 0.9 + cpu * 0.1;
    this.dc = (eng._drawCalls ? eng._drawCalls.current : 0) - dc0;
    this.renders++;
    this.adapt(now, cpu, interval);
    this.schedule();
  };

  // ---------- 自適應解析度 ----------
  private adapt(now: number, cpu: number, interval: number) {
    if (!this.winStart) this.winStart = now;
    this.winFrames++; this.winCpu += cpu;
    this.fpsWinN++; if (now - this.fpsWinT >= 1000) { this.fpsNow = this.fpsWinN * 1000 / (now - this.fpsWinT || 1000); this.fpsWinT = now; this.fpsWinN = 0; }
    if (now - this.winStart < 2000) return;
    const sec = (now - this.winStart) / 1000;
    const fps = this.winFrames / sec, target = 1000 / interval, cpuAvg = this.winCpu / this.winFrames;
    this.winStart = now; this.winFrames = 0; this.winCpu = 0;
    if (this.mode !== 'auto' || target < 24) return;          // 只在自動模式、且目標 FPS 足以判斷時調整
    if (fps < target * 0.82) { this.lowWin++; this.goodWin = 0; } else if (fps >= target * 0.96 && cpuAvg < interval * 0.45) { this.goodWin++; this.lowWin = 0; } else { this.lowWin = 0; this.goodWin = 0; }
    let want = this.scaleIdx;
    if (this.lowWin >= 2 && this.scaleIdx < SCALES.length - 1) want = this.scaleIdx + 1;     // 連續約 4 秒不足才降
    if (this.goodWin >= 5 && this.scaleIdx > 0) want = this.scaleIdx - 1;                    // 連續約 10 秒充裕才升
    if (want !== this.scaleIdx) this.pendingScale = want;
    this.applyPendingScale(now);
  }
  /** 冷卻 8 秒，且擊球操作期間不切換（延到操作結束後套用） */
  private applyPendingScale(now: number) {
    if (this.pendingScale < 0 || this.interactive || now - this.lastScaleChange < 8000) return;
    this.scaleIdx = this.pendingScale; this.pendingScale = -1; this.lastScaleChange = now; this.lowWin = this.goodWin = 0;
    this.applyDpr(); this.engine.resize();
  }

  // ---------- 診斷 ----------
  enableGpuTiming(on: boolean) {
    if (on && !this.instr) {
      try { this.instr = new EngineInstrumentation(this.engine); this.instr.captureGPUFrameTime = true; }
      catch { this.instr = null; this.gpuUnsupported = true; }
    }
    if (!on && this.instr) { this.instr.dispose(); this.instr = null; }
  }
  snapshot(): PerfSnapshot {
    const s = this.scene, e = this.engine;
    // 依 GPU 內部貼圖去重估算（同網址的 Texture 包裝共用一份 GPU 貼圖）
    let texBytes = 0; const seen = new Set<any>();
    for (const t of s.textures) { const it = t.getInternalTexture(); if (!it || seen.has(it)) continue; seen.add(it); texBytes += it.width * it.height * 4 * (it.generateMipMaps ? 1.333 : 1); }
    this.gpuTextures = seen.size;
    this.tri = Math.round(s.getActiveIndices() / 3); this.active = s.getActiveMeshes().length;
    let gpu: PerfSnapshot['gpuMs'] = this.gpuUnsupported ? '裝置不支援' : '未開啟';
    if (this.instr) {
      const c = this.instr.gpuFrameTimeCounter;
      gpu = (e as any).getCaps().timerQuery && c.count > 0 ? +(c.lastSecAverage * 1e-6).toFixed(2) : '裝置不支援';
    }
    const inf = this.info();
    return {
      mode: this.mode, effectiveMode: this.effective, state: this.state, targetFps: this.targetFps,
      fps: +this.fpsNow.toFixed(1), frameMsAvg: +this.frameAvg.toFixed(1), cpuMsAvg: +this.cpuAvg.toFixed(2), gpuMs: gpu,
      drawCalls: this.dc, triangles: this.tri, activeMeshes: this.active,
      renderW: e.getRenderWidth(), renderH: e.getRenderHeight(), cssW: innerWidth, cssH: innerHeight,
      dpr: +(window.devicePixelRatio || 1).toFixed(2), dprCap: this.dprCap, renderScale: this.renderScale,
      textures: s.textures.length, gpuTextures: this.gpuTextures, textureMB: +(texBytes / 1048576).toFixed(1), geometries: s.geometries.length, materials: s.materials.length,
      physics: inf.physics, animations: inf.animations, realtimeChannels: '未使用', netRequests: performance.getEntriesByType('resource').length,
      hidden: document.hidden, renders: this.renders, skippedWakeups: this.skipped,
    };
  }

  dispose() {
    this.running = false; this.sleep();
    this.enableGpuTiming(false);
    this.disposers.forEach(d => d());
  }
}

/** 開發者效能診斷面板：預設關閉；開啟後每秒更新一次；可匯出 JSON */
export class PerfPanel {
  el: HTMLElement; private iv: any = 0; private log: PerfSnapshot[] = [];
  constructor(parent: HTMLElement, private pm: PerfManager) {
    this.el = document.createElement('div'); this.el.className = 'perfpanel';
    this.el.innerHTML = '<div class="pp-h"><b>效能診斷</b><span class="pp-x">×</span></div><pre></pre><div class="pp-b"><span class="pp-exp">匯出 JSON</span></div>';
    parent.appendChild(this.el);
    this.el.querySelector('.pp-x')!.addEventListener('pointerup', () => this.close());
    this.el.querySelector('.pp-exp')!.addEventListener('pointerup', () => this.export());
    pm.enableGpuTiming(true);
    this.update(); this.iv = setInterval(() => this.update(), 1000);
  }
  private update() {
    const s = this.pm.snapshot(); this.log.push(s); if (this.log.length > 120) this.log.shift();
    const L: [string, string | number][] = [
      ['省電狀態', `${s.mode}（${s.effectiveMode}）`], ['遊戲狀態', s.state], ['FPS 上限', s.targetFps], ['當前 FPS', s.fps],
      ['平均幀間隔', s.frameMsAvg + ' ms'], ['CPU 更新耗時', s.cpuMsAvg + ' ms'], ['GPU 耗時', typeof s.gpuMs === 'number' ? s.gpuMs + ' ms' : s.gpuMs],
      ['Draw Calls', s.drawCalls], ['三角形', s.triangles.toLocaleString()], ['渲染解析度', `${s.renderW}×${s.renderH}（比例 ${Math.round(s.renderScale * 100)}%）`],
      ['DPR', `${s.dpr}（上限 ${s.dprCap}）`], ['貼圖數量', `${s.gpuTextures} 張 GPU 貼圖（約 ${s.textureMB} MB）`], ['Geometry 數量', s.geometries],
      ['物理模擬', s.physics], ['動畫數量', s.animations], ['Realtime 訂閱', s.realtimeChannels], ['網路請求（累計）', s.netRequests],
    ];
    this.el.querySelector('pre')!.textContent = L.map(([k, v]) => `${k.padEnd(10, '　')} ${v}`).join('\n');
  }
  private export() {
    const blob = new Blob([JSON.stringify({ ua: navigator.userAgent, at: new Date().toISOString(), samples: this.log }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'skygolf_perf.json'; a.click();
  }
  close() { clearInterval(this.iv); this.pm.enableGpuTiming(false); this.el.remove(); }
}
