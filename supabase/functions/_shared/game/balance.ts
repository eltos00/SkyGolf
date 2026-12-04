// ⚠ 自動產生：請修改 src/data/balance.ts，再執行 npm run sync:shared
// 進階擊球平衡設定（V3.9）：擊球點旋轉、旋轉球指令、地形、技巧獎金 GP。
// 所有門檻與倍率集中在本檔；前端與伺服器（sg-shot）共用同一份（scripts/sync-shared.mjs 會複製）。
// 調整數值後請執行：npm run sync:shared → 重新部署 sg-shot。
import type { Arrow } from './gameData.ts';

// ---------- 擊球點（spinX：左負右正；spinY：前旋為正、後旋為負；皆為單位圓內的連續座標） ----------
export const SPIN = {
  deadzone: 0.12,            // 中心死區：半徑小於此值視為普通擊球
  sideRadMax: 72,            // 滿強度側旋（rad/s，乘上角色彎球係數）
  topRpmMax: 450,            // 滿強度前旋上限（rpm）
  topCut: 0.5,               // 前旋：原有後旋 × (1 − topCut × 強度)，低於 0 即轉為前旋
  topRefRpm: 6000,          // 前旋削減以此後旋量為基準（木桿後旋少，削減比例較低）
  backAdd: 0.85,             // 後旋：原有後旋 × (1 + backAdd × 強度)
  launchTop: -1.5,          // 滿強度前旋仰角修正（度）
  launchBack: 3,             // 滿強度後旋仰角修正（度）
  perfectShrink: 0.35,       // 滿強度時 PERFECT 區縮小 35%
  greatShrink: 0.15,         // 滿強度時 GREAT 區縮小 15%
  shotBoost: 1.6,            // 旋轉球指令成立時，旋轉效果倍率
  previewMs: 120,            // 拖曳擊球點時預估球路的最短更新間隔
};

/** 球體旋轉物理（physics.ts 使用） */
export const SPIN_PHYS = {
  rollGrip: 0.9,             // 滾動時旋轉與地面的摩擦耦合（× 地形 grip）：後旋回滾、前旋加速滾動
  sideRoll: 0.0012,          // 側旋在地面滾動時造成的轉向
  sideBounce: 0.0006,        // 側旋在落地彈跳時造成的轉向（每 rad/s）
  sideBounceMax: 0.16,       // 單次彈跳最大轉向（rad）
  sideDecay: 2,              // 地面側旋衰減速率（1/秒）
  airDecay: 22,              // 飛行中旋轉衰減時間常數（秒）
};

export type SpinKind = 'top' | 'back' | 'curve' | 'compound';
export interface SpinShotDef { id: string; name: string; en: string; cmd: Arrow[]; dir: number; kind: SpinKind; cost: number }
/** 方向角度（度）：0＝右、90＝上（前旋）、180＝左、−90＝下（後旋） */
export const SPIN_SHOTS: SpinShotDef[] = [
  { id: 'topPow', name: '強力前旋球', en: 'TOP SPIN', cmd: ['U', 'U'], dir: 90, kind: 'top', cost: 0 },
  { id: 'backPow', name: '強力後旋球', en: 'BACK SPIN', cmd: ['D', 'D'], dir: -90, kind: 'back', cost: 0 },
  { id: 'curveL', name: '左旋曲球', en: 'CURVE SHOT', cmd: ['L', 'L'], dir: 180, kind: 'curve', cost: 0 },
  { id: 'curveR', name: '右旋曲球', en: 'CURVE SHOT', cmd: ['R', 'R'], dir: 0, kind: 'curve', cost: 0 },
  { id: 'topL', name: '左前旋曲球', en: 'COMBO SPIN', cmd: ['L', 'U'], dir: 150, kind: 'compound', cost: 0 },
  { id: 'topR', name: '右前旋曲球', en: 'COMBO SPIN', cmd: ['R', 'U'], dir: 30, kind: 'compound', cost: 0 },
  { id: 'backL', name: '左後旋曲球', en: 'COMBO SPIN', cmd: ['L', 'D'], dir: -150, kind: 'compound', cost: 0 },
  { id: 'backR', name: '右後旋曲球', en: 'COMBO SPIN', cmd: ['R', 'D'], dir: -30, kind: 'compound', cost: 0 },
];
export const SPIN_RULE = {
  minStrength: 0.5,          // 旋轉強度門檻
  grade: 'GREAT' as 'PERFECT' | 'GREAT' | 'GOOD',   // 精準度要求（輕鬆模式降為 GOOD）
  easyGrade: 'GOOD' as 'PERFECT' | 'GREAT' | 'GOOD',
  lies: ['TEE', 'FAIRWAY', 'FRINGE', 'ROUGH', 'ROCK', 'ICE', 'GREEN'],  // 允許施放的球位（深草、沙坑、沙灘不可）
};
/** 高階球技的擊球點要求（沒有列出者不限制擊球點）：方向角度與最小強度 */
export const SKILL_SPOT: Record<string, { dir: number; tol: number; min: number }> = {
  dragon: { dir: 90, tol: 50, min: 0.3 },
  ice: { dir: -90, tol: 50, min: 0.3 },
  cycloneL: { dir: 180, tol: 70, min: 0.3 },
  cycloneR: { dir: 0, tol: 70, min: 0.3 },
};

// ---------- 地形（有效力量範圍、精準度、旋轉效率） ----------
export interface TerrainDef { name: string; power: [number, number]; acc: number; spin: number; embed: [number, number] }
/** 依 Mat 列舉名稱索引（course.ts 的 Mat） */
export const TERRAIN: Record<string, TerrainDef> = {
  TEE: { name: '發球台', power: [1, 1], acc: 1, spin: 1, embed: [0, 0] },
  FAIRWAY: { name: '球道', power: [0.98, 1], acc: 1, spin: 1, embed: [0, 0.3] },
  FRINGE: { name: '短草區', power: [0.9, 0.98], acc: 0.97, spin: 0.9, embed: [0.1, 0.5] },
  GREEN: { name: '果嶺', power: [1, 1], acc: 1, spin: 1, embed: [0, 0] },
  ROUGH: { name: '長草區', power: [0.75, 0.9], acc: 0.85, spin: 0.55, embed: [0.2, 0.9] },
  DEEP: { name: '深草區', power: [0.6, 0.75], acc: 0.7, spin: 0.35, embed: [0.4, 1] },
  BUNKER: { name: '沙坑', power: [0.6, 0.85], acc: 0.75, spin: 0.5, embed: [0.1, 0.85] },
  BEACH: { name: '沙灘', power: [0.6, 0.85], acc: 0.75, spin: 0.5, embed: [0.1, 0.85] },
  ROCK: { name: '裸土岩地', power: [0.85, 0.95], acc: 0.9, spin: 0.8, embed: [0, 0.4] },
  ICE: { name: '冰面', power: [0.85, 0.95], acc: 0.85, spin: 0.8, embed: [0, 0.2] },
};
export const TERRAIN_RULE = {
  embedW: 0.55,              // 球位埋入對嚴重度的權重
  slopeW: 0.8,               // 坡度（tan）對嚴重度的權重
  slopeLaunch: 0.6,          // 上坡每 1° 增加仰角 0.6°
  sideSlopeDeg: 18,          // 側坡（tan＝1）造成的方向偏移（度）
  accSeverity: 0.3,          // 嚴重度對精準區的縮小比例
  spinSeverity: 0.4,         // 嚴重度對旋轉效率的降低比例
  /** 球桿適性：負值降低懲罰、正值增加懲罰 */
  club: {
    BUNKER: { SW: -0.4, LW: -0.35, PW: -0.15, wedge: -0.1, iron: 0.05, wood: 0.35 },
    BEACH: { SW: -0.4, LW: -0.35, PW: -0.15, wedge: -0.1, iron: 0.05, wood: 0.35 },
    ROUGH: { wedge: -0.1, iron: 0, '3I': 0.15, '4I': 0.1, wood: 0.3 },
    DEEP: { wedge: -0.1, iron: 0.05, '3I': 0.2, '4I': 0.15, wood: 0.35 },
  } as Record<string, Record<string, number>>,
};

// ---------- 技巧獎金 GP ----------
export const GP = {
  perfect: 10, streak3: 30, streak5: 80,
  perfectCountsPutt: false,  // 推桿的 PERFECT 不列入優異擊球（避免刷分）
  spin: { top: 15, back: 15, curve: 20, compound: 30 } as Record<SpinKind, number>,
  special: 50,
  drive250: 20, drive300: 50,          // 開球距離（碼）
  fairway: 10, green: 20, nearPin: 80,
  nearPinStart: 50,                    // 長距離擊球：起始距離至少 50 碼
  nearPinDist: 1,                      // 落在球洞 1 公尺內
  bunkerIn: 150, pin: 30, curveAround: 60,
  curveAroundSide: 4,                  // 繞過障礙：飛行路線偏離直線至少 4 公尺
  score: { PAR: 20, BIRDIE: 100, EAGLE: 300, ALBATROSS: 800, 'HOLE IN ONE': 1500 } as Record<string, number>,
  longPutt: { minM: 15, base: 50, perM: 15, cap: 600 },     // 50＋超過 15m 的公尺數×15
  chipIn: { minYd: 30, base: 100, perYd: 3, cap: 1200 },    // 100＋起始距離碼數×3
  shotCap: 3500, holeCap: 6000,
  coinPerGp: 0.1, coinCapPerMatch: 300,                     // 結算時 GP 轉換金幣（每 10 GP＝1 金幣，上限 300）
};

/** 線上對戰：房間共同規則（固定標準模式，不使用輕鬆模式輔助與道具） */
export const ONLINE_RULE = { easy: true, items: false, energyStart: 100 };
/**
 * 比賽規則（依比賽種類）：自由對戰／多人房間可自由開啟輕鬆模式；錦標賽（大會）不可使用輕鬆模式，但可使用球技。
 * 輕鬆模式是各玩家自己的選擇，伺服器依每一桿送出的 easy 旗標與本規則判定是否採用。
 */
export type MatchKind = 'free' | 'tournament';
export const MATCH_RULES: Record<MatchKind, { easy: boolean; skills: boolean; items: boolean }> = {
  free: { easy: true, skills: true, items: false },
  tournament: { easy: false, skills: true, items: false },
};
