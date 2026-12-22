"""Alpine Year, step 2: build the landscape in Blender (Cycles) and bake what the painting needs.

For each season it renders the bare surface colour, and separately how much light every pixel
gets from the sky and from the sun at six moments of the day (real ray-traced shadows). The
page then relights the picture live, so shadows really travel across the mountains.

  python bake.py OUT_DIR {far|near|mask} {spring|summer|autumn|winter} [scale%] [samples]

'mask' renders the near layer again in black and white: plants, which sway in the wind, are white.
"""
import sys, os, math, numpy as np, bpy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import plants
OUT, LAYER, SEASON = sys.argv[1:4]
PCT = int(sys.argv[4]) if len(sys.argv) > 4 else 100
SPP = int(sys.argv[5]) if len(sys.argv) > 5 else 96
EYE, HFOV, HORIZON = 2.6, 55.0, 0.36            # metres above the lake; degrees; horizon height in the picture
SUNS = [(13, 7.5), (38, 19), (66, 36), (98, 42), (126, 26), (150, 9)]     # azimuth right of view, elevation
LIN = lambda *c: tuple((np.array(c) ** 2.2).tolist()) + (1.0,)
rng = np.random.default_rng(3)

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene; COL = S.collection

# ---------------------------------------------------------------- helpers
def mesh(name, v, f, mats=(), mi=None, tint=None, smooth=False):
    me = bpy.data.meshes.new(name); nf, k = f.shape
    me.vertices.add(len(v)); me.vertices.foreach_set('co', np.asarray(v, np.float32).ravel())
    me.loops.add(nf * k); me.loops.foreach_set('vertex_index', f.astype(np.int32).ravel())
    me.polygons.add(nf); me.polygons.foreach_set('loop_start', np.arange(0, nf * k, k, dtype=np.int32))
    for m in mats: me.materials.append(m)
    if mi is not None: me.polygons.foreach_set('material_index', mi)
    me.update()
    if tint is not None:
        a = me.attributes.new('tint', 'FLOAT', 'FACE'); a.data.foreach_set('value', tint)
    me.polygons.foreach_set('use_smooth', np.full(nf, smooth))
    return me
def obj(me, loc=(0, 0, 0), rot=0.0, scale=1.0, rotx=0.0):
    o = bpy.data.objects.new(me.name, me); o.location = loc; o.rotation_euler = (rotx, 0, rot)
    o.scale = scale if hasattr(scale, '__len__') else (scale,) * 3; COL.objects.link(o); return o
def scatter(proto, pts, scale):
    """Instance a tree mesh on many points: one tiny square face per tree carries place, turn and size."""
    n = len(pts); a = rng.uniform(0, 2 * np.pi, n); h = scale / 2
    c, s = np.cos(a) * h, np.sin(a) * h
    q = np.stack([np.c_[c - s, s + c], np.c_[-c - s, -s + c], np.c_[-c + s, -s - c], np.c_[c + s, s - c]], 1)
    v = np.concatenate([np.repeat(pts[:, None, :2], 4, 1) + q, np.repeat(pts[:, None, 2:], 4, 1)], 2).reshape(-1, 3)
    p = obj(mesh('pts', v, np.arange(4 * n).reshape(-1, 4)))
    p.instance_type = 'FACES'; p.use_instance_faces_scale = True; p.show_instancer_for_render = False
    c = obj(proto); c.parent = p

class Mat:
    """Tiny node-graph builder: every material here is plain matte (the page does the shine)."""
    def __init__(s, name):
        s.m = bpy.data.materials.new(name); s.m.use_nodes = True; s.t = s.m.node_tree; s.t.nodes.clear()
        s.out = s.t.nodes.new('ShaderNodeOutputMaterial')
    def n(s, kind, **kw):
        x = s.t.nodes.new('ShaderNode' + kind)
        for k, v in kw.items(): setattr(x, k, v)
        return x
    def link(s, a, b): s.t.links.new(a, b)
    def attr(s, name): return s.n('Attribute', attribute_name=name).outputs
    def rand(s): return s.n('ObjectInfo').outputs['Random']
    def math(s, op, a, b=0.0, clamp=False):
        x = s.n('Math', operation=op); x.use_clamp = clamp
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)): x.inputs[i].default_value = v
            else: s.link(v, x.inputs[i])
        return x.outputs[0]
    def noise(s, scale, detail=3.0, obj=False):
        x = s.n('TexNoise'); x.inputs['Scale'].default_value = scale; x.inputs['Detail'].default_value = detail
        s.link(s.n('TexCoord').outputs['Object'] if obj else s.n('NewGeometry').outputs['Position'], x.inputs['Vector']); return x.outputs[0]
    def ramp(s, fac, stops):
        x = s.n('ValToRGB'); e = x.color_ramp.elements
        while len(e) < len(stops): e.new(0.5)
        for i, (p, c) in enumerate(stops): e[i].position = p; e[i].color = c
        s.link(fac, x.inputs[0]); return x.outputs[0]
    def mix(s, fac, a, b):
        x = s.n('Mix', data_type='RGBA'); s.set(x.inputs[0], fac); s.set(x.inputs[6], a); s.set(x.inputs[7], b); return x.outputs[2]
    def set(s, sock, v):
        if hasattr(v, 'is_output'): s.link(v, sock)
        else: sock.default_value = v
    def up(s, lo, hi):                          # how much a surface faces the sky: where snow lies
        g = s.n('NewGeometry'); x = s.n('SeparateXYZ'); s.link(g.outputs['Normal'], x.inputs[0])
        r = s.n('MapRange'); s.link(s.math('ABSOLUTE', x.outputs[2]), r.inputs[0]); r.inputs[1].default_value = lo; r.inputs[2].default_value = hi; return r.outputs[0]
    def done(s, col, thin=0.0):
        d = s.n('BsdfDiffuse'); s.set(d.inputs[0], col); sh = d.outputs[0]
        s.link(sh, s.out.inputs[0]); return s.m

W, SP, SU, AU = SEASON == 'winter', SEASON == 'spring', SEASON == 'summer', SEASON == 'autumn'
SNOW = LIN(0.95, 0.965, 0.99)

def bark(name, a, b, scale):
    m = Mat(name); c = m.ramp(m.noise(scale, 4, True), [(0.35, a), (0.65, b)])
    if W: c = m.mix(m.up(0.35, 0.7), c, SNOW)
    return m.done(c)
def needles(near):
    m = Mat('needles')
    a, b = {'spring': (LIN(.13, .25, .13), LIN(.33, .47, .2)), 'summer': (LIN(.1, .21, .12), LIN(.25, .39, .17)),
            'autumn': (LIN(.13, .21, .11), LIN(.3, .37, .16)), 'winter': (LIN(.1, .18, .14), LIN(.2, .29, .2))}[SEASON]
    c = m.ramp(m.attr('tint')['Fac'], [(0.0, a), (1.0, b)])
    c = m.mix(m.math('MULTIPLY', m.rand(), 0.55), c, LIN(.2, .3, .2) if not AU else LIN(.32, .32, .12))   # no two trees quite alike
    if W: c = m.mix(m.math('MULTIPLY', m.up(0.3, 0.62), m.ramp(m.noise(1.1 if near else 5.0, 2, True), [(0.3, (0.25,) * 3 + (1,)), (0.55, (1,) * 4)])), c, SNOW)
    return m.done(c)
def leaves(kind):
    m = Mat('leaves' + kind)
    st = {'spring': [LIN(.42, .6, .2), LIN(.62, .76, .32)], 'summer': [LIN(.2, .38, .13), LIN(.38, .55, .2)],
          'autumn': [LIN(.86, .5, .08), LIN(.98, .78, .2)], 'winter': [LIN(.3, .25, .2), LIN(.4, .34, .28)]}[SEASON]
    c = m.ramp(m.attr('tint')['Fac'], [(0.0, st[0]), (1.0, st[1])])
    if AU: c = m.mix(m.ramp(m.rand(), [(0.45, (0,) * 4), (0.8, (1,) * 4)]), c, LIN(.8, .27, .07))
    if AU and kind == 'far': c = m.mix(m.ramp(m.rand(), [(0.1, (1,) * 4), (0.25, (0,) * 4)]), c, LIN(.6, .62, .2))
    return m.done(c)

# ---------------------------------------------------------------- far: mountains, forest, cabin
def far():
    D = np.load(OUT + '/terrain.npz'); X, Y, Z, A, L, SL = [D[k].astype(np.float32) for k in 'XYZALS']
    keep = slice(0, None)
    ny, nx = Z.shape
    rs = np.random.default_rng(5)
    import cv2
    def nz(cell, seed, o=4):
        r = np.random.default_rng(seed); out = 0; a = 1.0
        for _ in range(o):
            g = r.standard_normal((int(ny / cell) + 3, int(nx / cell) + 3)).astype(np.float32)
            out = out + a * cv2.resize(g, (nx, ny), interpolation=cv2.INTER_CUBIC); a *= 0.55; cell = max(1.0, cell / 2)
        return out
    gy, gx = np.gradient(Z, 6.0); sl = np.hypot(gx, gy); n1, n2, n3 = nz(60, 1), nz(12, 2), nz(4, 3)
    lap = cv2.GaussianBlur(Z, (0, 0), 5) - Z                              # >0 in gullies
    sm = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
    C = lambda *c: np.array(c, np.float32) ** 2.2
    mixc = lambda a, b, t: a + (b - a) * t[..., None]
    strat = 0.5 + 0.5 * np.sin((Z + 0.25 * X + 14 * n1) / 19.0)
    rock = mixc(C(.37, .36, .37), C(.56, .54, .52), np.clip(0.45 + 0.22 * n2 + 0.16 * n3 + 0.25 * (strat - .5), 0, 1))
    rock = mixc(rock, C(.5, .4, .33), np.clip(0.18 * n1 + 0.08, 0, 0.5))       # iron-stained bands
    scree = mixc(C(.5, .48, .46), C(.62, .6, .57), np.clip(.5 + .3 * n3, 0, 1))
    g1, g2 = {'spring': (C(.4, .47, .2), C(.52, .56, .28)), 'summer': (C(.26, .39, .15), C(.4, .5, .22)),
              'autumn': (C(.6, .45, .2), C(.62, .4, .2)), 'winter': (C(.6, .55, .45), C(.7, .65, .55))}[SEASON]
    turf = mixc(g1, g2, np.clip(.5 + .3 * n2 + .15 * n3, 0, 1))
    c = mixc(scree, rock, sm(sl + .06 * n3, .62, .85))
    c = mixc(c, turf, sm(-(Z + 110 * n1 + 45 * n2), -1050, -620) * sm(-(sl + .07 * n3), -.98, -.66))
    soil = {'spring': C(.33, .3, .18), 'summer': C(.2, .24, .12), 'autumn': C(.45, .3, .13), 'winter': C(.5, .45, .4)}[SEASON]
    c = mixc(c, turf * .45 + soil * .55, sm(-Z, -520, -300) * sm(-sl, -.9, -.6))
    line = {'spring': 760, 'summer': 960, 'autumn': 800, 'winter': -400}[SEASON]
    amt = {'spring': 1.0, 'summer': .85, 'autumn': .8, 'winter': 1.0}[SEASON]
    # snow lies on ledges and fills the couloirs the simulated streams cut; it slides off the ribs between
    gully = cv2.GaussianBlur(A, (0, 0), 1.2) - cv2.GaussianBlur(A, (0, 0), 9); ss = cv2.GaussianBlur(sl, (0, 0), 1.6)
    hold = {'winter': np.percentile(ss[(Z > 700) & (Y < 6500)], 82), 'spring': np.percentile(ss[(Z > 700) & (Y < 6500)], 60)}.get(SEASON, np.percentile(ss[(Z > 700) & (Y < 6500)], 42))   # share of the high ground that keeps its snow
    grip = hold - ss + .30 * np.clip(gully, -1.2, 1.6) + .035 * np.clip(lap, -8, 14) + .05 * n2 + .04 * n3
    snow = sm(Z + 95 * n1 + 40 * n2 + 90 * gully, line - 60, line + 190) * sm(grip, -.1, .2) * amt
    if SU or AU: snow *= .1 + .9 * sm(gully + .12 * lap + (Z - 1450) / 420 + .25 * n2, .15, .75)
    c = mixc(c, C(.94, .955, .98), snow)
    beach = sm(-L, -14, -4); c = mixc(c, C(.62, .58, .52) if not W else C(.9, .93, .97), beach * .8)
    v = np.dstack([X, Y, Z]).reshape(-1, 3); idx = np.arange(ny * nx).reshape(ny, nx)
    f = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    # only what the camera can see (plus a margin that can cast shadows)
    fx, fy = X[:-1, :-1].ravel(), Y[:-1, :-1].ravel(); fz = L[:-1, :-1].ravel()
    f = f[(np.abs(fx) < 0.52 * fy + 2300) & (fz > -30)]
    m = Mat('ground'); a = m.attr('col')['Color']; mt = m.done(a)
    me = mesh('terrain', v, f, [mt], smooth=True)
    at = me.color_attributes.new('col', 'FLOAT_COLOR', 'POINT'); at.data.foreach_set('color', np.concatenate([c.reshape(-1, 3), np.ones((ny * nx, 1), np.float32)], 1).astype(np.float32).ravel())
    obj(me)
    # forest: denser low down and in sheltered ground, thinning to single trees at the treeline
    def sample(n, ymax):
        y = 260 + (ymax - 260) * rs.random(n) ** 0.8; x = (rs.random(n) * 2 - 1) * (0.56 * y + 60)
        i = ((x + 5400) / 6).astype(int).clip(0, nx - 1); j = ((y - 156) / 6).astype(int).clip(0, ny - 1)
        d = {k: q[j, i] for k, q in dict(z=Z, l=L, s=sl, a=n1, b=n2).items()}; return x, y, d
    x, y, d = sample(330000, 4300)
    p = sm(d['l'], 3, 16) * sm(-(d['z'] + 90 * d['a'] + 60 * d['b']), -720, -420) * sm(-d['s'], -.95, -.7) * np.clip(.62 + .35 * d['b'] + .3 * d['a'], .06, 1)
    k = rs.random(len(x)) < p; x, y = x[k], y[k]; d = {q: w[k] for q, w in d.items()}
    P = np.c_[x, y, d['z'] - .4].astype(np.float32); H = (10 + 11 * rs.random(len(x)) ** 1.3) * (1 - .45 * sm(d['z'], 250, 700))
    # patches of aspen among the spruce, mostly near the water
    asp = rs.random(len(x)) < np.clip((.03 if AU else .02) + (.27 if AU else .2) * d['b'] + .25 * sm(-d['l'], -160, -20) - .3 * sm(d['z'], 120, 400), .02, .85)
    print('trees', len(x), 'aspens', int(asp.sum()))
    bk, bw, nd, lf = bark('bark', LIN(.24, .18, .14), LIN(.38, .3, .24), 8), bark('birch', LIN(.72, .7, .64), LIN(.9, .88, .82), 5), needles(False), leaves('far')
    for i in range(4):
        q = plants.spruce(1.0, 20 + i, 0, 0.15 + .02 * i); s = (~asp) & (np.arange(len(x)) % 4 == i)
        scatter(mesh('sp%d' % i, *q[:2], [bk, nd], *q[2:]), P[s], H[s])
    for i in range(3):
        q = plants.broadleaf(1.0, 40 + i, 0, 0.0 if W else (.6 if SP else 1.0)); s = asp & (np.arange(len(x)) % 3 == i)
        scatter(mesh('as%d' % i, *q[:2], [bw, lf, bw], *q[2:]), P[s], H[s] * .8)
    # a log cabin and jetty on the headland
    zc = lambda x, y: float(Z[int((y - 156) / 6), int((x + 5400) / 6)])
    def bx(cx, cy, cz, sx, sy, sz, mat, rot=0.0):
        v = np.array([[i, j, k] for i in (-.5, .5) for j in (-.5, .5) for k in (-.5, .5)]) * [sx, sy, sz]
        f = np.array([[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]); return obj(mesh('b', v, f, [mat]), (cx, cy, cz), rot)
    log = bark('log', LIN(.4, .26, .16), LIN(.56, .38, .24), .8); mr = Mat('roof'); roof = mr.done(SNOW if W else LIN(.4, .2, .16)); st = bark('stone', LIN(.45, .44, .42), LIN(.6, .58, .55), 1)
    x0, y0 = CABIN[:2]; z0 = max(1.5, zc(x0, y0))
    bx(x0, y0, z0 + 2, 11, 8, 5, log); bx(x0 + 3.4, y0 + 1, z0 + 7.5, 1.4, 1.4, 5, st)
    v = np.array([[-6.4, -5, 4.2], [6.4, -5, 4.2], [6.4, 0, 8.4], [-6.4, 0, 8.4], [6.4, 5, 4.2], [-6.4, 5, 4.2]]) + [x0, y0, z0]
    obj(mesh('roof', v, np.array([[0, 1, 2, 3], [3, 2, 4, 5]]), [roof])); obj(mesh('gable', np.array([[-5.4, -4, 4.4], [-5.4, 4, 4.4], [-5.4, 0, 8.1], [5.4, -4, 4.4], [5.4, 4, 4.4], [5.4, 0, 8.1]]) + [x0, y0, z0], np.array([[0, 1, 2, 2], [3, 5, 4, 4]])[:, :3], [log]))
    bx(x0 + 1, y0 - 34, .55, 2.2, 52, .3, log)
    for q in range(6): bx(x0 + 1 + (1 if q % 2 else -1), y0 - 58 + 9 * q, 0, .35, .35, 1.8, log)

# ---------------------------------------------------------------- near: the bank you stand on
def near():
    N = lambda x, y, f, s=0.0: np.sin(x * f + 1.3 * np.sin(y * f * .7 + s) + s) * np.cos(y * f * 1.1 + 1.1 * np.sin(x * f * .8 + 2 * s))
    S1 = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
    def edge(x): return 9.3 + 14 * S1(-x, 1.2, 14) + 6.5 * S1(x, 3.4, 10) + .5 * np.sin(x * 1.3 + .6) + .22 * np.sin(x * 3.1)
    def ground(x, y):
        d = edge(x) - y
        return np.where(d > 0, .95 * (1 - np.exp(-d / 2.6)), d * .22) + .05 * N(x, y, 1.1) + .03 * N(x, y, 2.9, 1) + .012 * N(x, y, 7, 2)
    gx, gy = np.meshgrid(np.linspace(-26, 26, 900), np.linspace(2, 34, 640)); gz = ground(gx, gy); d = edge(gx) - gy
    m = Mat('soil'); nzf = m.noise(3.5, 5); nz2 = m.noise(24, 3)
    turf = {'spring': (LIN(.2, .27, .1), LIN(.36, .45, .17)), 'summer': (LIN(.15, .23, .08), LIN(.3, .38, .14)), 'autumn': (LIN(.4, .27, .12), LIN(.58, .42, .18)), 'winter': (SNOW, LIN(.9, .93, .97))}[SEASON]
    c = m.mix(nzf, *turf); peb = m.ramp(nz2, [(.35, LIN(.36, .33, .3)), (.6, LIN(.62, .59, .54))])
    if W: peb = m.mix(.75, peb, SNOW)
    c = m.mix(m.attr('bank')['Fac'], peb, c); mt = m.done(c)
    idx = np.arange(gx.size).reshape(gx.shape); f = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    me = mesh('bank', np.dstack([gx, gy, gz + (.07 * S1(d, .1, 1) if W else 0)]).reshape(-1, 3), f, [mt], smooth=True)
    at = me.attributes.new('bank', 'FLOAT', 'POINT'); at.data.foreach_set('value', S1(d + .25 * N(gx, gy, 2.3), .35, .95).astype(np.float32).ravel()); obj(me)
    r = np.random.default_rng(8)
    # grass: thick on the bank, long near the water, only dry stalks through the snow in winter
    def scatterxy(n, dmin, pw=1.0):
        x = r.uniform(-19, 19, n); y = r.uniform(5, 31, n); dd = edge(x) - y; k = (dd > dmin) & (np.abs(x) < .56 * y + 1) & (r.random(n) < np.clip(9 / y, .15, 1) ** pw); return np.c_[x, y][k]
    m = Mat('grass'); a, b = {'spring': (LIN(.25, .41, .12), LIN(.52, .66, .24)), 'summer': (LIN(.2, .35, .1), LIN(.47, .56, .2)), 'autumn': (LIN(.55, .4, .16), LIN(.82, .64, .3)), 'winter': (LIN(.6, .48, .3), LIN(.8, .68, .48))}[SEASON]
    gm = m.done(m.mix(m.math('MULTIPLY', m.noise(.9, 2), .5), m.ramp(m.attr('tint')['Fac'], [(0, a), (1, b)]), LIN(.62, .55, .25) if not SP else LIN(.4, .56, .2)))
    xy = scatterxy(330000 if not W else 9000, .55); hgt = .09 + .1 * np.clip(N(xy[:, 0], xy[:, 1], .8, 4) + .4, 0, 1.4)
    q = plants.grass(ground, xy, hgt * (1.25 if AU or SU else 1.0) * (1.5 if W else 1), 1, .55, .012); obj(mesh('grass', *q[:2], [gm], *q[2:]))
    # tall sedge in clumps along the waterline
    cl = scatterxy(9000, .15); dd = edge(cl[:, 0]) - cl[:, 1]; cl = cl[(dd < 1.5)][:210]; xy = np.repeat(cl, 26, 0) + r.normal(0, .1, (len(cl) * 26, 2))
    q = plants.grass(ground, xy, np.repeat(r.uniform(.3, .7, len(cl)), 26) * (.7 if SP or W else 1), 2, .5, .013); obj(mesh('sedge', *q[:2], [gm], *q[2:]))
    # wildflowers
    if SP or SU:
        cols = [LIN(.95, .8, .2), LIN(.93, .92, .95), LIN(.62, .4, .85), LIN(.95, .45, .6)] if SP else [LIN(.52, .36, .85), LIN(.95, .92, .88), LIN(.93, .32, .2), LIN(.98, .78, .2)]
        for i, cc in enumerate(cols):
            xy = scatterxy(5200, .8); k = N(xy[:, 0], xy[:, 1], .55, i * 1.7) > .1; xy = xy[k][:420]; h = r.uniform(.2, .42, len(xy)); base = np.c_[xy, ground(xy[:, 0], xy[:, 1]) + h]
            e = Mat('fl%d' % i).done(cc); vs = []
            for p in range(6):
                a = p / 6 * 2 * np.pi + r.uniform(0, 1, len(xy)); vs.append((base, base + np.c_[np.cos(a) * .032, np.sin(a) * .032 - .004, .016 + 0 * a]))
            v, fc = plants._strips(np.concatenate([q[0] for q in vs]), np.concatenate([q[1] for q in vs]), .03, r.uniform(-.5, .5, 6 * len(xy)), r, .8); obj(mesh('fl', v, fc, [e]))
    if AU:                                                                  # fallen leaves
        xy = scatterxy(14000, -.1); xy = xy[r.random(len(xy)) < .3 + .7 * S1(xy[:, 0], 1, 8)]; p = np.c_[xy, ground(xy[:, 0], xy[:, 1]) + r.uniform(.01, .13, len(xy))]; q = r.normal(0, .022, p.shape); q[:, 2] *= .3
        v, fc = plants._strips(p - q, p + q, .045, r.uniform(0, 3, len(p)), r, .6); obj(mesh('litter', v, fc, [leaves('near')], np.zeros(len(fc), np.int32), r.uniform(0, 1, len(fc)).astype(np.float32)))
    # rocks on the bank and standing in the shallows
    m = Mat('rock'); c = m.ramp(m.noise(2.2, 8, True), [(.3, LIN(.33, .32, .32)), (.52, LIN(.52, .5, .48)), (.7, LIN(.68, .66, .62))])
    c = m.mix(m.ramp(m.noise(5, 3, True), [(.58, (0,) * 4), (.66, (.8,) * 3 + (1,))]), c, LIN(.66, .64, .4))      # lichen
    mossy = SNOW if W else {'spring': LIN(.3, .42, .14), 'summer': LIN(.24, .35, .12), 'autumn': LIN(.42, .4, .15)}[SEASON]
    c = m.mix(m.math('MULTIPLY', m.up(.62, .85), 1.0 if W else .55), c, mossy); rm = m.done(c)
    R = [(-3.1, 10.6, .85), (-2.0, 9.9, .42), (-3.9, 12.6, .5), (.9, 10.7, .34), (2.0, 10.2, .55), (2.8, 11.3, .3), (5.3, 12.0, .75), (6.3, 14.3, .42), (-1.0, 12.0, .24), (3.9, 13.2, .22), (-5.0, 15.4, .6), (-6.2, 18.5, .5), (0.1, 8.6, .22), (4.6, 9.4, .3), (-1.4, 8.3, .26), (7.6, 15.6, .55)]
    protos = [mesh('rock%d' % i, *plants.rock(60 + i)[:2], [rm], smooth=True) for i in range(6)]
    for i, (x, y, s) in enumerate(R):
        z = max(float(ground(np.float64(x), np.float64(y))), -.25); obj(protos[i % 6], (x, y, z + .12 * s), r.uniform(0, 6.3), s)
    n = 900; x = r.uniform(-12, 12, n); y = edge(x) + r.normal(.05, .45, n)
    for i in range(n):
        if abs(x[i]) < .56 * y[i] + 1: s = .035 + .1 * r.random() ** 3; obj(protos[i % 6], (x[i], y[i], float(ground(x[i], y[i])) + .2 * s), r.uniform(0, 6.3), s)
    # the trees: spruces on the left bank, an aspen leaning in from the right
    bk, nd, bw = bark('bark', LIN(.23, .17, .13), LIN(.42, .33, .26), 4), needles(True), bark('birch', LIN(.55, .52, .46), LIN(.88, .86, .8), 3)
    for i, (x, y, h) in enumerate([(-7.75, 15.3, 8.7), (-11.6, 21.6, 9.8), (-5.7, 12.9, 1.7), (-9.3, 18.2, 5.0)]):
        q = plants.spruce(h, 80 + i, 1, .2); obj(mesh('spruce%d' % i, *q[:2], [bk, nd], *q[2:]), (x, y, float(ground(np.float64(x), np.float64(y))) - .1), i)
    lf = leaves('near'); dens = {'spring': .7, 'summer': 1.7, 'autumn': 1.2, 'winter': 0}[SEASON]
    for i, (x, y, h, tilt) in enumerate([(8.6, 14.6, 9.2, .10), (11.2, 18.6, 11.5, .03)]):
        q = plants.broadleaf(h, 92 + i, 1, dens, .0046 if not SP else .0036, .3); o = obj(mesh('aspen%d' % i, *q[:2], [bw, lf, bw], *q[2:]), (x, y, float(ground(np.float64(x), np.float64(y))) - .1), 1.0 + i); o.rotation_euler = (0, -tilt, 1.0 + i)

CABIN = (-68, 303)
{'far': far, 'near': near, 'mask': near}[LAYER]()
if LAYER == 'mask':
    for m in bpy.data.materials:
        t = m.node_tree; o = next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL'); e = t.nodes.new('ShaderNodeEmission')
        w = float(m.name.split('.')[0].rstrip('0123') in ('needles', 'leavesnear', 'grass', 'fl')); e.inputs[0].default_value = (w, w, w, 1); t.links.new(e.outputs[0], o.inputs[0])

# the water plane hides whatever is below it, so the shoreline comes out exact
h = Mat('hold'); h.link(h.n('Holdout').outputs[0], h.out.inputs[0])
big = 20000; w = obj(mesh('water', np.array([[-big, -50, 0], [big, -50, 0], [big, big, 0], [-big, big, 0]], float), np.array([[0, 1, 2, 3]]), [h.m]))

# ---------------------------------------------------------------- camera, lights, render
cam = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cam); COL.objects.link(co); S.camera = co
co.location = (0, 0, EYE); co.rotation_euler = (math.pi / 2, 0, 0); cam.angle_x = math.radians(HFOV); cam.clip_end = 40000; cam.clip_start = .1
cam.shift_y = (0.5 - HORIZON) * 0.75             # shift, not tilt: trees stay upright and the horizon stays a straight mirror line
vl = S.view_layers[0]
def lg(name): vl.lightgroups.add(name=name); return name
for i, (az, el) in enumerate(SUNS):
    l = bpy.data.lights.new('sun%d' % i, 'SUN'); l.energy = math.pi; l.angle = math.radians(1.2)
    o = bpy.data.objects.new(l.name, l); a, e = math.radians(az), math.radians(el)
    o.rotation_euler = (math.pi / 2 - e, 0, math.pi - a); COL.objects.link(o); o.lightgroup = lg(l.name)
wd = bpy.data.worlds.new('w'); S.world = wd; wd.use_nodes = True
bg = next(n for n in wd.node_tree.nodes if n.type == 'BACKGROUND'); bg.inputs[0].default_value = (1, 1, 1, 1); bg.inputs[1].default_value = 1; wd.lightgroup = lg('sky')
S.render.engine = 'CYCLES'; cy = S.cycles; cy.device = 'CPU'; cy.samples = SPP; cy.use_adaptive_sampling = False; cy.use_denoising = False
cy.max_bounces = 3; cy.diffuse_bounces = 2; cy.sample_clamp_indirect = 4; S.render.film_transparent = True; S.render.threads_mode = 'AUTO'
S.render.resolution_x, S.render.resolution_y, S.render.resolution_percentage = 1280, 960, PCT
S.view_settings.view_transform = 'Raw'; S.render.use_persistent_data = False
vl.use_pass_diffuse_color = True; vl.use_pass_z = True
im = S.render.image_settings; im.media_type = 'MULTI_LAYER_IMAGE'; im.file_format = 'OPEN_EXR_MULTILAYER'; im.color_depth = '16'
S.render.filepath = f'{OUT}/{LAYER}_{SEASON}.exr'; S.render.use_file_extension = False
bpy.ops.render.render(write_still=True)
