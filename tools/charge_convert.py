"""第八批：球技聚氣 GIF → 8 格透明 WebP 圖集 + charge.json
用法：python3 tools/charge_convert.py [--src assets/source/charge]
GIF 原檔保留於 assets/source/charge/<id>.gif（不進遊戲包）。
對位：GIF 第 0 格雙腳中心 → 既有揮桿圖集 foot 點；依身高等比縮放（不裁切、不變形）。"""
import json, sys, os
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets/source/charge')
IDS = ['sena','haneu','ruri','yukine','alice','shalin','shota','kain','futo','leon','leo','soma']
EMBEDDED_FX = {'sena','haneu','ruri','yukine','alice','shalin','shota','leo'}
BASE_W, BASE_H = 460, 444   # 揮桿圖集格子；聚氣格子＝此格子加上左／右／上邊距（由全部角色的實際範圍決定）
COLS, ROWS = 4, 2            # 4×2 排列（2240×896）：手機 GPU 貼圖上限 4096，單列 8 格會超過
LINK_SWING_FRAME = 3   # 既有揮桿圖集的上桿頂點
MANUAL = json.load(open(os.path.join(SRC, 'anchors_manual.json'))) if os.path.exists(os.path.join(SRC, 'anchors_manual.json')) else {}

def frames_of(path):
    im = Image.open(path); out = []; durs = []
    for i in range(im.n_frames):
        im.seek(i); out.append(np.array(im.convert('RGBA'))); durs.append(im.info.get('duration', 100))
    return out, durs

def strip_tee(frames):
    """移除 GIF 內畫好的球與球座（八格都在同一位置、位於底部的小型元件），避免與實際的球重疊"""
    h = frames[0].shape[0]; removed = 0
    masks = [f[:, :, 3] > 10 for f in frames]
    lab, n = ndimage.label(masks[0])
    for k in range(1, n + 1):
        comp = lab == k; ys, xs = np.nonzero(comp)
        if len(ys) > 900 or ys.min() < h - 120: continue
        if all(m[comp].mean() > 0.75 for m in masks):   # 八格都在同一處 → 靜態的球／球座
            pad = ndimage.binary_dilation(comp, iterations=4)
            for f in frames: f[pad, 3] = 0
            removed += 1
    return removed

def norm_durs(durs, lo=800, hi=1000):
    """正向播放總長限制在 0.8～1.0 秒，保留原本各格的節奏比例"""
    t = sum(durs); k = 1 if lo <= t <= hi else (lo if t < lo else hi) / t
    return [round(d * k) for d in durs]

def foot_of(a):
    ys, xs = np.nonzero(a > 20)
    bot = ys.max(); band = (ys > bot - 30)
    return (xs[band].min() + xs[band].max()) / 2, bot, ys.min()

def cell_of(arr, d, f):
    """揮桿圖集第 f 格（支援多列圖集）"""
    r = d.get('meta', {}).get('frameRects')
    x, y, w, h = r[f] if r else (f * d['frameW'], 0, d['frameW'], d['frameH'])
    return arr[y:y + h, x:x + w]

def plan(cid):
    """計算一名角色的放置：縮放（依站姿身高）、水平（上桿頂點雙腳中心對齊揮桿圖集第 3 格）、垂直（腳底對齊地面）"""
    frames, durs = frames_of(os.path.join(SRC, cid + '.gif'))
    assert len(frames) == 8, (cid, len(frames))
    tee = strip_tee(frames)
    cdef = json.load(open(os.path.join(ROOT, f'public/data/characters/{cid}.json')))
    sw = np.array(Image.open(os.path.join(ROOT, 'public', cdef['atlas'])).convert('RGBA'))[:, :, 3]
    c0, c3 = cell_of(sw, cdef, 0), cell_of(sw, cdef, LINK_SWING_FRAME)
    atop = np.nonzero(c0 > 20)[0].min()
    bx, _, _ = foot_of(c3)                                   # 揮桿圖集上桿頂點：雙腳中心
    ground = cdef['foot'][1]                                 # 揮桿圖集地面（腳底）
    _, _, gtop = foot_of(frames[0][:, :, 3])                 # 站姿頭頂
    gx, gbot, _ = foot_of(frames[7][:, :, 3])                # 上桿頂點：雙腳中心、腳底（第 0 格底部含桿頭，不當地面）
    s = (ground - atop) / (gbot - gtop)
    return dict(frames=frames, durs=durs, tee=tee, cdef=cdef, s=float(s), ox=float(bx - gx * s), oy=float(ground - gbot * s))

def main():
    plans = {cid: plan(cid) for cid in IDS}
    # 全部角色共用同一格子尺寸：依所有影格實際範圍決定邊距（不裁切桿頭、髮尾、特效）
    lo_x = lo_y = 0; hi_x = BASE_W; hi_y = BASE_H
    for P in plans.values():
        for f in P['frames']:
            ys, xs = np.nonzero(f[:, :, 3] > 20)
            lo_x = min(lo_x, P['ox'] + xs.min() * P['s']); hi_x = max(hi_x, P['ox'] + (xs.max() + 1) * P['s'])
            lo_y = min(lo_y, P['oy'] + ys.min() * P['s']); hi_y = max(hi_y, P['oy'] + (ys.max() + 1) * P['s'])
    pl, pt = int(np.ceil(-lo_x)) + 6, int(np.ceil(-lo_y)) + 6
    FW = int(np.ceil(hi_x)) + 6 + pl; FH = int(np.ceil(hi_y)) + 6 + pt   # 下方也加邊：站姿時桿頭略低於腳底
    FW += FW % 2
    assert FW * COLS <= 4096 and FH * ROWS <= 4096
    gif_anchor = json.load(open(os.path.join(SRC, 'anchors_gif.json')))
    report = {'frame': [FW, FH], 'pad': [pl, pt]}
    for cid, P in plans.items():
        frames, s, cdef = P['frames'], P['s'], P['cdef']
        ox, oy = P['ox'] + pl, P['oy'] + pt
        gh, gw = frames[0].shape[:2]
        nw, nh = round(gw * s), round(gh * s)
        atlas = Image.new('RGBA', (FW * COLS, FH * ROWS), (0, 0, 0, 0)); lost = 0
        for i, f in enumerate(frames):
            im = Image.fromarray(f).resize((nw, nh), Image.LANCZOS)
            cell = Image.new('RGBA', (FW, FH), (0, 0, 0, 0))
            big = Image.new('RGBA', (FW + 2 * nw, FH + 2 * nh), (0, 0, 0, 0)); big.alpha_composite(im, (round(ox) + nw, round(oy) + nh))
            cell = big.crop((nw, nh, nw + FW, nh + FH))
            arr = np.array(cell); arr[arr[:, :, 3] < 8] = 0
            lost += int((np.array(big)[:, :, 3] > 20).sum() - (arr[:, :, 3] > 20).sum())
            atlas.paste(Image.fromarray(arr), ((i % COLS) * FW, (i // COLS) * FH))
        out_dir = os.path.join(ROOT, f'public/art/char/{cid}'); os.makedirs(out_dir, exist_ok=True)
        wp = os.path.join(out_dir, 'charge.webp')
        atlas.save(wp, 'WEBP', quality=82, method=6, exact=False)
        foot = [cdef['foot'][0] + pl, cdef['foot'][1] + pt]
        anchors = [[int(round(ox + x * s)), int(round(oy + y * s))] for x, y in gif_anchor[cid]]
        meta = {
            'id': cid, 'atlas': f'art/char/{cid}/charge.webp', 'frameW': FW, 'frameH': FH, 'cols': COLS, 'rows': ROWS,
            'frames': 8, 'durations': norm_durs(P['durs']),
            'foot': foot, 'contact': [cdef['contact'][0] + pl, cdef['contact'][1] + pt], 'basePad': [pl, pt],
            'finalFrame': 7, 'linkSwingFrame': LINK_SWING_FRAME,
            'clubAnchor': anchors, 'embeddedFx': cid in EMBEDDED_FX, 'reverseSpeed': 0.8,
            'meta': {'frameCount': 8, 'frameWidth': FW, 'frameHeight': FH, 'frameRects': [[(i % COLS) * FW, (i // COLS) * FH, FW, FH] for i in range(8)],
                     'anchorX': foot[0], 'anchorY': foot[1], 'loop': False, 'quality': 82, 'source': f'assets/source/charge/{cid}.gif'},
            'source': {'scale': round(s, 4), 'offset': [round(ox), round(oy)], 'teeRemoved': P['tee'], 'clipPx': lost},
        }
        json.dump(meta, open(os.path.join(ROOT, f'public/data/characters/{cid}_charge.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
        src = os.path.join(SRC, cid + '.gif')
        report[cid] = {'gifKB': round(os.path.getsize(src) / 1024, 1), 'webpKB': round(os.path.getsize(wp) / 1024, 1),
                       'scale': round(s, 3), 'teeRemoved': P['tee'], 'clipPx': lost, 'ms': sum(meta['durations']), 'gifMs': sum(P['durs'])}
        print(cid, report[cid])
    print('frame', FW, FH, 'pad', pl, pt)
    json.dump(report, open(os.path.join(ROOT, 'docs/charge-import-report.json'), 'w'), ensure_ascii=False, indent=1)

if __name__ == '__main__':
    main()
