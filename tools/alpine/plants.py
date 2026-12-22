"""Alpine Year: trees, grass and rocks, grown procedurally as plain vertex/quad arrays.

Every builder returns (verts Nx3, faces Mx4, material index M, tint M) with z up and the base at z=0.
"""
import numpy as np


def _strips(p0, p1, w, roll, rng, taper=0.35):
    """Flat quads from p0 to p1, width w, rolled about their own axis."""
    d = p1 - p0
    L = np.linalg.norm(d, axis=1, keepdims=True) + 1e-9
    t = d / L
    ref = np.where(np.abs(t[:, 2:3]) > 0.95, [[1.0, 0, 0]], [[0, 0, 1.0]])
    a = np.cross(t, ref); a /= np.linalg.norm(a, axis=1, keepdims=True) + 1e-9
    b = np.cross(a, t)
    s = a * np.cos(roll)[:, None] + b * np.sin(roll)[:, None]
    w = np.asarray(w).reshape(-1, 1) * np.ones((len(p0), 1))
    v = np.stack([p0 - s * w * 0.5, p0 + s * w * 0.5, p1 + s * w * 0.5 * taper, p1 - s * w * 0.5 * taper], 1).reshape(-1, 3)
    f = np.arange(len(v)).reshape(-1, 4)
    return v, f


def _tube(pts, rad, sides=7):
    pts = np.asarray(pts, float); n = len(pts)
    t = np.gradient(pts, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-9
    ref = np.where(np.abs(t[:, 2:3]) > 0.9, [[1.0, 0, 0]], [[0, 0, 1.0]])
    a = np.cross(t, ref); a /= np.linalg.norm(a, axis=1, keepdims=True) + 1e-9
    b = np.cross(t, a)
    th = np.arange(sides) / sides * 2 * np.pi
    v = (pts[:, None] + (a[:, None] * np.cos(th)[None, :, None] + b[:, None] * np.sin(th)[None, :, None]) * np.asarray(rad)[:, None, None]).reshape(-1, 3)
    i = np.arange(n - 1)[:, None] * sides; j = np.arange(sides)[None]; k = (j + 1) % sides
    f = np.stack([i + j, i + k, i + sides + k, i + sides + j], -1).reshape(-1, 4)
    return v, f


class _Acc:
    def __init__(s): s.v, s.f, s.m, s.c, s.n = [], [], [], [], 0
    def add(s, v, f, mat, tint):
        s.v.append(v); s.f.append(f + s.n); s.n += len(v)
        s.m.append(np.full(len(f), mat)); s.c.append(np.broadcast_to(np.asarray(tint, float), (len(f),)).copy())
    def out(s): return np.concatenate(s.v).astype(np.float32), np.concatenate(s.f).astype(np.int32), np.concatenate(s.m).astype(np.int32), np.concatenate(s.c).astype(np.float32)


def spruce(H=1.0, seed=0, detail=1, spread=0.17):
    """detail 0: far tree (~2k quads); 1: hero tree with drooping twigs (~150k)."""
    rng = np.random.default_rng(seed); A = _Acc()
    lean = rng.normal(0, 0.008, 2) * H
    zt = np.linspace(0, 1, 14)
    v, f = _tube(np.c_[lean[0] * zt ** 2, lean[1] * zt ** 2, zt * H], 0.014 * H * (1 - zt) ** 0.8 + 0.0012 * H, 8)
    A.add(v, f, 0, 0.5)
    nw = 44 if detail else 24
    zs = np.sort(rng.uniform(0.05 if detail else 0.03, 0.985, nw * 6))
    n = len(zs); t = zs
    phi = np.arange(n) * 2.399963 + rng.normal(0, 0.35, n)
    bulge = np.minimum(1, (t + 0.06) / 0.16)
    L = H * spread * (1 - t) ** (1.0 if detail else 0.9) * bulge * (rng.uniform(0.5, 1.15, n) if detail else rng.uniform(0.62, 1.12, n)) + 0.010 * H
    dirs = np.c_[np.cos(phi), np.sin(phi), np.zeros(n)]
    rise = -0.42 + 1.05 * t ** 1.3 + rng.normal(0, 0.06, n)              # low boughs sag, the top reaches up
    ns = 9 if detail else 4
    s = np.linspace(0, 1, ns + 1)
    def bough(s_):                                                        # sag out, tips lift
        r = s_[None, :] * L[:, None]
        z = zs[:, None] * H + L[:, None] * (rise[:, None] * s_[None] - 0.16 * np.sin(s_[None] * np.pi) + 0.16 * s_[None] ** 3)
        base = np.c_[lean[0] * t ** 2, lean[1] * t ** 2]
        return np.dstack([base[:, 0:1] + dirs[:, 0:1] * r, base[:, 1:2] + dirs[:, 1:2] * r, z])
    B = bough(s)
    p0, p1 = B[:, :-1].reshape(-1, 3), B[:, 1:].reshape(-1, 3)
    w = (0.006 if detail else 0.02) * H * np.ones(len(p0))
    v, f = _strips(p0, p1, w, rng.uniform(-0.5, 0.5, len(p0)), rng, 0.8); A.add(v, f, 1, rng.uniform(0, 1, len(f)))
    # side twigs, both sides, angled forward and hanging
    nt = 26 if detail else 5
    st = (np.arange(nt) + 0.5) / nt * 0.92 + 0.07
    T0 = bough(st); Tg = bough(np.minimum(st + 0.02, 1.0)) - T0; Tg /= np.linalg.norm(Tg, axis=2, keepdims=True) + 1e-9
    side = np.dstack([-dirs[:, 1:2] * np.ones(nt), dirs[:, 0:1] * np.ones(nt), np.zeros((n, nt))])
    for sg in (-1, 1):
        ln = L[:, None] * 0.36 * (1.08 - st[None]) ** 0.8 * rng.uniform(0.6, 1.25, (n, nt)) + 0.006 * H
        d = Tg * 0.75 + sg * side * rng.uniform(0.6, 1.0, (n, nt, 1)); d[..., 2] -= rng.uniform(0.05, 0.42, (n, nt))
        d /= np.linalg.norm(d, axis=2, keepdims=True)
        q0 = T0.reshape(-1, 3); dd = d.reshape(-1, 3); ll = ln.reshape(-1, 1)
        if not detail:
            v, f = _strips(q0, q0 + dd * ll * 1.15, 0.026 * H, rng.uniform(-0.9, 0.9, len(q0)), rng, 0.3); A.add(v, f, 1, rng.uniform(0, 1, len(f)))
            continue
        k = 4
        for i in range(k):                                                # the twig, in short drooping lengths
            a = q0 + dd * ll * (i / k) - [0, 0, 1] * ll * 0.22 * (i / k) ** 2
            b = q0 + dd * ll * ((i + 1) / k) - [0, 0, 1] * ll * 0.22 * ((i + 1) / k) ** 2
            v, f = _strips(a, b, 0.0036 * H * rng.uniform(0.7, 1.3, len(a)), rng.uniform(-0.8, 0.8, len(a)), rng, 0.75); A.add(v, f, 1, rng.uniform(0, 1, len(f)))
            if i:                                                         # sprays of needles off the twig
                for g in (-1, 1):
                    o = np.cross(dd, [0, 0, 1.0]) * g * 0.8 + dd * 0.6 + rng.normal(0, 0.18, dd.shape); o[:, 2] -= 0.25
                    v, f = _strips(a, a + o * (0.0075 * H + ll * 0.16) * rng.uniform(0.6, 1.2, (len(a), 1)), 0.0028 * H, rng.uniform(-1, 1, len(a)), rng, 0.4)
                    A.add(v, f, 1, rng.uniform(0, 1, len(f)))
    return A.out()


def broadleaf(H=1.0, seed=0, detail=1, leaves=1.0, leaf=0.0052, droop=0.0):
    """Aspen/birch: pale trunk, recursive limbs, leaf clouds at the twig ends."""
    rng = np.random.default_rng(seed); A = _Acc(); tips = []
    def limb(p, d, L, r, lvl):
        n = 7 if lvl == 0 else 5
        pts = [p]; dd = d / np.linalg.norm(d); D = [dd]
        for _ in range(n):
            dd = dd + rng.normal(0, 0.05 + 0.05 * lvl, 3) + np.array([0, 0, 0.05 - droop * lvl * 0.06]); dd /= np.linalg.norm(dd)
            pts.append(pts[-1] + dd * L / n); D.append(dd)
        pts = np.array(pts); tt = np.linspace(0, 1, n + 1)
        rad = r * (1 - 0.72 * tt)
        if detail or lvl < 2:
            v, f = _tube(pts, rad, 8 if lvl < 2 else 4); A.add(v, f, 0 if lvl < 2 else 2, rng.uniform())
        if lvl >= (4 if detail else 2):
            tips.append(pts[1:]); return
        k = [15, 6, 5, 4][lvl] if detail else [13, 4][lvl]
        lo = 0.26 if lvl == 0 else 0.22
        for i in range(k):
            u = lo + (1 - lo) * (i + rng.uniform(0.2, 0.8)) / k; j = min(int(u * n), n - 1); q = pts[j] + (pts[j + 1] - pts[j]) * (u * n - j)
            ax = D[j]; a = rng.uniform(0, 2 * np.pi) if lvl else i * 2.4 + rng.normal(0, 0.3)
            e1 = np.cross(ax, [0.3, 0.9, 0.1]); e1 /= np.linalg.norm(e1); e2 = np.cross(ax, e1)
            sp = np.radians(rng.uniform(34, 62) - (18 * u if lvl == 0 else 0))
            nd = ax * np.cos(sp) + (e1 * np.cos(a) + e2 * np.sin(a)) * np.sin(sp)
            ll = L * ((0.42 * (1.12 - u) ** 0.65 + 0.05) if lvl == 0 else rng.uniform(0.38, 0.6)) * rng.uniform(0.8, 1.15)
            limb(q, nd, ll, r * (1 - 0.72 * u) * (0.42 if lvl == 0 else 0.55), lvl + 1)
        if lvl > 0: tips.append(pts[-2:])
    limb(np.zeros(3), np.array([rng.normal(0, 0.05), rng.normal(0, 0.05), 1.0]), H * 0.96, H * 0.0125, 0)
    if leaves > 0:
        T = np.concatenate(tips); m = int((9 if detail else 7) * leaves * 10) / 10
        cnt = rng.poisson(m, len(T)); c = np.repeat(T, cnt, 0) + rng.normal(0, (0.013 if detail else 0.034) * H, (cnt.sum(), 3))
        d = rng.normal(0, 1, c.shape); d[:, 2] -= 0.6; d /= np.linalg.norm(d, axis=1, keepdims=True)
        sz = (leaf if detail else 0.026) * H * rng.uniform(0.7, 1.35, (len(c), 1))
        v, f = _strips(c - d * sz * 0.5, c + d * sz * 0.5, sz[:, 0] * 0.95, rng.uniform(0, np.pi, len(c)), rng, 0.6)
        A.add(v, f, 1, rng.uniform(0, 1, len(f)))
    return A.out()


def grass(ground, xy, h, seed=0, bend=0.35, width=0.011):
    """Blades (3 segments, arched) rooted at xy on ground(x, y)."""
    rng = np.random.default_rng(seed); n = len(xy); A = _Acc()
    h = h * rng.uniform(0.55, 1.25, n); a = rng.uniform(0, 2 * np.pi, n)
    lean = rng.uniform(0.1, 1, n) * bend; dirs = np.c_[np.cos(a), np.sin(a), np.zeros(n)]
    base = np.c_[xy, ground(xy[:, 0], xy[:, 1]) - 0.02]
    pt = lambda t: base + np.c_[dirs[:, :2] * (lean * h * t ** 2)[:, None], h * (t - 0.25 * lean * t ** 2)]
    tint = rng.uniform(0, 1, n); roll = rng.normal(0, 0.6, n) + a
    for i, (t0, t1) in enumerate([(0, 0.4), (0.4, 0.75), (0.75, 1.0)]):
        v, f = _strips(pt(t0), pt(t1), width * [1, 0.85, 0.6][i], roll, rng, [0.85, 0.7, 0.1][i]); A.add(v, f, 0, tint)
    return A.out()


def rock(seed=0, sub=5):
    """A weathered boulder: a sphere cut by random planes, then roughened. Unit size."""
    rng = np.random.default_rng(seed); n = 2 ** sub
    u = np.linspace(0, 2 * np.pi, 2 * n + 1)[:-1]; w = np.linspace(0, np.pi, n + 1)
    P = np.stack([np.outer(np.sin(w), np.cos(u)), np.outer(np.sin(w), np.sin(u)), np.outer(np.cos(w), np.ones_like(u))], -1)
    r = np.ones(P.shape[:2]) * 1.15
    for _ in range(17):
        d = rng.normal(0, 1, 3); d /= np.linalg.norm(d); o = rng.uniform(0.68, 1.0)
        c = P @ d; r = np.where(c > 0.05, np.minimum(r, o / np.maximum(c, 0.05)), r)
    for k in range(5):
        fr = 2.2 * 2 ** k; ph = rng.uniform(0, 6.3, (3, 3)); Mx = rng.normal(0, 1, (3, 3))
        r += 0.05 / 1.75 ** k * sum(np.sin(fr * (P @ Mx[i]) + ph[i, 0]) for i in range(3))
    V = P * r[..., None] * np.array([1.0, rng.uniform(0.7, 1.0), rng.uniform(0.5, 0.75)])
    m = 2 * n; i = np.arange(n)[:, None] * m; j = np.arange(m)[None]; k = (j + 1) % m
    f = np.stack([i + j, i + m + j, i + m + k, i + k], -1).reshape(-1, 4)
    return V.reshape(-1, 3).astype(np.float32), f.astype(np.int32), np.zeros(len(f), np.int32), np.zeros(len(f), np.float32)
