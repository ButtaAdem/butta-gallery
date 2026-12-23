"""The whole hall assembled from its parts (entry, four bays, grand room) with three separate light rigs:
   sky   daylight through the glass ceiling        lamp  every lamp in the building at night
   sun   only the light that sunshine on the floor throws back into the room"""
import bpy, json, math, os, struct, base64
from mathutils import Vector, Matrix
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
HALF, WALLH, SPRING, VR = 3.0, 5.4, 5.95, 2.7
B = lambda x, y, z: Vector((x, -z, y))                       # site axes -> Blender
WARM = (1, .68, .38); PIC = (1, .82, .62)

def statue(name):
    j = json.load(open(f'{ROOT}/models/{name}.json')); b = base64.b64decode(j['b64']); nv, nt = struct.unpack_from('<II', b, 4)
    lo, hi = struct.unpack_from('<3f', b, 12), struct.unpack_from('<3f', b, 24); q = struct.unpack_from(f'<{nv*3}H', b, 36); off = 36 + nv * 6 + nv * 2; off += (4 - off % 4) % 4
    ix = struct.unpack_from(f'<{nt*3}{"H" if nv < 65536 else "I"}', b, off); P = [tuple(lo[k] + q[i * 3 + k] / 65535 * (hi[k] - lo[k]) for k in range(3)) for i in range(nv)]
    me = bpy.data.meshes.new(name); me.from_pydata([(x, -z, y) for x, y, z in P], [], [tuple(ix[i:i + 3]) for i in range(0, nt * 3, 3)]); me['h'] = hi[1] - lo[1]
    m = bpy.data.materials.new('st'); m.use_nodes = True; m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.8, .78, .74, 1); m.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = 0; me.materials.append(m)
    return me

def assemble(blend, which, bays=4, focus=2):
    """returns {part: [objects to bake]} and a dict of offsets"""
    bpy.ops.wm.open_mainfile(filepath=os.path.abspath(blend)); sc = bpy.context.scene; meta = json.loads(sc['meta']); L = meta['bay']['length']; col = sc.collection
    src = {o.name: o for o in list(col.objects)}; tgt = {}; end = -bays * L
    # one copy of each part is baked; the other bays are there to block and bounce light
    def inst(o, z, sx=1):
        c = bpy.data.objects.new(o.name + f'@{z:.0f}', o.data); c.matrix_world = Matrix.Translation(B(0, 0, z)) @ Matrix.Scale(sx, 4, (1, 0, 0)); col.objects.link(c); return c
    off = {'entry': 0, 'bay': -focus * L, 'room': end}
    for n, o in src.items():
        o.matrix_world = Matrix.Translation(B(0, 0, off[n.split('.')[0]])); tgt.setdefault(n.split('.')[0], {})[n.split('.')[1]] = o
    for k in range(bays):
        if k != focus:
            for n in ('bay.lm', 'bay.vx', 'bay.un'): inst(src[n], -k * L, 1 if k % 2 == 0 else -1)
    # statues stand in for whatever a visitor will find on the pedestals
    me = statue('hebe'); ped = [(x, y, z, yaw) for x, y, z, yaw in meta['entry']['pedestals']]
    for k in range(bays):
        s = 1 if k % 2 == 0 else -1
        for x, y, z, yaw in meta['bay']['pedestals']: ped.append((x * s, y, z - k * L, yaw * s))
    ped.append((-3.3, .99, end - 3.2, 3 * math.pi / 4))
    for x, y, z, yaw in ped:
        o = bpy.data.objects.new('statue', me); o.matrix_world = Matrix.Translation(B(x, y, z)) @ Matrix.Rotation(yaw + math.pi, 4, 'Z') @ Matrix.Scale(1.88 / me['h'], 4); col.objects.link(o)
    # glass and lamps are lights, not surfaces
    def emit(name, c, k):
        m = bpy.data.materials[name]; nt = m.node_tree; nt.nodes.clear(); out = nt.nodes.new('ShaderNodeOutputMaterial'); e = nt.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = (*c, 1); e.inputs[1].default_value = k; nt.links.new(e.outputs[0], out.inputs[0])
    for n in ('bulb', 'lens', 'lensSoft', 'lampStrip'): emit(n, WARM, 0)
    emit('sky', (1, 1, 1), 1 if which == 'sky' else 0)
    m = bpy.data.materials['medallion'].node_tree; im = next(n for n in m.nodes if n.type == 'TEX_IMAGE'); d = m.nodes['D']; out = next(n for n in m.nodes if n.type == 'OUTPUT_MATERIAL')   # its corners are clear
    t = m.nodes.new('ShaderNodeBsdfTransparent'); mx = m.nodes.new('ShaderNodeMixShader'); m.links.new(im.outputs[1], mx.inputs[0]); m.links.new(t.outputs[0], mx.inputs[1]); m.links.new(d.outputs[0], mx.inputs[2]); m.links.new(mx.outputs[0], out.inputs[0])
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[1].default_value = 0
    def light(kind, pos, power, c=WARM, r=.05, aim=None, **k):
        l = bpy.data.lights.new(kind, kind); l.energy = power; l.color = c
        if kind in ('POINT', 'SPOT'): l.shadow_soft_size = r
        o = bpy.data.objects.new(kind, l); o.location = B(*pos); col.objects.link(o)
        if aim: o.rotation_euler = (B(*aim) - B(*pos)).to_track_quat('-Z', 'Y').to_euler()
        for a, v in k.items(): setattr(l, a, v)
        return o
    if which == 'lamp':
        for ob in list(col.objects):                                    # the frosted shade glows as a whole: let its light out
            pass
        zs = [-k * L for k in range(bays + 1)]
        for z in zs:
            for s in (-1, 1): light('POINT', (s * (HALF - .2 - .215), 2.99, z), 15, r=.055)
        for k in range(3):
            for s in (-1, 1):
                for d in (-1, 1): bl = 14.5 / 3; light('POINT', (s * (5.7 - .02 - .30), 3.30, end - bl * (k + .5) + d * (bl - 1.2) / 3), 24, r=.075)
        for k in range(bays):                                           # picture spotlights
            s = 1 if k % 2 == 0 else -1; z = -(k + .5) * L; light('SPOT', (-s * .7, SPRING + VR - .6, z + .4), 620, PIC, .06, (s * HALF, 2.65, z), spot_size=.62, spot_blend=.55)
        light('SPOT', (0, 8.3, end - 14.5 + 9), 1500, PIC, .08, (0, 3.3, end - 14.5), spot_size=.62, spot_blend=.8)
        cz = end + meta['room']['benchZ'] + 1.2
        for t, r, y in ((12, 1.05, 7.4), (8, .6, 7.8)):
            for q in range(t): a = q / t * 2 * math.pi; light('POINT', (r * math.cos(a), y, cz + r * math.sin(a)), 11, r=.03)
        for s in (-1, 1):                                               # hidden strips washing up the vault from the cornice
            for x, y, z, ln, p in ((VR - .12, SPRING + .03, -(bays * L) / 2 + L / 2, (bays + 1) * L, 78), (5.3 - .15, 7.83, end - 7.25, 14.5, 70)):
                o = light('AREA', (s * x, y, z), p, WARM, shape='RECTANGLE', size=.05, size_y=ln); o.rotation_euler = (B(s * x * .55, y + 2, z) - B(s * x, y, z)).to_track_quat('-Z', 'Y').to_euler()
    if which == 'sun':
        o = light('SUN', (0, 20, 0), 3, (1, 1, 1), angle=.03); o.rotation_euler = (B(.10, -1, -.42)).to_track_quat('-Z', 'Y').to_euler()
        for n in src:
            if n.endswith('.un'):                                        # sunshine passes the glass
                for ob in col.objects:
                    if ob.data == src[n].data: ob.visible_shadow = False; ob.visible_diffuse = False
    if which == 'lamp':                                                  # etched shades must not trap their own light
        m = bpy.data.materials['etched'].node_tree; m.nodes.clear(); out = m.nodes.new('ShaderNodeOutputMaterial'); t = m.nodes.new('ShaderNodeBsdfTransparent'); m.links.new(t.outputs[0], out.inputs[0])
    sc.render.engine = 'CYCLES'; c = sc.cycles; c.device = 'CPU'; c.max_bounces = 8; c.diffuse_bounces = 8; c.transparent_max_bounces = 6; c.caustics_reflective = c.caustics_refractive = False; c.sample_clamp_indirect = 8
    sc.render.threads_mode = 'AUTO'; sc.view_settings.view_transform = 'Standard'
    return tgt, off, meta
