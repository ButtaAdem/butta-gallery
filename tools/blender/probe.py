"""What polished things reflect: a full panorama from the middle of a bay and of the grand room, once per light rig.
python probe.py hall.blend sky|lamp|sun OUTDIR"""
import sys, os; sys.path.insert(0, os.path.dirname(__file__)); import rig, bpy, numpy as np
from mathutils import Matrix
f, which, out = sys.argv[-3:]; tgt, off, meta = rig.assemble(f, which); sc = bpy.context.scene; L = meta['bay']['length']
c = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(c); sc.camera = c; c.data.type = 'PANO'; c.data.panorama_type = 'EQUIRECTANGULAR'
if which == 'lamp':                                      # lamps show up as bright glass in the gilding
    for n, k in (('bulb', 14), ('etched', 9), ('lens', 5), ('lensSoft', 1.5), ('lampStrip', 2)):
        nt = bpy.data.materials[n].node_tree; nt.nodes.clear(); o = nt.nodes.new('ShaderNodeOutputMaterial'); e = nt.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = (1, .74, .46, 1); e.inputs[1].default_value = k
        lp = nt.nodes.new('ShaderNodeLightPath'); t = nt.nodes.new('ShaderNodeBsdfTransparent'); mx = nt.nodes.new('ShaderNodeMixShader'); nt.links.new(lp.outputs['Is Camera Ray'], mx.inputs[0]); nt.links.new(t.outputs[0], mx.inputs[1]); nt.links.new(e.outputs[0], mx.inputs[2]); nt.links.new(mx.outputs[0], o.inputs[0])
sc.render.resolution_x, sc.render.resolution_y = 768, 384; sc.cycles.samples = 96; sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_mode = 'RGBA'
for name, (x, y, z) in {'hall': (0, 2.3, -2.5 * L), 'room': (0, 3.0, -4 * L - 6)}.items():
    c.matrix_world = Matrix.Translation(rig.B(x, y, z)) @ Matrix.Rotation(1.5707963, 4, 'X'); p = os.path.abspath(f'{out}/probe-{name}-{which}.exr'); sc.render.filepath = p; bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(p); im.colorspace_settings.name = 'Non-Color'; a = np.empty(768 * 384 * 4, np.float32); im.pixels.foreach_get(a); np.save(p[:-4] + '.npy', a.reshape(384, 768, 4)); print('probe', name, which, a.mean(), a.max())
