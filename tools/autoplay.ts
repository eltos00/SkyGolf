// 自動化球洞可達性測試：以相同物理與擊球系統，模擬 AI 完成球洞
import { readFileSync } from 'fs';
import { Hole, Mat, MAT_NAME } from '../src/game/course';
import { simulate, R, V3 } from '../src/game/physics';
import { planShot, zonesFor } from '../src/game/shot';
import { CLUBS, CHARACTERS } from '../src/data/gameData';
const course = JSON.parse(readFileSync('public/data/courses/bihai.json', 'utf8'));
const ch = CHARACTERS[0];
function play(seed: number, verbose = false) {
  const h = new Hole(course.holes[0]);
  let pos: V3 = [h.d.tee[0], h.height(h.d.tee[0], h.d.tee[1]) + R, h.d.tee[1]];
  let strokes = 0; let rnd = seed;
  const rand = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };
  const wind: [number, number] = [Math.sin(seed) * 2.5, Math.cos(seed) * 2.5];
  let lay = 1;
  while (strokes < 12) {
    const lie = h.material(pos[0], pos[2]);
    const dist = Math.hypot(h.cup.x - pos[0], h.cup.z - pos[2]);
    let club = CLUBS[0];
    if (lie === Mat.GREEN) club = { ...CLUBS[13], maxDist: [5, 10, 18, 30].find(r => r >= dist * 1.3) || 30 };
    else { for (const c of CLUBS.slice(0, 13)) if (c.maxDist * 1.036 >= Math.min(dist, 225) && !(lie !== Mat.TEE && c.id === '1W')) club = c; }
    let heading = Math.atan2(h.cup.x - pos[0], h.cup.z - pos[2]);
    if (dist > 230) { const p = h.project(pos[0], pos[2]); const q = h.pointAt(p.s + 12 + 210, 0); heading = Math.atan2(q[0] - pos[0], q[1] - pos[2]); }
    const target = club.type === 'putter' ? dist * 1.08 : Math.min(dist, club.maxDist * 1.036) * lay;
    const power = Math.min(100, target / (club.maxDist * (club.type === 'putter' ? 1 : 1.036) * (club.type === 'putter' ? 1 : ({ [Mat.ROUGH]: 0.86, [Mat.DEEP]: 0.72, [Mat.BUNKER]: 0.62, [Mat.BEACH]: 0.65 } as any)[lie] ?? 1)) * 100);
    const z = zonesFor(club, ch, lie, false, false);
    let pw = power;
    if (club.type === 'putter' || dist < 60) { // AI 判讀坡度：以相同物理試算多組方向/力量
      let best = 1e9;
      for (let a = -0.2; a <= 0.2; a += 0.02) for (let m = 0.8; m <= 1.6; m += 0.05) {
        const pp = Math.min(100, power * m);
        const pl = planShot({ pos, heading: heading + a, club, ch, lie, power: pp, accOffset: 0, zones: z, skill: null, windFeather: false });
        const r = simulate({ pos, vel: pl.vel, spin: pl.spin, wind, fx: pl.fx, terrain: h, maxT: 20 });
        const d = r.end === 'cup' ? -1 : Math.hypot(r.final[0] - h.cup.x, r.final[2] - h.cup.z) + (r.end !== 'rest' ? 99 : 0);
        if (d < best) { best = d; heading = heading + a; pw = pp; heading -= a; (globalThis as any).__a = a; }
      }
      heading += (globalThis as any).__a;
    }
    const off = (rand() - 0.5) * 3;
    const plan = planShot({ pos, heading, club, ch, lie, power: pw, accOffset: off, zones: z, skill: null, windFeather: false });
    const res = simulate({ pos, vel: plan.vel, spin: plan.spin, wind, fx: plan.fx, terrain: h });
    strokes++;
    if (verbose) console.log(`  #${strokes} ${club.id} lie=${MAT_NAME[lie]} dist=${dist.toFixed(1)} pow=${power.toFixed(0)} ${plan.grade} -> ${res.end} total=${res.total.toFixed(1)} at ${MAT_NAME[h.material(res.final[0], res.final[2])]} events=${res.events.filter(e=>e.type!=='bounce'&&e.type!=='apex').map(e=>e.type).join(',')}`);
    if (res.end === 'cup') return strokes;
    if (res.end === 'water' || res.end === 'ob') { strokes++; lay *= 0.85; continue; }
    lay = 1;
    pos = res.final;
  }
  return 99;
}
const out: number[] = [];
for (let s = 1; s <= 12; s++) out.push(play(s, s <= 2));
console.log('strokes per run:', out.join(' '), 'avg', (out.reduce((a, b) => a + b) / out.length).toFixed(2));
