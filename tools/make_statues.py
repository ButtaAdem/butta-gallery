"""
Converts museum STL scans into compact meshes for the gallery, with baked occlusion.
Source: Statens Museum for Kunst (SMK), Copenhagen, open 3D scans, Public Domain Mark 1.0.

Usage: python3 tools/make_statues.py <in.stl> <out.json> [target_triangles]

Writes JSON {format:'STU3', b64:...}. The binary (little endian) is:
  'STU3', nverts u32, ntris u32, min xyz f32, max xyz f32,
  positions u16 xyz (quantised into the box), occlusion u8 per vertex, thinness u8 per vertex,
  pad to 4 bytes, indices (u16 if nverts < 65536 else u32).
Y is up, the base sits at y = min, the figure is centred on x/z.

Occlusion: how far each point sits *inside* a smoothed copy of the surface,
measured at a fine scale (folds, curls, eye sockets) and a broad one (between
limbs, under drapery). Recessed points go darker, as they do under gallery light.
"""
import sys, struct, json, base64, numpy as np, fast_simplification


def read_stl(path):
    data = open(path, 'rb').read()
    n = struct.unpack_from('<I', data, 80)[0]
    rec = np.frombuffer(data, dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), count=n, offset=84)
    tri = rec['v'].reshape(-1, 3).astype(np.float64)
    q = np.round(tri / (np.ptp(tri, axis=0).max() * 1e-6))
    uniq, inv = np.unique(q, axis=0, return_inverse=True)
    pts = np.zeros((len(uniq), 3)); pts[inv.ravel()] = tri
    return pts, inv.reshape(-1, 3)


def vertex_normals(p, f):
    fn = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    vn = np.zeros_like(p)
    for k in range(3): np.add.at(vn, f[:, k], fn)
    return vn / (np.linalg.norm(vn, axis=1, keepdims=True) + 1e-12)


def smooth(p, f, iters):
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    e = np.concatenate([e, e[:, ::-1]])
    deg = np.bincount(e[:, 0], minlength=len(p)).astype(float)[:, None]
    q = p.copy()
    for _ in range(iters):
        acc = np.zeros_like(q); np.add.at(acc, e[:, 0], q[e[:, 1]])
        q = 0.5 * q + 0.5 * acc / np.maximum(deg, 1)
    return q


def repair(p, f, rounds=4):
    """Decimation leaves a few folded-over slivers that sparkle under light. Relax the
    vertices around them back into the surface; drop any face that still faces the wrong way."""
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); e = np.concatenate([e, e[:, ::-1]])
    deg = np.bincount(e[:, 0], minlength=len(p)).astype(float)[:, None]
    def bent():
        vn = vertex_normals(p, f)
        fn = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
        fn /= np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12
        return np.einsum('ij,ij->i', fn, vn[f].mean(1)) < 0.3
    for _ in range(rounds):
        bad = bent()
        if not bad.any(): break
        vs = np.unique(f[bad])
        ring = np.unique(e[np.isin(e[:, 0], vs), 1]); vs = np.union1d(vs, ring)
        for _ in range(3):
            acc = np.zeros_like(p); np.add.at(acc, e[:, 0], p[e[:, 1]])
            avg = acc / np.maximum(deg, 1)
            p[vs] = 0.4 * p[vs] + 0.6 * avg[vs]
    bad = bent()
    return p, f[~bad], int(bad.sum())


def thinness(p, f, height):
    """Where the stone is thin: features that stand proud of a smoothed copy of the
    surface (fingers, ears, nose, drapery lips). Light passes through these."""
    n = vertex_normals(p, f)
    t = np.zeros(len(p))
    for iters, weight, scale in ((5, 0.5, 0.004), (30, 0.6, 0.02)):
        d = np.einsum('ij,ij->i', p - smooth(p, f, iters), n) / (height * scale)
        t += weight * np.clip(d, 0, 1.2)
    return np.clip(t, 0, 1)


def occlusion(p, f, height):
    n = vertex_normals(p, f)
    ao = np.ones(len(p))
    for iters, weight, scale in ((6, 0.55, 0.006), (40, 0.45, 0.025)):
        d = np.einsum('ij,ij->i', p - smooth(p, f, iters), n) / (height * scale)   # <0: recessed
        ao -= weight * np.clip(-d, 0, 1.4)
    ao *= 0.82 + 0.18 * np.clip(p[:, 1] / (0.2 * height), 0, 1)                     # darker near the base
    return np.clip(ao, 0.25, 1.0)


def main(src, dst, target=90000):
    pts, faces = read_stl(src)
    faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
    red = max(0.0, 1 - target / len(faces))
    p2, f2 = fast_simplification.simplify(pts.astype(np.float32), faces.astype(np.int32), target_reduction=red)
    p2 = p2.astype(np.float64)
    ext = np.ptp(p2, axis=0); up = int(np.argmax(ext))
    p2 = p2[:, {0: [1, 0, 2], 1: [0, 1, 2], 2: [0, 2, 1]}[up]]
    if up == 2: f2 = f2[:, [0, 2, 1]]
    p2[:, 0] -= (p2[:, 0].min() + p2[:, 0].max()) / 2; p2[:, 2] -= (p2[:, 2].min() + p2[:, 2].max()) / 2
    p2[:, 1] -= p2[:, 1].min()
    p2, f2, dropped = repair(p2, f2)
    ao = occlusion(p2, f2, np.ptp(p2[:, 1]))
    th = thinness(p2, f2, np.ptp(p2[:, 1]))
    lo, hi = p2.min(0), p2.max(0)
    qp = np.round((p2 - lo) / (hi - lo) * 65535).astype('<u2')
    head = b'STU3' + struct.pack('<II', len(p2), len(f2)) + np.array([*lo, *hi], '<f4').tobytes()
    body = qp.tobytes() + (ao * 255).astype(np.uint8).tobytes() + (th * 255).astype(np.uint8).tobytes()
    body += b'\0' * ((-(len(head) + len(body))) % 4)
    idx = f2.astype('<u2' if len(p2) < 65536 else '<u4').tobytes()
    blob = head + body + idx
    json.dump({'format': 'STU3', 'source': 'Statens Museum for Kunst (SMK), Public Domain Mark 1.0', 'b64': base64.b64encode(blob).decode()}, open(dst, 'w'))
    print(f'{dst}: {len(faces)} -> {len(f2)} tris ({dropped} dropped), {len(p2)} verts, ao {ao.min():.2f}-{ao.mean():.2f}, thin mean {th.mean():.2f} p95 {np.percentile(th,95):.2f}, {len(blob) / 1e6:.2f} MB')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 90000)
