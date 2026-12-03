# 碧海晴灣環境素材處理：手動拆分黏連物件 → 命名 → 打包材質頁；地表/海洋無縫化；天空盒接縫修正
import json, os, numpy as np
from PIL import Image, ImageFilter
SRC = 'assets/environment/blue_bay/source/'
OUT = 'public/env/blue_bay/'
NAMES = {
 'tree': ['palm_big+palm_twin+palm_curved', 'palm_short', 'flower_tree', 'banana', 'traveler_palm', 'hibiscus_bush', 'plumeria_bush+cordyline', 'fern'],
 'flower': ['hib_red', 'hib_pink', 'hib_yellow', 'hib_white', 'bougainvillea', 'plumeria_white', 'plumeria_pink', 'hydrangea_blue', 'hydrangea_pink', 'ixora',
            'croton', 'red_ginger', 'bird_paradise', 'monstera', 'pothos', 'flowers_white', 'flowers_pink', 'flowers_yellow', 'ivy', 'pampas'],
 'rock': ['arch_island', 'waterfall_cliff', 'cliff_fence', 'seastack', 'rock_flower_splash', 'rock_sand', 'rock_cave', 'rock_moss', 'rocks_small', 'flat_rocks', 'rock_block', 'rock_spire', 'rocks_round', 'shore_tile', 'shore_rocks_tile', 'cliff_wall', 'cliff_wall_flowers'],
 'float': ['castle', 'crystal_portal', 'sakura_tree', 'airship_dock', 'bridged_isles', 'small_tree', 'small_flowers', 'small_waterfall', 'ring_arch', 'crystal', 'ruins_orb', 'tiny_isles'],
 'prop': ['clubhouse', 'gazebo', 'lighthouse', 'cottage', 'windmill', 'rope_bridge', 'stone_bridge', 'pier', 'flower_arch', 'fountain', 'parasol_table', 'bench', 'signpost', 'fence',
          'flag_big+flags_small', 'banner_blue', 'banner_red', 'banner_purple', 'map_board', 'golf_cart', 'tent_shop+cabana', 'ball_monument'],
 'anim': ['airship_big', 'airship_flower', 'airship_small', 'balloon_rainbow', 'balloon_check', 'balloon_heart', 'galleon', 'sail_blue', 'sail_red', 'yacht', 'dolphin', 'dolphin_small',
          'gull', 'butterfly_blue', 'butterfly_yellow', 'butterfly_pink', 'parrot_a', 'parrot_b', 'parrot_c', 'petals', 'leaves', 'wind_swirl', 'water_spout', 'rainbow'],
}
DIRS = {'tree': 'trees', 'flower': 'vegetation', 'rock': 'rocks', 'float': 'floating_islands', 'prop': 'buildings', 'anim': 'animated_props'}

def split_cols(img, n):
    """依透明度最低的直行切開 n 個並排物件"""
    a = np.array(img)[:, :, 3].astype(float).sum(0)
    W = img.width; cuts = []
    for k in range(1, n):
        c = int(W * k / n); lo, hi = max(1, c - W // (3 * n)), min(W - 1, c + W // (3 * n))
        cuts.append(lo + int(np.argmin(a[lo:hi])))
    xs = [0] + cuts + [W]; out = []
    for i in range(n):
        p = img.crop((xs[i], 0, xs[i + 1], img.height)); bb = p.getbbox(); out.append(p.crop(bb))
    return out

def pack(items, size=2048, pad=4):
    """簡易 shelf 打包；必要時整體縮放"""
    scale = 1.0
    while True:
        x = y = rowh = 0; rects = {}; ok = True
        for name, im in sorted(items.items(), key=lambda t: -t[1].height):
            w, h = int(im.width * scale), int(im.height * scale)
            if x + w + pad > size: x, y, rowh = 0, y + rowh + pad, 0
            if y + h + pad > size: ok = False; break
            rects[name] = (x, y, w, h); x += w + pad; rowh = max(rowh, h)
        if ok: break
        scale *= 0.92
    page = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    for name, (x, y, w, h) in rects.items():
        page.alpha_composite(items[name].resize((w, h), Image.LANCZOS), (x, y))
    return page, rects, scale

index = {}
for key, sub in DIRS.items():
    idx = json.load(open(f'{OUT}{sub}/{key}_index.json'))
    items = {}
    for k, it in enumerate(idx):
        im = Image.open(f"{OUT}{sub}/{it['name']}.png").convert('RGBA')
        name = NAMES[key][k] if k < len(NAMES[key]) else f'{key}_{k}'
        parts = name.split('+')
        if len(parts) > 1:
            for nm, p in zip(parts, split_cols(im, len(parts))): items[nm] = p
        else: items[name] = im
    page, rects, sc = pack(items)
    # 透明邊緣向外擴色，避免 mipmap 時出現白邊
    rgb = page.convert('RGB').filter(ImageFilter.MaxFilter(5)); a = page.split()[3]
    bleed = Image.composite(page.convert('RGB'), rgb, a.point(lambda v: 255 if v > 8 else 0)); bleed.putalpha(a)
    bleed.save(f'{OUT}{sub}/atlas.webp', quality=88, method=6)
    index[key] = {'atlas': f'env/blue_bay/{sub}/atlas.webp', 'size': 2048, 'scale': round(sc, 3),
                  'items': {n: {'x': r[0], 'y': r[1], 'w': r[2], 'h': r[3], 'srcW': items[n].width, 'srcH': items[n].height} for n, r in rects.items()}}
    print(key, len(rects), 'scale', round(sc, 3))

# ---- 地表材質：裁切 8 格（去除標籤）並做無縫化 ----
def seamless(im):
    a = np.asarray(im).astype(np.float32); h, w = a.shape[:2]
    s = np.roll(np.roll(a, h // 2, 0), w // 2, 1)
    yy, xx = np.mgrid[0:h, 0:w]
    m = np.minimum(np.minimum(xx, w - 1 - xx) / (w * 0.5), np.minimum(yy, h - 1 - yy) / (h * 0.5))
    m = np.clip(m * 2.2, 0, 1) ** 1.5
    out = a * m[..., None] + s * (1 - m[..., None])
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
os.makedirs(OUT + 'terrain', exist_ok=True)
ta = Image.open(SRC + '01_terrain_texture_atlas.png').convert('RGB')
tiles = ['tee', 'fairway', 'rough', 'deep', 'green', 'sand', 'soil', 'rock']
cols = [(10, 380), (392, 762), (775, 1145), (1158, 1528)]; rows = [(112, 445), (540, 915)]
for i, n in enumerate(tiles):
    x0, x1 = cols[i % 4]; y0, y1 = rows[i // 4]
    t = ta.crop((x0, y0, x1, y1)).resize((512, 512), Image.LANCZOS)
    seamless(t).save(f'{OUT}terrain/{n}.webp', quality=90)
# ---- 海洋材質 ----
os.makedirs(OUT + 'water', exist_ok=True)
oa = Image.open(SRC + '06_ocean_water_atlas.png').convert('RGB')
for n, box in {'deep': (12, 6, 380, 340), 'outer': (395, 6, 762, 340), 'near': (778, 6, 1146, 340), 'shallow': (1160, 6, 1528, 340), 'sparkle': (8, 752, 256, 960)}.items():
    seamless(oa.crop(box).resize((512, 512), Image.LANCZOS)).save(f'{OUT}water/{n}.webp', quality=88)
# 水花（球體落水效果）：取暗色背景以亮度轉透明
sp = oa.crop((1228, 425, 1530, 610)).convert('RGB'); arr = np.asarray(sp).astype(np.float32)
lum = arr.mean(2); bg = np.array([8, 40, 110], np.float32)
alpha = np.clip((np.abs(arr - bg).sum(2) - 60) / 220, 0, 1) * np.clip((lum - 70) / 120, 0, 1)
rgba = np.dstack([np.clip(arr * 1.05 + 20, 0, 255), alpha * 255]).astype(np.uint8)
Image.fromarray(rgba, 'RGBA').save(f'{OUT}water/splash.png')
# ---- 天空盒：修正左右接縫 ----
os.makedirs(OUT + 'skybox', exist_ok=True)
sky = np.asarray(Image.open(SRC + '02_tropical_skybox.png').convert('RGB')).astype(np.float32)
h, w = sky.shape[:2]; B = 48
for i in range(B):
    t = (i + 0.5) / B * 0.5
    l, r = sky[:, i].copy(), sky[:, w - 1 - i].copy()
    sky[:, i] = l * (1 - (0.5 - t)) + r * (0.5 - t); sky[:, w - 1 - i] = r * (1 - (0.5 - t)) + l * (0.5 - t)
Image.fromarray(sky.astype(np.uint8)).resize((2048, 1024), Image.LANCZOS).save(f'{OUT}skybox/sky.webp', quality=90)
json.dump(index, open(OUT + 'env_index.json', 'w'), ensure_ascii=False)
print('done')
