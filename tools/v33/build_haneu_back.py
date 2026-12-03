# 晴羽「背後打擊」圖集：第 0 列 背後揮桿、第 1 列 背後推桿、第 2 列 反應（沿用舊正面反應）
# 晴羽背後視角圖集（僅在人物被遮擋的視角播放）；一般視角仍使用 haneu.png 正面版
# 三列腳底對齊同一點，揮桿接觸點為角色 contact，推桿以 frameOffsets 對準推桿頭
import json, sys
import numpy as np
from PIL import Image
sys.path.insert(0, 'tools/v33')
from build_characters import load_frames, alpha, FW, FH, GROUND
SRC = 'assets/characters_batch03'

def feet_and_head(frames):
    a0 = alpha(frames[0]); ys, xs = np.nonzero(a0); g = ys.max(); top = ys.min()
    band = a0[g - 70:g + 1]; cols = np.nonzero(band.any(0))[0]
    groups = []; s = p = cols[0]
    for c in cols[1:]:
        if c - p > 3: groups.append((s, p)); s = c
        p = c
    groups.append((s, p))
    x1 = groups[-1][1]; x0 = max(groups[-1][0], x1 - 44)
    hy, hx = np.nonzero(band[:, x0:x1 + 1]); head = (hx.mean() + x0, hy.mean() + g - 70)
    shoe = a0[g - 14:g + 1]; sx = np.nonzero(shoe.any(0))[0]; sx = sx[sx < x0 - 6]
    foot = (sx.min() + sx.max()) / 2
    return g, top, foot, head, min(np.nonzero(alpha(f))[1].min() for f in frames), max(np.nonzero(alpha(f))[1].max() for f in frames)

def place_row(frames, g, foot, fx, scale=1.0):
    row = Image.new('RGBA', (FW * 8, FH))
    for i, f in enumerate(frames):
        al = alpha(f); gi = np.nonzero(al)[0].max()
        im = f.resize((round(f.width * scale), round(f.height * scale)), Image.LANCZOS) if scale != 1 else f
        ox = round(fx - foot * scale); oy = round(GROUND - g * scale)
        cell = Image.new('RGBA', (FW, FH)); cell.alpha_composite(im, (max(ox, 0), max(oy, 0)), (max(-ox, 0), max(-oy, 0)))
        row.alpha_composite(cell, (i * FW, 0))
    return row

sw, _ = load_frames(f'{SRC}/haneu_swing_back.gif'); pt, _ = load_frames(f'{SRC}/haneu_putt_back.gif')
g, top, foot, head, mnx, mxx = feet_and_head(sw)
gp, topp, footp, headp, _, _ = feet_and_head(pt)
scale = min(1.0, (GROUND - 2) / (g - top + 1))
fx = min(max(176.0, (foot - mnx) * scale + 2), FW - (mxx - foot) * scale - 2)
atlas = Image.new('RGBA', (FW * 8, FH * 3))
atlas.alpha_composite(place_row(sw, g, foot, fx, scale), (0, 0))
atlas.alpha_composite(place_row(pt, gp, footp, fx, scale), (0, FH))
old = Image.open('assets/characters_retired/haneu_front_atlas_v2.png').convert('RGBA').crop((0, FH * 2, FW * 8, FH * 3))
shift = round(fx - 176)
r2 = Image.new('RGBA', (FW * 8, FH))
for i in range(8):
    cell = old.crop((i * FW, 0, (i + 1) * FW, FH)); c2 = Image.new('RGBA', (FW, FH)); c2.alpha_composite(cell, (max(shift, 0), 0), (max(-shift, 0), 0)); r2.alpha_composite(c2, (i * FW, 0))
atlas.alpha_composite(r2, (0, FH * 2))
atlas.save('public/art/char/haneu/haneu_back.png', optimize=True)
cx = round(fx + (head[0] - foot) * scale); cy = round(GROUND - (g - head[1]) * scale)
pcx = round(fx + (headp[0] - footp) * scale); pcy = round(GROUND - (gp - headp[1]) * scale)
d = json.load(open('assets/characters_retired/haneu_front_v2.json'))
real_h = 1.62; fig_h = (g - top) * scale
d.update(atlas='art/char/haneu/haneu_back.png', rows=3, foot=[round(fx), GROUND], contact=[cx, cy], heightM=round(real_h * (GROUND - 8) / fig_h, 3), view='back')
d['frameOffsets'] = [[0, 0]] * 8 + [[pcx - cx, pcy - cy]] * 8 + [[0, 0]] * 8
d['anims']['address'] = {'frames': [0], 'durations': [1000], 'loop': True}
d['anims']['swing'] = {'frames': list(range(8)), 'durations': [100, 90, 110, 150, 55, 45, 100, 300], 'loop': False, 'events': {'5': 'contact'}}
d['anims']['puttAddress'] = {'frames': [8], 'durations': [1000], 'loop': True}
d['anims']['putt'] = {'frames': list(range(8, 16)), 'durations': [80, 220, 200, 110, 60, 140, 220, 99999], 'loop': False, 'events': {'4': 'contact'}}
json.dump(d, open('public/data/characters/haneu_back.json', 'w'), ensure_ascii=False, indent=1)
print('foot', fx, 'contact', (cx, cy), 'putt head', (pcx, pcy), 'scale', scale, 'heightM', d['heightM'])
# 預覽
bg = Image.new('RGBA', atlas.size, (70, 90, 120, 255)); bg.alpha_composite(atlas)
from PIL import ImageDraw
dr = ImageDraw.Draw(bg)
for r_, (x, y) in enumerate([(cx, cy), (pcx, pcy)]):
    for i in range(8): dr.ellipse([i * FW + x - 9, r_ * FH + y - 9, i * FW + x + 9, r_ * FH + y + 9], outline=(255, 0, 0), width=3)
bg.convert('RGB').resize((1840, 666)).save('/tmp/v34/haneu_back_atlas.jpg', quality=85)
