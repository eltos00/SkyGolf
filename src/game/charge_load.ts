// 第八批：載入角色的聚氣圖集設定與圖片（只載入本場出戰角色；經資源管理器去重，離場時隨 'hole' 群組釋放）
import { assets } from '../assets';
import { chargeUrl, type ChargeDef } from './charge';

const defs = new Map<string, Promise<ChargeDef | null>>();

/** animUrl：角色揮桿設定（data/characters/<id>.json）；失敗時回傳 null（該角色照常揮桿，不顯示聚氣） */
export function loadChargeDef(animUrl: string, group = 'hole'): Promise<ChargeDef | null> {
  const u = chargeUrl(animUrl);
  let p = defs.get(u);
  if (!p) { p = fetch(u).then(r => r.ok ? r.json() as Promise<ChargeDef> : null).catch(() => null); defs.set(u, p); p.then(d => { if (!d) defs.delete(u); }); }
  return p.then(async d => {
    if (!d) return null;
    try { await assets.load(d.atlas, group); } catch { return null; }
    return d;
  });
}
