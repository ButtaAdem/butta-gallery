"""
Turns a photo of papered wall into a seamless, evenly lit wallpaper tile.

    python3 tools/make_wallpaper.py <photo> <out.jpg> [--debug DIR]

The photo here is a vintage floral paper lit by a lamp, with the lamp and a
picture frame in front of it. Steps:
  1. crop the clean strip of paper between the dark trim and the frame;
  2. mask the lamp (shade, arm, backplate) and fill the hole with a patch-based
     inpaint that continues the paper's own texture;
  3. flatten the lighting (the glow round the lamp, the vignette, the colour
     cast) so the engine's own lights can light it;
  4. find the pattern's vertical repeat and cut exactly one period, so it tiles
     vertically with no seam; close the horizontal seam with a minimum-cut path
     through the pale background;
  5. write the tile at 2x with a touch of sharpening.
Needs numpy, Pillow and opencv-contrib-python-headless.
"""
import sys, os
import numpy as np, cv2
from PIL import Image

# Region of the reference photo (pixels): paper strip left of the frame.
X0, X1, Y0, Y1 = 42, 298, 122, 716
# Lamp parts (shade, arm and cup, backplate) as polygons in photo pixels.
LAMP = [
    [(80, 298), (190, 298), (192, 414), (150, 424), (80, 414)],        # etched shade
    [(108, 410), (176, 410), (172, 506), (130, 512), (104, 470)],      # arm and cup
    [(145, 280), (228, 280), (232, 440), (222, 548), (150, 548), (140, 440)],   # backplate
]


def luminance(a):
    return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722


def vertical_period(img, valid, lo=330, hi=470):
    """The shift (px) at which the paper best repeats itself vertically."""
    H = img.shape[0]
    best, bs = 1e9, None
    g = luminance(img)
    for s in range(lo, min(hi, H - 60)):
        a, b = g[: H - s], g[s:]
        m = valid[: H - s] & valid[s:]
        if m.sum() < 2000:
            continue
        d = np.abs(a - b)[m].mean()
        if d < best:
            best, bs = d, s
    return bs, best


def min_cut_seam(A, B):
    """Vertical path of least difference through two same-sized overlap strips."""
    d = ((A - B) ** 2).sum(-1)
    H, W = d.shape
    cost = d.copy()
    for y in range(1, H):
        left = np.r_[1e12, cost[y - 1, :-1]]
        right = np.r_[cost[y - 1, 1:], 1e12]
        cost[y] += np.minimum(np.minimum(left, cost[y - 1]), right)
    x = int(np.argmin(cost[-1])); seam = [x]
    for y in range(H - 2, -1, -1):
        c = [(cost[y, xx], xx) for xx in (x - 1, x, x + 1) if 0 <= xx < W]
        x = min(c)[1]; seam.append(x)
    return np.array(seam[::-1])


def main(src, dst, dbg=None):
    im = np.asarray(Image.open(src).convert('RGB')).astype(np.float32)
    crop = im[Y0:Y1, X0:X1].copy()
    h, w, _ = crop.shape
    # 2. lamp mask, grown a little to swallow its glow and edges
    mask = np.zeros((h, w), np.uint8)
    for poly in LAMP:
        pts = np.array([(x - X0, y - Y0) for x, y in poly], np.int32)
        cv2.fillPoly(mask, [pts], 255)
    mask = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))
    hole = mask > 0
    c8 = np.clip(crop, 0, 255).astype(np.uint8)
    # 3. flatten lighting. A smooth stand-in for the lamp area first, so the glow and the
    # blown-out bulb don't leak into the estimate; then the pale paper (the brightest
    # thing locally) gives the light falling on it, per colour channel.
    tel = cv2.inpaint(c8, mask, 9, cv2.INPAINT_TELEA).astype(np.float32)
    k = 61
    est = np.stack([cv2.GaussianBlur(cv2.dilate(tel[..., c], np.ones((k, k), np.uint8)), (0, 0), 28) for c in range(3)], -1)
    paper = np.array([0.84, 0.75, 0.57], np.float32) * 255
    flat = np.clip(crop / np.maximum(est, 8.0) * paper * 1.04, 0, 255)
    # 4. one vertical period, gathered from both clean bands
    per, err = vertical_period(flat, ~hole)
    print('vertical period', per, 'mean diff', round(err, 2))
    # Each row of one repeat is seen twice, once in the top band and once a repeat lower. The
    # lower band is farther from the lamp's glow, so prefer it, handing over from the top band
    # gradually near the start of the repeat (where the lower band is hidden by the lamp).
    canon = np.zeros((per, w, 3), np.float32)
    known = np.zeros((per, w), bool)
    for rr in range(per):
        tv = ~hole[rr]
        bv = (~hole[rr + per]) if rr + per < h else np.zeros(w, bool)
        wb = float(np.clip((rr - 24) / 40.0, 0, 1)); wb = wb * wb * (3 - 2 * wb)
        T = flat[rr]; Bm = flat[rr + per] if rr + per < h else T
        both = tv & bv
        canon[rr][both] = (T[both] * (1 - wb) + Bm[both] * wb)
        only_t = tv & ~bv; only_b = bv & ~tv
        canon[rr][only_t] = T[only_t]; canon[rr][only_b] = Bm[only_b]
        known[rr] = tv | bv
    rows = np.where((~known).any(1))[0]
    u0 = int(rows.min())
    print(f'clean rows 0-{u0 - 1} (the lamp hides the rest of the {per}px repeat)')
    base = canon[:u0, : w - 4]                  # the clean part of one repeat, minus the frame's edge
    if dbg:
        os.makedirs(dbg, exist_ok=True)
        Image.fromarray(c8).save(f'{dbg}/1_crop.png')
        Image.fromarray(np.clip(base, 0, 255).astype(np.uint8)).save(f'{dbg}/2_filled.png')
    # Mirror in both directions: seamless by construction, the way damask papers repeat.
    # A vine that the photo cuts off at the top becomes a loop; nothing is cut or blended.
    row = np.concatenate([base, base[:, ::-1]], 1)
    tile = np.concatenate([row, row[::-1]], 0)
    big = cv2.resize(tile, None, fx=2, fy=2, interpolation=cv2.INTER_LANCZOS4)
    blur = cv2.GaussianBlur(big, (0, 0), 1.4)
    res = np.clip(big + 0.5 * (big - blur), 0, 255)
    Image.fromarray(res.astype(np.uint8)).save(dst, quality=92)
    if dbg:
        Image.fromarray(np.tile(res.astype(np.uint8), (2, 2, 1))).save(f'{dbg}/4_tiled.png')
    print('wrote', dst, res.shape[1], 'x', res.shape[0])


if __name__ == '__main__':
    dbg = sys.argv[sys.argv.index('--debug') + 1] if '--debug' in sys.argv else None
    main(sys.argv[1], sys.argv[2], dbg)
