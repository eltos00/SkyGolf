// 本機存檔（localStorage），具版本欄位以便日後升級
export interface SaveData {
  v: number; created: boolean; name: string; charId: string; caddieId: string;
  lineup: string[];   // 選角展示順位（最多 3 人；第一順位 = 目前使用球手）
  level: number; exp: number; coins: number; energy: number;
  items: Record<string, number>;
  stats: { rounds: number; holes: number; perfect: number; shots: number; holeInOne: number; best: Record<string, number>; longest: number };
  settings: { quality: 'auto' | 'saver' | 'balanced' | 'high'; perfPanel: boolean; sfx: number; shortFx: boolean; haptics: boolean; showAim: boolean; easy: boolean };
}
const KEY = 'skygolf_save';
export const defaultSave = (): SaveData => ({
  v: 1, created: false, name: '飛天球手', charId: 'haneu', caddieId: 'coco', lineup: ['haneu'], level: 1, exp: 0, coins: 1000, energy: 100,
  items: { acc: 3, feather: 3, drink: 2 },
  stats: { rounds: 0, holes: 0, perfect: 0, shots: 0, holeInOne: 0, best: {}, longest: 0 },
  settings: { quality: 'auto', perfPanel: false, sfx: 0.8, shortFx: false, haptics: true, showAim: true, easy: false },
});
export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultSave();
    const d = JSON.parse(raw);
    const base = defaultSave();
    const out: SaveData = { ...base, ...d, items: { ...base.items, ...d.items }, stats: { ...base.stats, ...d.stats }, settings: { ...base.settings, ...d.settings } };
    // 省電設定：舊版畫質值（low/mid）轉為新的省電模式名稱
    const qmap: Record<string, SaveData['settings']['quality']> = { low: 'saver', mid: 'balanced' };
    out.settings.quality = qmap[out.settings.quality as string] || out.settings.quality;
    if (!['auto', 'saver', 'balanced', 'high'].includes(out.settings.quality)) out.settings.quality = 'auto';
    // V3.3：角色 ID 統一（seina→sena、charlene→shalin），補上順位
    const alias: Record<string, string> = { seina: 'sena', charlene: 'shalin' };
    out.charId = alias[out.charId] || out.charId;
    out.lineup = (Array.isArray(d.lineup) ? d.lineup : [out.charId]).map((x: string) => alias[x] || x).filter((x: string, i: number, a: string[]) => a.indexOf(x) === i).slice(0, 3);
    if (out.lineup[0] !== out.charId) out.lineup = [out.charId, ...out.lineup.filter(x => x !== out.charId)].slice(0, 3);
    return out;
  } catch { return defaultSave(); }
}
export function writeSave(s: SaveData) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } }
export const expToNext = (lv: number) => 100 + lv * 40;
export const TITLES = ['新手球員', '見習球手', '業餘球手', '進階球手', '精英球手', '職業球手', '大師球手', '傳奇球手', '飛天球王'];
export const titleFor = (lv: number) => TITLES[Math.min(TITLES.length - 1, Math.floor((lv - 1) / 12))];
