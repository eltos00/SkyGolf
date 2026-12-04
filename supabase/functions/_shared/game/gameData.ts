// ⚠ 自動產生：請修改 src/data/gameData.ts，再執行 npm run sync:shared
import { baseOf, toStatObj, type Stat5 } from './progression.ts';
// 遊戲數值資料（資料驅動：新增球桿/角色/球技只需修改此處或 JSON）

export interface ClubDef {
  id: string; name: string; type: 'wood' | 'iron' | 'wedge' | 'putter';
  maxDist: number;      // 100% 力量、平地無風的總距離（公尺）
  launch: number;       // 擊球仰角（度）
  spin: number;         // 後旋（rpm）
  accMul: number;       // 精準區寬度倍率
}

export const CLUBS: ClubDef[] = [
  { id: '1W', name: '1W 開球木桿', type: 'wood', maxDist: 232, launch: 12, spin: 2600, accMul: 0.85 },
  { id: '3W', name: '3W 球道木桿', type: 'wood', maxDist: 212, launch: 14, spin: 3300, accMul: 0.9 },
  { id: '5W', name: '5W 球道木桿', type: 'wood', maxDist: 196, launch: 16, spin: 3900, accMul: 0.92 },
  { id: '3I', name: '3I 鐵桿', type: 'iron', maxDist: 182, launch: 17, spin: 4400, accMul: 0.95 },
  { id: '4I', name: '4I 鐵桿', type: 'iron', maxDist: 172, launch: 18.5, spin: 4800, accMul: 0.97 },
  { id: '5I', name: '5I 鐵桿', type: 'iron', maxDist: 161, launch: 20, spin: 5300, accMul: 1.0 },
  { id: '6I', name: '6I 鐵桿', type: 'iron', maxDist: 150, launch: 22, spin: 5900, accMul: 1.02 },
  { id: '7I', name: '7I 鐵桿', type: 'iron', maxDist: 139, launch: 25, spin: 6600, accMul: 1.05 },
  { id: '8I', name: '8I 鐵桿', type: 'iron', maxDist: 127, launch: 28, spin: 7300, accMul: 1.08 },
  { id: '9I', name: '9I 鐵桿', type: 'iron', maxDist: 115, launch: 32, spin: 8000, accMul: 1.1 },
  { id: 'PW', name: 'PW 劈起桿', type: 'wedge', maxDist: 102, launch: 36, spin: 8800, accMul: 1.15 },
  { id: 'SW', name: 'SW 沙坑桿', type: 'wedge', maxDist: 80, launch: 44, spin: 9400, accMul: 1.2 },
  { id: 'LW', name: 'LW 高拋挖起桿', type: 'wedge', maxDist: 60, launch: 51, spin: 9800, accMul: 1.25 },
  { id: 'PT', name: 'PT 推桿', type: 'putter', maxDist: 30, launch: 0, spin: 0, accMul: 1.6 },
];

export interface CharStats { power: number; control: number; accuracy: number; spin: number; curve: number }
/** 角色資料（V3.3 資料驅動）：能力、外觀色彩、美術路徑、動畫設定檔 */
export interface CharDef {
  id: string; name: string; gender: 'F' | 'M'; role: string; type: string; color: string; intro: string;
  stats: CharStats; skill: string;
  legacyStats?: number[];
  artReady: boolean;          // 有正式揮桿圖集，可以出戰
  portrait: string;           // 全身立繪（選角、大廳）
  avatar: string;             // 頭像
  anim: string;               // 動畫設定（錨點、接觸點、每格時間、事件）
  animBack?: string;          // 背後視角動畫：只在人物被遮擋的視角播放（目前僅晴羽測試）
  putt?: string; react?: string;   // 推桿／反應動畫（目前只有晴羽有正式美術）
  placeholder?: string[];     // 暫用中的美術項目
}

const C = (id: string, name: string, gender: 'F' | 'M', type: string, color: string, role: string, intro: string,
  st: [number, number, number, number, number], skill: string, artReady = true, placeholder: string[] = ['推桿動畫', '反應動畫']): CharDef => ({
  id, name, gender, type, color, role, intro, skill, artReady, placeholder,
  // V4.0：能力改由 progression.ts 的 CHAR_BASE（Lv.1 內定 22 點、單項上限 30）統一提供；st 參數只保留舊版數值供對照
  stats: toStatObj(baseOf(id)), legacyStats: st,
  portrait: `art/char/${id}/portrait.webp`, avatar: `art/char/${id}/avatar.webp`, anim: `data/characters/${id}.json`,
});

// 角色 Lv.1 內定能力見 progression.ts（總和 22）；下列陣列為 V3 舊版能力（1～10），僅供對照
export const CHARACTERS: CharDef[] = [
  { ...C('haneu', '晴羽', 'F', '平衡型', '#ff8fc4', '元氣開朗的陽光球手', '元氣開朗的陽光球手，|總是帶著笑容面對挑戰！|擁有均衡的能力，|最適合初次踏上球場的玩家。', [7, 7, 8, 7, 6], 'comet', true, ['正式全身立繪（暫用反應圖）']), animBack: 'data/characters/haneu_back.json',
    putt: 'putt', react: 'react' },
  C('sena', '星奈', 'F', '控制型', '#9aa8ff', '優雅的銀髮少女', '優雅沉著的銀髮少女，|揮桿節奏穩定如星光。|控制力出眾，|能把球送到想要的位置。', [5, 9, 8, 7, 6], 'aurora'),
  C('ruri', '琉璃', 'F', '力量型', '#ffcf3a', '充滿活力的運動型球手', '充滿活力的運動型球手，|最喜歡一桿打上果嶺！|驚人的力量，|讓開球距離遙遙領先。', [9, 6, 6, 7, 7], 'dragon'),
  C('yukine', '雪音', 'F', '精準型', '#8fe3ff', '冷靜的冰雪系球手', '冷靜如冰的雪之少女，|不放過任何細微的風向。|精準度出類拔萃，|關鍵推桿從不失手。', [6, 7, 9, 7, 6], 'ice'),
  C('alice', '艾莉絲', 'F', '球技型', '#b07cff', '奇幻魔法學院球手', '來自魔法學院的見習魔女，|把魔力注入每一顆球。|旋轉與彎球兼具，|特殊球技千變萬化。', [6, 6, 7, 8, 8], 'starfall', true, ['正式全身立繪', '推桿動畫', '反應動畫']),
  C('shalin', '夏琳', 'F', '旋轉型', '#e05ad0', '成熟的度假風球手', '熱帶度假風的成熟球手，|優雅地掌控每一次旋轉。|強烈的倒旋，|讓球精準停在旗桿旁。', [6, 7, 6, 9, 7], 'fish'),
  C('shota', '翔太', 'M', '平衡型', '#ff9f3a', '熱血的新手球手', '熱血又不服輸的少年，|夢想成為天空第一球手！|各項能力平均，|成長潛力無限。', [7, 7, 7, 7, 7], 'thunder'),
  C('kain', '凱恩', 'M', '力量型', '#2f6fe0', '沉穩的競技高手', '沉穩寡言的競技高手，|揮桿如深海般沉重有力。|力量頂尖，|長洞是他的主場。', [9, 7, 6, 7, 6], 'wing'),
  C('soma', '蒼真', 'M', '精準型', '#c8dcff', '冷酷的天才球手', '冷酷的天才球手，|用計算決定每一桿。|精準度極高，|失誤幾乎與他無緣。', [6, 7, 9, 7, 6], 'aurora'),
  C('leo', '雷歐', 'M', '彎球型', '#ff4a3a', '豪爽的冒險家', '豪爽的冒險家，|最愛繞過障礙的華麗彎球！|彎球能力出眾，|再刁鑽的球道也難不倒他。', [7, 6, 6, 7, 9], 'cyclone'),
  C('leon', '里昂', 'M', '控制型', '#f3e2a6', '優雅的貴族球手', '優雅的白金貴族球手，|每一桿都講究完美姿態。|控制力極佳，|擅長穩紮穩打。', [6, 9, 8, 6, 6], 'swallow'),
  C('futo', '風斗', 'M', '球技型', '#3fd6c0', '擅長奇幻球技的球手', '駕馭風之力的球技達人，|讓球乘風翱翔天際。|旋轉與彎球兼具，|擅長各種特殊球技。', [6, 6, 7, 8, 8], 'starfall'),
];
/** 舊存檔角色 ID 對照（V3.3 統一資料夾 ID） */
export const CHAR_ID_ALIAS: Record<string, string> = { seina: 'sena', charlene: 'shalin' };
export const charById = (id: string) => CHARACTERS.find(c => c.id === (CHAR_ID_ALIAS[id] || id)) || CHARACTERS[0];

export type Arrow = 'U' | 'D' | 'L' | 'R';
export interface SkillDef {
  id: string; name: string; desc: string; cmd: Arrow[]; cost: number; color: string;
}

export const SKILLS: SkillDef[] = [
  { id: 'comet', name: '蒼空流星', desc: '高空飛行後快速垂直落下，減少滾動', cmd: ['U', 'U', 'D'], cost: 100, color: '#7fd0ff' },
  { id: 'thunder', name: '雷霆穿雲', desc: '高速低彈道，降低側風影響', cmd: ['L', 'R', 'U'], cost: 100, color: '#ffe066' },
  { id: 'dragon', name: '赤焰龍牙', desc: '強烈上旋，落地後向前猛烈滾動', cmd: ['U', 'U', 'U'], cost: 100, color: '#ff6a3d' },
  { id: 'ice', name: '冰晶逆流', desc: '強烈下旋，落地後向後滾動', cmd: ['D', 'D', 'D'], cost: 100, color: '#a8f0ff' },
  { id: 'cycloneL', name: '旋風月刃・左', desc: '大幅度向左彎曲飛行', cmd: ['L', 'L', 'L'], cost: 100, color: '#b9a4ff' },
  { id: 'cycloneR', name: '旋風月刃・右', desc: '大幅度向右彎曲飛行', cmd: ['R', 'R', 'R'], cost: 100, color: '#b9a4ff' },
  { id: 'swallow', name: '幻影飛燕', desc: '低空飛行，穿越低矮障礙', cmd: ['D', 'L', 'D'], cost: 100, color: '#9dffb0' },
  { id: 'starfall', name: '星落天穹', desc: '超高彈道，越過高山與建築', cmd: ['U', 'D', 'U'], cost: 100, color: '#ffd1f5' },
  { id: 'fish', name: '水面飛魚', desc: '低角度入水時可在水面跳躍', cmd: ['R', 'D', 'R'], cost: 100, color: '#5fe3ff' },
  { id: 'aurora', name: '極光之箭', desc: '高精準直線球，減少環境偏差', cmd: ['L', 'U', 'R'], cost: 100, color: '#c6ffef' },
  { id: 'wing', name: '天翼神擊', desc: '消耗大量能量的強力遠距離擊球', cmd: ['U', 'R', 'D', 'L'], cost: 200, color: '#fff3a0' },
];

export const ARROW_GLYPH: Record<Arrow, string> = { U: '↑', D: '↓', L: '←', R: '→' };

export interface ItemDef { id: string; name: string; desc: string; }
export const ITEMS: ItemDef[] = [
  { id: 'acc', name: '精準藥劑', desc: '本次擊球完美區域加寬 60%' },
  { id: 'feather', name: '無風羽毛', desc: '本次擊球不受風力影響' },
  { id: 'drink', name: '力量飲料', desc: '立即獲得 100 特殊能量' },
];

export const YD = 1.0936133;

/** 以實際能力（內定＋自由配點，或線上比賽鎖定的能力快照）取代角色資料中的能力值 */
export const charWithStats = (c: CharDef, s?: Stat5 | null): CharDef => s && s.length === 5 ? { ...c, stats: toStatObj(s) } : c;
