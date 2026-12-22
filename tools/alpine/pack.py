"""Alpine Year, step 3: turn the renders into the small images the page loads (art/alpine/*.webp).

  far_<season>    colour of the land                      far_light0/1  sun light at moments 0-2 / 3-5
  far_data        r = sky light, g = distance (log), b = coverage
  near_<season>   colour + coverage of the foreground     near_<season>_light0/1, near_<season>_sky (g = plants)
Colours are bled outward past the edges, so blending never picks up a dark fringe.

  python pack.py EXR_DIR SITE_DIR
"""
import sys, os, numpy as np, cv2, OpenEXR
SRC, OUT = sys.argv[1], sys.argv[2] + '/art/alpine'; os.makedirs(OUT, exist_ok=True)
W, H = 640, 480; LMAX = 1.5                       # light value stored as white
def load(f):
    d = {}
    for q in OpenEXR.File(f).parts:
        for k, c in q.channels.items(): d[k.replace('ViewLayer.', '')] = c.pixels.astype(np.float32)
    return d
small = lambda a: cv2.resize(a, (W, H), interpolation=cv2.INTER_AREA)
def bleed(c, a):                                  # c is premultiplied by coverage a: divide out, fill the empty part from the neighbourhood
    out = c / np.maximum(a, 1e-4)[..., None]; w = (a > .02).astype(np.float32); fill, cur, cw = np.zeros_like(c), c * w[..., None], a * w
    done = np.zeros_like(a)
    for s in (1.5, 4, 12, 40, 160):
        b, bw = cv2.GaussianBlur(cur, (0, 0), s), cv2.GaussianBlur(cw, (0, 0), s); k = (done < .5) & (bw > 1e-3); fill[k] = (b / np.maximum(bw, 1e-6)[..., None])[k]; done[k] = 1
    return out * w[..., None] + fill * (1 - w[..., None])
def save(name, img, q=88, alpha=None):
    b = np.clip(img[..., ::-1] * 255 + .5, 0, 255).astype(np.uint8)
    if alpha is not None: b = np.dstack([b, np.clip(alpha * 255 + .5, 0, 255).astype(np.uint8)])
    cv2.imwrite(f'{OUT}/{name}.webp', b, [cv2.IMWRITE_WEBP_QUALITY, q])
def layers(f):
    d = load(f); a = small(d['Combined'][..., 3]); col = small(d['Diffuse Color'])
    alb = bleed(col, a); g = np.array([.3, .5, .2], np.float32); den = np.maximum(col @ g, 1e-3)
    L = [small(d['Combined_sky']) @ g / den] + [small(d['Combined_sun%d' % i]) @ g / den for i in range(6)]
    out = []
    for l in L:                                   # fireflies: a pixel may not outshine its neighbourhood by much
        l = l.astype(np.float32) * (a > .02); m = cv2.medianBlur(l, 3); l = np.where(l > m * 2.6 + .05, m, l)
        out.append(bleed((l * a)[..., None].repeat(3, 2), a)[..., 0])
    return a, alb, out, d
enc = lambda l: np.clip(l / LMAX, 0, 1) ** .5
SEASONS = ('spring', 'summer', 'autumn', 'winter'); acc = None
for s in SEASONS:
    a, alb, L, d = layers(f'{SRC}/far_{s}.exr'); save('far_' + s, np.clip(alb, 0, 1) ** (1 / 2.2), 90)
    acc = L if acc is None else [x + y for x, y in zip(acc, L)]
    if s == 'summer':
        z = d['Depth.Z']; ok = (z < 3e4).astype(np.float32); zz = small(z * ok) / np.maximum(small(ok), 1e-4); zz = bleed((zz * (small(ok) > .02))[..., None].repeat(3, 2) * small(ok)[..., None], small(ok))[..., 0]; A = a
L = [x / 4 for x in acc]                           # the ground is the same all year, so averaging four renders just removes noise
save('far_light0', enc(np.dstack(L[1:4])), 90); save('far_light1', enc(np.dstack(L[4:7])), 90)
save('far_data', np.dstack([enc(L[0]), np.clip(np.log2(np.maximum(zz, 100) / 100) / 7, 0, 1), A]), 101)   # 101 = lossless
for s in SEASONS:
    a, alb, L, d = layers(f'{SRC}/near_{s}.exr'); save('near_' + s, np.clip(alb, 0, 1) ** (1 / 2.2), 90, a)
    save(f'near_{s}_light0', enc(np.dstack(L[1:4])), 86); save(f'near_{s}_light1', enc(np.dstack(L[4:7])), 86); sway = small(load(f'{SRC}/mask_{s}.exr')['Combined'][..., 1]); save(f'near_{s}_sky', np.dstack([enc(L[0]), np.clip(sway, 0, 1), 0 * sway]), 90)      # g: plants, which move in the wind
print(sum(os.path.getsize(f'{OUT}/{f}') for f in os.listdir(OUT)) // 1024, 'KB')
