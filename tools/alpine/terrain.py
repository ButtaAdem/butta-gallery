"""Alpine Year, step 1: carve the mountains.

Uplifts three massifs and lets simulated rivers cut them down (implicit stream-power
erosion plus hillslope creep), which is what gives real ranges their branching ridges
and gullies. Everything is in metres: camera at the origin looking along +y, lake at z=0.
Writes terrain.npz (x, y, z grids).   usage: python terrain.py OUT_DIR
"""
import sys, numpy as np, cv2
from numba import njit

OUT = sys.argv[1]
DX = 12.0; Y0 = 156
X = np.arange(-5400, 5401, DX); Y = np.arange(Y0, 9001, DX)
nx, ny = len(X), len(Y)
XX, YY = np.meshgrid(X, Y)
rng = np.random.default_rng(7)

def noise(shape, cell, seed):
    r = np.random.default_rng(seed)
    g = r.standard_normal((int(shape[0] / cell) + 4, int(shape[1] / cell) + 4)).astype(np.float32)
    big = cv2.resize(g, None, fx=cell, fy=cell, interpolation=cv2.INTER_CUBIC)
    o = int(cell)
    return big[o:o + shape[0], o:o + shape[1]]
def fbm(shape, cell, seed, octv=5):
    s = 0; a = 1.0
    for k in range(octv):
        if cell < 1.5: break
        s = s + a * noise(shape, cell, seed + k); a *= 0.5; cell /= 2
    return s
sh = (ny, nx)
wx = XX + 420 * fbm(sh, 90, 1, 4); wy = YY + 420 * fbm(sh, 90, 11, 4)

# --- the lake: far shore ~900 m away, a wooded headland reaching in on the left ----------
shore = 900 + 130 * np.sin(XX / 330 + 1.0) + 60 * np.sin(XX / 120) + 90 * noise(sh, 25, 40) + 0.10 * np.abs(XX - 100)
d = YY - shore                                   # >0: land beyond the lake
hd = 1 - np.sqrt(((XX + 128) / 118) ** 2 + ((YY - 345) / 58) ** 2) + 0.10 * noise(sh, 7, 44)
land = np.maximum(d, hd * 58)
lake = land < 0

# --- uplift: where the range is pushed up, and how fast ------------------------------------
def massif(cx, cy, R, h, ax=1.0, rot=0.0, p=1.35):
    c, s = np.cos(rot), np.sin(rot)
    u = ((wx - cx) * c + (wy - cy) * s) / ax; v = -(wx - cx) * s + (wy - cy) * c
    r = np.sqrt(u * u + v * v) / R
    return h * np.clip(1 - r, 0, 1) ** p
U = np.maximum.reduce([
    massif(-1500, 5000, 1750, 1.3, 1.1, 0.35, 1.25), massif(-3150, 5700, 1500, 1.05, 1.2), massif(-620, 4300, 950, 0.62, 1.3, 0.8),
    massif(180, 7200, 1750, 1.32, 1.1, -0.3, 1.2), massif(2550, 5500, 1500, 1.15, 1.1, -0.4), massif(3500, 5000, 1500, 0.95), massif(1950, 7600, 1200, 0.9)])
U += 0.20 * np.clip((land - 150) / 1500, 0, 1) * (1 + 0.5 * noise(sh, 70, 66).clip(-1, 1))
gap = np.exp(-((XX - 0.235 * YY) / 520) ** 2)       # a low pass, right of centre: the sun rises through it
U *= 1 - 0.72 * gap * np.clip((YY - 1500) / 1500, 0, 1)
U = np.clip(U + 0.05 * noise(sh, 14, 60) * U, 0, None)
U[lake] = 0

@njit(cache=True)
def spl(h, U, lake, ny, nx, dx, dt, K, m, D, iters):
    N = ny * nx
    rec = np.empty(N, np.int64); dist = np.empty(N)
    for it in range(iters):
        for j in range(ny):
            for i in range(nx):
                k = j * nx + i; best = 0.0; rec[k] = k; dist[k] = dx
                if lake[k] or i == 0 or i == nx - 1 or j == 0 or j == ny - 1: continue
                for dj in (-1, 0, 1):
                    for di in (-1, 0, 1):
                        if di == 0 and dj == 0: continue
                        q = k + dj * nx + di; L = dx * (1.41421356 if di and dj else 1.0)
                        s = (h[k] - h[q]) / L * (0.55 + 0.45 * np.random.random())   # a little chance in the routing hides the grid
                        if s > best: best = s; rec[k] = q; dist[k] = L
        order = np.argsort(h)
        A = np.full(N, dx * dx)
        for a in range(N - 1, -1, -1):
            k = order[a]
            if rec[k] != k: A[rec[k]] += A[k]
        for a in range(N):
            k = order[a]
            if lake[k]: h[k] = 0.0; continue
            r = rec[k]
            i = k % nx; j = k // nx
            if i == 0 or i == nx - 1 or j == 0 or j == ny - 1:
                h[k] += 0.12 * U[k] * dt; continue
            hu = h[k] + U[k] * dt
            if r == k: h[k] = hu; continue
            f = K * dt * A[k] ** m / dist[k]
            h[k] = (hu + f * h[r]) / (1 + f)
        # soil creep, and rock faces that cannot stand steeper than ~50 degrees
        g = h.copy()
        for j in range(1, ny - 1):
            for i in range(1, nx - 1):
                k = j * nx + i
                if lake[k]: continue
                h[k] = g[k] + D * dt / (dx * dx) * (g[k - 1] + g[k + 1] + g[k - nx] + g[k + nx] - 4 * g[k])
                lo = min(g[k - 1], g[k + 1], g[k - nx], g[k + nx])
                if h[k] - lo > 1.2 * dx: h[k] = lo + 1.2 * dx
    return h, A

# coarse to fine: most of the carving on a 24 m grid, then a short pass at 12 m sharpens it
c = (slice(None, None, 2), slice(None, None, 2)); Uc, lc = U[c], lake[c]; nyc, nxc = Uc.shape
h0 = np.where(lc, 0, 2 + 6 * rng.random(Uc.shape) + 8 * noise(sh, 20, 70).clip(0)[c]).astype(np.float64)
h, _ = spl(h0.ravel(), Uc.ravel().astype(np.float64), lc.ravel(), nyc, nxc, 2 * DX, 1.0, 0.0062, 0.42, 14.0, 1500)
h = cv2.resize(h.reshape(nyc, nxc), (nx, ny), interpolation=cv2.INTER_CUBIC).clip(0) + 1.5 * rng.random(sh)
h[lake] = 0
h, A = spl(h.ravel(), U.ravel().astype(np.float64), lake.ravel(), ny, nx, DX, 1.0, 0.0062, 0.42, 7.0, 170)
h = h.reshape(sh); A = A.reshape(sh)
print('raw max', h.max())
np.savez(OUT + '/raw.npz', h=h, A=A)

# scale the massif band to alpine height, then add detail finer than the simulation grid
f = 2
H = cv2.resize(h.astype(np.float32), (nx * f, ny * f), interpolation=cv2.INTER_CUBIC)
AA = cv2.resize(np.log(A).astype(np.float32), (nx * f, ny * f))
XF = cv2.resize(XX.astype(np.float32), (nx * f, ny * f)); YF = cv2.resize(YY.astype(np.float32), (nx * f, ny * f))
LF = cv2.resize(land.astype(np.float32), (nx * f, ny * f), interpolation=cv2.INTER_CUBIC)
H *= 2050 / np.percentile(H[(np.abs(XF + 1450) < 1600) & (np.abs(YF - 5000) < 1600)], 99.97)
hs = H.shape
gy, gx = np.gradient(cv2.GaussianBlur(H, (0, 0), 2), DX / f); slope = np.hypot(gx, gy)
rough = np.clip((slope - 0.45) / 0.6, 0, 1) * np.clip(H / 500, 0, 1)
rid = lambda c, s: 1 - np.abs(noise(hs, c, s))
H += rough * (15 * (rid(14, 80) - 0.4) + 11 * (rid(7, 81) - 0.4) + 8 * (rid(3.5, 82) - 0.4))
strata = np.sin((H + 0.25 * XF + 30 * noise(hs, 30, 83)) / 17.0)      # tilted rock beds: faint ledges
H += rough * 3.0 * strata
H += 1.6 * noise(hs, 6, 84) * np.clip(LF / 60, 0, 1)
H = np.where(LF < 0, np.minimum(H, LF * 0.05), H + 0.6 * np.clip(LF / 12, 0, 1))
np.savez(OUT + '/terrain.npz', X=XF, Y=YF, Z=H, A=AA, L=LF, S=slope)
# quick look from the camera: march each pixel column outward over the height field
w, hh = 960, 720; fpx = w / 2 / np.tan(np.radians(27.5)); hor = int(hh * 0.64)
gy, gx = np.gradient(H, DX / f); n = np.dstack([-gx, -gy, np.ones_like(H)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
sun = np.array([0.8, -0.35, 0.5]); sun /= np.linalg.norm(sun)
sh_ = np.where(LF < 0, 0.1, 0.08 + 0.9 * np.clip(n @ sun, 0, 1)).astype(np.float32)
img = np.full((hh, w), 0.75, np.float32); top = np.full(w, float(hh)); u = (np.arange(w) - w / 2) / fpx
for y in np.arange(170, 8900, 5.0) :
    mx = ((u * y + 5400) / DX * f).astype(np.float32)[None]; my = np.full_like(mx, (y - Y0) / DX * f)
    z = cv2.remap(H.astype(np.float32), mx, my, cv2.INTER_LINEAR)[0]; c = cv2.remap(sh_, mx, my, cv2.INTER_LINEAR)[0]
    v = hor - (z - 2.6) / y * fpx; c = c + (0.75 - c) * (1 - np.exp(-y / 14000))
    for i in np.nonzero(v < top)[0]: img[max(0, int(v[i])):int(top[i]), i] = c[i]; top[i] = max(0, int(v[i]))
cv2.imwrite(OUT + '/relief.png', (np.clip(img, 0, 1) ** 0.6 * 255).astype(np.uint8))
el = np.degrees(np.arctan2(H - 2.6, np.hypot(XF, YF))); az = np.degrees(np.arctan2(XF, YF))
for a in range(-27, 28, 6): print(a, round(float(el[np.abs(az - a) < 0.4].max()), 1), end=' | ')
