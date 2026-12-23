"""Step 4: squeeze model and light into what the site loads. python pack.py hall.blend BAKEDIR OUTDIR
   <part>.bin.gz        geometry, light per vertex       <part>-lamp|sky|sun.webp   the light pictures (square-root encoded)
   probe-<where>-*.webp what a polished surface sees around it
The lights are denoised with Intel Open Image Denoise (pip install oidn tbb; LD_LIBRARY_PATH must reach libtbb)."""
import bpy, json, sys, os, gzip, struct, glob, numpy as np
from PIL import Image
from scipy import ndimage
BL, BK, OUT = sys.argv[-3:]; RIGS = ('sky', 'lamp', 'sun'); PARTS = [p for p in ('entry', 'bay', 'room') if all(os.path.exists(f'{BK}/{p}.{w}.vx.npy') for w in RIGS)]
os.makedirs(OUT, exist_ok=True)
def denoise(a, kind='RTLightmap'):
    import oidn, ctypes
    a = np.ascontiguousarray(a.astype(np.float32)); r = np.zeros_like(a); d = oidn.NewDevice(); oidn.CommitDevice(d); f = oidn.NewFilter(d, kind)
    oidn.SetSharedFilterImage(f, 'color', a, oidn.FORMAT_FLOAT3, a.shape[1], a.shape[0]); oidn.SetSharedFilterImage(f, 'output', r, oidn.FORMAT_FLOAT3, a.shape[1], a.shape[0])
    if kind == 'RT': import glob as gl; q = ctypes.CDLL(gl.glob(os.path.dirname(oidn.__file__) + '/lib.linux.x64/libOpenImageDenoise.so*')[0]).oidnSetFilter1b; q.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_bool]; q.restype = None; q(f, b'hdr', True)
    oidn.CommitFilter(f); oidn.ExecuteFilter(f); e = oidn.GetDeviceError(d); oidn.ReleaseFilter(f); oidn.ReleaseDevice(d)
    if not r.any(): raise SystemExit(f'denoise failed: {e}')
    return r
def fill(a, hit):
    """Fill the gaps between the islands with the soft average of what surrounds them, coarse to fine."""
    v, w = [a * hit[..., None]], [hit.astype(np.float32)]
    while v[-1].shape[0] > 1:
        q = lambda x: x[0::2, 0::2] + x[1::2, 0::2] + x[0::2, 1::2] + x[1::2, 1::2]; sw = q(w[-1]); sv = q(v[-1] * (w[-1][..., None] if len(v) > 1 else 1)); v.append(sv / np.maximum(sw, 1e-9)[..., None]); w.append(np.minimum(sw, 1))
    up = v[-1]
    for k in range(len(v) - 2, -1, -1):
        up = ndimage.uniform_filter(np.repeat(np.repeat(up, 2, 0), 2, 1), (3, 3, 1) if up.shape[0] > 2 else (1, 1, 1)); m = w[k][..., None]; up = v[k] * m + up * (1 - m)
    return up.astype(np.float32)
LM = {}
for p in PARTS:
    for w in RIGS:
        a = np.load(f'{BK}/{p}.{w}.lm.npy').astype(np.float32); hit = a[..., 3] > 0
        core = ndimage.binary_erosion(hit); hit &= ~(hit & ~core & ndimage.binary_dilation(core, iterations=2))      # the outermost pixel of a piece often samples inside its neighbour: take the light from one further in
        d = np.maximum(denoise(fill(a[..., :3], hit)), 0); LM[p, w] = fill(d, hit)
VX = {(p, w): np.maximum(np.load(f'{BK}/{p}.{w}.vx.npy').astype(np.float32)[:, :3], 0) for p in PARTS for w in RIGS}
top = {w: float(max(np.percentile(LM[p, w], 99.7) for p in PARTS)) for w in RIGS}; print('brightest', top)
enc = lambda a, w: np.sqrt(np.clip(a / top[w], 0, 1))
size = lambda f: os.path.getsize(f) // 1024
for (p, w), a in LM.items():
    f = f'{OUT}/{p}-{w}.webp'; Image.fromarray((enc(a, w)[::-1] * 255 + .5).astype(np.uint8)).save(f, quality=90, method=6); print(f, size(f), 'KB')
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(BL)); meta = json.loads(bpy.context.scene['meta'])
for p in PARTS:
    head, blob = {**meta[p], 'top': top, 'meshes': []}, b''
    def put(a):
        global blob
        at = len(blob); blob += a.tobytes(); blob += b'\0' * (-len(blob) % 4); return at
    blob = b''
    for kind in ('lm', 'vx', 'un'):
        me = bpy.data.objects[f'{p}.{kind}'].data; me.calc_loop_triangles(); nl = len(me.loops); T = len(me.loop_triangles)
        co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)[:, [0, 2, 1]] * [1, 1, -1]
        lv = np.empty(nl, np.int32); me.loops.foreach_get('vertex_index', lv); nr = np.empty(nl * 3, np.float32); me.corner_normals.foreach_get('vector', nr); nr = nr.reshape(-1, 3)[:, [0, 2, 1]] * [1, 1, -1]
        uv = np.empty(nl * 2, np.float32); me.uv_layers['UVMap'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
        l2 = np.zeros((nl, 2), np.float32)
        if kind == 'lm': l2 = np.empty(nl * 2, np.float32); me.uv_layers['Light'].data.foreach_get('uv', l2); l2 = l2.reshape(-1, 2)
        if kind == 'vx':                                              # corners buried in the masonry are black and would smear across the face: give them their neighbours' light
            ps = np.empty(len(me.loops), np.int32); fs = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('loop_start', fs); ft = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('loop_total', ft); ps = np.repeat(np.arange(len(fs)), ft)
            for it in range(4):
                lum = sum(VX[p, w].sum(1) / top[w] for w in RIGS); mx = np.maximum.reduceat(lum, fs)[ps]; bur = lum < .16 * mx; ok = ~bur; cnt = np.maximum(np.bincount(ps, ok), 1)
                vc = np.bincount(lv, bur); vb = vc >= .5 * np.bincount(lv)                                     # nearly every face round this vertex agrees
                bur &= vb[lv]
                if not bur.any(): break
                for w in RIGS:
                    a = VX[p, w]; mean = np.stack([np.bincount(ps, a[:, k] * ok) for k in range(3)], 1) / cnt[:, None]; b2 = a.copy(); b2[bur] = mean[ps][bur] * .8; VX[p, w] = b2
        tl = np.empty(T * 3, np.int32); me.loop_triangles.foreach_get('loops', tl); tl = tl.reshape(-1, 3); tm = np.empty(T, np.int32); me.loop_triangles.foreach_get('material_index', tm)
        for mi, mat in enumerate(me.materials):
            t = tl[tm == mi].reshape(-1)
            if not len(t): continue
            key = np.hstack([lv[t, None], np.round(nr[t] * 40), np.round(uv[t] * 4096), np.round(l2[t] * 16384)]).astype(np.int64); _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1); v = t[first]; n = len(v)
            P = co[lv[v]]; lo, hi = P.min(0), P.max(0); ext = np.maximum(hi - lo, 1e-6); U = uv[v]; ulo, uhi = U.min(0), U.max(0); ue = np.maximum(uhi - ulo, 1e-6)
            # nearest-first order helps the graphics chip reuse vertices
            m = {'kind': kind, 'mat': mat.name, 'n': n, 'ni': len(inv), 'lo': lo.tolist(), 'ext': ext.tolist(), 'ulo': ulo.tolist(), 'uext': ue.tolist()}
            m['pos'] = put(np.hstack([np.round((P - lo) / ext * 65535), np.zeros((n, 1))]).astype(np.uint16)); N = nr[v]; N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6)
            m['nor'] = put(np.hstack([np.round(N * 127), np.zeros((n, 1))]).astype(np.int8)); m['uv'] = put(np.round((U - ulo) / ue * 65535).astype(np.uint16))
            if kind == 'lm': m['uv2'] = put(np.round(np.clip(l2[v], 0, 1) * 65535).astype(np.uint16))
            if kind == 'vx':
                cnt = np.bincount(inv, minlength=n)[:, None]
                for w in RIGS:
                    a = VX[p, w][t]; s = np.stack([np.bincount(inv, weights=a[:, k], minlength=n) for k in range(3)], 1) / cnt; m[w] = put(np.hstack([np.round(enc(s, w) * 255), np.zeros((n, 1))]).astype(np.uint8))
            m['idx'] = put(inv.astype(np.uint32 if n > 65535 else np.uint16)); head['meshes'].append(m)
    j = json.dumps(head).encode(); j += b' ' * (-len(j) % 4); f = f'{OUT}/{p}.bin.gz'
    with open(f, 'wb') as fh: fh.write(gzip.compress(struct.pack('<4sI', b'HALL', len(j)) + j + blob, 9, mtime=0))
    print(f, size(f), 'KB', sum(m['ni'] for m in head['meshes']) // 3, 'triangles', len(head['meshes']), 'meshes')
for f in glob.glob(f'{BK}/probe-*.npy'):
    w = f.split('-')[-1][:-4]; a = denoise(np.load(f).astype(np.float32)[..., :3], 'RT'); g = f'{OUT}/{os.path.basename(f)[:-4]}.webp'; Image.fromarray((np.sqrt(np.clip(np.maximum(a, 0) / 8, 0, 1))[::-1] * 255 + .5).astype(np.uint8)).save(g, quality=92, method=6); print(g, size(g), 'KB')
