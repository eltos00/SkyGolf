import { assets } from '../assets';
// 通用 2D Sprite 動畫控制器：將透明圖集人物放置於 3D 世界座標（Billboard）
import { Scene, Mesh, MeshBuilder, StandardMaterial, Texture, Color3, Vector3, DynamicTexture } from './bjs';

export interface AnimDef { frames: number[]; durations: number[]; loop: boolean; events?: Record<string, string> }
export interface AtlasDef {
  id: string; atlas: string; frameW: number; frameH: number; cols: number; rows?: number; heightM: number;
  foot: [number, number]; contact: [number, number]; frameOffsets: [number, number][];
  anims: Record<string, AnimDef>;
}

export class SpriteActor {
  def: AtlasDef; mesh: Mesh; ghost: Mesh; shadow: Mesh; tex: Texture;
  w: number; h: number;
  anim: AnimDef | null = null; animName = '';
  idx = 0; t = 0; onEvent: ((e: string) => void) | null = null;
  private frame = 0;

  constructor(scene: Scene, def: AtlasDef) {
    this.def = def;
    this.h = def.heightM * def.frameH / (def.foot[1] - 8);
    this.w = this.h * def.frameW / def.frameH;
    this.mesh = MeshBuilder.CreatePlane('actor_' + def.id, { width: this.w, height: this.h }, scene);
    this.mesh.billboardMode = Mesh.BILLBOARDMODE_Y;
    this.mesh.isPickable = false;
    // 進場前已由資源管理器下載並解碼：直接用同一張圖建立貼圖，不重複下載／解碼
    this.tex = new Texture(def.atlas, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE, null, null, assets.cached(def.atlas) as any);
    this.tex.hasAlpha = true;
    this.tex.uScale = 1 / def.cols; this.tex.vScale = 1 / (def.rows || 1);
    this.tex.wrapU = this.tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    const m = new StandardMaterial('actorMat_' + def.id, scene);
    m.diffuseTexture = this.tex; m.useAlphaFromDiffuseTexture = true;
    m.emissiveColor = new Color3(1, 1, 1); m.disableLighting = true; m.backFaceCulling = false;
    m.transparencyMode = 3; (m as any).alphaCutOff = 0.5;
    m.fogEnabled = false;
    this.mesh.material = m;
    // 遮擋時半透明：同一張貼圖再畫一次「穿透層」（不做深度測試、35% 透明），
    // 被樹木、地形擋住的部分仍以半透明顯示，不會整個消失
    const gm = new StandardMaterial('actorGhost_' + def.id, scene);
    gm.diffuseTexture = this.tex; gm.useAlphaFromDiffuseTexture = true; gm.disableLighting = true;
    gm.emissiveColor = new Color3(0.9, 0.95, 1); gm.backFaceCulling = false; gm.fogEnabled = false;
    gm.alpha = 0.35; gm.disableDepthWrite = true; gm.depthFunction = 519; // GL ALWAYS
    this.ghost = this.mesh.clone('actorGhostMesh_' + def.id); this.ghost.material = gm;
    this.ghost.parent = this.mesh; this.ghost.position.set(0, 0, 0); this.ghost.billboardMode = Mesh.BILLBOARDMODE_NONE;
    this.ghost.renderingGroupId = 1; this.ghost.isPickable = false;
    scene.setRenderingAutoClearDepthStencil(1, false);
    this.shadow = makeBlob(scene, 'shadow_' + def.id, 1.3, 0.55);
    this.setFrame(0);
  }

  setFrame(f: number) {
    this.frame = f;
    const c = this.def.cols, r = this.def.rows || 1, row = Math.floor(f / c);
    this.tex.uOffset = (f % c) / c; this.tex.vOffset = 1 - (row + 1) / r; // 多列圖集：第 0 列在最上方
  }

  play(name: string, onEvent?: (e: string) => void) {
    const a = this.def.anims[name]; if (!a) return;
    this.anim = a; this.animName = name; this.idx = 0; this.t = 0; this.onEvent = onEvent || null;
    this.setFrame(a.frames[0]);
    this.fire(0);
  }
  private fire(i: number) {
    const ev = this.anim?.events?.[String(i)];
    if (ev && this.onEvent) this.onEvent(ev);
  }
  update(dtMs: number, speed = 1) {
    const a = this.anim; if (!a) return;
    this.t += dtMs * speed;
    while (this.t >= a.durations[this.idx]) {
      this.t -= a.durations[this.idx];
      if (this.idx + 1 >= a.frames.length) {
        if (a.loop) this.idx = 0; else { this.t = 0; this.onEvent?.('end'); this.onEvent = null; return; }
      } else this.idx++;
      this.setFrame(a.frames[this.idx]);
      this.fire(this.idx);
    }
  }
  /** 依球的地面接觸點與攝影機方向擺放人物，使球桿接觸點與球重合 */
  place(groundPt: Vector3, camRight: Vector3, camFwd: Vector3) {
    const d = this.def;
    const off = d.frameOffsets[this.frame] || [0, 0];
    const lx = ((d.contact[0] + off[0]) / d.frameW - 0.5) * this.w;
    const ly = (0.5 - (d.contact[1] + off[1]) / d.frameH) * this.h;
    const r = new Vector3(camRight.x, 0, camRight.z).normalize();
    const f = new Vector3(camFwd.x, 0, camFwd.z).normalize();
    this.mesh.position.copyFrom(groundPt.subtract(r.scale(lx)).subtract(new Vector3(0, ly, 0)).add(f.scale(0.1)));
    const fx = (d.foot[0] / d.frameW - 0.5) * this.w;
    const feet = this.mesh.position.add(r.scale(fx));
    this.shadow.position.set(feet.x + r.x * 0.2, groundPt.y + 0.03, feet.z + r.z * 0.2);
    return feet;
  }
  setVisible(v: boolean) { this.mesh.isVisible = v; this.ghost.isVisible = v; this.shadow.isVisible = v; }
  /** 自由觀察、俯視等鏡頭：人物不消失，改為半透明 */
  setOpacity(a: number) { this.mesh.visibility = a; this.ghost.isVisible = a > 0.99; }
  dispose() { this.ghost.material?.dispose(); this.ghost.dispose(); this.mesh.material?.dispose(true, true); this.mesh.dispose(); this.shadow.material?.dispose(true, true); this.shadow.dispose(); }
}

export function makeBlob(scene: Scene, name: string, w: number, d: number) {
  const tex = new DynamicTexture(name + 'T', { width: 64, height: 64 }, scene, false);
  const c = tex.getContext() as CanvasRenderingContext2D;
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,30,0,0.45)'); g.addColorStop(1, 'rgba(0,30,0,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64); tex.update(); tex.hasAlpha = true;
  const m = new StandardMaterial(name + 'M', scene);
  m.diffuseTexture = tex; m.useAlphaFromDiffuseTexture = true; m.disableLighting = true; m.emissiveColor = Color3.Black(); m.zOffset = -2;
  const p = MeshBuilder.CreateGround(name, { width: w, height: d }, scene);
  p.material = m; p.isPickable = false;
  return p;
}

/** 球僮 Billboard：4 格動作圖集（0 待機、1 鼓掌、2 跳起歡呼、3 失望垂耳），另加浮動與縮放 */
export class SimpleBillboard {
  mesh: Mesh; shadow: Mesh; t = 0; mode: 'idle' | 'clap' | 'cheer' | 'sad' = 'idle'; modeT = 0;
  baseH: number; private tex: Texture; private nFrames: number;
  constructor(scene: Scene, url: string, heightM: number, aspect: number, nFrames = 1) {
    this.baseH = heightM; this.nFrames = nFrames;
    this.mesh = MeshBuilder.CreatePlane('bb_' + url, { width: heightM * aspect, height: heightM }, scene);
    this.mesh.billboardMode = Mesh.BILLBOARDMODE_Y; this.mesh.isPickable = false;
    const t = this.tex = new Texture(url, scene, false, true); t.hasAlpha = true;
    t.uScale = 1 / nFrames; t.wrapU = Texture.CLAMP_ADDRESSMODE;
    const m = new StandardMaterial('bbm_' + url, scene);
    m.diffuseTexture = t; m.useAlphaFromDiffuseTexture = true; m.emissiveColor = Color3.White(); m.disableLighting = true;
    m.transparencyMode = 3; (m as any).alphaCutOff = 0.5; m.fogEnabled = false;
    this.mesh.material = m;
    this.shadow = makeBlob(scene, 'bbs_' + url, heightM * 0.8, heightM * 0.4);
  }
  react(m: 'clap' | 'cheer' | 'sad') { this.mode = m; this.modeT = m === 'sad' ? 2.2 : 1.8; }
  update(dt: number, ground: Vector3) {
    this.t += dt; this.modeT -= dt; if (this.modeT <= 0) this.mode = 'idle';
    if (this.nFrames > 1) this.tex.uOffset = ({ idle: 0, clap: 1, cheer: 2, sad: 3 }[this.mode]) / this.nFrames;
    let y = Math.abs(Math.sin(this.t * 2.2)) * 0.04, sx = 1, sy = 1 + Math.sin(this.t * 2.2) * 0.015;
    if (this.mode === 'cheer') { y = Math.abs(Math.sin(this.t * 6)) * 0.25; }
    if (this.mode === 'clap') { sy = 1 + Math.abs(Math.sin(this.t * 12)) * 0.03; }
    if (this.mode === 'sad') { y = 0; }
    this.mesh.position.set(ground.x, ground.y + this.baseH / 2 * sy + y, ground.z);
    this.mesh.scaling.set(sx, sy, 1);
    this.shadow.position.set(ground.x, ground.y + 0.03, ground.z);
  }
}
