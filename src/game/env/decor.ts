// 碧海晴灣 第1洞 美術配置：將 12 張環境原畫切割後的物件，依俯視設計圖（ref 10）與實機參考（ref 11/12）擺放到 3D 場景
// 分層：① 近景植栽（發球台花園、長草區群聚、果嶺周邊、樹下） ② 具碰撞椰子樹 ③ 海岸岩石/海蝕柱/拱門/瀑布崖
// ④ 建築地標（涼亭、燈塔、會館、風車、碼頭…） ⑤ 遠景浮空島 ⑥ 動態物件（帆船、飛空艇、熱氣球、海鷗、海豚、蝴蝶）
import { Scene, Vector3, Color3, Mesh } from '../bjs';
import { Hole, Mat, mulberry32 } from '../course';
import { EnvSprites, EnvIndex, type FlapOpts } from './sprites';

const PALM_SPRITE = ['palm_big', 'palm_curved', 'palm_short'];
const BUSHES = ['hibiscus_bush', 'plumeria_bush', 'fern', 'cordyline'];
const FLOWERS = ['hib_red', 'hib_pink', 'bougainvillea', 'hib_yellow', 'hib_white', 'red_ginger', 'croton', 'bird_paradise', 'ixora', 'plumeria_white', 'plumeria_pink', 'hydrangea_blue', 'hydrangea_pink', 'flowers_white', 'flowers_pink', 'flowers_yellow'];
const GREENS = ['monstera', 'pothos', 'ivy', 'pampas', 'fern'];

export function buildDecor(scene: Scene, hole: Hole, index: EnvIndex, fogColor: Color3, fogDensity: number, density: number) {
  const S = new EnvSprites(scene, index, fogColor, fogDensity);
  const rnd = mulberry32(hole.d.trees.seed * 13 + 5);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const Y = (x: number, z: number) => hole.height(x, z);
  const land = (x: number, z: number, beach = false) => {
    if (hole.greenQ(x, z) < 1.45 || hole.bunkerQ(x, z) < 1.3 || hole.teeQ(x, z) < 1.3 || hole.pondQ(x, z) < 1.35) return false;
    const m = hole.material(x, z);
    return (m === Mat.ROUGH || m === Mat.DEEP || (beach && m === Mat.BEACH)) && Y(x, z) > 0.6;
  };
  // 植物層：微風擺動
  const plantL = S.layer('flower', 1, 0.035), treeL = S.layer('tree', 1, 0.02);
  const plant = (cat: 'flower' | 'tree', n: string, x: number, z: number, h: number) =>
    S.add(cat, n, x, Y(x, z), z, h * (0.8 + rnd() * 0.45), { flip: rnd() < 0.5, sink: 0.06 }, cat === 'flower' ? plantL : treeL);

  // ② 具碰撞椰子樹：與物理樹木同位置、同高度（原畫含樹下花叢，故略放大）
  for (const t of hole.trees) {
    const name = t.kind === 1 && rnd() < 0.35 ? 'palm_twin' : PALM_SPRITE[t.kind];
    S.add('tree', name, t.x, t.y, t.z, t.h * (name === 'palm_short' ? 1.25 : 1.12), { flip: rnd() < 0.5, sink: 0.04 }, treeL);
  }
  // 非碰撞裝飾樹：只放在海岸帶（遠離擊球區）
  for (const side of [-1, 1]) for (let s = -25; s < hole.L + 15; s += 24 + rnd() * 30) {
    const e = hole.edge(s, side), p = hole.pointAt(s + 12, (e - 6 - rnd() * 4) * side);
    if (!land(p[0], p[1], true)) continue;
    plant('tree', pick(['flower_tree', 'banana', 'traveler_palm', 'banana', 'traveler_palm']), p[0], p[1], pick([6.5, 5, 5.8]));
  }

  // ① 發球台兩側花園（ref 11 前景：大量扶桑、九重葛、雞蛋花）
  const tb = hole.d.teeBox;
  for (const side of [-1, 1]) for (let i = 0; i < 26 * density + 6; i++) {
    const x = tb.center[0] + side * (tb.halfW + 2.5 + rnd() * 9), z = tb.center[1] - tb.halfL - 6 + rnd() * (tb.halfL * 2 + 16);
    if (!land(x, z)) continue;
    if (rnd() < 0.3) plant('tree', pick(BUSHES), x, z, 1.7); else plant('flower', pick(FLOWERS), x, z, 1.15);
  }
  // 長草區自然群聚（同種群聚、不同群落交錯）
  for (const side of [-1, 1]) for (let s = 0; s < hole.L; s += 9 + rnd() * 18) {
    const fh = hole.fairwayHalf(s), edge = hole.edge(s, side);
    const dd = (fh + 4 + rnd() * Math.max(2, edge - fh - 12)) * side;
    const c = hole.pointAt(s + 12, dd);
    const sp = rnd() < 0.25 ? pick(BUSHES) : rnd() < 0.6 ? pick(FLOWERS) : pick(GREENS);
    const cat = BUSHES.includes(sp) && sp !== 'fern' ? 'tree' : 'flower';
    const n = 2 + Math.floor(rnd() * 5 * density);
    for (let i = 0; i < n; i++) {
      const x = c[0] + (rnd() - 0.5) * 8, z = c[1] + (rnd() - 0.5) * 8;
      if (land(x, z)) plant(cat as 'tree' | 'flower', rnd() < 0.8 ? sp : pick(GREENS), x, z, cat === 'tree' ? 1.7 : 1.05);
    }
  }
  // 果嶺周邊花圃（ref 12：果嶺外圈花叢）
  const G = hole.d.green;
  for (let i = 0; i < 46 * density; i++) {
    const a = rnd() * Math.PI * 2, r = 1.55 + rnd() * 0.9;
    const x = G.center[0] + Math.cos(a) * G.rx * r, z = G.center[1] + Math.sin(a) * G.rz * r;
    if (land(x, z)) plant(rnd() < 0.2 ? 'tree' : 'flower', rnd() < 0.2 ? pick(BUSHES) : pick(FLOWERS), x, z, 1.1);
  }
  // 樹下植物
  for (const t of hole.trees) if (rnd() < 0.7 * density) {
    const x = t.x + (rnd() - 0.5) * 4, z = t.z + (rnd() - 0.5) * 4;
    if (land(x, z)) plant('flower', pick(GREENS.concat(FLOWERS.slice(0, 4))), x, z, 1.0);
  }

  // ③ 海岸岩石（Billboard 裝飾，物理碰撞岩石仍為 3D）
  for (const side of [-1, 1]) for (let s = -30; s < hole.L + 20; s += 7 + rnd() * 16) {
    const e = hole.edge(s, side), cf = hole.cliff(s, side);
    const p = hole.pointAt(s + 12, (e - 2 + rnd() * 6) * side);
    const y = Y(p[0], p[1]);
    if (y < -1.2 || y > 3) continue;
    const n = pick(['rocks_small', 'rock_moss', 'flat_rocks', 'rocks_round', 'rock_block', 'rock_sand', 'rock_spire']);
    S.add('rock', n, p[0], Math.max(y, -0.3), p[1], (n === 'rock_spire' ? 4.5 : n === 'rock_sand' ? 3.2 : 1.8) * (1 + cf * 0.8) * (0.8 + rnd() * 0.5), { flip: rnd() < 0.5, sink: 0.12 });
  }
  // 海中地標：海蝕柱、浪花岩、海蝕拱門、瀑布崖、岩洞（依設計圖：兩側海灣外）
  const sea: [string, number, number, number][] = [
    ['seastack', 78, 150, 13], ['seastack', -118, 205, 16], ['rock_flower_splash', 60, 40, 7], ['rock_flower_splash', -96, 300, 7],
    ['arch_island', -150, 120, 30], ['arch_island', -60, 640, 44], ['waterfall_cliff', -112, 40, 24], ['waterfall_cliff', 100, 330, 28], ['rock_cave', 58, 260, 7], ['cliff_fence', -125, 420, 20],
    ['seastack', 30, 470, 12], ['rock_flower_splash', -10, -70, 6], ['arch_island', 160, 560, 34], ['seastack', -60, 520, 14],
  ];
  for (const [n, x, z, h] of sea) if (Y(x, z) < 0.2) S.add('rock', n, x, -0.6, z, h, { flip: x > 0, sink: 0 });
  // 懸崖海岸：沿右側懸崖段放置花草岩壁（ref 11 右側岩岸）
  for (const k of (hole.d as any).cliffs || []) for (let s = k.s0; s < k.s1; s += 18 + rnd() * 10) {
    const e = hole.edge(s, k.side), p = hole.pointAt(s + 12, (e + 4) * k.side);
    if (Y(p[0], p[1]) < 0.5) S.add('rock', rnd() < 0.6 ? 'cliff_wall_flowers' : 'cliff_wall', p[0], -0.8, p[1], 8 + rnd() * 3, { flip: rnd() < 0.5, sink: 0 });
  }
  // 水池出水口瀑布岩（設計圖：水池旁小瀑布）
  { const P = hole.d.ponds?.[0]; if (P) S.add('rock', 'rock_moss', P.c[0] - P.rx - 1.5, Y(P.c[0] - P.rx - 1.5, P.c[1]), P.c[1] + 2, 2.4); }

  // ④ 建築地標
  const at = (cat: string, n: string, x: number, z: number, h: number, flip = false) => S.add(cat, n, x, Y(x, z), z, h, { flip, sink: 0.04 });
  const path = ((hole.d as any).paths as [number, number][][] | undefined)?.[0];
  const gz = path ? path[path.length - 1] : [-78, 22];
  at('prop', 'gazebo', gz[0] - 3, gz[1] + 3, 6.2);                       // 左側懸崖涼亭（步道終點）
  at('prop', 'gazebo', -34, 46, 9.5);                                     // ref 11 構圖：發球台左前方高台涼亭
  at('prop', 'flower_arch', -10, -6.5, 3.8);                              // 步道入口花拱門
  at('prop', 'signpost', 8.5, -4, 2.3); at('prop', 'map_board', 10.5, -9, 2.6, true);
  at('prop', 'banner_blue', -27, 44, 4.6); at('prop', 'banner_purple', -41, 47, 4.6); at('prop', 'banner_red', 13, 20, 4.2);
  at('prop', 'golf_cart', -16, -12, 2.0); at('prop', 'bench', -30, 7.5, 1.1); at('prop', 'parasol_table', -56, 16, 2.6);
  at('prop', 'flags_small', 12, 14, 2.6); at('prop', 'ball_monument', -15, 2, 2.8);
  at('prop', 'fountain', G.center[0] + 30, G.center[1] - 26, 3.0);
  at('prop', 'bench', G.center[0] + 24, G.center[1] - 30, 1.1, true);
  // 燈塔島、度假村島（第02批遠景島嶼原畫，底部切齊海平面）
  S.add('far', 'light_isle', -175, -0.6, 310, 34, { sink: 0 });
  S.add('far', 'resort_isle', 178, -0.6, 238, 38, { sink: 0 });
  // 遠山、瀑布台地、礁石群（空氣透視由霧化處理）
  const farL = S.layer('far', 0.55, 0, '_far');
  const farIsles: [string, number, number, number, boolean][] = [
    ['mountain_tall', -300, 1300, 150, false], ['mountain_low', -700, 900, 95, true], ['waterfall_plateau', 500, 1250, 120, false],
    ['mountain_low', 900, 600, 85, false], ['mountain_tall', -1100, 300, 130, true], ['waterfall_plateau', 1200, 200, 95, true],
    ['mountain_low', -600, -500, 75, false], ['mountain_tall', 600, -700, 110, true],
  ];
  for (const [n, x, z, h, f] of farIsles) S.add('far', n, x, -1, z, h, { sink: 0, flip: f }, farL);
  for (const [x, z, h] of [[-60, 470, 7], [95, 90, 6], [-130, 40, 6], [40, 560, 8]] as [number, number, number][]) if (Y(x, z) < 0) S.add('far', 'reef_rocks', x, -0.4, z, h, { sink: 0, flip: x < 0 });
  S.add('prop', 'pier', 142, 0.2, 204, 6, { sink: 0 });
  S.add('prop', 'flag_big', 128, 0.9, 200, 5);

  // ⑤ 遠景浮空島（較少霧化保持輪廓；緩慢上下浮動）
  const cup = hole.cup;
  const floats: [string, number, number, number, number][] = [
    ['castle', 560, 360, 1500, 230], ['sakura_tree', -520, 230, 1150, 120], ['crystal_portal', 760, 300, 1050, 110],
    ['bridged_isles', -950, 170, 700, 130], ['airship_dock', 260, 380, 1700, 150], ['ruins_orb', -300, 260, 1550, 140],
    ['crystal', 330, 210, 820, 46], ['small_tree', -260, 150, 760, 40], ['small_waterfall', 520, 160, 640, 44],
    ['ring_arch', -620, 200, 400, 52], ['small_flowers', 900, 140, 260, 42], ['tiny_isles', -880, 110, -60, 60],
  ];
  floats.forEach(([n, dx, y, dz, h], i) => S.addDynamic('float', n, new Vector3(cup.x + dx, y, cup.z + dz), h,
    (m, t, b) => { m.position.y = b.y + Math.sin(t * 0.22 + i * 1.7) * h * 0.025; }, 0.35, i % 2 === 1));

  // ⑥ 動態物件
  const sails: [string, number, number, number][] = [['sail_blue', -120, 120, 11], ['sail_red', 120, 420, 11], ['yacht', 260, 80, 7], ['galleon', -260, 560, 26], ['sail_blue', -230, -40, 10], ['sail_red', 230, 300, 10]];
  sails.forEach(([n, x, z, h], i) => S.addDynamic('anim', n, new Vector3(x, -0.4, z), h, (m, t, b) => {
    m.position.x = b.x + Math.sin(t * 0.03 + i) * 30; m.position.y = b.y + Math.sin(t * 1.1 + i) * 0.18;
  }, 1, i % 2 === 0));
  S.addDynamic('anim', 'airship_big', new Vector3(0, 175, 0), 48, (m, t) => { const a = t * 0.018; m.position.set(cup.x * 0.5 + Math.sin(a) * 720, 175 + Math.sin(t * 0.2) * 6, 350 + Math.cos(a) * 720); }, 0.5);
  S.addDynamic('anim', 'airship_flower', new Vector3(0, 120, 0), 26, (m, t) => { const a = -t * 0.025 + 2; m.position.set(Math.sin(a) * 420, 120 + Math.sin(t * 0.3) * 4, 260 + Math.cos(a) * 420); }, 0.6, true);
  S.addDynamic('anim', 'airship_small', new Vector3(0, 90, 0), 14, (m, t) => { const a = t * 0.03 + 4; m.position.set(-140 + Math.sin(a) * 260, 90 + Math.sin(t * 0.4) * 3, 300 + Math.cos(a) * 260); }, 0.7);
  ([['balloon_rainbow', -160, 70, 260], ['balloon_heart', 140, 85, 120], ['balloon_check', 60, 105, 520]] as [string, number, number, number][])
    .forEach(([n, x, y, z], i) => S.addDynamic('anim', n, new Vector3(x, y, z), 16, (m, t, b) => { m.position.y = b.y + Math.sin(t * 0.25 + i * 2) * 4; m.position.x = b.x + Math.sin(t * 0.05 + i) * 12; }, 0.6));
  // 海鷗：拍翅與滑翔交替（翅膀在身體上方，分界約在圖片高度 42%）
  for (let i = 0; i < 5; i++) S.addFlyer('anim', 'gull', new Vector3(-20 + i * 14, 26 + i * 3, 120 + i * 60), 2.2, { pivot: 0.42, fold: 0.85, hz: 2.2 + i * 0.15, glide: 0.6 }, (m, t, b) => {
    const a = t * (0.22 + i * 0.03) + i * 1.3; m.position.set(b.x + Math.sin(a) * 38, b.y + Math.sin(t * 1.4 + i) * 2, b.z + Math.cos(a) * 38);
    m.scaling.x = Math.abs(m.scaling.x) * (Math.cos(a) > 0 ? 1 : -1);
  });
  // 海豚：週期性躍出水面（拋物線）
  ([[90, 120], [-110, 380], [70, 520]] as [number, number][]).forEach(([x, z], i) => S.addDynamic('anim', i === 1 ? 'dolphin_small' : 'dolphin', new Vector3(x, -10, z), 4.5, (m, t, b) => {
    const T = 9 + i * 2, ph = ((t + i * 3.3) % T) / T, k = ph * 4; // 前 1/4 週期躍出
    if (k < 1) { m.setEnabled(true); m.position.set(b.x + (k - 0.5) * 9, -1.2 + Math.sin(k * Math.PI) * 4.2, b.z); } else m.setEnabled(false);
  }));
  S.addDynamic('anim', 'water_spout', new Vector3(-150, -0.5, 120), 9, (m, t) => { m.scaling.y = 9 * (0.85 + 0.15 * Math.sin(t * 2.2)); });
  S.addDynamic('anim', 'rainbow', new Vector3(-520, -30, -200), 220, undefined, 0.6); // 回頭望向發球台後方才看得到
  // 蝴蝶、鸚鵡：在發球台與果嶺花叢附近飛舞
  const flyers: [string, number, number, number, number][] = [
    ['butterfly_blue', -9, 1.6, 2, 0.45], ['butterfly_yellow', 10, 1.4, -2, 0.4], ['butterfly_pink', -12, 1.8, 10, 0.4],
    ['butterfly_blue', G.center[0] + 22, 1.6, G.center[1] - 18, 0.45], ['butterfly_pink', G.center[0] - 20, 1.5, G.center[1] + 4, 0.4],
    ['parrot_a', -34, 11, 60, 1.1], ['parrot_b', 30, 13, 140, 0.9], ['parrot_c', -50, 12, 230, 1.0],
  ];
  // 鸚鵡：依各自姿勢設定翅膀分界（parrot_c 翅膀垂在身體下方，只做小幅擺動避免折到身體）
  const PARROT_FLAP: Record<string, FlapOpts> = {
    parrot_a: { pivot: 0.40, fold: 0.85, hz: 3.2 },
    parrot_b: { pivot: 0.46, fold: 0.85, hz: 3.6 },
    parrot_c: { pivot: 0.62, side: -1, fold: 0.5, hz: 3.0 },
  };
  flyers.forEach(([n, x, y, z, h], i) => {
    let sx0 = 0;
    const big = n.startsWith('parrot');
    const move = (m: Mesh, t: number, b: Vector3) => {
      if (!sx0) sx0 = m.scaling.x;
      const R = big ? 18 : 2.4, a = t * (big ? 0.35 : 0.9) + i * 2.1;
      m.position.set(b.x + Math.sin(a) * R + Math.sin(t * 3.1 + i) * 0.3, b.y + Math.sin(t * (big ? 0.8 : 4.2) + i) * (big ? 1.5 : 0.35), b.z + Math.cos(a * 0.8) * R);
      if (!big) m.scaling.x = sx0 * (0.55 + 0.45 * Math.abs(Math.sin(t * 11 + i))); // 蝴蝶拍翅
    };
    if (big) S.addFlyer('anim', n, new Vector3(x, Y(x, z) + y, z), h, PARROT_FLAP[n], move);
    else S.addDynamic('anim', n, new Vector3(x, Y(x, z) + y, z), h, move);
  });

  // 飄落花瓣、落葉：在發球台與果嶺上方隨風緩慢飄移、循環
  const drift: [string, number, number][] = [['petals', -6, 6], ['leaves', 8, 18], ['petals', G.center[0] + 6, G.center[1] - 10], ['leaves', G.center[0] - 10, G.center[1] + 6]];
  drift.forEach(([n, x, z], i) => S.addDynamic('anim', n, new Vector3(x, Y(x, z) + 3, z), 1.6, (m, t, b) => {
    const k = ((t * 0.08 + i * 0.27) % 1);
    m.position.set(b.x + k * 14 + Math.sin(t * 0.9 + i) * 1.2, b.y + 2.5 - k * 3.2, b.z + Math.sin(t * 0.5 + i) * 2);
    m.setEnabled(k < 0.95);
  }));

  S.build();
  return S;
}
