"""
Generates every texture the gallery uses (marble, damask, coffered ceiling,
gilt ornament, canvas, walnut) plus the finale painting. All tileable.
Run:  python3 tools/make_textures.py      (needs numpy + Pillow)
"""
import numpy as np
from PIL import Image, ImageFilter
import os, math

OUT = os.path.join(os.path.dirname(__file__), '..', 'tex')
os.makedirs(OUT, exist_ok=True)


def fbm(n, beta=2.0, seed=0, m=None, lp=None):
    """Tileable fractal noise via spectral synthesis (periodic by construction)."""
    m = m or n
    rng = np.random.default_rng(seed)
    ky = np.fft.fftfreq(n)[:, None]
    kx = np.fft.fftfreq(m)[None, :]
    k = np.sqrt(kx ** 2 + ky ** 2)
    k[0, 0] = 1
    amp = k ** (-beta / 2)
    amp[0, 0] = 0
    if lp:
        amp = amp * np.exp(-(k / lp) ** 2)   # low-pass: keeps contour lines smooth
    ph = rng.uniform(0, 2 * np.pi, (n, m))
    f = np.real(np.fft.ifft2(amp * np.exp(1j * ph)))
    return (f - f.mean()) / f.std()


def norm01(a):
    return (a - a.min()) / (a.max() - a.min() + 1e-9)


def lerp(a, b, t):
    t = t[..., None] if np.ndim(t) == 2 else t
    return np.asarray(a, float) * (1 - t) + np.asarray(b, float) * t


def save(name, rgb, q=88):
    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8))
    img.save(os.path.join(OUT, name), quality=q, optimize=True)
    print('wrote', name, img.size)


def grid(n, m=None):
    m = m or n
    y, x = np.mgrid[0:n, 0:m].astype(float)
    return x / m, y / n


def contour_veins(n, seed, levels, width, beta=3.3, warp=0.5, flow=(1, 1), flow_amt=1.3, crinkle=0.12):
    """Marble veins: thin bands along the contours of a field that flows in one direction
    (so veins run roughly parallel, merging and branching where the noise pushes them),
    with a fine crinkle so edges look like cracks rather than smooth curves."""
    x, y = grid(n)
    a, b = flow
    N = (warp * fbm(n, beta, seed, lp=0.03)
         + flow_amt * np.sin(2 * np.pi * (a * x + b * y) + 1.2 * fbm(n, 3.0, seed + 100, lp=0.02))
         + crinkle * fbm(n, 2.2, seed + 300, lp=0.18))
    wv = 0.5 + norm01(fbm(n, 2.6, seed + 200, lp=0.05))        # width varies along each vein
    out = np.zeros((n, n))
    for l in levels:
        out = np.maximum(out, np.exp(-((N - l) / (width * wv)) ** 2))
    return out


def marble(n, seed, base, cloud, vein, vein2, main=(-0.9, 0.35, 1.3), main_w=0.045, hair=8, hair_w=0.012,
           main_amt=0.85, hair_amt=0.5, cloud_amt=0.6, halo=0.25, speck=0.0, flow=(1, 1)):
    c = norm01(fbm(n, 2.7, seed))
    col = lerp(base, cloud, (c ** 1.5) * cloud_amt)
    v1 = contour_veins(n, seed + 1, main, main_w, flow=flow)
    soft = contour_veins(n, seed + 1, main, main_w * 5, flow=flow)      # a soft halo around the main veins
    hl = np.linspace(-2.2, 2.2, hair) if hair else []
    v2 = contour_veins(n, seed + 2, hl, hair_w, beta=2.9, warp=0.9, flow=(flow[0] * 2, flow[1]), flow_amt=1.0, crinkle=0.2) if hair else 0
    fade = 0.25 + 0.75 * norm01(fbm(n, 2.8, seed + 3, lp=0.05))
    col = lerp(col, vein, np.clip(soft * halo, 0, 1))
    col = lerp(col, vein, np.clip(v1 * main_amt * (0.35 + 0.65 * fade), 0, 1))
    col = lerp(col, vein2, np.clip(v2 * hair_amt * fade, 0, 1))
    if speck:
        sp = fbm(n, 0.5, seed + 11)
        col = col * (1 - speck * 0.18 * (sp > 2.3))[..., None]
    return col + fbm(n, 1.2, seed + 13)[..., None] * 1.2


def make_floor():
    # 2048 px = 2 x 2 slabs, book-matched and rotated for variety.
    n, h = 2048, 1024
    src = marble(1024, 5, (241, 236, 227), (224, 215, 201), (112, 104, 94), (150, 128, 96),
                 main=(-0.9, 0.6), main_w=0.05, hair=7, hair_w=0.016, main_amt=0.55, hair_amt=0.25, halo=0.16, flow=(1, 1))
    slabs = [src, np.fliplr(src), np.flipud(src), np.rot90(src, 2)]
    tones = [1.0, 0.985, 0.975, 0.99]
    out = np.zeros((n, n, 3))
    for i, (s, k) in enumerate(zip(slabs, tones)):
        r, c = divmod(i, 2)
        out[r * h:(r + 1) * h, c * h:(c + 1) * h] = s * k
    # Grout and a faint chamfer highlight at every slab edge.
    for e in (0, h):
        for d, f in ((0, 0.55), (1, 0.7), (2, 1.04)):
            out[(e + d) % n, :] *= f
            out[:, (e + d) % n] *= f
    save('floor_marble.jpg', out)


def make_wall():
    w = marble(1024, 21, (231, 216, 192), (213, 195, 167), (178, 156, 124), (190, 170, 140),
               main=(-0.6, 0.9), main_w=0.07, hair=6, hair_w=0.016, main_amt=0.3, hair_amt=0.22, flow=(0, 1),
               cloud_amt=0.85, halo=0.2, speck=1)
    save('wall_marble.jpg', w)


def make_portoro():
    p = marble(1024, 33, (16, 14, 13), (30, 26, 22), (204, 160, 86), (232, 220, 196),
               main=(-1.0, -0.1, 0.8), main_w=0.045, hair=8, hair_w=0.014, main_amt=0.95, hair_amt=0.6, flow=(2, 1),
               cloud_amt=0.8, halo=0.12)
    save('portoro.jpg', p)


def make_carrara():
    c = marble(1024, 44, (242, 241, 237), (226, 225, 221), (128, 128, 132), (160, 160, 164),
               main=(-0.7, 0.8), main_w=0.045, hair=7, hair_w=0.014, main_amt=0.6, hair_amt=0.35, halo=0.18, flow=(1, -1))
    save('carrara.jpg', c)


def make_damask():
    """Crimson silk damask: a mirrored floral (central bloom, palmette above, pendant
    below, scrolling leaves either side) on a half-drop repeat, tone on tone."""
    W, H = 512, 768
    yy, xx = np.mgrid[0:H, 0:W].astype(float)

    def motif(cx, cy):
        dx = np.abs(xx - cx) / W            # mirrored: |dx|
        dy = (yy - cy) / H
        m = np.zeros((H, W))
        def blob(ox, oy, rx, ry, rot=0.0):
            X, Y = dx - ox, dy - oy
            c, s_ = math.cos(rot), math.sin(rot)
            u, v = X * c + Y * s_, -X * s_ + Y * c
            return (u / rx) ** 2 + (v / ry) ** 2
        # central bloom: rose curve
        r = np.hypot(dx * 1.0, dy * 0.68)
        th = np.arctan2(dy, dx + 1e-9)
        petals = 0.055 + 0.03 * np.abs(np.cos(3 * th))
        m = np.maximum(m, np.clip((petals - r) * 220, 0, 1))
        m = np.where(r < 0.018, 0.35, m)                                   # eye of the bloom
        # palmette above (teardrop) and pendant below
        m = np.maximum(m, np.clip((1 - blob(0, -0.2, 0.05, 0.11)) * 6, 0, 1))
        m = np.maximum(m, np.clip((1 - blob(0, -0.33, 0.025, 0.05)) * 6, 0, 1))
        m = np.maximum(m, np.clip((1 - blob(0, 0.19, 0.035, 0.08)) * 6, 0, 1))
        # scrolling leaves
        for (ox, oy, rx, ry, rot) in ((0.13, -0.07, 0.11, 0.035, -0.6), (0.2, 0.08, 0.1, 0.03, 0.7),
                                      (0.1, 0.13, 0.07, 0.022, -0.4), (0.24, -0.17, 0.07, 0.02, 1.0)):
            m = np.maximum(m, np.clip((1 - blob(ox, oy, rx, ry, rot)) * 5, 0, 1))
        # veins carved into leaves
        vein = np.abs(np.sin((dx * 40 + dy * 25))) < 0.12
        m = np.where((m > 0.9) & vein, 0.55, m)
        stem = np.clip(1 - np.abs(dx) / 0.006, 0, 1) * (np.abs(dy) < 0.3)
        return np.maximum(m, stem * 0.8)

    m = np.zeros((H, W))
    for cx, cy in ((W / 2, H / 2), (0, 0), (W, 0), (0, H), (W, H)):
        m = np.maximum(m, motif(cx, cy))
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))) / 255
    weave = (np.sin(xx * np.pi / 1.5) * 0.5 + 0.5)
    base = np.array([88, 12, 20], float)
    sheen = np.array([128, 26, 32], float)
    col = lerp(base, sheen, m * 0.75)
    col += (weave * (2 + 6 * m))[..., None] * np.array([1, 0.4, 0.4])
    col += fbm(H, 1.0, 62, W)[..., None] * 2
    save('damask.jpg', col)


def make_coffer():
    # One coffer cell: stepped square recess with a gilt rosette. Colour + normal map.
    n = 1024
    x, y = grid(n)
    dx, dy = np.abs(x - 0.5), np.abs(y - 0.5)
    d = np.maximum(dx, dy)                      # square distance from centre
    steps = [(0.5, 0.0), (0.40, 0.25), (0.34, 0.5), (0.29, 0.75), (0.26, 1.0)]
    height = np.zeros((n, n))
    for edge, hgt in steps:
        height = np.where(d < edge, hgt, height)
    height = np.asarray(Image.fromarray((height * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3))) / 255.0
    # rosette
    r = np.hypot(x - 0.5, y - 0.5)
    ang = np.arctan2(y - 0.5, x - 0.5)
    petals = 0.5 + 0.5 * np.cos(ang * 8)
    ros = np.clip(1 - r / (0.085 + 0.04 * petals), 0, 1)
    ros_h = ros ** 0.5 * 0.6
    height = height - ros_h * 0.6               # rosette stands proud of the panel (recess is "down")
    # colour: ivory plaster, darker deeper; rosette and a fillet line in gold
    depth = np.clip(1 - height, 0, 1)
    ivory = np.array([232, 220, 197], float)
    shade = np.array([196, 180, 152], float)
    col = lerp(ivory, shade, depth * 0.55 * (d < 0.4))
    gold = np.array([205, 160, 80], float)
    fillet = np.clip(1 - np.abs(d - 0.40) / 0.006, 0, 1) + np.clip(1 - np.abs(d - 0.26) / 0.005, 0, 1)
    col = lerp(col, gold, np.clip(ros * 1.6, 0, 1))
    col = lerp(col, gold, np.clip(fillet, 0, 1) * 0.9)
    col += fbm(n, 1.4, 71)[..., None] * 3
    save('coffer.jpg', col)
    # normal map from height (height up = towards viewer)
    hz = (1 - depth) * 18.0
    gy, gx = np.gradient(hz)
    nz = np.ones_like(gx)
    nrm = np.stack([-gx, gy, nz], -1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    save('coffer_n.jpg', (nrm * 0.5 + 0.5) * 255, q=92)


def make_gilt():
    # Carved ornament bump for picture frames (acanthus-ish ripples + noise), grayscale.
    n = 512
    x, y = grid(n)
    a = np.sin(2 * np.pi * (6 * x + 0.6 * np.sin(2 * np.pi * 2 * y))) * 0.5 + 0.5
    b = np.sin(2 * np.pi * (3 * y + 0.4 * np.sin(2 * np.pi * 3 * x))) * 0.5 + 0.5
    f = norm01(fbm(n, 1.8, 81))
    h = norm01(a * 0.45 + b * 0.25 + f * 0.6)
    save('gilt_bump.jpg', np.repeat(h[..., None] * 255, 3, -1), q=90)


def make_canvas():
    n = 256
    x, y = grid(n)
    w = (np.sin(2 * np.pi * 64 * x) * np.sin(2 * np.pi * 64 * y) * 0.5 + 0.5)
    w = w * 0.7 + norm01(fbm(n, 1.2, 91)) * 0.3
    save('canvas_bump.jpg', np.repeat(w[..., None] * 255, 3, -1), q=90)


def make_walnut():
    n = 512
    x, y = grid(n)
    t = fbm(n, 2.0, 101)
    rings = np.sin(2 * np.pi * (8 * x + 1.5 * t)) * 0.5 + 0.5
    streak = norm01(fbm(n, 1.4, 102))
    col = lerp((40, 24, 16), (104, 66, 40), rings ** 3 * 0.7 + streak * 0.5)
    save('walnut.jpg', col)


def make_finale():
    """An original romantic landscape: golden-hour valley, clouds, lake, dark trees."""
    W, H = 2048, 1300
    rng = np.random.default_rng(7)
    yy, xx = np.mgrid[0:H, 0:W].astype(float)
    u, v = xx / W, yy / H
    sun = (0.63, 0.47)
    hz = 0.58                                         # horizon line
    # sky
    sky_top = np.array([34, 52, 82], float)
    sky_mid = np.array([122, 128, 140], float)
    sky_low = np.array([246, 196, 120], float)
    t = np.clip(v / hz, 0, 1)
    sky = lerp(sky_top, sky_mid, np.clip(t * 1.6, 0, 1))
    sky = lerp(sky, sky_low, np.clip((t - 0.55) / 0.45, 0, 1) ** 1.4)
    rs = np.hypot((u - sun[0]) * 1.5, v - sun[1])
    glow = np.exp(-rs * 7.0)
    sky = sky + glow[..., None] * np.array([255, 190, 110]) * 0.75
    sky = sky + (np.exp(-rs * 40) * 255)[..., None] * 0.9
    # clouds (stretched horizontally), lit on their sun-facing side
    cn = fbm(1024, 3.2, 11)
    cn = np.asarray(Image.fromarray(((norm01(cn)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)) / 255.0
    cn2 = np.asarray(Image.fromarray(((norm01(fbm(512, 2.8, 12))) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)) / 255.0
    cl = np.clip((cn * 0.7 + cn2 * 0.5 - 0.6) * 2.2, 0, 1)
    cl *= np.clip(1 - (v - 0.05) / 0.5, 0, 1) ** 0.7 * (v < hz)
    lit = np.clip(1 - rs * 1.6, 0, 1)
    cloud_dark = np.array([88, 78, 92], float)
    cloud_lit = np.array([255, 214, 160], float)
    shade = np.roll(cl, (-6, 10), (0, 1))
    edge = np.clip(cl - shade * 0.8, 0, 1)
    ccol = lerp(cloud_dark, cloud_lit, np.clip(lit * 0.9 + edge * 1.5, 0, 1))
    img = lerp(sky, ccol, cl * 0.92)
    # mountains: three ridges with aerial perspective
    def ridge(seed, base, amp, rough):
        r2 = np.random.default_rng(seed)
        f = np.zeros(W)
        for k in range(1, 9):   # rolling hills: a few octaves of sines
            f += np.sin(2 * np.pi * (k * 1.3 * u[0] + r2.uniform())) / k ** 1.3
        f += np.convolve(r2.normal(0, 1, W), np.ones(9) / 9, 'same') * 0.03 * rough
        f = (f - f.mean()) / (f.std() + 1e-9)
        return base - amp * f
    for i, (base, amp, col, haze) in enumerate([
            (hz - 0.06, 0.06, (150, 140, 160), 0.65),
            (hz - 0.02, 0.05, (110, 98, 118), 0.45),
            (hz + 0.01, 0.035, (70, 62, 70), 0.25)]):
        r = ridge(20 + i, base, amp, 0.6)
        m = v > r[None, :]
        col = lerp(col, sky_low, haze * (1 - np.clip((v - r[None, :]) * 10, 0, 1)))
        img = np.where(m[..., None], col, img)
    # lake reflecting the sky
    lake = (v > hz + 0.02) & (v < 0.84)
    ry = np.clip((2 * (hz + 0.02) - v) * H, 0, H - 1).astype(int)
    refl = img[ry, xx.astype(int)] * 0.72
    ripple = (np.sin(v * 900 + fbm(1, 1.0, 31, W)[0][None, :] * 3) * 0.5 + 0.5)
    refl = refl * (0.9 + 0.12 * ripple[..., None])
    img = np.where(lake[..., None], refl, img)
    # foreground bank and trees
    bank = np.convolve(rng.normal(0, 1, W).cumsum(), np.ones(81) / 81, 'same')
    bank = 0.84 - 0.03 * (bank - bank.mean()) / (bank.std() + 1e-9) - 0.08 * np.clip(0.35 - u[0], 0, 1)
    ground = v > bank[None, :]
    gcol = lerp((44, 36, 22), (122, 92, 48), np.clip(lit * 0.6, 0, 1))
    img = np.where(ground[..., None], gcol, img)
    tn = np.asarray(Image.fromarray((norm01(fbm(512, 1.6, 41)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)) / 255.0
    trees = (tn * 0.55 + np.clip(0.33 - u, 0, 1) * 3.2 + np.clip(v - 0.2, 0, 1) * 0.6 - 1.05) > 0
    trees |= (tn * 0.5 + np.clip(u - 0.9, 0, 1) * 4.5 + np.clip(v - 0.35, 0, 1) * 0.8 - 1.0) > 0
    tcol = lerp((20, 22, 14), (64, 58, 30), np.clip(tn * lit * 0.9, 0, 1))
    img = np.where(trees[..., None], tcol, img)
    # painterly finish: soften, stroke texture, warm varnish, vignette, craquelure
    pim = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.0)).filter(ImageFilter.ModeFilter(7))
    img = np.asarray(pim).astype(float)
    strokes = np.asarray(Image.fromarray((norm01(fbm(512, 1.0, 51)) * 255).astype(np.uint8)).resize((W, H)).filter(ImageFilter.GaussianBlur(1))) / 255.0
    img *= (0.97 + 0.05 * strokes)[..., None]
    vig = np.clip(1 - (np.hypot(u - 0.5, (v - 0.5) * 1.2) - 0.25) * 1.2, 0.35, 1)
    img = img * vig[..., None]
    img = img * np.array([1.04, 0.98, 0.86])
    crack = norm01(1 - np.abs(fbm(1024, 1.7, 52)))
    crack = np.asarray(Image.fromarray((crack ** 30 * 255).astype(np.uint8)).resize((W, H))) / 255.0
    img *= (1 - crack * 0.18)[..., None]
    save('finale.jpg', img, q=90)


def make_medallion():
    """Inlaid floor medallion: compass star in black-and-gold Portoro, Carrara and brass, with alpha."""
    n = 1024
    x, y = grid(n)
    dx, dy = x - 0.5, y - 0.5
    r = np.hypot(dx, dy) * 2                      # 0 centre .. 1 edge
    th = np.arctan2(dy, dx)
    port = np.asarray(Image.open(os.path.join(OUT, 'portoro.jpg')).resize((n, n))).astype(float)
    carr = np.asarray(Image.open(os.path.join(OUT, 'carrara.jpg')).resize((n, n))).astype(float)
    rosso = carr * np.array([0.62, 0.26, 0.22])
    brass = np.array([196, 156, 84], float)
    col = carr.copy()
    # rings
    ring = lambda a, b: (r > a) & (r < b)
    col[ring(0.86, 0.98)] = port[ring(0.86, 0.98)]
    col[ring(0.835, 0.86) | ring(0.98, 1.0)] = brass
    col[ring(0.62, 0.64)] = brass
    # sixteen-point star: long points alternate Portoro / Rosso, short points brass-edged
    def star(points, inner, outer, phase=0.0):
        a = (th + phase) * points / (2 * np.pi)
        f = np.abs(a - np.round(a))                # 0 on a point axis, .5 between
        return r < inner + (outer - inner) * (1 - 2 * f)
    long8 = star(8, 0.12, 0.83)
    short8 = star(8, 0.1, 0.6, phase=np.pi / 8)
    half = (np.sin(th * 8 + np.pi / 2) > 0)       # split each point into a lit and a shaded half
    col[short8] = np.where(half[short8][:, None], rosso[short8], rosso[short8] * 0.7)
    col[long8] = np.where(half[long8][:, None], port[long8], port[long8] * 0.75 + 30)
    col[r < 0.1] = brass
    col[r < 0.07] = port[r < 0.07]
    alpha = np.clip((1.0 - r) * 300, 0, 1) * 255
    rgba = np.dstack([np.clip(col, 0, 255), alpha]).astype(np.uint8)
    Image.fromarray(rgba, 'RGBA').save(os.path.join(OUT, 'medallion.png'), optimize=True)
    print('wrote medallion.png')


def make_shadow():
    """Soft contact shadow (alpha) used under furniture and along wall bases."""
    n = 256
    x, y = grid(n)
    r = np.hypot(x - 0.5, y - 0.5) * 2
    a = np.clip(1 - r, 0, 1) ** 1.8 * 255
    Image.fromarray(np.dstack([np.zeros((n, n, 3)), a]).astype(np.uint8), 'RGBA').save(os.path.join(OUT, 'shadow.png'))
    print('wrote shadow.png')


def make_ornament():
    """Carved gilt ornament strip for frames, as a height map (grayscale).
    Tiles horizontally; vertically it holds four bands that the frame profile maps onto:
    0.00-0.18 bead-and-reel, 0.18-0.45 egg-and-dart, 0.45-0.82 acanthus leaves, 0.82-1 plain fillet."""
    W, H = 512, 512
    yy, xx = np.mgrid[0:H, 0:W].astype(float)
    u = xx / W; v = yy / H
    h = np.zeros((H, W))
    # bead and reel (8 beads per tile)
    b = (v < 0.18)
    bv = (v / 0.18 - 0.5) * 2
    cu = (u * 8) % 1
    bead = np.clip(1 - ((cu - 0.38) / 0.3) ** 2 - bv ** 2 * 0.9, 0, 1) ** 0.5
    reel = np.clip(1 - ((cu - 0.86) / 0.07) ** 2 - bv ** 2 * 1.6, 0, 1) ** 0.5 * 0.7
    h = np.where(b, np.maximum(bead, reel), h)
    # egg and dart (4 eggs per tile)
    e = (v >= 0.18) & (v < 0.45)
    ev = ((v - 0.18) / 0.27 - 0.5) * 2
    cu = (u * 4) % 1
    egg = np.clip(1 - ((cu - 0.5) / 0.3) ** 2 - ((ev + 0.1) / 0.85) ** 2, 0, 1) ** 0.45
    shell = np.clip(1 - ((cu - 0.5) / 0.4) ** 2 - ((ev + 0.05) / 1.0) ** 2, 0, 1)
    shell = np.where(shell > 0, 0.45, 0) * (egg < 0.05)
    dart = np.clip(1 - np.abs(cu - 0.0) * 18 - np.abs(cu - 1.0) * 0, 0, 1)
    dart = np.maximum(np.clip(1 - np.minimum(cu, 1 - cu) * 20, 0, 1) * np.clip(1 - (ev + 1) * 0.6, 0, 1), 0)
    h = np.where(e, np.maximum(np.maximum(egg, shell), dart * 0.8), h)
    # acanthus: overlapping lobed leaves leaning one way (2 per tile)
    a = (v >= 0.45) & (v < 0.82)
    av = (v - 0.45) / 0.37
    cu = (u * 2) % 1
    leaf = np.zeros((H, W))
    for off in (0.0, 0.5, 1.0):
        x = cu - off + (av - 0.5) * 0.25
        width = 0.22 * np.sin(np.clip(av, 0, 1) * np.pi) ** 0.7
        lobes = 0.75 + 0.25 * np.cos(av * np.pi * 7)
        body = np.clip(1 - (x / (width * lobes + 1e-6)) ** 2, 0, 1)
        rib = np.clip(1 - np.abs(x) / 0.012, 0, 1) * 0.35
        leaf = np.maximum(leaf, body ** 0.6 - rib * (body > 0))
    h = np.where(a, leaf, h)
    # plain fillet with fine burnish noise
    f2 = v >= 0.82
    h = np.where(f2, 0.55, h)
    h = h + norm01(fbm(512, 1.6, 121)) * 0.06
    h = np.asarray(Image.fromarray((np.clip(h, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1)))
    save('ornament.jpg', np.repeat(h[..., None], 3, -1), q=92)


def make_velvet():
    """Velvet pile: soft crushed variation, used as a bump and roughness map."""
    n = 512
    a = norm01(fbm(n, 2.4, 131)) * 0.7 + norm01(fbm(n, 1.0, 132)) * 0.3
    save('velvet.jpg', np.repeat((a * 255)[..., None], 3, -1), q=90)


if __name__ == '__main__':
    import make_marble as mm; mm.save("carrara.jpg", mm.calacatta(1024, 100)); mm.save("wall_marble.jpg", mm.crema(1024, 140)); mm.save("portoro.jpg", mm.portoro(1024, 200)); mm.save("floor_marble.jpg", mm.floor(2048), 88)   # the stone now comes from make_marble.py
    make_damask()
    make_coffer(); make_gilt(); make_canvas(); make_walnut(); make_finale()
    make_medallion(); make_shadow(); make_ornament(); make_velvet()


# Patina for the carved gilt: recesses darker (run after make_ornament).
def make_ornament_ao():
    h = np.asarray(Image.open(os.path.join(OUT, 'ornament.jpg')).convert('L')).astype(float) / 255
    ao = (0.42 + 0.58 * h) * 255
    save('ornament_ao.jpg', np.dstack([ao, ao * 0.97, ao * 0.9]), q=90)


if __name__ == '__main__':
    make_ornament_ao()


def make_sky_glass():
    """Frosted glass pane texture (grayscale): faint ripple and edge darkening per pane."""
    n = 256
    x, y = grid(n)
    rip = norm01(fbm(n, 2.2, 161)) * 0.25 + 0.75
    save('glass_frost.jpg', np.repeat((rip * 255)[..., None], 3, -1), q=90)


if __name__ == '__main__':
    make_sky_glass()
