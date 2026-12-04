// 第八批：球技聚氣補充特效（輕量）
// - 球桿頭光點：聚氣中向球桿頭匯聚、保持時脈動流動、取消時淡出、正式擊球時爆散後消失
// - GIF 已內建特效的角色只放少量光點，不重複疊加；沒有特效的角色（凱恩、風斗、雷昂、蒼真）補上完整光點
// - 一個 Mesh + 實例（同一次繪製），共用一張小貼圖；不新增燈光、陰影、後製或額外的渲染迴圈
import { Scene, Mesh, MeshBuilder, StandardMaterial, DynamicTexture, Color3, Vector3, InstancedMesh } from './bjs';
import type { ChargePhase } from './charge';

const MAX = 10;

export class ChargeGlow {
  private base: Mesh; private parts: (Mesh | InstancedMesh)[] = []; private mat: StandardMaterial; private tex: DynamicTexture;
  private t = 0; private burstT = -1; private fade = 0; private seeds: number[] = [];
  private last = new Vector3(); private on = false;
  /** 低效能模式：光點減半 */
  low = false;

  constructor(scene: Scene) {
    const tex = this.tex = new DynamicTexture('chargeGlowT', { width: 64, height: 64 }, scene, false);
    const c = tex.getContext() as CanvasRenderingContext2D;
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.75)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, 64, 64); tex.update(); tex.hasAlpha = true;
    const m = this.mat = new StandardMaterial('chargeGlowM', scene);
    m.diffuseTexture = tex; m.opacityTexture = tex; m.disableLighting = true; m.emissiveColor = new Color3(1, 1, 1);
    m.alphaMode = 1; /* ALPHA_ADD */ m.disableDepthWrite = true; m.backFaceCulling = false; m.fogEnabled = false;
    const b = this.base = MeshBuilder.CreatePlane('chargeGlow', { size: 1 }, scene);
    b.material = m; b.billboardMode = Mesh.BILLBOARDMODE_ALL; b.isPickable = false; b.renderingGroupId = 1;
    this.parts.push(b);
    for (let i = 1; i < MAX; i++) { const p = b.createInstance('chargeGlow' + i); p.billboardMode = Mesh.BILLBOARDMODE_ALL; p.isPickable = false; this.parts.push(p); }
    for (let i = 0; i < MAX; i++) this.seeds.push(Math.random());
    this.hide();
  }
  setColor(hex: string) { const c = Color3.FromHexString(hex || '#9fe6ff'); this.mat.emissiveColor = c.scale(0.6).add(new Color3(0.4, 0.4, 0.4)); }
  private hide() { if (!this.on && this.parts[0].isEnabled() === false) return; this.on = false; for (const p of this.parts) p.setEnabled(false); }
  /** 正式擊球瞬間：光點從球桿頭向外爆散後消失 */
  burst() { this.burstT = 0; }
  /** 每幀更新：phase／progress 來自 ChargeAnim，anchor 為球桿頭世界座標（沒有聚氣時為 null） */
  update(dt: number, phase: ChargePhase, progress: number, anchor: Vector3 | null, embedded: boolean, size: number) {
    this.t += dt;
    if (anchor) this.last.copyFrom(anchor);
    const bursting = this.burstT >= 0;
    if (bursting) { this.burstT += dt; if (this.burstT > 0.35) this.burstT = -1; }
    const active = phase === 'CHARGING' || phase === 'CHARGED_HOLD' || phase === 'CANCELLING';
    // 取消：亮度隨倒轉逐步淡出；聚氣：隨進度增亮
    const target = phase === 'CHARGED_HOLD' ? 1 : phase === 'CHARGING' ? 0.35 + 0.65 * progress : phase === 'CANCELLING' ? progress * 0.8 : 0;
    this.fade += (target - this.fade) * Math.min(1, dt * 10);
    if (!(active && anchor) && !bursting) { if (this.fade < 0.02 || !anchor) { this.hide(); return; } }
    let n = embedded ? 3 : MAX; if (this.low) n = Math.max(2, Math.ceil(n / 2));
    this.on = true;
    const p0 = this.last, s = size;
    for (let i = 0; i < MAX; i++) {
      const p = this.parts[i];
      if (i >= n) { p.setEnabled(false); continue; }
      p.setEnabled(true);
      const sd = this.seeds[i], ang = sd * 6.283 + this.t * (1.6 + sd);
      let r: number, sc: number, y = 0;
      if (bursting) {
        const k = this.burstT / 0.35; r = s * (0.1 + 1.6 * k); sc = s * (i === 0 ? 0.9 : 0.35) * (1 - k);
      } else if (i === 0) {
        // 核心光：保持時脈動
        r = 0; sc = s * (0.45 + 0.2 * this.fade + (phase === 'CHARGED_HOLD' ? 0.12 * Math.sin(this.t * 7) : 0)) * this.fade;
      } else if (phase === 'CHARGED_HOLD') {
        // 保持：小半徑環繞流動
        r = s * (0.28 + 0.1 * Math.sin(this.t * 3 + sd * 9)); y = s * 0.15 * Math.sin(this.t * 4 + sd * 7); sc = s * 0.16 * this.fade;
      } else {
        // 聚氣：由外向球桿頭匯聚（循環）
        const k = (sd + this.t * 1.4) % 1; r = s * (1 - k) * 0.9; y = s * 0.3 * (1 - k) * Math.sin(sd * 20); sc = s * 0.2 * (0.4 + k) * this.fade;
      }
      p.position.set(p0.x + Math.cos(ang) * r, p0.y + y + Math.sin(ang) * r * 0.6, p0.z + Math.sin(ang) * r * 0.5);
      p.scaling.setAll(Math.max(0.001, sc));
    }
  }
  dispose() { for (const p of this.parts) p.dispose(); this.mat.dispose(); this.tex.dispose(); }
}
