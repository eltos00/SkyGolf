#!/usr/bin/env python3
"""WebP 編碼器（由 scripts/optimize-assets.mjs 呼叫）。

stdin：JSON 陣列，每項 {src, out, quality, alphaQuality, lossless, maxSide}
stdout：JSON 陣列，每項 {src, ok, w, h, alpha, bytes, frames, error}

- 使用 Pillow 內建 libwebp（method=6 最高壓縮效率）
- 透明圖保留 Alpha（alpha_quality 獨立設定，人物髮絲／細線邊緣不出現白邊黑邊）
- 只允許等比例縮小（maxSide），不放大、不裁切、不改變比例
- GIF 僅取第一格做靜態圖（正式動畫一律使用既有 PNG/WebP 圖集，GIF 只作美術來源保存）
"""
import json
import sys

from PIL import Image


def encode(job):
    res = {"src": job["src"], "ok": False}
    try:
        im = Image.open(job["src"])
        frames = getattr(im, "n_frames", 1)
        if job.get("probe"):  # 只讀取資訊（audit 用）
            a = im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info)
            if a:
                a = im.convert("RGBA").getchannel("A").getextrema()[0] < 255
            res.update(ok=True, w=im.size[0], h=im.size[1], alpha=bool(a), frames=frames, format=im.format)
            return res
        im.seek(0)
        has_alpha = im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info)
        im = im.convert("RGBA" if has_alpha else "RGB")
        if has_alpha:
            # 真正有透明像素才保留 Alpha 通道
            lo, _ = im.getchannel("A").getextrema()
            if lo == 255:
                has_alpha = False
                im = im.convert("RGB")
        ms = job.get("maxSide")
        if ms and max(im.size) > ms:
            k = ms / max(im.size)
            im = im.resize((max(1, round(im.size[0] * k)), max(1, round(im.size[1] * k))), Image.LANCZOS)
        import io
        import os

        def enc(**kw):
            b = io.BytesIO()
            im.save(b, "WEBP", method=6, **kw)
            return b.getvalue()

        lossy_kw = {"quality": int(job["quality"])}
        if has_alpha:
            lossy_kw["alpha_quality"] = int(job.get("alphaQuality", 100))
        if job.get("lossless"):
            data, mode = enc(lossless=True, quality=100), "lossless"
        else:
            data, mode = enc(**lossy_kw), "lossy"
            # 動漫風格的人物、UI、特效多為平塗色與細線：有損 WebP 的色度取樣會讓髮絲、眼睛、細線邊緣變糊。
            # 同時試做無損版本；若容量不超過有損版 1.25 倍就採用無損（畫質完全保留）。
            if job.get("tryLossless"):
                ll = enc(lossless=True, quality=100)
                if len(ll) <= len(data) * 1.25:
                    data, mode = ll, "lossless"
        with open(job["out"], "wb") as f:
            f.write(data)
        res.update(ok=True, w=im.size[0], h=im.size[1], alpha=has_alpha, bytes=os.path.getsize(job["out"]), frames=frames, encoding=mode)
    except Exception as e:  # 轉換失敗：保留原始素材並回報
        res["error"] = str(e)
    return res


if __name__ == "__main__":
    jobs = json.load(sys.stdin)
    json.dump([encode(j) for j in jobs], sys.stdout)
