// 具碰撞海岸岩石（3D，原畫岩石材質）。椰子樹、花叢、灌木已改用原畫 Billboard（見 decor.ts）
import { Scene, Mesh, MeshBuilder, StandardMaterial, Texture, Color3, Vector3, Matrix, Quaternion } from '../bjs';
import { Hole, noise2 } from '../course';

export class Vegetation {
  constructor(scene: Scene, hole: Hole, _density: number) {
    this.rocks(scene, hole);
  }

  private rocks(scene: Scene, hole: Hole) {
    if (!hole.rocks.length) return;
    const rt = new Texture('env/blue_bay/terrain/rock.webp', scene, false, true, Texture.TRILINEAR_SAMPLINGMODE); // 原畫岩石材質
    rt.uScale = rt.vScale = 1.4;
    const m = new StandardMaterial('rockMat', scene); m.diffuseTexture = rt; m.specularColor = new Color3(0.08, 0.08, 0.08); m.emissiveColor = new Color3(0.22, 0.22, 0.22);
    const protos: Mesh[] = [];
    for (let k = 0; k < 3; k++) {
      const r = MeshBuilder.CreateIcoSphere('rockProto' + k, { radius: 1, subdivisions: 2, updatable: true }, scene);
      const pos = r.getVerticesData('position')!;
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i], y = pos[i + 1], z = pos[i + 2];
        const f = 0.75 + 0.45 * noise2(x * 1.7 + k * 9, z * 1.7 + y * 2.1);
        pos[i] = x * f; pos[i + 1] = Math.max(-0.35, y) * f; pos[i + 2] = z * f;
      }
      r.updateVerticesData('position', pos);
      r.convertToFlatShadedMesh(); r.material = m; r.isPickable = false; protos.push(r);
    }
    const lists: number[][] = [[], [], []];
    hole.rocks.forEach((rk, i) => Matrix.Compose(new Vector3(rk.r, rk.r * rk.sy, rk.r), Quaternion.FromEulerAngles(0, rk.rot, 0), new Vector3(rk.x, rk.y - rk.r * rk.sy * 0.15, rk.z)).toArray().forEach(v => lists[i % 3].push(v)));
    protos.forEach((p, i) => { if (lists[i].length) p.thinInstanceSetBuffer('matrix', new Float32Array(lists[i]), 16); else p.setEnabled(false); });
  }
}
