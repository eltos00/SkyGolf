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
  const o = resolveShot(new Hole(bihai.holes[0]), rsv.char_id, rsv.start_pos, rsv.input, rsv.wind, { strokes: rsv.strokes, par: rsv.par, stats: rsv.stats, holeGp: rsv.gp });
  const outcome = { grade: o.grade, end: o.end, final: o.final, penalty: o.penalty, strokesAdded: o.strokesAdded, holed: o.holed, name: o.holed ? scoreName(rsv.strokes + o.strokesAdded, rsv.par, true) : null, res: { duration: o.res.duration },
    skill: o.skill, spinShot: o.spinShot, bonus: o.bonus, gpAdded: o.gpAdded, stats: o.stats };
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
const gpA1 = (await q('select gp from sg_match_players where match_id = $1 and user_id = $2', [matchId, A]))[0].gp;
ok(gpA1 === (r1.result.gpAdded ?? 0), `技巧獎金與擊球結果一致（${gpA1} GP），重送不重複入帳`);
const fakeGp = await rpc('sg_shot_commit', [s1, { ...r1.result, gpAdded: 99999 }]);
ok(fakeGp.state === 'committed' && (await q('select gp from sg_match_players where match_id = $1 and user_id = $2', [matchId, A]))[0].gp === gpA1, '對已提交的 shotId 再送竄改的獎金 → 不入帳');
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
const gpRows = await q('select user_id, gp from sg_match_players where match_id = $1', [matchId]);
const shotGp = await q(`select user_id, sum(coalesce((result->>'gpAdded')::int, 0))::int as g from sg_shots where match_id = $1 and status = 'committed' group by user_id`, [matchId]);
ok(gpRows.every((r: any) => r.gp === (shotGp.find((x: any) => x.user_id === r.user_id)?.g ?? 0)), `比賽 GP＝各桿正式獎金總和（${gpRows.map((r: any) => r.gp).join(' / ')}）`);
ok(Array.isArray(res.summary.players) && res.summary.players.every((p: any) => Number.isFinite(p.gp)) && !!res.summary.decided, `結算摘要含 GP 與勝負判定原因（${res.summary.decided}）`);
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

console.log('同桿數時以技巧獎金決定勝負');
async function tieCase(gpA: number, gpB: number, sA = 4, sB = 4) {
  const rc = await rpc('sg_room_create', [A, '玩家A', 'haneu', false]);
  await rpc('sg_room_join', [B, rc.room.code, '玩家B', 'sena']);
  await rpc('sg_room_ready', [B, rc.room.id, true, 'sena']);
  const mt = await rpc('sg_match_start', [A, rc.room.id, d.par, tee, { x: hole.cup.x, y: hole.cup.y, z: hole.cup.z }, wind]);
  if (!mt.match_id) console.log('    match_start', JSON.stringify(mt));
  await q(`update sg_match_players set strokes = case when user_id = $2 then $4::int else $5::int end, holed = true, done = true, result = 'PAR',
    gp = case when user_id = $2 then $3::int else $6::int end where match_id = $1`, [mt.match_id, A, gpA, sA, sB, gpB]);
  await rpc('sg_finish_match', [mt.match_id, 'complete']);
  return (await q('select * from sg_match_results where match_id = $1', [mt.match_id]))[0];
}
const t1 = await tieCase(100, 5000, 31, 32);
ok(t1.winner === A && t1.summary.decided === 'strokes', '31 桿 100 GP 勝過 32 桿 5000 GP（獎金不抵銷桿數）');
const t2 = await tieCase(2850, 1920);
ok(t2.winner === A && t2.summary.decided === 'gp', '同為 4 桿：2850 GP 勝過 1920 GP');
const t3 = await tieCase(800, 800);
ok(t3.winner === null && t3.outcome === 'draw' && t3.summary.decided === 'draw', '桿數與 GP 完全相同才判定平手');

console.log('頻率限制');
let allowed = 0; for (let i = 0; i < 12; i++) if (await rpc('sg_rate_hit', [C, 'room_join', 10, 60])) allowed++;
ok(allowed === 10, `每分鐘加入嘗試上限 10 次（實際允許 ${allowed}）`);


console.log('雲端存檔：樂觀鎖、交易 ID、合理性檢查、RLS');
const sv = (o: any) => ({ v: 1, name: 'A', level: 3, exp: 10, coins: 1500, items: { acc: 2 }, settings: { sfx: 1 }, ...o });
const p1 = await rpc('sg_save_push', [A, 0, sv({}), id(), 'devA']);
ok(p1.state === 'ok' && p1.rev === 1 && !p1.data.settings, `首次推送 rev=1，裝置設定不上傳（${p1.state}）`);
const tx2 = id();
const p2 = await rpc('sg_save_push', [A, 1, sv({ coins: 2000 }), tx2, 'devA']);
const p2b = await rpc('sg_save_push', [A, 1, sv({ coins: 2000 }), tx2, 'devA']);
ok(p2.rev === 2 && p2b.duplicate === true && p2b.rev === 2, '同一交易 ID 重送只寫入一次');
const old = await rpc('sg_save_push', [A, 1, sv({ coins: 1 }), id(), 'oldPhone']);
ok(old.state === 'conflict' && old.rev === 2 && old.data.coins === 2000, '舊裝置以舊版本推送 → conflict，伺服器資料不被覆蓋');
const hack = await rpc('sg_save_push', [A, 2, sv({ coins: 9999999 }), id(), 'devA']);
ok(hack.state === 'rejected' && hack.data.coins === 2000, `單次金幣暴增被拒絕（${hack.reason}）`);
const neg = await rpc('sg_save_push', [A, 2, sv({ coins: -5 }), id(), 'devA']);
ok(neg.state === 'rejected', '負數金幣被拒絕');
ok(((await asUser(B, 'select * from sg_saves where user_id = $1', [A])) as any[]).length === 0, 'RLS：其他玩家讀不到別人的存檔');
ok(((await asUser(A, 'select * from sg_saves where user_id = $1', [A])) as any[]).length === 1, 'RLS：自己可讀自己的存檔');
const w = await asUser(A, `update sg_saves set data = jsonb_set(data,'{coins}','99999999') where user_id = $1 returning *`, [A]);
ok(Array.isArray(w) ? w.length === 0 : true, 'RLS：玩家無法直接改雲端金幣');
const c1 = await rpc('sg_claim_online_reward', [A, matchId]);
const c2 = await rpc('sg_claim_online_reward', [A, matchId]);
const cB = await rpc('sg_claim_online_reward', [B, matchId]);
ok(c2.already === true && c2.granted === 0, `線上獎勵同一場只能領一次（第一次 ${c1.granted}）`);
const gpOf = (u: string) => res.summary.players.find((p: any) => p.user_id === u)?.gp ?? 0;
const expect = (u: string) => (res.winner === u ? 300 : res.outcome === 'draw' ? 60 : 0) + Math.min(300, Math.floor(gpOf(u) / 10));
ok(c1.granted === expect(A) && cB.granted === expect(B), `獎勵依伺服器判定的勝負＋GP 轉換發放（A ${c1.granted}、B ${cB.granted}）`);
const cF = await rpc('sg_claim_online_reward', [B, st2.match_id]);
ok(cF.granted === 0, '比賽中途離開（棄權）不發放任何獎勵');
ok((await rpc('sg_claim_online_reward', [C, matchId])).error === 'NOT_MEMBER', '非參賽者不能領獎');


console.log('V4.0 成長系統：能力快照、領取準備／原子提交、角色等級合理性');
{
  // 能力快照：開局時鎖定，非法數值（超過 30、長度不對）改為 null（伺服器使用內定能力）
  const rc = await rpc('sg_room_create', [A, '玩家A', 'leo', false]); await rpc('sg_room_join', [B, rc.room.code, '玩家B', 'sena']);
  await rpc('sg_room_ready', [B, rc.room.id, true, 'sena']);
  const ms = await rpc('sg_match_start', [A, rc.room.id, 4, [0, 0, 0], { x: 0, y: 0, z: 0 }, { dir: 0, speed: 0 }, { [A]: [30, 8, 8, 8, 8], [B]: [31, 0, 0, 0, 0] }]);
  const ab = await q('select user_id, ability from sg_match_players where match_id = $1 order by seat', [ms.match_id]);
  ok(JSON.stringify(ab[0].ability) === '[30,8,8,8,8]' && ab[1].ability === null, '開局鎖定能力快照；超過 30 的偽造能力不採用');
  const rv = await rpc('sg_shot_reserve', [id(), ms.match_id, (await q('select turn_id from sg_matches where id = $1', [ms.match_id]))[0].turn_id, A, null, {}]);
  ok(JSON.stringify(rv.ability) === '[30,8,8,8,8]', '擊球預留回傳開局快照（比賽中不可變更）');
  await rpc('sg_room_leave', [B, rc.room.id]);
}
{
  // 領取準備 → 原子提交：同一比賽只能成功一次；存檔版本不符整筆回復
  const pre = await rpc('sg_claim_prepare', [B, st2.match_id]);
  ok(pre.already === true, '已用舊版領取的比賽，準備階段回報已領取');
  const fresh = (await q(`select m.id from sg_matches m join sg_match_results r on r.match_id = m.id
     where not exists (select 1 from sg_reward_claims c where c.match_id = m.id and c.user_id = $1)
       and exists (select 1 from sg_match_players p where p.match_id = m.id and p.user_id = $1) limit 1`, [A]))[0]?.id;
  if (fresh) {
    const pr = await rpc('sg_claim_prepare', [A, fresh]);
    ok(pr.already === false && Array.isArray(pr.shots) && pr.save?.rev >= 1, `準備階段回傳正式擊球事件與雲端存檔版本（rev ${pr.save?.rev}）`);
    let conflict = false;
    try { await rpc('sg_claim_commit', [A, fresh, 100, { exp: 1 }, pr.save.rev + 99, { ...pr.save.data, coins: pr.save.data.coins + 100 }]); } catch (e: any) { conflict = /SAVE_CONFLICT/.test(String(e?.message)); }
    const after = await q('select count(*)::int n from sg_reward_claims where match_id = $1 and user_id = $2', [fresh, A]);
    ok(conflict && after[0].n === 0, '存檔版本不符 → SAVE_CONFLICT，領取紀錄一起回復（可重試）');
    const cm = await rpc('sg_claim_commit', [A, fresh, 100, { exp: 1 }, pr.save.rev, { ...pr.save.data, coins: pr.save.data.coins + 100 }]);
    const cm2 = await rpc('sg_claim_commit', [A, fresh, 100, { exp: 1 }, cm.rev, { ...cm.data, coins: cm.data.coins + 100 }]);
    ok(cm.granted === 100 && cm.rev === pr.save.rev + 1 && cm2.already === true && cm2.granted === 0, '提交成功一次；重複提交不再發放');
  } else ok(false, '找不到可測試的未領取比賽');
}
{
  // 角色等級合理性：單次上傳所有角色合計最多提升 60 級
  const cur = (await q('select rev, data from sg_saves where user_id = $1', [A]))[0];
  const lv = (n: number) => ({ level: n, exp: 0, alloc: [0, 0, 0, 0, 0], unspent: n - 1, holes: 0, matches: 0, ach: [] });
  const okPush = await rpc('sg_save_push', [A, cur.rev, { ...cur.data, chars: { haneu: lv(20), sena: lv(10) } }, id(), 'devA']);
  ok(okPush.state === 'ok', '合理的離線成長（合計 +28 級）可同步');
  const bad = await rpc('sg_save_push', [A, okPush.rev, { ...okPush.data, chars: { ...okPush.data.chars, ruri: lv(99) } }, id(), 'devA']);
  ok(bad.state === 'rejected', '一次暴增 98 級的角色資料被拒絕，伺服器資料不變');
  const lvl = await rpc('sg_save_push', [A, okPush.rev, { ...okPush.data, level: 1001 }, id(), 'devA']);
  ok(lvl.state === 'rejected', '帳號等級超過 1000 被拒絕');
}

console.log(`\n結果：${pass} 通過、${fail} 失敗`);
process.exit(fail ? 1 : 0);
