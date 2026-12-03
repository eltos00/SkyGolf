# 《飛天高球》人物資源自動整理（V3.3）
# 用法：python3 tools/v33/build_characters.py   （可重複執行；新增人物時在 CHARS 加一行並放入來源檔）
# 來源：assets/characters_batch03/{id}_portrait.png、{id}_swing.gif（或 {id}_swing.png 4x2 / 8x1 圖集）
# 輸出：public/art/char/{id}/portrait.png、portrait.webp、swing.png（3680x444 透明、8 格橫排）、swing.gif、avatar.webp
#       public/data/characters/{id}.json（錨點、接觸點、動畫時間、事件）
#       /tmp/v33/char_report.json（驗收報告）
import json, os, shutil, sys
import numpy as np
from PIL import Image, ImageSequence

SRC = 'assets/characters_batch03'
OUT = 'public/art/char'
FW, FH, GROUND = 460, 444, 434
# 真實身高（公尺）：用來換算 Billboard 尺寸，男女不同
CHARS = {
    'sena': 1.64, 'ruri': 1.60, 'yukine': 1.63, 'alice': 1.58, 'shalin': 1.70,
    'shota': 1.74, 'kain': 1.82, 'soma': 1.80, 'leo': 1.79, 'leon': 1.81, 'futo': 1.76,
}
# 左側 4x3 頭像卡在 select_wide（1870x841）上的位置，用來裁切正式頭像
CARD = {'haneu': (148, 200), 'sena': (275, 200), 'ruri': (400, 200), 'yukine': (525, 200),
        'alice': (148, 368), 'shalin': (275, 368), 'shota': (400, 368), 'kain': (525, 368),
        'soma': (148, 524), 'leo': (275, 524), 'leon': (400, 524), 'futo': (525, 524)}
# 揮桿節奏（V3.3 任務書建議值，約 950ms）；Frame 5 為擊球接觸
SWING_MS = [100, 90, 110, 150, 55, 45, 100, 300]

def load_frames(path):
    """GIF 逐格解碼（處理 disposal / 透明）；PNG 圖集依 8x1 或 4x2 由左至右、由上至下拆分"""
    if path.endswith('.gif'):
        im = Image.open(path); frames = []
        canvas = Image.new('RGBA', im.size, (0, 0, 0, 0))
        for f in ImageSequence.Iterator(im):
            fr = f.convert('RGBA'); disp = getattr(f, 'disposal_method', 0)
            base = canvas.copy(); base.alpha_composite(fr); frames.append(base)
            canvas = Image.new('RGBA', im.size, (0, 0, 0, 0)) if disp == 2 else base
        return frames, [f.info.get('duration', 100) for f in ImageSequence.Iterator(Image.open(path))]
    im = Image.open(path).convert('RGBA'); W, H = im.size
    cols, rows = (8, 1) if W / H > 4 else (4, 2)
    cw, ch = W // cols, H // rows
    return [im.crop((c * cw, r * ch, (c + 1) * cw, (r + 1) * ch)) for r in range(rows) for c in range(cols)], None

def alpha(a, t=40): return np.asarray(a)[..., 3] > t

def check_frame(fr):
    a = np.asarray(fr); al = a[..., 3]
    edge = np.concatenate([al[0], al[-1], al[:, 0], al[:, -1]])
    rgb = a[..., :3][al > 200]
    return {
        'has_alpha': bool((al < 10).mean() > 0.3),
        'clipped_edge': bool((edge > 120).mean() > 0.02),
        'checker_or_white_bg': bool((al > 250).mean() > 0.9),
        'opaque_px': int((al > 40).sum()),
    }

def process(cid, real_h, report):
    gif = f'{SRC}/{cid}_swing.gif'; png = f'{SRC}/{cid}_swing.png'
    sw = gif if os.path.exists(gif) else png if os.path.exists(png) else None
    por = f'{SRC}/{cid}_portrait.png'
    r = {'id': cid, 'swing_src': sw, 'portrait_src': por if os.path.exists(por) else None, 'issues': []}
    os.makedirs(f'{OUT}/{cid}', exist_ok=True)
    if sw is None:
        r['issues'].append('缺少揮桿動畫（swing.gif / swing.png）'); report.append(r); return None
    frames, durs = load_frames(sw)
    r['frames'] = len(frames); r['gif_durations'] = durs
    if len(frames) != 8: r['issues'].append(f'揮桿格數 {len(frames)}（應為 8）')
    frames = frames[:8]
    checks = [check_frame(f) for f in frames]; r['frame_checks'] = checks
    if not all(c['has_alpha'] for c in checks): r['issues'].append('部分格無真正透明背景')
    if any(c['clipped_edge'] for c in checks): r['issues'].append('部分格人物或球桿碰到圖片邊緣（可能被裁切）')
    # 每格地面線與雙腳中心（底部 3% 帶狀像素；排除球桿頭：取兩側最外的鞋子群）
    info = []
    for f in frames:
        al = alpha(f); ys, xs = np.nonzero(al)
        gy = ys.max(); band = xs[ys >= gy - 14]
        info.append((gy, band.min(), band.max(), ys.min(), xs.min(), xs.max()))
    g0 = info[0][0]
    # 擊球接觸點：Frame 0（準備）底部帶狀中「最右側、與鞋子分開」的像素群 = 桿頭（右打者，桿頭在右腳右前方）
    a0 = alpha(frames[0])
    def club_head(a, g):
        band = a[int(g - 70):int(g + 1)]
        cols = np.nonzero(band.any(0))[0]
        if not len(cols): return None
        groups = []; start = cols[0]; prev = cols[0]
        for c in cols[1:]:
            if c - prev > 3: groups.append((start, prev)); start = c
            prev = c
        groups.append((start, prev))
        x0, x1 = groups[-1]
        x0 = max(x0, x1 - 44)   # 桿頭寬約 45px：只取最右側，避免與右腳鞋子相連時偏移
        ys, xs = np.nonzero(band[:, x0:x1 + 1])
        return (float(xs.mean() + x0), float(ys.mean() + g - 70))
    head = club_head(a0, g0)
    if head is None:   # 後備：Frame 0 與 Frame 2 差異
        a2 = alpha(frames[2]); diff = a0 & ~a2; diff[:int(g0 - 60)] = False
        dy, dx = np.nonzero(diff); head = (float(dx.mean()), float(dy.mean())) if len(dx) > 30 else None
    if head is None: r['issues'].append('無法自動偵測桿頭位置，接觸點改用雙腳中央')
    # 腳底：Frame 0 底部帶狀扣除桿頭附近像素後的中心
    ys, xs = np.nonzero(a0); band = (ys >= g0 - 16)
    bx = xs[band]
    if head: bx = bx[np.abs(bx - head[0]) > 28]
    foot_x = float((bx.min() + bx.max()) / 2) if len(bx) else float(xs.mean())
    # 各格對齊：以地面線對齊（GIF 本身腳位固定，不做水平平移，以免人物滑動）
    # 等比例：人物高度若超過格子才縮小；水平位置使所有格的聯集落在 460 寬內，盡量讓腳靠近 176
    minx = min(i[4] for i in info); maxx = max(i[5] for i in info); top = min(i[3] for i in info)
    scale = min(1.0, (GROUND - 2) / (g0 - top + 1))
    span_l = (foot_x - minx) * scale; span_r = (maxx - foot_x) * scale
    fx = min(max(176.0, span_l + 2), FW - span_r - 2)
    if abs(fx - 176) > 1: r['issues'].append(f'腳底 X 無法放在 176（人物動作寬度限制），改為 {fx:.0f}，以每角色錨點補償')
    atlas = Image.new('RGBA', (FW * 8, FH))
    for i, f in enumerate(frames):
        im = f
        if scale < 1: im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
        gy = info[i][0] * scale
        ox = round(fx - foot_x * scale); oy = round(GROUND - gy)
        cell = Image.new('RGBA', (FW, FH)); cell.alpha_composite(im, (max(ox, 0), max(oy, 0)), (max(-ox, 0), max(-oy, 0)))
        atlas.alpha_composite(cell, (i * FW, 0))
    atlas.save(f'{OUT}/{cid}/swing.png', optimize=True)
    if sw.endswith('.gif'): shutil.copy(sw, f'{OUT}/{cid}/swing.gif')
    if head:
        cx = round(fx + (head[0] - foot_x) * scale); cy = round(GROUND - (g0 - head[1]) * scale)
    else:
        cx, cy = round(fx + 40), GROUND - 12
    fig_h = (g0 - top) * scale
    r.update(foot=[round(fx), GROUND], contact=[cx, cy], scale=round(scale, 3), figure_px=round(fig_h))
    if abs(cx - 370) > 4 or abs(cy - 421) > 4: r['issues'].append(f'接觸點為 ({cx},{cy})，非目標 (370,421)；以角色資料 contact 補償（球對準桿頭）')
    # 立繪
    if r['portrait_src']:
        p = Image.open(por).convert('RGBA'); bb = p.getchannel('A').point(lambda v: 255 if v > 12 else 0).getbbox(); p = p.crop(bb)
        p.save(f'{OUT}/{cid}/portrait.png', optimize=True)
        s = 1100 / p.height; p.resize((round(p.width * s), 1100), Image.LANCZOS).save(f'{OUT}/{cid}/portrait.webp', quality=88)
        r['portrait_size'] = list(p.size)
    else:
        r['issues'].append('缺少正式全身立繪 portrait.png（暫用揮桿 Frame 0 放大）')
        f0 = atlas.crop((0, 0, FW, FH)); bb = f0.getchannel('A').getbbox(); f0 = f0.crop(bb)
        s = 1100 / f0.height; f0.resize((round(f0.width * s), 1100), Image.LANCZOS).save(f'{OUT}/{cid}/portrait.webp', quality=88)
    # 人物資料（動畫）
    heightM = real_h * (GROUND - 8) / fig_h
    off0 = [cx - fx, 0]
    data = {
        'id': cid, 'atlas': f'art/char/{cid}/swing.png', 'frameW': FW, 'frameH': FH, 'cols': 8, 'rows': 1,
        'heightM': round(heightM, 3), 'foot': [round(fx), GROUND], 'contact': [cx, cy], 'frameOffsets': [[0, 0]] * 8,
        'anims': {
            'address': {'frames': [0], 'durations': [1000], 'loop': True},
            'swing': {'frames': list(range(8)), 'durations': SWING_MS, 'loop': False, 'events': {'5': 'contact'}},
            # 暫時推桿：同角色準備姿勢＋程式小幅推動（缺少正式推桿美術，見待補清單）
            'puttAddress': {'frames': [0], 'durations': [1000], 'loop': True},
            'putt': {'frames': [0, 0, 0, 0, 0, 0, 0], 'durations': [80, 200, 160, 90, 60, 160, 9999], 'loop': False, 'events': {'4': 'contact'},
                     'offsets': [[0, 0], [-5, 0], [-9, 0], [-4, 0], [3, 0], [8, 0], [6, 0]]},
            # 暫時反應：收桿格輕跳／準備格下沉（缺少正式反應美術）
            'cheer': {'frames': [7, 7, 7, 7, 7], 'durations': [120, 120, 120, 120, 1400], 'loop': False, 'offsets': [[0, 0], [0, -14], [0, 0], [0, -10], [0, 0]]},
            'sad': {'frames': [0, 0, 0], 'durations': [300, 300, 1400], 'loop': False, 'offsets': [[0, 0], [0, 4], [0, 6]]},
        },
        'placeholder': {'putt': True, 'react': True, 'portrait': not bool(r['portrait_src'])},
    }
    json.dump(data, open(f'public/data/characters/{cid}.json', 'w'), ensure_ascii=False, indent=1)
    report.append(r); return data

def avatars():
    sel = Image.open('assets/art_batch02/select_wide.png').convert('RGB')
    for cid, (x, y) in CARD.items():
        os.makedirs(f'{OUT}/{cid}', exist_ok=True)
        sel.crop((x + 8, y + 8, x + 110, y + 110)).resize((160, 160), Image.LANCZOS).save(f'{OUT}/{cid}/avatar.webp', quality=90)

if __name__ == '__main__':
    os.makedirs('/tmp/v33', exist_ok=True)
    report = []
    only = sys.argv[1:] or list(CHARS)
    for cid in only: process(cid, CHARS[cid], report)
    avatars()
    json.dump(report, open('/tmp/v33/char_report.json', 'w'), ensure_ascii=False, indent=1)
    for r in report: print(r['id'], r.get('frames'), r.get('foot'), r.get('contact'), r.get('scale'), '|', '；'.join(r['issues']) or 'OK')
