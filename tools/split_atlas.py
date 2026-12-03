# 依 Alpha 連通區塊切割透明圖集（保留原圖不覆蓋），輸出個別物件與索引
import sys, json, numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
src, outdir, prefix = sys.argv[1], sys.argv[2], sys.argv[3]
merge = int(sys.argv[4]) if len(sys.argv) > 4 else 8
im = Image.open(src).convert('RGBA'); a = np.array(im)
mask = a[:, :, 3] > 100
big = ndimage.binary_dilation(mask, iterations=merge)
lab, n = ndimage.label(big)
# 小碎片（落葉、花瓣、水花）併入最近的大物件
sizes = ndimage.sum(mask, lab, range(1, n + 1)); bigthr = sizes.max() * 0.04
cent = ndimage.center_of_mass(mask, lab, range(1, n + 1))
for i in range(n):
    if sizes[i] < bigthr and sizes[i] > 0:
        cy, cx = cent[i]; best, bj = 1e9, -1
        for j in range(n):
            if sizes[j] >= bigthr:
                sl = ndimage.find_objects((lab == j + 1).astype(int))[0]
                dy = max(sl[0].start - cy, 0, cy - sl[0].stop); dx = max(sl[1].start - cx, 0, cx - sl[1].stop)
                d = (dx * dx + dy * dy) ** 0.5
                if d < best: best, bj = d, j
        if bj >= 0 and best < 70: lab[lab == i + 1] = bj + 1
objs = ndimage.find_objects(lab)
items = []
for i, sl in enumerate(objs):
    if sl is None: continue
    ys, xs = sl
    region = (lab[sl] == i + 1) & mask[sl]
    area = region.sum()
    if area < 1500: continue
    sub = a[sl].copy(); sub[:, :, 3] = np.where(region, sub[:, :, 3], 0)
    o = Image.fromarray(sub); bb = o.getbbox(); o = o.crop(bb)
    items.append({'x': xs.start + bb[0], 'y': ys.start + bb[1], 'img': o})
# 依列排序（列高度容忍 120px）
items.sort(key=lambda t: (round((t['y'] + t['img'].height) / 160), t['x']))
index = []
sheet = Image.new('RGBA', im.size, (40, 40, 60, 255)); d = ImageDraw.Draw(sheet)
for k, t in enumerate(items):
    name = f'{prefix}_{k:02d}'
    t['img'].save(f'{outdir}/{name}.png')
    index.append({'name': name, 'w': t['img'].width, 'h': t['img'].height, 'x': t['x'], 'y': t['y']})
    sheet.alpha_composite(t['img'], (t['x'], t['y'])); d.text((t['x'] + 4, t['y'] + 4), str(k), fill=(255, 255, 0, 255))
sheet.convert('RGB').resize((im.width // 2, im.height // 2)).save(f'/tmp/sheet_{prefix}.png')
json.dump(index, open(f'{outdir}/{prefix}_index.json', 'w'))
print(prefix, len(index))
