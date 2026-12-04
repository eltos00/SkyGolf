// 第八批：角色專屬「球技聚氣」動畫狀態機（純邏輯，不依賴 Babylon，可單獨測試）
// 啟動球技 → 正向播放 1→8 格（0.8～1.0 秒）→ 停在上桿頂點；取消 → 從目前影格倒轉回待機（約正向的 80% 時間）；
// 正式擊球 → 由揮桿圖集的上桿頂點（第 3 格）接續下桿、擊球、送桿、收桿。
// 能量與道具只在正式擊球（commit）時扣除，聚氣與取消都不消耗。

export type ChargePhase = 'IDLE' | 'CHARGING' | 'CHARGED_HOLD' | 'CANCELLING' | 'DOWNSWING' | 'IMPACT' | 'FOLLOW_THROUGH' | 'RECOVERY';

export interface ChargeDef {
  id: string; atlas: string; frameW: number; frameH: number; cols: number; rows?: number;
  frames: number; durations: number[];
  /** 腳底中心、球桿接觸點（聚氣格子座標；格子比揮桿圖集左側多 basePad[0]、上方多 basePad[1]） */
  foot: [number, number]; contact: [number, number]; basePad: [number, number];
  finalFrame: number; linkSwingFrame: number;
  /** 每格球桿頭（能量錨點）座標 */
  clubAnchor: [number, number][];
  /** GIF 本身已含球技特效：補充特效只做輕量光點，不重複疊加 */
  embeddedFx: boolean;
  /** 倒轉播放時間 ÷ 正向播放時間（規格 75%～85%） */
  reverseSpeed: number;
}

export const chargeUrl = (animUrl: string) => animUrl.replace(/\.json$/, '_charge.json');

/** 聚氣動畫控制器：以「經過時間」記錄目前位置，正向／倒轉／續播都由同一個時間軸推算，不會跳格 */
export class ChargeAnim {
  phase: ChargePhase = 'IDLE';
  /** 目前在正向時間軸上的位置（毫秒，0～total） */
  t = 0;
  readonly total: number;
  private cum: number[];
  /** 狀態變化回呼（播放音效、送出線上事件、補充特效） */
  onPhase: (p: ChargePhase, prev: ChargePhase) => void = () => {};

  constructor(public def: Pick<ChargeDef, 'durations' | 'finalFrame' | 'reverseSpeed'>) {
    this.cum = [0];
    for (const d of def.durations) this.cum.push(this.cum[this.cum.length - 1] + d);
    this.total = this.cum[this.cum.length - 1];
  }
  /** 目前應顯示的聚氣影格 */
  get frame() {
    if (this.phase === 'CHARGED_HOLD') return this.def.finalFrame;
    if (this.t >= this.total) return this.def.finalFrame;
    let i = 0; while (i + 1 < this.cum.length - 1 && this.t >= this.cum[i + 1]) i++;
    return i;
  }
  /** 0～1：聚氣進度（給補充特效的強度） */
  get progress() { return this.total ? Math.min(1, this.t / this.total) : 1; }
  /** 聚氣圖正在畫面上（聚氣中、保持、取消倒轉中） */
  get showing() { return this.phase === 'CHARGING' || this.phase === 'CHARGED_HOLD' || this.phase === 'CANCELLING'; }
  /** 擊球已確定，不可再取消 */
  get committed() { return this.phase === 'DOWNSWING' || this.phase === 'IMPACT' || this.phase === 'FOLLOW_THROUGH' || this.phase === 'RECOVERY'; }

  private set(p: ChargePhase) { if (p === this.phase) return; const prev = this.phase; this.phase = p; this.onPhase(p, prev); }

  /** 啟動聚氣；連點不重播；取消倒轉中再次啟動 → 從目前影格繼續正向 */
  start(): boolean {
    if (this.phase === 'IDLE') { this.t = 0; this.set('CHARGING'); return true; }
    if (this.phase === 'CANCELLING') { this.set('CHARGING'); return true; }
    return false;   // 聚氣中、保持中、擊球中：忽略
  }
  /** 取消：從目前影格倒轉；擊球確定後不可取消 */
  cancel(): boolean {
    if (this.phase === 'CHARGING' || this.phase === 'CHARGED_HOLD') { if (this.phase === 'CHARGED_HOLD') this.t = this.total; this.set('CANCELLING'); return true; }
    return false;
  }
  /** 正式擊球：從上桿頂點接續下桿（聚氣尚未播完也直接接續，避免延遲擊球） */
  commit(): boolean {
    if (this.phase === 'CHARGING' || this.phase === 'CHARGED_HOLD') { this.t = this.total; this.set('DOWNSWING'); return true; }
    return false;
  }
  /** 揮桿圖集事件：contact → IMPACT；之後 → FOLLOW_THROUGH → RECOVERY → IDLE */
  shotStage(p: 'IMPACT' | 'FOLLOW_THROUGH' | 'RECOVERY' | 'IDLE') {
    if (!this.committed) return;
    const order: ChargePhase[] = ['DOWNSWING', 'IMPACT', 'FOLLOW_THROUGH', 'RECOVERY', 'IDLE'];
    if (order.indexOf(p) > order.indexOf(this.phase)) { if (p === 'IDLE') this.t = 0; this.set(p); }
  }
  /** 強制回到待機（換洞、換角色、換回合、重連）：不播倒轉、不留特效 */
  reset() { this.t = 0; this.set('IDLE'); }
  /** 推進時間；回傳影格是否改變（保持狀態不更新影格） */
  update(dtMs: number): boolean {
    const f0 = this.frame;
    if (this.phase === 'CHARGING') {
      this.t = Math.min(this.total, this.t + dtMs);
      if (this.t >= this.total) this.set('CHARGED_HOLD');
    } else if (this.phase === 'CANCELLING') {
      this.t = Math.max(0, this.t - dtMs / (this.def.reverseSpeed || 0.8));
      if (this.t <= 0) this.set('IDLE');
    } else return false;
    return this.frame !== f0;
  }
}

// ---------- 線上同步事件（只在狀態改變時送出，不連續傳送） ----------
export type ChargeEventType = 'SKILL_CHARGE_START' | 'SKILL_CHARGE_CANCEL' | 'SKILL_SHOT_COMMIT' | 'SKILL_CHARGE_SYNC_REQ';
export interface ChargeEvent { type: ChargeEventType; uid: string; charId: string; skillId: string | null; turnId: string | null; seq: number; at: number }

/** 驗證收到的事件：格式正確、屬於目前回合、目前出手者、序號遞增（過期／重複／亂序的事件一律丟棄） */
export function acceptChargeEvent(e: any, ctx: { turnId: string | null; turnUser: string | null; lastSeq: number }): e is ChargeEvent {
  if (!e || typeof e !== 'object') return false;
  if (!['SKILL_CHARGE_START', 'SKILL_CHARGE_CANCEL', 'SKILL_SHOT_COMMIT', 'SKILL_CHARGE_SYNC_REQ'].includes(e.type)) return false;
  if (typeof e.uid !== 'string' || typeof e.seq !== 'number' || !Number.isFinite(e.seq)) return false;
  if (e.type === 'SKILL_CHARGE_SYNC_REQ') return true;
  if (!ctx.turnId || e.turnId !== ctx.turnId || e.uid !== ctx.turnUser) return false;
  return e.seq > ctx.lastSeq;
}
