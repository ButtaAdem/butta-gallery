"""Stone for the gallery: Calacatta, Crema Marfil and Portoro marble, and the cut-slab floor.

Veins are the zero lines of a tilted, warped wave, so they run across the slab in one
direction, wander, fork, thicken and fade, the way mineral seams do. Everything tiles.
   python3 tools/make_marble.py          (writes tex/*.jpg)
"""
import os, numpy as np, cv2
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tex')
def noise(n, beta, seed, lo=1, hi=1e9, stretch=(1, 1)):
    """Tileable fractal noise, zero mean and unit spread."""
    r = np.random.default_rng(seed); f = np.fft.fftfreq(n) * n; fx, fy = np.meshgrid(f, f)
    k = np.hypot(fx * stretch[0], fy * stretch[1]); a = np.where((k >= lo) & (k < hi), np.maximum(k, 1) ** -beta, 0)
    x = np.fft.ifft2(np.fft.fft2(r.standard_normal((n, n))) * a).real; return ((x - x.mean()) / x.std()).astype(np.float32)
sm = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
def seams(n, d, warp, width, seed, gate=0.0, fine=.022):
    """Veins along the integer direction d; returns (core line, soft halo), both 0-1."""
    y, x = np.mgrid[0:n, 0:n].astype(np.float32) / n
    ph = d[0] * x + d[1] * y + warp * noise(n, 2.35, seed) + fine * noise(n, 1.7, seed + 1, 5)
    s = np.sin(2 * np.pi * ph); gy, gx = np.gradient(s); g = np.hypot(gx, gy) + 1e-4
    dist = np.abs(s) / np.maximum(g, .0025) * (1024 / n)                      # pixels from the seam
    w = width * np.exp(.75 * noise(n, 1.6, seed + 2, 1)); on = sm(noise(n, 1.7, seed + 3), gate - .7, gate + .8)
    side = sm(s / .5, -1, 1)                                                 # the stain bleeds further to one side
    return np.exp(-(dist / w) ** 1.4) * on, np.exp(-dist / (w * (5 + 16 * side))) * on
def col(*c): return np.array(c, np.float32) / 255
def mix(a, b, t): return a + (b - a) * t[..., None]
def save(name, im, q=90): cv2.imwrite(f'{OUT}/{name}', (np.clip(im, 0, 1)[..., ::-1] * 255 + .5).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, q])

def calacatta(n, seed, warm=0.0):
    c = np.broadcast_to(col(240, 237, 231), (n, n, 3)).copy()
    c = mix(c, col(222, 220, 217), .75 * sm(noise(n, 2.0, seed), -.4, 2)); c = mix(c, col(236, 226, 208), (.45 + warm) * sm(noise(n, 1.9, seed + 7), .1, 2))
    for i, (d, wp, wd, g, a) in enumerate([((2, 1), .20, 2.6, .25, .8), ((3, 2), .16, 1.1, .2, .5), ((-1, 3), .2, .7, .5, .35)]):
        core, halo = seams(n, d, wp, wd, seed + 20 + 9 * i, g)
        c = mix(c, col(178, 174, 170), .62 * a * halo); c = mix(c, col(122, 118, 114) if i else col(134, 124, 108), .78 * a * core)
    return c * (1 + .008 * noise(n, .4, seed + 90, 30))[..., None]
def crema(n, seed):
    c = np.broadcast_to(col(219, 200, 170), (n, n, 3)).copy()
    c = mix(c, col(233, 218, 192), .8 * sm(noise(n, 1.9, seed), -.6, 1.6)); c = mix(c, col(203, 180, 146), .5 * sm(noise(n, 1.7, seed + 3, 2), .2, 2.2))
    c = mix(c, col(238, 226, 205), .5 * sm(noise(n, 1.1, seed + 5, 10), .9, 2.4))                        # shell flecks
    for i, (d, wp, wd, g, a) in enumerate([((1, 2), .26, .8, .35, .55), ((3, -1), .22, .5, .6, .4)]):
        core, halo = seams(n, d, wp, wd, seed + 20 + 9 * i, g); c = mix(c, col(196, 164, 122), .45 * a * halo); c = mix(c, col(160, 118, 76), .7 * a * core)
    return c * (1 + .010 * noise(n, .5, seed + 90, 20))[..., None]
def portoro(n, seed):
    c = np.broadcast_to(col(17, 15, 15), (n, n, 3)).copy(); c = mix(c, col(42, 37, 34), .7 * sm(noise(n, 1.7, seed), 0, 2.2))
    for i, (d, wp, wd, g, a) in enumerate([((3, 1), .15, 2.3, .35, 1), ((5, 2), .12, 1.0, .3, .8), ((2, -3), .16, .6, .7, .55)]):
        core, halo = seams(n, d, wp, wd, seed + 20 + 9 * i, g); gold = mix(np.broadcast_to(col(176, 126, 56), (n, n, 3)), col(226, 196, 142), sm(noise(n, 1.4, seed + 60 + i, 3), -.8, 1.4))
        c = mix(c, col(84, 62, 38), .40 * a * halo); c = c + (gold - c) * (.92 * a * core)[..., None]
    return c
def floor(n):
    """4 x 4 slabs, each cut from another part of the quarry block and turned; dark cabochons at the crossings."""
    A, B = calacatta(2048, 300, .25), crema(2048, 340); r = np.random.default_rng(4); t = n // 4; out = np.zeros((n, n, 3), np.float32)
    for j in range(4):
        for i in range(4):
            src = A * .8 + B * .2 if (i + j) % 2 else A * .42 + B * .58; x, y = r.integers(0, 2048 - t, 2); q = np.rot90(src[y:y + t, x:x + t], r.integers(0, 4))
            out[j * t:j * t + t, i * t:i * t + t] = q * r.uniform(.97, 1.015) * np.array([1, r.uniform(.99, 1.004), r.uniform(.972, 1.004)])
    P = portoro(1024, 400); P = np.tile(P, (n // 1024, n // 1024, 1)); y, x = np.mgrid[0:n, 0:n]
    dx, dy = np.abs((x + t // 2) % t - t // 2), np.abs((y + t // 2) % t - t // 2); m = dx + dy; k = .115 * t
    joint = np.minimum(dx, dy).astype(np.float32); joint = np.where(m > k, joint, 99); joint = np.minimum(joint, np.abs(m - k) / 1.4)
    out = mix(out, col(120, 104, 84), .72 * (1 - sm(joint, .6, 2.0))); edge = 1 - sm(joint, 2, 7); out *= (1 - .06 * edge)[..., None]
    ins = (m < k - 1.5)[..., None]; return np.where(ins, P * 1.05, out)
if __name__ == '__main__':
    save('carrara.jpg', calacatta(1024, 100)); save('wall_marble.jpg', crema(1024, 140)); save('portoro.jpg', portoro(1024, 200)); save('floor_marble.jpg', floor(2048), 88)
