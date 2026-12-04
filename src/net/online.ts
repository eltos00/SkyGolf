// 線上對戰連線管理：房間操作、Realtime 訂閱、斷線重連、權威快照、擊球（防重送）
// Realtime 只負責「通知」；收到通知或重連後，正式資料一律以資料庫快照為準。
import type { RealtimeChannel } from '@supabase/supabase-js';
import { call, errText, type ApiErr, type ApiResult } from './api';
import { ensureSession, sb } from './sb';
import { local } from './local';
import { services } from './services';
import type { ShotInput } from '../game/rules';
import type { ChargeEvent } from '../game/charge';

export interface Member { user_id: string; seat: number; nickname: string; char_id: string; ready: boolean }
export interface MatchRow { id: string; status: string; version: number; turn_user: string | null; turn_id: string | null; par: number; wind: { dir: number; speed: number }; tee: number[]; cup: { x: number; y: number; z: number }; course_id: string; hole_idx: number }
export interface PlayerRow { user_id: string; seat: number; nickname: string; char_id: string; ball: [number, number, number]; strokes: number; done: boolean; holed: boolean; result: string | null }
export interface Snapshot { room: { id: string; code: string; host_id: string; status: string; is_public: boolean }; members: Member[]; lastEventId: number; match?: MatchRow | null; players?: PlayerRow[]; result?: any }
export interface MatchEvent { id: number; room_id: string; match_id: string | null; version: number | null; type: string; payload: any; created_at: string }
export type ConnState = 'offline' | 'connecting' | 'online' | 'reconnecting';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export class OnlineRoom {
  uid = ''; snap: Snapshot | null = null; state: ConnState = 'connecting';
  private ch: RealtimeChannel | null = null; private lastEventId = 0; private retry = 0; private retryTimer: any = 0; private closed = false;
  private seen = new Set<number>();
  private disposers: (() => void)[] = [];
  onEvent: (e: MatchEvent) => void = () => {};
  onSnapshot: (s: Snapshot) => void = () => {};
  onConn: (s: ConnState) => void = () => {};
  /** 第八批：球技聚氣事件（Realtime Broadcast，沿用同一個房間 Channel；只在狀態改變時送出） */
  onCharge: (e: ChargeEvent) => void = () => {};

  static async enter(kind: 'create' | 'join', args: { code?: string; nickname: string; charId: string; isPublic?: boolean }): Promise<{ room?: OnlineRoom; error?: ApiErr }> {
    const s = await ensureSession().catch(e => ({ error: e }));
    if ((s as any).error) return { error: { kind: 'AUTH', code: 'AUTH', message: '訪客登入失敗（請確認伺服器已開啟匿名登入）', status: 401, retryable: true } };
    const r = await call<Snapshot>('sg-room', { action: kind, ...args });
    if (!r.ok) return { error: r.error };
    const room = new OnlineRoom(); room.uid = (s as any).user.id;
    room.apply(r.data); room.start();
    await local.set('lastRoom', { roomId: r.data.room.id, code: r.data.room.code, at: Date.now() });
    return { room };
  }
  /** 重新整理頁面後：用記住的房間代碼重新加入（伺服器會辨識同一玩家，不佔新座位） */
  static async resume(nickname: string, charId: string) {
    const last = await local.get<{ code: string; at: number }>('lastRoom');
    if (!last || Date.now() - last.at > 2 * 3600e3) return null;
    const r = await OnlineRoom.enter('join', { code: last.code, nickname, charId });
    if (r.error) { await local.del('lastRoom'); return null; }
    return r.room!;
  }

  errText = errText;
  get roomId() { return this.snap!.room.id; }
  get isHost() { return this.snap?.room.host_id === this.uid; }
  get me() { return this.snap?.members.find(m => m.user_id === this.uid); }

  private apply(s: Snapshot) {
    this.snap = s;
    this.lastEventId = Math.max(this.lastEventId, s.lastEventId || 0);
    this.onSnapshot(s);
  }
  private setConn(s: ConnState) { if (this.state !== s) { this.state = s; this.onConn(s); services.set('realtime', s === 'online' ? 'ok' : s === 'offline' ? 'offline' : 'down', s); } }

  // ---------- Realtime ----------
  private start() {
    const on = () => { this.resubscribe(); };
    const off = () => this.setConn('offline');
    const vis = () => { if (!document.hidden) this.refresh(); };
    addEventListener('online', on); addEventListener('offline', off); document.addEventListener('visibilitychange', vis);
    this.disposers.push(() => removeEventListener('online', on), () => removeEventListener('offline', off), () => document.removeEventListener('visibilitychange', vis));
    this.subscribe();
  }
  private subscribe() {
    const c = sb()!; if (this.closed) return;
    if (this.ch) { c.removeChannel(this.ch); this.ch = null; }       // 不累積重複 Channel
    this.setConn(this.retry ? 'reconnecting' : 'connecting');
    this.ch = c.channel(`sg-room-${this.roomId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sg_match_events', filter: `room_id=eq.${this.roomId}` }, (p) => this.ingest(p.new as MatchEvent))
      .on('broadcast', { event: 'charge' }, (m) => this.onCharge(m.payload as ChargeEvent))
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          this.retry = 0; this.setConn('online');
          this.requestChargeSync();                                     // 重新連線：向對手要一次目前的聚氣狀態
          await this.catchUp();                                         // 補齊訂閱前／斷線期間遺漏的事件
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (!this.closed) this.scheduleRetry();
        }
      });
  }
  private scheduleRetry() {
    clearTimeout(this.retryTimer);
    const ms = Math.min(30000, 800 * 2 ** this.retry) * (0.75 + Math.random() * 0.5);   // 指數退避＋抖動
    this.retry++; this.setConn('reconnecting');
    this.retryTimer = setTimeout(() => this.resubscribe(), ms);
  }
  private async resubscribe() {
    if (this.closed) return;
    await sb()!.auth.getSession();                                      // 先確認 Session（過期會自動更新）
    this.subscribe();
  }
  private ingest(e: MatchEvent) {
    if (this.seen.has(e.id)) return;
    this.seen.add(e.id);
    // 比賽事件版本跳號 → 有遺漏，改抓權威快照
    const cur = this.snap?.match;
    if (e.match_id && cur && e.match_id === cur.id && e.version != null && e.version > cur.version + 1) { this.lastEventId = Math.max(this.lastEventId, e.id); this.refresh(); return; }
    this.lastEventId = Math.max(this.lastEventId, e.id);
    this.onEvent(e);
  }
  private async catchUp() {
    const r = await call<MatchEvent[]>('sg-match', { action: 'events', roomId: this.roomId, afterId: this.lastEventId });
    if (r.ok) for (const e of r.data) this.ingest(e);
    await this.refresh();
  }
  /** 重新取得權威快照（重連、回到前景、偵測到遺漏時） */
  async refresh() {
    const r = await call<Snapshot>('sg-match', { action: 'snapshot', roomId: this.roomId });
    if (r.ok) this.apply(r.data);
    return r;
  }

  /** 送出聚氣事件（不保證送達；聚氣只是表演，正式擊球一律以伺服器事件為準） */
  sendCharge(e: ChargeEvent) {
    if (!this.ch || this.state !== 'online') return;
    void this.ch.send({ type: 'broadcast', event: 'charge', payload: e }).catch(() => {});
  }
  private syncReqAt = 0;
  requestChargeSync() {
    const now = Date.now(); if (now - this.syncReqAt < 2000) return;   // 防止重連抖動時連續送出
    this.syncReqAt = now;
    this.sendCharge({ type: 'SKILL_CHARGE_SYNC_REQ', uid: this.uid, charId: '', skillId: null, turnId: this.snap?.match?.turn_id ?? null, seq: now, at: now });
  }

  // ---------- 房間操作 ----------
  ready(ready: boolean, charId?: string) { return call<Snapshot>('sg-room', { action: 'ready', roomId: this.roomId, ready, charId }).then(r => { if (r.ok) this.apply(r.data); return r; }); }
  startMatch() { return call<{ match_id: string }>('sg-room', { action: 'start', roomId: this.roomId }); }
  async leave() {
    const id = this.snap?.room.id;
    this.close();
    await local.del('lastRoom');
    if (id) await call('sg-room', { action: 'leave', roomId: id }, { timeoutMs: 5000 });
  }
  close() {
    this.closed = true; clearTimeout(this.retryTimer);
    if (this.ch) { sb()?.removeChannel(this.ch); this.ch = null; }      // 離開時解除訂閱
    this.disposers.forEach(d => d()); this.disposers = [];
  }

  // ---------- 擊球（不盲目重送） ----------
  /** 逾時或斷線時，先以 shotId 查詢是否已成功；未完成才用「相同 shotId」安全重送（伺服器保證只計算一次） */
  async shoot(input: ShotInput): Promise<ApiResult<any>> {
    const m = this.snap?.match; if (!m || !m.turn_id) return { ok: false, error: { kind: 'CONFLICT', code: 'MATCH_NOT_ACTIVE', message: '比賽未進行', status: 409, retryable: false } };
    const shotId = crypto.randomUUID();
    await local.set('pendingShot', { shotId, matchId: m.id, at: Date.now() });
    const body = { action: 'shoot', shotId, matchId: m.id, turnId: m.turn_id, version: m.version, input };
    let r = await call('sg-shot', body, { timeoutMs: 12000 });
    for (let i = 0; i < 3 && !r.ok && r.error.retryable; i++) {
      await sleep(600 * 2 ** i);
      const st = await call<{ state: string; result: any }>('sg-shot', { action: 'status', shotId }, { timeoutMs: 6000 });
      if (st.ok && st.data.state === 'committed') { r = { ok: true, data: { state: 'committed', result: st.data.result, recovered: true }, requestId: st.requestId }; break; }
      r = await call('sg-shot', body, { timeoutMs: 12000 });
    }
    await local.del('pendingShot');
    return r;
  }
}
