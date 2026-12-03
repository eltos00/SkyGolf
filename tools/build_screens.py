# 產生各螢幕比例版本並換算熱區；--json-only 只用既有 /tmp 對照表重建 JSON
import json, subprocess, sys, os, numpy as np
from PIL import Image
src = json.load(open('tools/screens_src.json'))
ARS = {'title': [2.0, 2.222, 2.4], 'lobby': [2.0, 2.222, 2.4], 'select': []  # 拉寬會變形，等 20:9 原生美術（B04）}
only_json = '--json-only' in sys.argv
out = {}
for name, spec in src.items():
    W, H = Image.open(spec['src']).size
    vars_ = [{'ar': round(W / H, 4), 'img': f'art/screens/{name}.webp', 'w': W, 'h': H, 'spots': spec['spots']}]
    for ar in ARS[name]:
        tag = f"{name}_{int(round(ar * 100))}"
        if not only_json or not os.path.exists(f'/tmp/{tag}_map.npy'):
            subprocess.run(['python3', 'tools/widen.py', name, str(ar)], check=True)
        maps = np.load(f'/tmp/{tag}_map.npy')
        nw = Image.open(f'public/art/screens/{tag}.webp').size[0]
        sp = {}
        for k, (x, y, w, h) in spec['spots'].items():
            cy = min(H - 1, y + h // 2)
            x0 = int(maps[cy, max(0, x)]); x1 = int(maps[cy, min(W - 1, x + w - 1)]) + 1
            sp[k] = [x0, y, x1 - x0, h]
        vars_.append({'ar': round(nw / H, 4), 'img': f'art/screens/{tag}.webp', 'w': nw, 'h': H, 'spots': sp})
    out[name] = vars_
json.dump(out, open('public/data/screens.json', 'w'), ensure_ascii=False)
print({k: [v['ar'] for v in vs] for k, vs in out.items()})
