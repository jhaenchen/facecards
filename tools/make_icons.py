"""Generate the app icons as PNGs with no dependencies. Run: python3 tools/make_icons.py"""
import math
import struct
import zlib
from pathlib import Path

BG = (59, 91, 219)
FG = (255, 255, 255)
OUT = Path(__file__).resolve().parent.parent / "icons"


def shade(x, y):
    """Return FG coverage 0..1 for a point in unit coords: a card with a simple face on it."""
    # card (rounded rect) slightly tilted look via plain rect
    in_card = abs(x - 0.5) < 0.27 and abs(y - 0.52) < 0.33
    if not in_card:
        return 0.0
    # head circle cut out of the card in background color, with eyes and a smile in FG
    hx, hy, hr = 0.5, 0.45, 0.16
    d = math.hypot(x - hx, y - hy)
    if d < hr:
        for ex in (0.44, 0.56):
            if math.hypot(x - ex, y - 0.42) < 0.022:
                return 1.0
        sd = math.hypot(x - hx, y - 0.46)
        if 0.075 < sd < 0.098 and y > 0.48:
            return 1.0
        return 0.0
    # shoulders arc
    if y > 0.66 and math.hypot(x - 0.5, y - 0.86) < 0.22 and y < 0.80:
        return 0.0
    return 1.0


def render(size, radius_frac, maskable=False):
    ss = 3
    rows = []
    r = radius_frac * size
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            acc = 0.0
            alpha_acc = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    fx = (px + (sx + 0.5) / ss)
                    fy = (py + (sy + 0.5) / ss)
                    # rounded-square background mask
                    cx = min(max(fx, r), size - r)
                    cy = min(max(fy, r), size - r)
                    inside = maskable or math.hypot(fx - cx, fy - cy) <= r
                    if not inside:
                        continue
                    alpha_acc += 1
                    u, v = fx / size, fy / size
                    if maskable:  # keep artwork inside the 80% safe zone
                        u, v = (u - 0.5) / 0.8 + 0.5, (v - 0.5) / 0.8 + 0.5
                    acc += shade(u, v)
            n = ss * ss
            a = alpha_acc / n
            t = acc / max(alpha_acc, 1)
            col = [round(BG[i] * (1 - t) + FG[i] * t) for i in range(3)]
            row += bytes(col + [round(a * 255)])
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    (OUT / "icon-192.png").write_bytes(render(192, 0.22))
    (OUT / "icon-512.png").write_bytes(render(512, 0.22))
    (OUT / "icon-maskable-512.png").write_bytes(render(512, 0, maskable=True))
    (OUT / "apple-touch-icon.png").write_bytes(render(180, 0, maskable=True))  # iOS rounds corners itself
    print("wrote", sorted(p.name for p in OUT.iterdir()))
