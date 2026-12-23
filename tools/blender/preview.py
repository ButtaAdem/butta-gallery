"""Look at the model as Blender sees it: python preview.py hall.blend sky|lamp|sun out.png x,y,z,yaw,pitch [w h samples exposure]"""
import sys, os; sys.path.insert(0, os.path.dirname(__file__)); import rig, bpy
from mathutils import Matrix
f, which, out, cam = sys.argv[-8:-4] if len(sys.argv) > 8 else sys.argv[1:5]; w, h, n, ex = (sys.argv[5:9] + ['900', '650', '48', '1.5'][len(sys.argv) - 5:])[:4]
rig.assemble(f, which); sc = bpy.context.scene; x, y, z, yaw, pitch = map(float, cam.split(','))
c = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(c); sc.camera = c; c.data.sensor_fit = 'VERTICAL'; c.data.angle = .96
c.matrix_world = Matrix.Translation(rig.B(x, y, z)) @ Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Rotation(1.5708 + pitch, 4, 'X')
sc.render.resolution_x, sc.render.resolution_y = int(w), int(h); sc.cycles.samples = int(n); sc.cycles.use_denoising = True; sc.view_settings.exposure = float(ex); sc.render.filepath = os.path.abspath(out); bpy.ops.render.render(write_still=True)
