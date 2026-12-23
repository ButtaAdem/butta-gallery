"""Step 2: rebuild the hall in Blender from the blueprint, with real carving in place of flat textures.
   python build.py BLUEPRINT_DIR OUT.blend        (python with `pip install bpy`)
Works in the site's own axes turned to Blender's: site (x, y up, z) -> Blender (x, -z, y).
Every part (entry, bay, room) ends up as two meshes: <part>.lm (big plain surfaces, lit by a baked
picture) and <part>.vx (small carved things, lit per vertex), plus <part>.un (glass and lamps)."""
import bpy, bmesh, json, math, os, sys
from mathutils import Vector
SRC, OUT = sys.argv[-2], sys.argv[-1]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
HALF, WALLH, CORN, VR, PILW, PILD, ARTY = 3.0, 5.4, .55, 2.7, .62, .2, 2.95
SPRING = WALLH + CORN
pi, sin, cos = math.pi, math.sin, math.cos
bpy.ops.wm.read_factory_settings(use_empty=True)

# ---- materials: the same numbers the site uses, as plain matt colours (only the light is kept) ----
hexc = lambda h: tuple(((h >> s) & 255) / 255 for s in (16, 8, 0))
MATS = {  # name: (colour, image, repeat)
 'gold': (0xc89d52,), 'goldSmooth': (0xcfa45a,), 'goldInlay': (0xc9a050,), 'giltLeaf': (0xc79a4e,), 'giltCarved': (0xcaa257,), 'patina': (0x8a6428,),
 'brass': (0xb08a4a,), 'bronzeDark': (0x2a2219,), 'paint': (0xf2ede3,), 'plaster': (0xe9dcc4,), 'coffer': (0xe9dcc4,), 'flute': (0xc4bdb2,),
 'velvet': (0x4a0a14,), 'rope': (0x5a0c14,), 'wax': (0xf3ead6,), 'niche': (0xf4e8d4, 'wall_marble.jpg', 1, 1), 'carrara': (0xffffff, 'carrara.jpg', 1, 1),
 'carraraTall': (0xffffff, 'carrara.jpg', .5, 2.5), 'portoroBlock': (0xffffff, 'portoro.jpg', .6, .6), 'walnut': (0xffffff, 'walnut.jpg', 1, 2),
 'medallion': (0xffffff, 'medallion.png', 1, 1), 'floor': (0xffffff, 'floor_marble.jpg', 1, 1), 'band': (0xffffff, 'portoro.jpg', 1, 1), 'dado': (0xffffff, 'portoro.jpg', 1, 1),
 'wall': (0xffffff, 'wall_marble.jpg', 1, 1), 'wall2': (0xffffff, 'wall_marble.jpg', 1, 1), 'paper': (0xffffff, 'wallpaper.jpg', 1, 1), 'damask': (0xffffff, 'damask.jpg', 1, 1),
 'sky': (0xffffff,), 'etched': (0x8a7258,), 'bulb': (0xffffff,), 'lens': (0xffffff,), 'lensSoft': (0xffffff,), 'lampStrip': (0xffffff,)}
UNLIT = {'sky', 'bulb', 'lens', 'lensSoft', 'lampStrip'}
def material(name):
    if name in bpy.data.materials: return bpy.data.materials[name]
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); d = nt.nodes.new('ShaderNodeBsdfDiffuse'); d.name = 'D'; nt.links.new(d.outputs[0], out.inputs[0])
    spec = MATS[name]; c = [min(.86, v) for v in hexc(spec[0])]; d.inputs[0].default_value = (*c, 1); m.diffuse_color = (*c, 1)
    if len(spec) > 1:
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(os.path.join(ROOT, 'tex', spec[1]), check_existing=True)
        uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'UVMap'; mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (spec[2], spec[3], 1)
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1; mx.inputs[7].default_value = (*c, 1)
        nt.links.new(uv.outputs[0], mp.inputs[0]); nt.links.new(mp.outputs[0], t.inputs[0]); nt.links.new(t.outputs[0], mx.inputs[6]); nt.links.new(mx.outputs[2], d.inputs[0])
    return m

class Part:
    def __init__(s, name): s.name, s.obs = name, []
    def mesh(s, mat, verts, faces, uvs=None, kind=None, smooth=40, bevel=0, weld=False, nm='', face=None, thin=1, long=0):
        """verts in site axes; uvs: one per vertex, or one per face corner"""
        me = bpy.data.meshes.new(nm or mat); me.from_pydata([(x, -z, y) for x, y, z in verts], [], faces)
        lay = me.uv_layers.new(name='UVMap')
        if uvs is not None:
            per = len(uvs) == len(me.loops) and len(uvs) != len(verts)
            for l in me.loops: lay.data[l.index].uv = uvs[l.index if per else l.vertex_index]
        bm = bmesh.new(); bm.from_mesh(me)
        if weld: bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-5)
        bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-5)
        if face:                                                    # turn every separate piece so that it faces the visitor
            bm.faces.ensure_lookup_table(); seen = set(); site = lambda q: Vector((q.x, q.z, -q.y))
            for f0 in bm.faces:
                if f0.index in seen: continue
                isl, st = [], [f0]; seen.add(f0.index)
                while st:
                    f = st.pop(); isl.append(f)
                    for e in f.edges:
                        for g in e.link_faces:
                            if g.index not in seen: seen.add(g.index); st.append(g)
                ctr = sum((site(f.calc_center_median()) for f in isl), Vector()) / len(isl); fn = face(ctr); tot = 0
                for f in isl: f.normal_update(); tot += f.calc_area() * site(f.normal).dot(fn(site(f.calc_center_median())))
                if tot < 0: bmesh.ops.reverse_faces(bm, faces=isl)
        if thin < 1:                                                 # fewer triangles, same outline
            bm.to_mesh(me); o = bpy.data.objects.new('t', me); bpy.context.collection.objects.link(o); q = o.modifiers.new('d', 'DECIMATE'); q.ratio = thin
            t = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(o); bm.free(); bm = bmesh.new(); bm.from_mesh(t); me = t; me.materials.clear()
        if bevel:
            es = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > .6 and (not long or abs(e.verts[0].co.y - e.verts[1].co.y) > long)]      # mouldings that run on into the next bay keep square ends
            bmesh.ops.bevel(bm, geom=es, offset=bevel, segments=1 if bevel == .008 else 2, profile=.5, affect='EDGES', clamp_overlap=True)
        for f in bm.faces: f.smooth = True
        for e in bm.edges: e.smooth = not (len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(smooth))
        bm.to_mesh(me); bm.free(); me.materials.append(material(mat))
        o = bpy.data.objects.new(f'{s.name}.{nm or mat}', me); bpy.context.collection.objects.link(o)
        o['kind'] = kind or ('un' if mat in UNLIT else 'lm'); o['bev'] = bevel; s.obs.append(o); return o
    def grid(s, mat, nu, nv, f, uv=lambda u, v: (u, v), **k):
        V, U, F = [], [], []
        for j in range(nv + 1):
            for i in range(nu + 1): V.append(f(i / nu, j / nv)); U.append(uv(i / nu, j / nv))
        for j in range(nv):
            for i in range(nu): a = j * (nu + 1) + i; F.append((a, a + 1, a + nu + 2, a + nu + 1))
        return s.mesh(mat, V, F, U, **k)

# ---- carved pieces ----
def out_from(core): return lambda ctr: (lambda c: c - Vector(core(ctr)))          # faces away from a core point
def toward(pt): return lambda ctr: (lambda c: Vector(pt(ctr)) - c)                # faces a point
def wallside(side): return lambda ctr: (lambda c: Vector((-side, 0, 0)))
def flip(F): return [tuple(reversed(f)) for f in F]
def coffers(P, r, phi, z0, z1, size):
    """Recessed coffers on the haunches of the vault: two stepped mouldings with gilt fillets and an eight-petal rosette."""
    arc = pi / 2 - phi; na = max(1, round(arc * r / size)); L = z0 - z1; nz = round(L / size); cz = L / nz
    for side in (-1, 1):
        V, F, GV, GF, RV, RF = [], [], [], [], [], []
        def pt(a, z, d): return (side * (r + d) * sin(a), SPR + (r + d) * cos(a), z)
        for i in range(na):
            for j in range(nz):
                a0 = phi + arc * (i + .5) / na; zc = z0 - cz * (j + .5); ha, hz = arc / na / 2, cz / 2; n = 4
                def loop(k, d):
                    q = []
                    for (sx, sz), (ex, ez) in (((-1, -1), (1, -1)), ((1, -1), (1, 1)), ((1, 1), (-1, 1)), ((-1, 1), (-1, -1))):
                        for t in range(n): u = t / n; q.append(pt(a0 + ha * k * (sx + (ex - sx) * u), zc + hz * k * (sz + (ez - sz) * u), d))
                    return q
                def strips(prof, V, F):
                    base = len(V)
                    for k, d in prof: V.extend(loop(k, d))
                    m = 4 * n
                    for q in range(len(prof) - 1):
                        for t in range(m): t2 = (t + 1) % m; F.append((base + q * m + t, base + q * m + t2, base + (q + 1) * m + t2, base + (q + 1) * m + t))
                # shallow and stepped, as in the painted original: border, ovolo, flat, cove, flat, bed
                strips([(1, 0), (.87, 0), (.832, 0), (.82, 0), (.812, .016), (.795, .0225), (.765, .030), (.755, .052), (.695, .057), (.64, .078), (.595, .087), (.565, .089), (.545, .090), (.535, .108), (.515, .1095), (.47, .110), (.27, .112), (.21, .112), (.02, .112)], V, F)
                for k0, d0 in ((.815, -.002), (.545, .086)):
                    ring = [(k0 + .011, d0 + .008), (k0 + .006, d0 - .006), (k0 - .007, d0 - .006), (k0 - .013, d0 + .008)]; strips(ring, GV, GF)
                # rosette: petals as little domed leaves round a button
                R = .235 * min(ha * r, hz); b = len(RV); nt, nr = 48, 4
                for q in range(nr + 1):
                    for t in range(nt):
                        th = t / nt * 2 * pi; pe = abs(cos(th * 4)); rr = q / nr; ro = R * rr * (.52 + .48 * pe ** .7)
                        h = .032 * (1 - rr ** 3) * (.45 + .55 * pe) + (.016 if rr < .2 else 0) - .010 * math.exp(-((pe - 1) / .06) ** 2) * (rr > .2) * (1 - rr)
                        RV.append(pt(a0 + ro * cos(th) / r, zc + ro * sin(th), .111 - h))
                for q in range(nr):
                    for t in range(nt): t2 = (t + 1) % nt; RF.append((b + q * nt + t, b + q * nt + t2, b + (q + 1) * nt + t2, b + (q + 1) * nt + t))
        axis = toward(lambda c: (0, SPR, c.z)); core = lambda c: lambda q: Vector((0, SPR, q.z)) - q
        P.mesh('coffer', V, F, kind='vx', smooth=30, weld=True, face=lambda c: core(c)); P.mesh('goldSmooth', GV, GF, kind='vx', smooth=80, nm='fillet', face=lambda c: core(c)); P.mesh('goldSmooth', RV, RF, kind='vx', smooth=60, nm='rosette', face=lambda c: core(c))

def eggs(P, side, x, y, z0, z1, h=.115):
    """Egg-and-dart, carved: a half egg in a cup, a dart between."""
    L = abs(z1 - z0); n = round(L / .115); st = L / n; V, F = [], []
    def pt(u, v, d): return (side * (x - d), y + v, z0 - u)
    for i in range(n):
        c = st * (i + .5); b = len(V); nu, nv = 8, 3                                          # egg
        for q in range(nv + 1):
            e = q / nv * pi / 2
            for t in range(nu): th = t / nu * 2 * pi; V.append(pt(c + .028 * sin(e) * cos(th) * (1 - .16 * sin(th)), .044 * sin(e) * sin(th) - .002, .004 + .024 * cos(e)))
        for q in range(nv):
            for t in range(nu): t2 = (t + 1) % nu; F.append((b + q * nu + t, b + q * nu + t2, b + (q + 1) * nu + t2, b + (q + 1) * nu + t))
        b = len(V); m = 9; prof = [(1.16, .003), (1.24, .015), (1.38, .015), (1.48, .003)]      # cup, open at the top
        for t in range(m + 1):
            th = pi / 2 + .42 + (2 * pi - .84) * t / m
            for k, d in prof: V.append(pt(c + .028 * k * cos(th), .044 * (k * .93) * sin(th) - .002, d))
        for t in range(m):
            for q in range(3): a = b + t * 4 + q; F.append((a, a + 1, a + 5, a + 4))
        b = len(V); u = c + st / 2                                                              # dart
        V += [pt(u - .007, .05, .003), pt(u + .007, .05, .003), pt(u, .05, .015), pt(u, -.05, .004), pt(u, -.012, .015), pt(u - .009, -.018, .003), pt(u + .009, -.018, .003)]
        F += [(b, b + 2, b + 4, b + 5), (b + 2, b + 1, b + 6, b + 4), (b + 5, b + 4, b + 3), (b + 4, b + 6, b + 3)]
    P.mesh('giltLeaf', V, F, kind='vx', smooth=50, nm='eggs', face=wallside(side))

def leaf(w, h, curl, fingers=7, nv=7):
    """An acanthus leaf rising from the origin, facing +d: a fan of fingers with a groove between each and its neighbour,
    the middle one tallest, every tip rounded, the whole head rolling forward and hanging over."""
    V, F = [], []; nu = fingers * 4
    for j in range(nv + 1):
        v = j / nv
        for i in range(nu + 1):
            u = i / nu * 2 - 1; f = (i / 4) % 1; k = min(fingers - 1, i // 4) - (fingers - 1) / 2; m = abs(k) / ((fingers - 1) / 2)
            ridge = sin(pi * f) ** .55 if i % 4 else 0; mid = abs(k) < .5
            top = (1 - .46 * m ** 1.5) * (1 if i % 4 == 2 else .955 if i % 4 else .80)                      # rounded tips, notches between
            t = v * top; x = u * w * .5 * (.60 + .40 * sin(pi / 2 * min(1, v * 1.25))) * (1 - .10 * max(0, v - .7) / .3)
            c = max(0, (t - .62) / .38); a = c * 2.3; R = curl * .42
            y = h * (min(t, .62) + R * sin(a) * .95); d = .05 + .06 * t + R * (1 - cos(a)) + (.050 if mid else .034) * ridge * (1 - .35 * c) - .07 * u * u * (1 - .5 * c)
            V.append((x, y, h * d))
    for j in range(nv):
        for i in range(nu): a = j * (nu + 1) + i; F.append((a, a + 1, a + nu + 2, a + nu + 1))
    return V, F

def scroll(r0, turns, wide, n=40):
    """A volute: a grooved ribbon wound into a spiral, with a button at its eye."""
    V, F = [], []; prof = [(-wide, 0), (-wide * .8, .0055), (-wide * .35, .001), (wide * .35, .001), (wide * .8, .0055), (wide, 0)]
    for i in range(n + 1):
        t = i / n; a = t * turns * 2 * pi; r = r0 * (1 - t) ** .85 + .007
        for w, d in prof: V.append((cos(a) * (r + d), sin(a) * (r + d), w))
    for i in range(n):
        for q in range(5): a = i * 6 + q; F.append((a, a + 1, a + 7, a + 6))
    b = len(V); m = 10
    for q in range(4):
        e = q / 3 * pi / 2
        for t in range(m): th = t / m * 2 * pi; V.append((.013 * sin(e) * cos(th), .013 * sin(e) * sin(th), wide + .008 * cos(e)))
    for q in range(3):
        for t in range(m): t2 = (t + 1) % m; F.append((b + q * m + t, b + q * m + t2, b + (q + 1) * m + t2, b + (q + 1) * m + t))
    return V, F

def capital(P, side, z, half, w, d, y, h):
    """Corinthian dressing for a pilaster: two rows of leaves round front and sides, corner volutes, a flower on the abacus."""
    V, F = [], []
    def put(vf, fn):
        b = len(V); V.extend(fn(p) for p in vf[0]); F.extend(tuple(b + i for i in f) for f in vf[1])
    xf = half - d                                                # face of the bell
    front = lambda cx, cy, off: (lambda p: (side * (xf - off - p[2]), y + cy + p[1], z + cx + p[0]))
    sidef = lambda s, cx, cy, off: (lambda p: (side * (half - cx - p[0]), y + cy + p[1], z + s * (w / 2 + off + p[2])))
    n = 4; lo = leaf(w / n * 1.06, h * .60, .62); hi = leaf(w / 3 * .98, h * .96, .42)
    for i in range(3): put(hi, front((i - 1) * w / 3, 0, .002))
    for i in range(n): put(lo, front(((i + .5) / n - .5) * w, 0, .016))
    for s in (-1, 1): put(hi, sidef(s, d / 2, 0, .002)); put(lo, sidef(s, d * .5, 0, .014))
    sc = scroll(.050, 2.1, .016); hx = scroll(.030, 1.7, .011)
    for s in (-1, 1):
        put(sc, lambda p: (side * (xf - .052 - p[2] * .8), y + h * .86 + p[1], z + s * (w / 2 + .012 + p[0] - .02)))
        put(hx, lambda p: (side * (xf - .036 - p[2]), y + h * .90 + p[1], z + s * (.045 + p[0])))
    b = len(V); nt, nr = 40, 5                                    # abacus flower
    for q in range(nr + 1):
        for t in range(nt):
            th = t / nt * 2 * pi; pe = abs(cos(th * 2.5)); r = q / nr; ro = .058 * r * (.55 + .45 * pe)
            V.append((side * (xf - .172 - .022 * (1 - r * r) * (.5 + .5 * pe) - (.008 if q == 0 else 0)), y + h + .105 + ro * sin(th), z + ro * cos(th)))
    for q in range(nr):
        for t in range(nt): t2 = (t + 1) % nt; F.append((b + q * nt + t, b + q * nt + t2, b + (q + 1) * nt + t2, b + (q + 1) * nt + t))
    P.mesh('giltLeaf', V, F, kind='vx', smooth=70, nm='capital', face=out_from(lambda c: (side * half, c.y, z + max(-w / 2 + .02, min(w / 2 - .02, c.z - z)))))

def shaft(P, side, z, half, w, d, y0, y1, n):
    """A pilaster shaft with true concave flutes, round-ended top and bottom."""
    pitch = (w - .05) / n; R = pitch * .39; a, b = y0 + .22 + R, y1 - .20 - R; xs, ys = [-w / 2], [y0]
    for k in range(n):
        c = -w / 2 + .025 + pitch * (k + .5); xs += [c - R * 1.001] + [c + R * sin(t * pi / 2 / 4) for t in range(-4, 5)] + [c + R * 1.001]
    xs.append(w / 2); ys += [a - R * cos(t * pi / 12) for t in range(0, 6)] + [a + (b - a) * t / 6 for t in range(7)] + [b + R * sin(t * pi / 12) for t in range(1, 7)] + [y1]
    V, U, F = [], [], []; cs = [-w / 2 + .025 + pitch * (k + .5) for k in range(n)]
    for y in ys:
        for x in xs:
            q = min(abs(x - c) for c in cs); dy = max(0, a - y, y - b); r2 = q * q + dy * dy; dep = math.sqrt(max(0, R * R - r2)) * .62
            V.append((side * (half - d + dep), y, z + x)); U.append((x / w + .5, (y - y0) / (y1 - y0)))
    m = len(xs)
    for j in range(len(ys) - 1):
        for i in range(m - 1): c = j * m + i; F.append((c, c + 1, c + m + 1, c + m))
    P.mesh('carraraTall', V, F, U, smooth=48, nm='flutes', kind='vx', face=wallside(side))
    for s in (-1, 1):                                            # the sides share every point of the front's edge, so no pinholes open along it
        V = [q for yy in ys for q in ((side * half, yy, z + s * w / 2), (side * (half - d), yy, z + s * w / 2))]; U = [q for yy in ys for q in ((0, (yy - y0) / (y1 - y0)), (.4, (yy - y0) / (y1 - y0)))]
        P.mesh('carraraTall', V, [(2 * r, 2 * r + 1, 2 * r + 3, 2 * r + 2) for r in range(len(ys) - 1)], U, kind='vx', nm='shaftside', face=lambda c, s=s: (lambda q: Vector((0, 0, s))))

def keystone(P, side, z, y):
    """Tapered voussoir with a leaf on its face."""
    V = []; 
    for yy, w, d in ((-.17, .078, .10), (.10, .118, .135), (.115, .135, .155), (.165, .135, .155)):
        V += [(side * HALF, y + yy, z - w), (side * (HALF - d), y + yy, z - w), (side * (HALF - d), y + yy, z + w), (side * HALF, y + yy, z + w)]
    F = [(0, 3, 2, 1), (12, 13, 14, 15)] + [(4 * k + i, 4 * k + (i + 1) % 4, 4 * k + 4 + (i + 1) % 4, 4 * k + 4 + i) for k in range(3) for i in range(4)]
    P.mesh('carrara', V, F, [(v[2] - z + .5, v[1] - y + .5) for v in V], bevel=.006, nm='keystone', face=out_from(lambda c: (side * (HALF - .05), y, z)))
    lv, lf = leaf(.17, .25, .45); P.mesh('giltLeaf', [(side * (HALF - .100 - (.22 - p[1]) * -.0 - p[2] - .02), y + .10 - p[1] * .98, z + p[0]) for p in lv], lf, kind='vx', smooth=70, nm='keyleaf', face=wallside(side))

def niche(P, side, zc, r=.95, ah=2.6, D=.62, y0=1.30, F=11):
    """A curved recess under a scallop shell: eleven hollows fanning from the boss, a crisp ridge between each pair."""
    put = lambda x, y, z: (side * (HALF - .004 - z), y0 + y, zc + side * x)
    inw = lambda c: (lambda q: Vector((side * (HALF - .2), min(q.y, y0 + ah), zc)) - q)
    P.grid('niche', 36, 14, lambda u, v: put(-cos(u * pi) * r, v * ah, -sin(u * pi) * D), lambda u, v: (u * 1.1, v * 1.3), kind='vx', nm='recess', smooth=60, face=inw)
    P.grid('niche', 36, 5, lambda u, v: put(-cos(u * pi) * r * v, .002, -sin(u * pi) * D * v), lambda u, v: (u, v * .4), kind='vx', nm='nichefloor', smooth=60, face=lambda c: (lambda q: Vector((0, 1, 0))))
    def shell(u, v):
        th = u * pi; e = v * pi / 2; h = abs(sin(th * F)); g = 1 + .14 * h ** .75 * min(1, v * 2.2)
        return put(-cos(th) * r * sin(e) * g, ah + sin(th) * r * sin(e) * g, -cos(e) * D * (1 + .16 * h ** .75 * min(1, v * 2.2)))
    P.grid('niche', F * 10, 14, shell, lambda u, v: (u * 2, v * .8), kind='vx', nm='shell', smooth=34, face=inw)

def rib(P, z, w=.62):
    """The plain arch across the vault at every pair of pilasters: an even grid, so that light falls across it smoothly."""
    a, b, q = VR + .02, VR - .33, w / 2 + .03; prof = [(a, -q), (a - .12, -q), (a - .24, -q), (b + .02, -q), (b, -q + .02)] + [(b, -q + .02 + (2 * q - .04) * t / 5) for t in range(1, 5)] + [(b, q - .02), (b + .02, q), (a - .24, q), (a - .12, q), (a, q)]
    n = len(prof) - 1; f = lambda u, v: (cos(u * pi) * prof[round(v * n)][0], SPR + sin(u * pi) * prof[round(v * n)][0], z + prof[round(v * n)][1])
    P.grid('plaster', 48, n, f, kind='vx', nm='rib', smooth=40, face=lambda c: (lambda p: Vector((0, SPR, z)) - p))
    for s in (-1, 1): P.grid('plaster', 3, 5, lambda u, v: (s * (b + (a - b) * u), SPR, z - q + 2 * q * v), kind='vx', nm='ribfoot', face=lambda c: (lambda p: Vector((0, -1, 0))))

# ---- read the blueprint, swap in the carved pieces ----
SMALL = {'patina', 'etched', 'brass', 'velvet', 'rope', 'wax', 'niche'}
def load(kind):
    global SPR
    d = json.load(open(f'{SRC}/{kind}.json')); P = Part(kind); cuts = []; SPR = SPRING if kind != 'room' else 7.8
    for m in d['meshes']:
        p, uv, mat = m['pos'], m['uv'], m['mat']; V = [tuple(p[i:i + 3]) for i in range(0, len(p), 3)]; n = len(V)
        lo = [min(v[k] for v in V) for k in range(3)]; hi = [max(v[k] for v in V) for k in range(3)]; dim = [hi[k] - lo[k] for k in range(3)]; mid = [(hi[k] + lo[k]) / 2 for k in range(3)]
        U = [(uv[i], uv[i + 1]) for i in range(0, 2 * n, 2)]
        if mat in ('coffer', 'flute', 'giltLeaf', 'niche'): continue
        if mat == 'plaster' and m['geo'] == 'ExtrudeGeometry' and dim[0] > 4: continue          # the arch, rebuilt below
        if mat == 'giltCarved' and dim[1] < .12 and dim[2] > 2: continue                       # the flat egg-and-dart strip
        if mat == 'carraraTall': 
            if kind == 'room' and dim[2] > .7: shaft(P, 1 if mid[0] > 0 else -1, mid[2], 5.7, .8, .3, lo[1] + .3, WH - .55, 6)
            else: shaft(P, 1 if mid[0] > 0 else -1, mid[2], HALF, PILW, PILD, lo[1], hi[1], 6)
            continue
        if mat == 'carrara' and m['geo'] != 'BoxGeometry' and abs(dim[1] - .3) < .02 and dim[2] < .25 and mid[1] > 3: keystone(P, 1 if mid[0] > 0 else -1, mid[2], mid[1]); continue
        if mat in ('wall', 'wall2'): U = [((v[2] if dim[0] < .01 else v[0]) / 2, v[1] / 2) for v in V]     # one even scale of marble on every wall
        small = max(dim) < .95 and n / 3 > 60
        arc = m['geo'] == 'TorusGeometry' or (m['geo'] == 'ExtrudeGeometry' and n / 3 > 200 and dim[1] > 1.5)       # arches: long curved ribbons waste a flat map
        turned = mat in ('goldSmooth', 'gold', 'brass', 'bronzeDark', 'wax') and m['geo'] in ('TubeGeometry', 'LatheGeometry', 'SphereGeometry', 'CylinderGeometry')      # no flat faces to unwrap
        thin = .45 if n / 3 > 250 and m['geo'] not in ('BoxGeometry', 'ShapeGeometry', 'PlaneGeometry') and mat not in ('niche', 'etched', 'plaster', 'medallion') and mat not in UNLIT else .6 if mat == 'velvet' and n / 3 > 5000 else 1
        isbox = m['geo'] == 'BoxGeometry'; dent = isbox and mat == 'plaster' and max(dim) < .12
        bev = 0
        if isbox and mat not in UNLIT and mat not in ('paper', 'paint', 'damask'): bev = min(.007, .18 * min(dim))
        if dent: bev = .008
        N = m['nor']; F = []; big = mat in ('wall', 'wall2') and max(dim) > 3
        for i in range(0, n, 3):                                                                 # mirrored pieces come with their faces inside out
            a, b, c = (Vector(V[i + q]) for q in range(3)); g = (b - a).cross(c - a); F.append((i, i + 1, i + 2) if sum(g[q] * (N[3 * i + q] + N[3 * i + 3 + q] + N[3 * i + 6 + q]) for q in range(3)) >= 0 else (i, i + 2, i + 1))
        P.mesh(mat, V, F, [U[i] for f in F for i in f], kind='vx' if (small or dent or arc or turned or mat in SMALL) and mat not in UNLIT else None, weld=True, bevel=bev, thin=thin, long=.9 * dim[2] if dim[2] > 5 else 0, smooth=36, face=(lambda c, x=mid[0], z=mid[2]: (lambda q: Vector((-x, 0, z)) - Vector((q.x, 0, q.z)))) if mat == 'niche' else None)
        if big: cuts.append(P.obs[-1])
    # cut the walls along everything that hangs in front of them, so the hidden rectangles can be thrown away
    ys, zs, xs, hide = {1.05}, set(), set(), [((-99, 99), (-9, 1.05), (-99, 99), True)]
    for m in d['meshes']:
        if m['mat'] in ('paper', 'damask'):
            q = m['pos']; hide.append(tuple((min(q[a::3]) - (.05 if max(q[a::3]) - min(q[a::3]) < .1 else 0), max(q[a::3]) + (.05 if max(q[a::3]) - min(q[a::3]) < .1 else 0)) for a in range(3)) + (False,)); ys |= {min(q[1::3]) + .002, max(q[1::3]) - .002}; (zs if max(q[0::3]) - min(q[0::3]) < .1 else xs).update({min(q[(2 if max(q[0::3]) - min(q[0::3]) < .1 else 0)::3]) + .002, max(q[(2 if max(q[0::3]) - min(q[0::3]) < .1 else 0)::3]) - .002})
    for o in cuts:
        bm = bmesh.new(); bm.from_mesh(o.data)
        for co, no in [((0, 0, y), (0, 0, 1)) for y in ys] + [((0, -z, 0), (0, 1, 0)) for z in zs] + [((x, 0, 0), (1, 0, 0)) for x in xs]: bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no, dist=1e-5)
        dead = []
        for f in bm.faces:
            c = f.calc_center_median(); c = (c.x, c.z, -c.y)
            if any(all(b[a][0] <= c[a] <= b[a][1] for a in range(3)) and (not b[3] or (abs(f.normal.x) > .5)) for b in hide): dead.append(f)      # below the dado only the side walls are clad
        bmesh.ops.delete(bm, geom=dead, context='FACES'); bm.to_mesh(o.data); bm.free()
    for x in P.obs: x['part'] = kind
    return P, d

parts = {}
WH = 7.2
for k in ('entry', 'bay', 'room'):
    P, d = load(k); parts[k] = (P, d); L = d['length']
    if k == 'room':
        coffers(P, 5.3, .55, 0, -14.5, 1.5); pil = [0]
    else:
        z0, z1 = (L, 0) if k == 'entry' else (0, -L); coffers(P, VR, .62, z0, z1, 1.35)
        for s in (-1, 1): eggs(P, s, HALF - .0605, WALLH - .075, z0, z1)
        pil = [0] if k == 'bay' else []
    for z in pil:
        for s in (-1, 1): capital(P, s, z, HALF, PILW + .02, PILD + .02, WALLH - .57 + .03, .33)
    if k != 'room':
        for s, zc in ([(-1, -L / 2)] if k == 'bay' else [(-1, L / 2), (1, L / 2)]): niche(P, s, zc)
    if k != 'entry': rib(P, 0)
    if k == 'entry':                                                                            # fielded panels on the doors
        for s in (-1, 1):
            for yy in (1.1, 2.9): 
                w, h = .40, .56; V = []
                for q, d2 in ((1, .155), (.86, .185), (1.0, .155)): 
                    if q == 1.0 and d2 == .155 and V: break
                    V += [(s * .65 - w * q, yy - h * (q if q == 1 else .90), L - d2), (s * .65 + w * q, yy - h * (q if q == 1 else .90), L - d2), (s * .65 + w * q, yy + h * (q if q == 1 else .90), L - d2), (s * .65 - w * q, yy + h * (q if q == 1 else .90), L - d2)]
                P.mesh('walnut', V, flip([(4, 5, 6, 7)] + [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)]), [(v[0] * .8, v[1] * .4) for v in V], nm='doorpanel', smooth=20, face=lambda c: (lambda q: Vector((0, 0, -1))))

# ---- join each part, orient faces toward the room, unwrap for the light picture ----
stats = {}
for k, (P, d) in parts.items():
    sorts = {q: [o for o in P.obs if o['kind'] == q] for q in ('lm', 'vx', 'un')}
    for kind, obs in sorts.items():
        if not obs: continue
        bpy.ops.object.select_all(action='DESELECT')
        for o in obs: o.select_set(True)
        bpy.context.view_layer.objects.active = obs[0]; bpy.ops.object.join(); o = bpy.context.view_layer.objects.active; o.name = o.data.name = f'{k}.{kind}'
        stats[o.name] = (len(o.data.polygons), len(o.data.vertices))
# throw away faces nobody can see (backs of mouldings, undersides of blocks): nothing but stone within a finger's width
from mathutils.bvhtree import BVHTree
import random
random.seed(1); dirs = []
while len(dirs) < 40:
    q = Vector([random.uniform(-1, 1) for _ in range(3)])
    if .1 < q.length < 1: dirs.append(q.normalized())
for k in parts:
    V, F = [], []
    for kind in ('lm', 'vx'):
        me = bpy.data.objects[f'{k}.{kind}'].data; b = len(V); V += [v.co.copy() for v in me.vertices]; F += [[b + i for i in p.vertices] for p in me.polygons]
    tree = BVHTree.FromPolygons(V, F)
    for kind in ('lm', 'vx'):
        me = bpy.data.objects[f'{k}.{kind}'].data; bm = bmesh.new(); bm.from_mesh(me); dead = []
        wide = 5.7 if k == 'room' else HALF; spr, rad = (7.8, 5.3) if k == 'room' else (SPRING, VR)
        spare = {i for i, m in enumerate(me.materials) if m.name in ('carraraTall', 'niche')}
        for f in bm.faces:
            if f.material_index in spare: continue
            if k != 'room' and abs(f.normal.y) > .99 and any(all(abs(-v.co.y - e) < 1e-3 for v in f.verts) for e in ((0,) if k == 'entry' else (0, -5.45454))): dead.append(f); continue      # the cut ends where one bay meets the next
            c = f.calc_center_median(); nm = f.normal; low = [abs(v.co.x) for v in f.verts]; rr = math.hypot(c.x, c.z - spr); up = c.z > spr
            if (min(low) > wide - 6e-4 and nm.x * c.x > 0 and abs(nm.x) > .5 and max(low) < wide + .05) or (c.z < 6e-4 and nm.z < -.5) or (up and rr > rad - .002 and (nm.x * c.x + nm.z * (c.z - spr)) / rr > .4): dead.append(f); continue      # backs on the wall, undersides on the floor, the outside of the vault
            pts = [c] + ([c.lerp(v.co, .85) for v in f.verts] if f.calc_area() > 2e-4 else []); seen = False
            for q in pts:
                for d in dirs:
                    if d.dot(f.normal) < 0: d = -d
                    if d.dot(f.normal) < .12: continue
                    h = tree.ray_cast(q + f.normal * 4e-4, d, .035)
                    if h[0] is None: seen = True; break
                if seen: break
            if not seen: dead.append(f)
        bmesh.ops.delete(bm, geom=dead, context='FACES'); bm.to_mesh(me); bm.free(); stats[f'{k}.{kind}'] += (len(dead),)
for k in parts:
    o = bpy.data.objects[f'{k}.lm']; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    o.data.uv_layers.new(name='Light'); o.data.uv_layers.active = o.data.uv_layers['Light']
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=0, area_weight=0, correct_aspect=False, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin_method='FRACTION', margin=.0009, rotate=True, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT'); o.data.uv_layers.active = o.data.uv_layers['UVMap']
    o.data.calc_loop_triangles(); uv = o.data.uv_layers['Light'].data; ar = 0
    for t in o.data.loop_triangles: a, b, c = (uv[i].uv for i in t.loops); ar += abs((b - a).cross(c - a)) / 2
    stats[k + ' map filled'] = round(ar, 3)
print(json.dumps(stats))
bpy.context.scene['meta'] = json.dumps({k: {q: d[q] for q in ('length', 'pedestals', 'sconces', 'benchZ') if q in d} for k, (P, d) in parts.items()})
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT), compress=True)
