// 線上對戰資料庫邏輯短測（本機 PGlite：真正的 PostgreSQL 17 WASM）
// 驗證 migrations 的 RLS、房間流程、回合、shot_id 冪等、勝負結算。
// 注意：這是本機資料庫邏輯測試，不等於跨裝置正式驗收（需要部署後兩台真實裝置）。
// 用法：npx tsx tools/net_db_test.ts
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { Hole } from '../supabase/functions/_shared/game/course.ts';
import bihai from '../supabase/functions/_shared/game/course_bihai.ts';
import { resolveShot, scoreName, PUTT_RANGES, distToCup, type ShotInput } from '../supabase/functions/_shared/game/rules.ts';
import { R } from '../supabase/functions/_shared/game/physics.ts';
import { CLUBS } from '../supabase/functions/_shared/game/gameData.ts';

const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c: boolean, msg: string) => { if (c) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } };
const q = async (sql: string, p: unknown[] = []) => (await db.query<any>(sql, p)).rows;
const rpc = async (fn: string, args: unknown[]) => { const ph = args.map((_, i) => `$${i + 1}`).join(','); return (await q(`select public.${fn}(${ph}) as r`, args.map(a => typeof a === 'object' && a !== null ? JSON.stringify(a) : a)))[0].r; };

// ---- Supabase 環境替身：auth schema、角色、auth.uid()、realtime publication ----
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key);
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  create publication supabase_realtime;
`);
// PGlite 沒有 pgcrypto；gen_random_uuid() 在 PG13+ 已內建，Supabase 正式環境則本來就有 pgcrypto
for (const f of fs.readdirSync('supabase/migrations').filter(f => f.endsWith('.sql')).sort())
  await db.exec(fs.readFileSync('supabase/migrations/' + f, 'utf8').replace(/create extension if not exists pgcrypto;/, ''));
await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated, service_role; grant usage, select on all sequences in schema public to authenticated, service_role;`);
ok(true, 'migration 套用成功');

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
await q(`insert into auth.users values ($1),($2),($3)`, [A, B, C]);

console.log('測試一：登入、建立及加入房間');
const created = await rpc('sg_room_create', [A, '玩家A', 'haneu', false]);
ok(!!created.room?.code && created.members.length === 1, `建立房間 ${created.room?.code}`);
const roomId = created.room.id, code = created.room.code;
ok((await rpc('sg_room_join', [B, 'ZZZZZZ', '玩家B', 'sena'])).error === 'ROOM_NOT_FOUND', '錯誤代碼 → ROOM_NOT_FOUND');
const joined = await rpc('sg_room_join', [B, code, '玩家B', 'sena']);
ok(joined.members.length === 2, '玩家B 加入');
ok((await rpc('sg_room_join', [C, code, '玩家C', 'ruri'])).error === 'ROOM_FULL', '第三人加入 → ROOM_FULL');
ok((await rpc('sg_room_join', [B, code, '玩家B', 'sena'])).members.length === 2, '重新整理後重新加入不佔新座位');

console.log('RLS：未加入房間的玩家無法讀取、玩家無法直接修改');
const asUser = async (uid: string, sql: string, p: unknown[] = []) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await q(sql, p); } catch (e) { return { error: (e as Error).message }; } finally { await db.exec('reset role;'); }
};
ok(((await asUser(C, 'select * from sg_rooms where id = $1', [roomId])) as any[]).length === 0, '非成員 C 讀不到私人房間');
ok(((await asUser(A, 'select * from sg_rooms where id = $1', [roomId])) as any[]).length === 1, '成員 A 可讀房間');

console.log('準備與開始');
ok((await rpc('sg_match_start', [A, roomId, 4, [0, 0, 0], { x: 0, y: 0, z: 0 }, { dir: 0, speed: 0 }])).error === 'NOT_ALL_READY', '對手未準備 → NOT_ALL_READY');
ok((await rpc('sg_match_start', [B, roomId, 4, [0, 0, 0], { x: 0, y: 0, z: 0 }, { dir: 0, speed: 0 }])).error === 'NOT_HOST', '非房主開始 → NOT_HOST');
await rpc('sg_room_ready', [B, roomId, true, 'sena']);
const hole = new Hole(bihai.holes[0]); const d = hole.d;
const tee = [d.tee[0], hole.height(d.tee[0], d.tee[1]) + R, d.tee[1]];
const wind = { dir: 1.2, speed: 3.1 };
const st = await rpc('sg_match_start', [A, roomId, d.par, tee, { x: hole.cup.x, y: hole.cup.y, z: hole.cup.z }, wind]);
ok(!!st.match_id, '開始比賽');
const matchId = st.match_id;

const upd = await asUser(A, `update sg_match_players set strokes = 0 where match_id = $1 returning *`, [matchId]);
ok(Array.isArray(upd) ? upd.length === 0 : true, '玩家直接修改桿數無效（沒有 update 權限的列）');
const upd2 = await asUser(A, `update sg_matches set turn_user = $2 where id = $1 returning *`, [matchId, A]);
ok(Array.isArray(upd2) ? upd2.length === 0 : true, '玩家直接修改回合無效');

// ---- 伺服器擊球流程（與 sg-shot 相同）：reserve → resolveShot → commit ----
async function serverShoot(uid: string, shotId: string, input: ShotInput, turnId?: string, version?: number) {
  const m = (await q('select * from sg_matches where id = $1', [matchId]))[0];
  const rsv = await rpc('sg_shot_reserve', [shotId, matchId, turnId ?? m.turn_id, uid, version ?? m.version, input]);
  if (rsv.error || rsv.state === 'committed') return rsv;
  const o = resolveShot(new Hole(bihai.holes[0]), rsv.char_id, rsv.start_pos, rsv.input, rsv.wind);
  const outcome = { grade: o.grade, end: o.end, final: o.final, penalty: o.penalty, strokesAdded: o.strokesAdded, holed: o.holed, name: o.holed ? scoreName(rsv.strokes + o.strokesAdded, rsv.par, true) : null, res: { duration: o.res.duration } };
  return await rpc('sg_shot_commit', [shotId, outcome]);
}
/** 簡單的自動球手：朝球洞、依距離選桿與力量 */
function autoInput(pos: number[]): ShotInput {
  const dx = hole.cup.x - pos[0], dz = hole.cup.z - pos[2], dist = Math.hypot(dx, dz);
  const heading = Math.atan2(dx, dz);
  const onGreen = hole.material(pos[0], pos[2]) === 5;
  if (onGreen || dist < 25) { const pr = PUTT_RANGES.find(r => r >= dist * 1.3) || 30; return { clubId: 'PT', heading, power: Math.min(100, dist / pr * 100 * 1.08), accPos: 10, puttRange: pr }; }
  const club = [...CLUBS].filter(c => c.type !== 'putter').sort((a, b) => a.maxDist - b.maxDist).find(c => c.maxDist >= dist) || CLUBS[0];
  return { clubId: club.id, heading, power: Math.min(95, dist / club.maxDist * 100), accPos: 10, puttRange: 30 };
}

console.log('測試二：雙方輪流擊球，正式球位與桿數一致');
const id = () => crypto.randomUUID();
let m0 = (await q('select * from sg_matches where id = $1', [matchId]))[0];
ok(m0.turn_user === A, '座位 0（房主）先開球');
ok((await serverShoot(B, id(), autoInput(tee))).error === 'NOT_YOUR_TURN', '不是自己的回合 → NOT_YOUR_TURN');
const s1 = id();
const r1 = await serverShoot(A, s1, autoInput(tee));
ok(r1.state === 'committed' && r1.next_turn_user === B, 'A 開球後輪到 B（還沒開球者優先）');

console.log('測試三：重複提交 shotId 只計算一次');
const strokesBefore = (await q('select strokes from sg_match_players where match_id = $1 and user_id = $2', [matchId, A]))[0].strokes;
const dup = await serverShoot(A, s1, autoInput(tee));
const strokesAfter = (await q('select strokes from sg_match_players where match_id = $1 and user_id = $2', [matchId, A]))[0].strokes;
ok(dup.state === 'committed' && strokesAfter === strokesBefore, `相同 shotId 重送回傳原結果，桿數不變（${strokesBefore}）`);
ok((await serverShoot(A, id(), autoInput(tee), m0.turn_id, m0.version)).error === 'NOT_YOUR_TURN', '用過期的回合再送 → 拒絕');
// 預留後中斷（模擬計算途中斷線）：同 shotId 重送可恢復，不重複計桿
m0 = (await q('select * from sg_matches where id = $1', [matchId]))[0];
const sB = id();
const pB = (await q('select ball from sg_match_players where match_id = $1 and user_id = $2', [matchId, B]))[0].ball;
await rpc('sg_shot_reserve', [sB, matchId, m0.turn_id, B, m0.version, autoInput(pB)]);
const rB = await serverShoot(B, sB, autoInput(pB));
ok(rB.state === 'committed', '預留後中斷，以相同 shotId 重送 → 正常完成');
const rB2 = await serverShoot(B, sB, autoInput(pB));
ok(rB2.state === 'committed' && (await q('select strokes from sg_match_players where match_id = $1 and user_id = $2', [matchId, B]))[0].strokes === 1, '再重送一次，B 仍只算 1 桿');

console.log('測試五：完成一洞、勝負結算');
let guard = 0;
while (guard++ < 40) {
  const m = (await q('select * from sg_matches where id = $1', [matchId]))[0];
  if (m.status !== 'active') break;
  const pls = await q('select * from sg_match_players where match_id = $1 order by seat', [matchId]);
  // 回合規則檢查：非開球階段，輪到的人應是離洞最遠者
  const live = pls.filter((p: any) => !p.done);
  if (live.every((p: any) => p.strokes > 0) && live.length > 1) {
    const far = live.sort((a: any, b: any) => distToCup(hole, b.ball) - distToCup(hole, a.ball))[0];
    if (far.user_id !== m.turn_user) { ok(false, '回合順序（離洞最遠者先打）'); break; }
  }
  const me = pls.find((p: any) => p.user_id === m.turn_user);
  await serverShoot(m.turn_user, id(), autoInput(me.ball));
}
const fin = (await q('select * from sg_matches where id = $1', [matchId]))[0];
const res = (await q('select * from sg_match_results where match_id = $1', [matchId]))[0];
const pls = await q('select nickname, strokes, holed, result from sg_match_players where match_id = $1 order by seat', [matchId]);
ok(fin.status === 'finished' && !!res, `比賽結束：${pls.map((p: any) => `${p.nickname} ${p.strokes}桿 ${p.result}`).join('、')}，結果 ${res?.outcome}`);
const evs = await q('select type, version from sg_match_events where room_id = $1 order by id', [roomId]);
const shotVers = evs.filter((e: any) => e.type === 'shot').map((e: any) => e.version);
ok(shotVers.every((v: number, i: number) => i === 0 || v === shotVers[i - 1] + 1), `擊球事件版本連續（${shotVers.join(',')}）`);
ok(evs.some((e: any) => e.type === 'match_finish'), '寫入 match_finish 事件');

console.log('再次對戰');
await rpc('sg_room_ready', [B, roomId, true, 'sena']);
const st2 = await rpc('sg_match_start', [A, roomId, d.par, tee, { x: hole.cup.x, y: hole.cup.y, z: hole.cup.z }, wind]);
ok(!!st2.match_id && st2.match_id !== matchId, '比賽結束後可再戰一場');

console.log('比賽中離開＝棄權');
await rpc('sg_room_leave', [B, roomId]);
const r2 = (await q('select * from sg_match_results where match_id = $1', [st2.match_id]))[0];
ok(r2?.winner === A && r2.summary.reason === 'forfeit', 'B 離開 → A 勝（forfeit）');

console.log('頻率限制');
let allowed = 0; for (let i = 0; i < 12; i++) if (await rpc('sg_rate_hit', [C, 'room_join', 10, 60])) allowed++;
ok(allowed === 10, `每分鐘加入嘗試上限 10 次（實際允許 ${allowed}）`);

console.log(`\n結果：${pass} 通過、${fail} 失敗`);
process.exit(fail ? 1 : 0);
