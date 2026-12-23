"""Step 3: let Cycles work out the light. python bake.py hall.blend sky|lamp|sun entry|bay|room OUTDIR SIZE SAMPLES
Writes raw light as .npy: <part>.<rig>.lm (a picture) and <part>.<rig>.vx (one value per face corner)."""
import sys, os, time; sys.path.insert(0, os.path.dirname(__file__)); import rig, bpy, numpy as np
f, which, part, out, size, n = sys.argv[-6:]; size, n = int(size), int(n); t0 = time.time()
tgt, off, meta = rig.assemble(f, which, focus=2); sc = bpy.context.scene
sc.cycles.samples = n; sc.cycles.use_adaptive_sampling = False; b = sc.render.bake; b.margin = 0; b.use_clear = True
flt = {'INDIRECT'} if which == 'sun' else {'DIRECT', 'INDIRECT'}
img = bpy.data.images.new('light', size, size, alpha=True, float_buffer=True); img.colorspace_settings.name = 'Non-Color'
for m in bpy.data.materials:
    if m.node_tree: nd = m.node_tree.nodes.new('ShaderNodeTexImage'); nd.image = img; m.node_tree.nodes.active = nd
def sel(o): bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
for kind in os.environ.get('KIND', 'lm vx').split():
    o = tgt[part][kind]; sel(o); me = o.data; sc.cycles.samples = n if kind == 'lm' else n * 6      # one ray bundle per corner and no denoiser: small pieces need many more samples
    # keep the glass-lamp shades solid while their own light is measured
    if kind == 'lm':
        me.uv_layers.active = me.uv_layers['Light']; bpy.ops.object.bake(type='DIFFUSE', pass_filter=flt, target='IMAGE_TEXTURES', margin=0, use_clear=True)
        a = np.empty(size * size * 4, np.float32); img.pixels.foreach_get(a); a = a.reshape(size, size, 4)
    else:
        c = me.color_attributes.new('L', 'FLOAT_COLOR', 'CORNER'); me.color_attributes.active_color = c
        bpy.ops.object.bake(type='DIFFUSE', pass_filter=flt, target='VERTEX_COLORS'); a = np.empty(len(me.loops) * 4, np.float32); c.data.foreach_get('color', a); a = a.reshape(-1, 4)
    np.save(f'{out}/{part}.{which}.{kind}.npy', a.astype(np.float16)); print(part, which, kind, 'done', round(time.time() - t0), 's  mean', a[..., :3].mean(), 'p99', np.percentile(a[..., :3], 99), 'covered', (a[..., 3] > 0).mean() if kind == 'lm' else '', flush=True)
