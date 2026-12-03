// 伺服器端球場：由共用的 Hole 類別與打包進函式的球場資料建立（每個函式實例快取一次）
import { Hole } from './game/course.ts';
import { R } from './game/physics.ts';
import bihai from './game/course_bihai.ts';
import type { CourseData } from './game/course.ts';

const COURSES: Record<string, CourseData> = { bihai };
const cache = new Map<string, Hole>();
export function holeOf(courseId: string, idx: number): Hole {
  const k = `${courseId}:${idx}`;
  let h = cache.get(k);
  if (!h) {
    const c = COURSES[courseId]; if (!c || !c.holes[idx]) throw new Error('球場不存在');
    h = new Hole(c.holes[idx]); cache.set(k, h);
  }
  return h;
}
export function holeSetup(courseId: string, idx: number) {
  const h = holeOf(courseId, idx), d = h.d;
  const tee = [d.tee[0], h.height(d.tee[0], d.tee[1]) + R, d.tee[1]];
  const wind = { dir: Math.random() * Math.PI * 2, speed: d.wind.min + Math.random() * (d.wind.max - d.wind.min) };
  return { par: d.par, tee, cup: { x: h.cup.x, y: h.cup.y, z: h.cup.z }, wind };
}
