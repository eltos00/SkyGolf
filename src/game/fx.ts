// 擊球／落地特效：使用第02批特效圖集 impact.png（8 欄 × 2 列，每種效果 4 格）
// 0 爆沙、1 草屑、2 球洞星光、3 擊球光圈
import { Scene, Mesh, MeshBuilder, StandardMaterial, Texture, Color3, Vector3 } from './bjs';

export type FxKind = 'sand' | 'grass' | 'cup' | 'ring';
const START: Record<FxKind, number> = { sand: 0, grass: 4, cup: 8, ring: 12 };
const CELL_ASPECT = (2172 / 8) / (724 / 2);

interface Live { mesh: Mesh; tex: Texture; kind: FxKind; t: number; dur: number }

export class FxSprites {
  private live: Live[] = [];
  private base: Texture;
  constructor(private scene: Scene) {
    this.base = new Texture('art/fx/impact.webp', scene, false, true, Texture.TRILINEAR_SAMPLINGMODE);
  }
  /** 在地面點播放；size = 公尺高度 */
  play(kind: FxKind, p: Vector3, size: number, dur = 0.5) {
    const sc = this.scene;
    const mesh = MeshBuilder.CreatePlane('fx_' + kind, { width: size * CELL_ASPECT, height: size }, sc);
    mesh.billboardMode = Mesh.BILLBOARDMODE_Y; mesh.isPickable = false;
    mesh.position.set(p.x, p.y + size * 0.5 - size * 0.12, p.z);
    const tex = this.base.clone(); tex.hasAlpha = true;
    tex.uScale = 1 / 8; tex.vScale = 1 / 2; tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    const m = new StandardMaterial('fxm_' + kind, sc);
    m.diffuseTexture = tex; m.useAlphaFromDiffuseTexture = true; m.disableLighting = true;
    m.emissiveColor = Color3.White(); m.backFaceCulling = false; m.fogEnabled = false;
    m.disableDepthWrite = true;
    mesh.material = m; mesh.renderingGroupId = 1;
    const L: Live = { mesh, tex, kind, t: 0, dur };
    this.setFrame(L, 0); this.live.push(L);
  }
  private setFrame(L: Live, i: number) {
    const f = START[L.kind] + i, row = Math.floor(f / 8);
    L.tex.uOffset = (f % 8) / 8; L.tex.vOffset = 1 - (row + 1) / 2;
  }
  update(dt: number) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const L = this.live[i]; L.t += dt;
      const k = L.t / L.dur;
      if (k >= 1) { L.mesh.material?.dispose(); L.tex.dispose(); L.mesh.dispose(); this.live.splice(i, 1); continue; }
      this.setFrame(L, Math.min(3, Math.floor(k * 4)));
      (L.mesh.material as StandardMaterial).alpha = k > 0.75 ? (1 - k) / 0.25 : 1;
    }
  }
}
