# 內容感知加寬（seam insertion）：只在低細節區插入像素，保護人物、Logo、按鈕
import numpy as np, json, sys
from PIL import Image
from scipy import ndimage

def energy(img):
    g = np.asarray(img.convert('L'), dtype=np.float32)
    gx = ndimage.sobel(g, 1); gy = ndimage.sobel(g, 0)
    return np.hypot(gx, gy)

def find_seams(E, k, spread=6, pen=40.0):
    H, W = E.shape
    P = np.zeros_like(E)
    seams = np.zeros((k, H), dtype=np.int32)
    INF = 1e9
    for n in range(k):
        e = E + P
        M = e.copy()
        back = np.zeros((H, W), dtype=np.int8)
        for i in range(1, H):
            prev = M[i - 1]
            l = np.empty(W, np.float32); l[0] = INF; l[1:] = prev[:-1]
            r = np.empty(W, np.float32); r[-1] = INF; r[:-1] = prev[1:]
            st = np.stack([l, prev, r])
            a = np.argmin(st, 0)
            M[i] += st[a, np.arange(W)]
            back[i] = a - 1
        j = int(np.argmin(M[-1]))
        for i in range(H - 1, -1, -1):
            seams[n, i] = j
            P[i, j] = INF
            lo, hi = max(0, j - spread), min(W, j + spread + 1)
            P[i, lo:hi] += pen
            if i > 0: j = min(W - 1, max(0, j + int(back[i, j])))
    return seams

def widen(img, k, protect, extra=None):
    E = energy(img)
    if extra is not None: E[extra] += EXTRA_W
    H, W = E.shape
    for (x, y, w, h, wt) in protect:
        E[max(0, y):y + h, max(0, x):x + w] += wt
    seams = find_seams(E, k, pen=PEN)
    a = np.asarray(img.convert('RGB'), dtype=np.float32)
    out = np.zeros((H, W + k, 3), np.float32)
    maps = np.zeros((H, W), np.int32)
    for i in range(H):
        cols = np.sort(seams[:, i])
        dup = np.zeros(W, np.int32); dup[cols] = 1
        shift = np.cumsum(dup) - dup  # 原像素 x 之前插入的數量
        newx = np.arange(W) + shift
        maps[i] = newx
        out[i, newx] = a[i]
        right = np.minimum(np.arange(W) + 1, W - 1)
        ins = cols + 1 + np.arange(len(cols))  # 插入點
        out[i, newx[cols] + 1] = (a[i, cols] + a[i, right[cols]]) / 2
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)), maps

PEN = 40.0
EXTRA_W = 4000
if __name__ == '__main__':
    name, ar = sys.argv[1], float(sys.argv[2])
    spec = json.load(open('tools/screens_src.json'))[name]
    img = Image.open(spec['src']).convert('RGB')
    W, H = img.size
    k = int(round(H * ar - W))
    prot = [r if len(r) == 5 else r + [spec.get('weight', 4000)] for r in spec['protect']]
    prot += [[x - 4, y - 4, w + 8, h + 8, spec.get('spotWeight', 4000)] for kk, (x, y, w, h) in spec['spots'].items() if kk not in spec.get('noprotect', [])]
    PEN = spec.get('pen', 40.0)
    EXTRA_W = spec.get('fgWeight', 4000)
    extra = None
    if spec.get('fgmask'):
        from rembg import remove, new_session
        m = np.asarray(remove(img, session=new_session('isnet-anime')))[:, :, 3] > 60
        x0, y0, x1, y1 = spec['fgmask']
        box = np.zeros_like(m); box[y0:y1, x0:x1] = True
        extra = ndimage.binary_dilation(m & box, iterations=6)
    out, maps = widen(img, k, prot, extra)
    tag = f"{name}_{int(round(ar * 100))}"
    out.save(f'public/art/screens/{tag}.webp', quality=90)
    np.save(f'/tmp/{tag}_map.npy', maps)
    print(tag, out.size)
