#!/usr/bin/env python3
"""Generates the Cinelab mark and every icon asset deterministically.

Design: "Netflix style" — a flat black badge (#141414) with a single,
bold, flat-red (#E50914) ring-segment "C", echoing the letter-on-black
app icons of the big streamers. No gradients, no glow, no shadows.

Run from anywhere:  python3 tools/make_icons.py
Requires: Pillow (pip install pillow)

The same ring-segment geometry is carried by the Android vector drawables
(values/drawable sky_logo_solid, ic_banner_foreground, mipmap adaptive
icons via the 432px raster foregrounds written here):

  ring segment, outer radius 34, inner 18, 52° gap on the right,
  viewport 100x100, centered on (50, 50).
"""
import os
import struct
import math
from io import BytesIO
from PIL import Image, ImageDraw, ImageFont

SS = 4  # supersample factor

# ── palette (Netflix style) ────────────────────────────────────────
RED    = (0xE5, 0x09, 0x14)   # cinema red (the only brand color)
BLACK  = (0x14, 0x14, 0x14)   # Netflix canvas / badge
WHITE  = (0xFF, 0xFF, 0xFF)   # wordmark / monochrome glyph
MUTED  = (0xB3, 0xB3, 0xB3)   # secondary text on black


def c_polygon(cx, cy, r_out, r_in, gap_deg, steps=72):
    """Ring-segment "C" as a single polygon (gap centered on the +x axis)."""
    a0, a1 = gap_deg, 360 - gap_deg
    pts = []
    for i in range(steps + 1):
        t = math.radians(a0 + (a1 - a0) * i / steps)
        pts.append((cx + r_out * math.cos(t), cy + r_out * math.sin(t)))
    for i in range(steps + 1):
        t = math.radians(a1 - (a1 - a0) * i / steps)
        pts.append((cx + r_in * math.cos(t), cy + r_in * math.sin(t)))
    return pts


def rounded_mask(size, radius_ratio=0.225):
    w, h = size
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], radius=radius_ratio * min(w, h), fill=255)
    return m


def draw_c(draw, size, color, scale=1.0, center=None):
    """Draw the flat red C centered in `size` (in 100-unit design space)."""
    w, h = size
    if center is None:
        center = (w / 2, h / 2)
    u = min(w, h) / 100.0 * scale
    cx, cy = center
    pts = [(cx + (x - 50) * u, cy + (y - 50) * u) for x, y in c_polygon(50, 50, 34, 18, 52)]
    draw.polygon(pts, fill=color + (255,))


def render_mark(size, with_bg=True, bg_rounded=True, mark_scale=0.78):
    """Full Cinelab Netflix-style mark. size = final px."""
    S = size * SS
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    if with_bg:
        bg = Image.new("RGBA", (S, S), BLACK + (255,))
        if bg_rounded:
            canvas.paste(bg, (0, 0), rounded_mask((S, S)))
        else:
            canvas.paste(bg, (0, 0))
    mark_S = int(S * mark_scale)
    mark = Image.new("RGBA", (mark_S, mark_S), (0, 0, 0, 0))
    draw_c(ImageDraw.Draw(mark), (mark_S, mark_S), RED)
    off = ((S - mark_S) // 2, (S - mark_S) // 2)
    canvas.alpha_composite(mark, off)
    return canvas.resize((size, size), Image.LANCZOS)


def rounded_icon(size):
    return render_mark(size, with_bg=True, bg_rounded=True)


def flat_icon(size):
    return render_mark(size, with_bg=True, bg_rounded=False)


def foreground(size):
    """Adaptive-icon foreground: red C on transparent, safe-zone padded."""
    S = size * SS
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    mark_S = int(S * 0.62)
    mark = Image.new("RGBA", (mark_S, mark_S), (0, 0, 0, 0))
    draw_c(ImageDraw.Draw(mark), (mark_S, mark_S), RED)
    off = ((S - mark_S) // 2, (S - mark_S) // 2)
    canvas.alpha_composite(mark, off)
    return canvas.resize((size, size), Image.LANCZOS)


def monochrome(size):
    """Single-color white silhouette (notifications / themed icons)."""
    S = size * SS
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    mark_S = int(S * 0.62)
    mark = Image.new("RGBA", (mark_S, mark_S), (0, 0, 0, 0))
    draw_c(ImageDraw.Draw(mark), (mark_S, mark_S), WHITE)
    off = ((S - mark_S) // 2, (S - mark_S) // 2)
    canvas.alpha_composite(mark, off)
    return canvas.resize((size, size), Image.LANCZOS)


def load_font(root, weight, px):
    names = {
        "black": ("inter_black.ttf", "Inter-Black.ttf", "DejaVuSans-Bold.ttf"),
        "bold": ("inter_bold.ttf", "Inter-Bold.ttf", "DejaVuSans-Bold.ttf"),
    }[weight]
    candidates = [os.path.join(root, "android", "app", "src", "main", "res", "font", n) for n in names]
    candidates += ["/usr/share/fonts/truetype/dejavu/" + names[-1]]
    for path in candidates:
        try:
            return ImageFont.truetype(path, px)
        except Exception:
            continue
    return ImageFont.load_default()


def banner(w, h, wordmark=True):
    S = 4
    W, H = w * S, h * S
    canvas = Image.new("RGBA", (W, H), BLACK + (255,))
    compact = h < 240  # TV banner (320x180) — tight layout, no kicker
    mark_scale = 0.66 if compact else 0.72
    mark = render_mark(int(H * mark_scale), with_bg=False, mark_scale=0.92)
    mx = int(W * (0.038 if compact else 0.05))
    my = (H - mark.height) // 2
    canvas.alpha_composite(mark, (mx, my))
    if wordmark:
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        font_size = int(H * (0.30 if not compact else 0.175))
        font = load_font(root, "black", font_size)
        d = ImageDraw.Draw(canvas)
        tx = mx + mark.width + int(W * (0.028 if compact else 0.045))
        # shrink the wordmark until it fits the remaining width — never overflow
        max_w = W - tx - int(W * 0.04)
        while font_size > 8 and d.textlength("CINELAB", font=font) > max_w:
            font_size -= 2
            font = load_font(root, "black", font_size)
        if compact:
            ty = (H - font_size) // 2 - int(H * 0.02)
        else:
            ty = (H - font_size) // 2 - int(H * 0.035)
        d.text((tx, ty), "CINELAB", font=font, fill=WHITE + (255,))
        if not compact:
            # red kicker under the wordmark — the one brand color
            kicker = load_font(root, "bold", int(H * 0.075))
            ky = ty + int(font_size * 1.02)
            d.text((tx + 2, ky), "F R E E   &   O P E N - S O U R C E", font=kicker, fill=RED + (255,))
    return canvas.resize((w, h), Image.LANCZOS)


def write_icns(out_path):
    """Hand-roll a minimal .icns (PNG-compressed chunks) — Pillow can't write one."""
    sizes = {"ic07": 128, "ic08": 256, "ic09": 512, "ic10": 1024}
    chunks = []
    for ostype, px in sizes.items():
        img = flat_icon(px)
        buf = BytesIO()
        img.save(buf, format="PNG")
        data = buf.getvalue()
        chunks.append(ostype.encode("ascii") + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    with open(out_path, "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body) + 8) + body)


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    A = os.path.join(root, "android", "app", "src", "main", "res")
    # --- Android legacy + debug/prerelease mipmaps (identical mark)
    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for src in ("main", "debug", "prerelease"):
        base = os.path.join(root, "android", "app", "src", src)
        res = os.path.join(base, "res") if src != "main" else A
        for dens, px in densities.items():
            d = os.path.join(res, f"mipmap-{dens}")
            os.makedirs(d, exist_ok=True)
            rounded_icon(px).save(os.path.join(d, "ic_launcher.png"))
            rounded_icon(px).save(os.path.join(d, "ic_launcher_round.png"))
        # Play store listing icon (512px, full-bleed)
        flat_icon(512).save(os.path.join(base, "ic_launcher-playstore.png"))
    # banner for TV (xhdpi folder) — main + debug + prerelease mirrors
    banner(320, 180).save(os.path.join(A, "mipmap-xhdpi", "ic_banner.png"))
    for src in ("debug", "prerelease"):
        d = os.path.join(root, "android", "app", "src", src, "res", "mipmap-xhdpi")
        if os.path.isdir(d):
            banner(320, 180).save(os.path.join(d, "ic_banner.png"))
    # adaptive-icon rasters (432px png in drawable-xxxhdpi)
    fg_dir = os.path.join(A, "drawable-xxxhdpi")
    os.makedirs(fg_dir, exist_ok=True)
    foreground(432).save(os.path.join(fg_dir, "ic_launcher_foreground_sky.png"))
    monochrome(432).save(os.path.join(fg_dir, "ic_launcher_monochrome_sky.png"))
    # --- desktop + docs + website
    os.makedirs(os.path.join(root, "desktop", "build"), exist_ok=True)
    flat_icon(1024).save(os.path.join(root, "desktop", "build", "icon.png"))
    flat_1024 = Image.open(os.path.join(root, "desktop", "build", "icon.png"))
    flat_1024.save(os.path.join(root, "desktop", "build", "icon.ico"),
                   sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
    write_icns(os.path.join(root, "desktop", "build", "icon.icns"))
    rounded_icon(512).save(os.path.join(root, "docs", "icon.png"))
    banner(1280, 360).save(os.path.join(root, "docs", "banner.png"))
    # website/ is generated single-file output (vite-singlefile) — it references
    # inline data URIs and logo.svg only, so there is no assets/ to write here.
    print("icons done")


if __name__ == "__main__":
    main()
