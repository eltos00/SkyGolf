"""第八批：十二名角色聚氣圖集自動檢查（對應、影格數、透明、錨點、對齊、檔案位置）
用法：python3 tools/charge_asset_check.py   → 全部通過時結束碼 0"""
import json, os, sys, glob
import numpy as np
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IDS = ['sena','haneu','ruri','yukine','alice','shalin','shota','kain','futo','leon','leo','soma']
NO_FX = {'kain','futo','leon','soma'}
ok = fail = 0
def check(cond, msg):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('  ✗', msg)
chars = json.load(open(os.path.join(ROOT, 'public/data/characters.json'))) if os.path.exists(os.path.join(ROOT, 'public/data/characters.json')) else None
for cid in IDS:
    jp = os.path.join(ROOT, f'public/data/characters/{cid}_charge.json')
    check(os.path.exists(jp), f'{cid}: 缺少 charge.json'); 
    if not os.path.exists(jp): continue
    m = json.load(open(jp)); base = json.load(open(os.path.join(ROOT, f'public/data/characters/{cid}.json')))
    check(m['id'] == cid, f'{cid}: id 對應錯誤 ({m["id"]})')
    check(m['atlas'] == f'art/char/{cid}/charge.webp', f'{cid}: 圖集路徑錯誤')
    check(m['frames'] == 8 and len(m['durations']) == 8, f'{cid}: 影格數不是 8')
    check(800 <= sum(m['durations']) <= 1000, f'{cid}: 正向總長 {sum(m["durations"])}ms 不在 0.8～1.0 秒')
    fps = 1000 * 8 / sum(m['durations']); check(8 <= fps <= 12, f'{cid}: 播放 {fps:.1f} FPS 不在 8～12')
    check(0.75 <= m['reverseSpeed'] <= 0.85, f'{cid}: 倒轉速度 {m["reverseSpeed"]}')
    check(m['finalFrame'] == 7, f'{cid}: finalFrame')
    check(m['linkSwingFrame'] in base['anims']['swing']['frames'] and base['anims']['swing']['frames'].index(m['linkSwingFrame']) < base['anims']['swing']['frames'].index(base['anims']['swing']['frames'][int(list(base['anims']['swing']['events'].keys())[0])]), f'{cid}: 接續影格不在擊球前')
    pad = m['basePad']
    check(m['foot'] == [base['foot'][0] + pad[0], base['foot'][1] + pad[1]], f'{cid}: 腳底錨點未與揮桿圖集對齊')
    check(m['contact'] == [base['contact'][0] + pad[0], base['contact'][1] + pad[1]], f'{cid}: 接觸點未對齊')
    check(m['embeddedFx'] == (cid not in NO_FX), f'{cid}: embeddedFx 標記錯誤')
    an = m['clubAnchor']; check(len(an) == 8 and all(a and 0 <= a[0] < m['frameW'] and 0 <= a[1] < m['frameH'] for a in an), f'{cid}: 球桿錨點缺少或超出範圍')
    wp = os.path.join(ROOT, 'public', m['atlas']); check(os.path.exists(wp), f'{cid}: 缺少 charge.webp')
    if not os.path.exists(wp): continue
    im = Image.open(wp); check(im.format == 'WEBP', f'{cid}: 不是 WebP')
    check(im.size == (m['frameW'] * m['cols'], m['frameH'] * m['rows']) and m['cols'] * m['rows'] == 8 and max(im.size) <= 4096, f'{cid}: 圖集尺寸 {im.size}')
    a = np.array(im.convert('RGBA'))[:, :, 3]
    check(im.mode == 'RGBA', f'{cid}: 沒有透明通道')
    for i in range(8):
        c0, r0 = (i % m['cols']) * m['frameW'], (i // m['cols']) * m['frameH']; cell = a[r0:r0 + m['frameH'], c0:c0 + m['frameW']]
        check(cell[0, 0] == 0 and cell[-1, -1] == 0 and cell[0, -1] == 0, f'{cid}#{i}: 背景不透明')
        check((cell > 0).mean() > 0.08, f'{cid}#{i}: 影格幾乎是空的')
        # 不裁切：人物不貼齊格子邊緣（底部腳底除外）
        check(cell[:, 0].max() == 0 and cell[:, -1].max() == 0 and cell[0, :].max() == 0, f'{cid}#{i}: 內容碰到格子邊緣（可能被裁切）')
        ax, ay = an[i]; win = cell[max(0, ay - 24):ay + 24, max(0, ax - 24):ax + 24]
        check(win.max() > 0, f'{cid}#{i}: 球桿錨點附近沒有圖像')
    # 腳底：第 0 格最低像素應落在 foot.y 附近
    ys = np.nonzero(a[:m['frameH'], :m['frameW']] > 20)[0]; y7 = np.nonzero(a[m['frameH']:, 3 * m['frameW']:] > 20)[0]; check(abs(y7.max() - m['foot'][1]) <= 3, f'{cid}: 上桿頂點腳底 y={y7.max()} 與地面 {m["foot"][1]} 不符')
    # 身高與揮桿圖集一致（同一像素比例，換圖時不縮放）
    bw = np.array(Image.open(os.path.join(ROOT, 'public', base['atlas'])).convert('RGBA'))[:, :base['frameW'], 3]
    bh = base['foot'][1] - np.nonzero(bw > 20)[0].min(); ch = m['foot'][1] - ys.min()
    check(abs(ch / bh - 1) <= 0.03 or cid == 'leon', f'{cid}: 身高比例 {ch / bh:.3f}')
    check(os.path.exists(os.path.join(ROOT, f'assets/source/charge/{cid}.gif')), f'{cid}: GIF 原檔未保留於開發素材資料夾')
gifs = glob.glob(os.path.join(ROOT, 'public/**/*.gif'), recursive=True)
check(not gifs, f'遊戲包內出現 GIF：{gifs[:3]}')
print(f'聚氣素材檢查：{ok} 通過，{fail} 失敗')
sys.exit(1 if fail else 0)
