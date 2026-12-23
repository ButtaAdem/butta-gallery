/*
 * The gallery, built in WebGL (three.js r128).
 *
 * Builds a marble hall with a coffered barrel vault, damask-hung bays and
 * gilt-framed paintings, ending in a grand room with a chandelier, a large
 * final painting and a velvet bench. gallery.js owns all movement; this file
 * only draws what it's told and answers "what's under the pointer?".
 *
 * Units: metres here. gallery.js works in px (110 px = 1 m) and converts.
 */
window.GalleryScene = (() => {
'use strict';
const PX = 110;

/* ── Architecture (metres) ── */
const A = {
  hallW: 6.0, eye: 1.65,
  wallH: 5.4,             // top of wall / underside of cornice
  artCY: 2.95,            // centre height of hall paintings (and their damask panels)
  corniceH: 0.55, corniceD: 0.3,
  vaultR: 2.7,            // barrel vault springs from the cornice
  dadoH: 1.05,
  pilW: 0.62, pilD: 0.2,
  room: { w: 11.4, len: 14.5, wallH: 7.2, vaultR: 5.4 },
  benchFromEnd: 6.6,      // bench distance from the end wall
  finaleArt: { w: 5.4, h: 3.5, cy: 3.3 },
};

const Q = (() => {
  const q = new URLSearchParams(location.search).get('q');
  const coarse = matchMedia('(pointer: coarse)').matches;
  const low = q ? q === 'low' : coarse || Math.min(screen.width, screen.height) < 700;
  return { low, reflections: !low, shadows: !low, bloom: true, maxScale: low ? 1.0 : 1.5, startScale: low ? 0.85 : 1.25 };
})();

let renderer, scene, camera, composer, bloom, grade, reflector, clock;
const pickables = [];           // groups that stay out of static merging
const proxies = [];             // invisible flat hit targets for clicks/hover (cheap to raycast)
function addProxy(parent, w, h, z, st) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ visible: false }));
  m.position.z = z; m.userData.st = st; parent.add(m); proxies.push(m); pickables.push({ obj: parent, st }); return m;
}
const loadMgr = new THREE.LoadingManager();
const texLoader = new THREE.TextureLoader(loadMgr);
const texCache = {};
let maxAniso = 4;

// One image per file, shared by many textures with their own repeat settings.
const texBase = {}, texCopies = {};
function tex(name, rx = 1, ry = 1, srgb = true) {
  const key = name + rx + 'x' + ry + srgb;
  if (texCache[key]) return texCache[key];
  if (!texBase[name]) {
    texCopies[name] = [];
    texBase[name] = texLoader.load('tex/' + name, b => {
      for (const t of texCopies[name]) { t.image = b.image; t.needsUpdate = true; }
    });
  }
  const base = texBase[name];
  const t = new THREE.Texture(base.image);
  if (base.image) t.needsUpdate = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.encoding = srgb ? THREE.sRGBEncoding : THREE.LinearEncoding;
  t.anisotropy = maxAniso;
  texCopies[name].push(t);
  return (texCache[key] = t);
}

/* ── Materials ── */
const M = {};
function makeMaterials() {
  const std = (o) => new THREE.MeshStandardMaterial(o);
  M.gold = std({ color: 0xc89d52, metalness: 1, roughness: 0.36, bumpMap: tex('gilt_bump.jpg', 3, 3, false), bumpScale: 0.006, envMapIntensity: 2.2 });
  M.statue = statueMaterial();
  M.etched = new THREE.MeshStandardMaterial({ map: etchedGlass(), emissiveMap: etchedGlass(), emissive: 0xffffff, emissiveIntensity: 1.3, color: 0x8a7258, roughness: 0.42, metalness: 0, side: THREE.DoubleSide });
  M.patina = std({ color: 0x8a6428, metalness: 1, roughness: 0.5, envMapIntensity: 1.4 });
  M.bulb = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 2.5, 1.4) });
  M.paint = std({ color: 0xf2ede3, roughness: 0.55, envMapIntensity: 0.4 });
  M.paint.userData.noShadow = true;
  M.sky = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.6, 1.7), map: tex('glass_frost.jpg', 6, 10), side: THREE.BackSide, fog: false });
  M.goldInlay = std({ color: 0xc9a050, metalness: 1, roughness: 0.25, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  M.goldSmooth = std({ color: 0xcfa45a, metalness: 1, roughness: 0.27, envMapIntensity: 2.2 });
  M.flute = std({ color: 0xc4bdb2, roughness: 0.5, envMapIntensity: 0.3 });
  M.glow = new THREE.MeshBasicMaterial({ map: glowSpot(), color: new THREE.Color(0.3, 0.17, 0.075), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
  M.brass = std({ color: 0xb08a4a, metalness: 1, roughness: 0.35, envMapIntensity: 2 });
  M.bronzeDark = std({ color: 0x2a2219, metalness: 0.8, roughness: 0.5 });
  M.carrara = std({ map: tex('carrara.jpg', 1, 1), roughness: 0.28, envMapIntensity: 0.5 });
  M.carraraTall = std({ map: tex('carrara.jpg', 0.5, 2.5), roughness: 0.28, envMapIntensity: 0.5 });
  M.portoro = std({ map: tex('portoro.jpg', 2, 1), roughness: 0.18, envMapIntensity: 0.9 });
  M.portoroBlock = std({ map: tex('portoro.jpg', 0.6, 0.6), roughness: 0.18, envMapIntensity: 0.9 });
  M.plaster = std({ color: 0xe9dcc4, roughness: 0.85, envMapIntensity: 0.5 });
  M.plaster.userData.noShadow = true;
  M.velvet = new THREE.MeshPhysicalMaterial({ color: 0x33060c, roughness: 0.95, sheen: new THREE.Color(0x6a2030), bumpMap: tex('velvet.jpg', 3, 3, false), bumpScale: 0.004, envMapIntensity: 0.25 });
  M.giltCarved = std({ color: 0xcaa257, metalness: 1, roughness: 0.34, map: tex('ornament_ao.jpg', 1, 1), bumpMap: tex('ornament.jpg', 1, 1, false), bumpScale: 0.0035, envMapIntensity: 2.3 });
  M.glass = std({ color: 0xffffff, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.16, envMapIntensity: 3, depthWrite: false });
  M.rope = new THREE.MeshPhysicalMaterial({ color: 0x5a0c14, roughness: 0.85, sheen: new THREE.Color(0xa03040), envMapIntensity: 0.3 });
  M.wax = std({ color: 0xf3ead6, roughness: 0.55, emissive: 0x4a2c10, emissiveIntensity: 0.5 });
  M.walnut = std({ map: tex('walnut.jpg', 1, 2), roughness: 0.45, envMapIntensity: 0.5 });
  M.liner = std({ color: 0x1b1310, roughness: 0.9 });
  M.flame = new THREE.MeshBasicMaterial({ color: new THREE.Color(6.0, 3.6, 1.5) });
  M.candleOld = std({ color: 0xf2ead8, roughness: 0.6, emissive: 0x3a2a10, emissiveIntensity: 0.6 });
  M.lens = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.0, 3.3, 2.4) });
  M.lensSoft = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.15, 0.85) });
  // soft contact shading where surfaces meet (corners, under ledges, behind frames): black, faded by a gradient
  const shade = (img, op) => new THREE.MeshBasicMaterial({ map: img, color: 0x120a04, transparent: true, opacity: op, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  M.aoEdge = shade(aoTexture('edge'), 0.62); M.aoBox = shade(aoTexture('box'), 0.8);
  M.giltLeaf = std({ color: 0xc79a4e, metalness: 1, roughness: 0.4, envMapIntensity: 1.9, side: THREE.DoubleSide });
  M.niche = std({ map: tex('wall_marble.jpg', 1, 1), color: 0xf4e8d4, roughness: 0.42, envMapIntensity: 0.35, vertexColors: true, side: THREE.DoubleSide });
  M.engraved = std({ color: 0xffffff, metalness: 0.85, roughness: 0.34, envMapIntensity: 1.7 });
  M.crystal = std({ color: 0xffffff, metalness: 0.2, roughness: 0.02, envMapIntensity: 4, emissive: 0x1a1006, transparent: true, opacity: 0.85 });
  M.shadow = new THREE.MeshBasicMaterial({ map: tex('shadow.png', 1, 1, false), transparent: true, depthWrite: false, color: 0x000000, opacity: 0.55 });
  M.medallion = std({ map: tex('medallion.png', 1, 1), transparent: true, roughness: 0.12, envMapIntensity: 0.8, depthWrite: false });
  for (const k in M) M[k].name = k;
}

/* ── Helpers ── */
const named = (name, mat) => { mat.name = name; return mat; };
const add = (parent, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

// What the fabric/paper panels are made of. 'hall' is the paper under each painting, cut from a
// photograph of real vintage wallpaper (tools/make_wallpaper.py); 'room' is the crimson damask in
// the grand room. Swap the file and the size of one repeat (metres) to change either.
const WALL = { hall: { file: 'wallpaper.jpg', rw: 1.8, rh: 1.35 }, room: { file: 'damask.jpg', rw: 0.62, rh: 0.93 } };
function panelMat(kind, w, h, env = 0.2) {
  const k = WALL[kind], t = tex(k.file, w / k.rw, h / k.rh);
  const m = named('paper', new THREE.MeshStandardMaterial({ map: t, roughness: kind === 'hall' ? 0.86 : 0.62, envMapIntensity: env }));
  if (kind === 'hall') { m.bumpMap = tex(k.file, w / k.rw, h / k.rh, false); m.bumpScale = 0.0016; }   // printed ink raised a hair, like flock paper
  return m;
}
function wallMat(len, h) { return named('wall', new THREE.MeshStandardMaterial({ map: tex('wall_marble.jpg', len / 2.0, h / 2.0), roughness: 0.38, envMapIntensity: 0.6 })); }

// A rectangular ring (picture-frame moulding) as an extruded, bevelled shape.
function ringGeo(ow, oh, iw, ih, depth, bevel) {
  const s = new THREE.Shape();
  s.moveTo(-ow / 2, -oh / 2); s.lineTo(ow / 2, -oh / 2); s.lineTo(ow / 2, oh / 2); s.lineTo(-ow / 2, oh / 2); s.lineTo(-ow / 2, -oh / 2);
  const h = new THREE.Path();
  h.moveTo(-iw / 2, -ih / 2); h.lineTo(-iw / 2, ih / 2); h.lineTo(iw / 2, ih / 2); h.lineTo(iw / 2, -ih / 2); h.lineTo(-iw / 2, -ih / 2);
  s.holes.push(h);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.9, bevelSegments: 4, curveSegments: 1 });
}

/* A carved moulding swept round a w x h opening with mitred corners — how real
   picture frames are made. `prof` is a list of [d, z, v]: distance out from the
   sight edge, height off the wall, and which band of the ornament texture
   (bead / egg-and-dart / acanthus / plain) that part of the profile carries. */
function mouldingGeo(w, h, prof, tile) {
  const pos = [], nor = [], uv = [];
  // smooth profile normals (2D) from neighbours
  const pn = prof.map((p, i) => {
    const a = prof[Math.max(0, i - 1)], b = prof[Math.min(prof.length - 1, i + 1)];
    let dd = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dd, dz) || 1;
    return [-dz / l, dd / l];                 // [outward, up]
  });
  const sides = [ // start corner sign, end corner sign, outward direction
    { a: [-1, -1], b: [1, -1], o: [0, -1] }, { a: [1, -1], b: [1, 1], o: [1, 0] },
    { a: [1, 1], b: [-1, 1], o: [0, 1] }, { a: [-1, 1], b: [-1, -1], o: [-1, 0] }];
  const P = (c, d, z) => [c[0] * (w / 2 + d), c[1] * (h / 2 + d), z];
  for (const sd of sides) {
    const along = [sd.b[0] - sd.a[0], sd.b[1] - sd.a[1]].map(v => Math.sign(v));
    for (let i = 0; i < prof.length - 1; i++) {
      const [d0, z0, v0] = prof[i], [d1, z1, v1] = prof[i + 1];
      const q = [P(sd.a, d0, z0), P(sd.b, d0, z0), P(sd.b, d1, z1), P(sd.a, d1, z1)];
      const n0 = [sd.o[0] * pn[i][0], sd.o[1] * pn[i][0], pn[i][1]], n1 = [sd.o[0] * pn[i + 1][0], sd.o[1] * pn[i + 1][0], pn[i + 1][1]];
      const ns = [n0, n0, n1, n1];
      const us = q.map(p => (p[0] * along[0] + p[1] * along[1]) / tile);
      const vs = [1 - v0, 1 - v0, 1 - v1, 1 - v1];
      // pick the winding that faces the way the normals point
      const e1 = q[1].map((x, k) => x - q[0][k]), e2 = q[2].map((x, k) => x - q[0][k]);
      const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const avg = [0, 1, 2].map(k => n0[k] + n1[k]);
      const order = fn[0] * avg[0] + fn[1] * avg[1] + fn[2] * avg[2] >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (const k of order) { pos.push(...q[k]); nor.push(...ns[k]); uv.push(us[k], vs[k]); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
// Frame profile in units of the frame width F: sight-edge rebate, bead-and-reel,
// egg-and-dart ovolo, a plain cove, a big acanthus torus, an outer bead and edge.
const FRAME_PROFILE = [
  [0.0, 0.0, 0.86], [0.0, 0.1, 0.86], [0.015, 0.15, 0.0], [0.045, 0.2, 0.05], [0.08, 0.2, 0.13], [0.11, 0.15, 0.18],
  [0.13, 0.17, 0.19], [0.17, 0.25, 0.25], [0.22, 0.3, 0.32], [0.27, 0.29, 0.39], [0.3, 0.24, 0.45],
  [0.33, 0.2, 0.84], [0.37, 0.19, 0.87], [0.41, 0.22, 0.9],
  [0.44, 0.28, 0.46], [0.5, 0.39, 0.52], [0.58, 0.47, 0.6], [0.67, 0.5, 0.67], [0.76, 0.46, 0.74], [0.83, 0.37, 0.8], [0.86, 0.32, 0.82],
  [0.89, 0.33, 0.86], [0.92, 0.37, 0.9], [0.96, 0.37, 0.93], [0.99, 0.32, 0.97], [1.0, 0.2, 0.99], [1.0, 0.0, 1.0]];

// An ornate gilt frame around a w x h canvas. Built facing +z, back at z=0.
function buildFrame(w, h, F) {
  const g = new THREE.Group();
  const prof = FRAME_PROFILE.map(([d, z, v]) => [d * F, z * F, v]);
  add(g, mouldingGeo(w, h, prof, 0.26), M.giltCarved);
  // dark linen liner just inside the sight edge
  add(g, ringGeo(w + 0.02, h + 0.02, w - 0.002, h - 0.002, 0.012, 0), M.liner, 0, 0, 0.004);
  return g;
}

function canvasMesh(texture, w, h) {
  // Oil on canvas under an old varnish: matte paint, a faint glossy coat on top.
  const m = new THREE.MeshPhysicalMaterial({ map: texture, roughness: 0.78, bumpMap: tex('canvas_bump.jpg', w * 4, h * 4, false), bumpScale: 0.0014,
    clearcoat: 0.22, clearcoatRoughness: 0.42, envMapIntensity: 0.25 });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
}

// Classical urn: turned body with gadrooned (fluted) lower half, rolled rim,
// scroll handles, domed lid with a finial, on a square foot.
function buildUrn() {
  const pts = [[0, 0.06], [0.13, 0.06], [0.135, 0.08], [0.1, 0.1], [0.075, 0.14], [0.08, 0.16], [0.12, 0.18], [0.19, 0.25], [0.235, 0.33],
    [0.255, 0.4], [0.257, 0.45], [0.245, 0.5], [0.258, 0.52], [0.245, 0.54], [0.21, 0.6], [0.15, 0.66], [0.115, 0.7], [0.11, 0.73],
    [0.13, 0.75], [0.175, 0.775], [0.185, 0.8], [0.17, 0.815], [0.12, 0.82], [0, 0.82]].map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, 120);
  // gadroons: 24 rounded lobes on the lower body, fading in and out
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), rr = Math.hypot(x, z);
    if (rr < 1e-4) continue;
    const band = Math.max(0, Math.min(1, (y - 0.17) / 0.06)) * Math.max(0, Math.min(1, (0.44 - y) / 0.06));
    const th = Math.atan2(z, x);
    const k = 1 - band * 0.05 * (1 - Math.pow(Math.abs(Math.cos(th * 12)), 0.6));
    p.setX(i, x * k); p.setZ(i, z * k);
  }
  geo.computeVertexNormals();
  const g = new THREE.Group();
  add(g, geo, M.carrara);
  add(g, box(0.27, 0.06, 0.27), M.carrara, 0, 0.03, 0);
  // lid + finial
  const lid = [[0, 0.82], [0.16, 0.82], [0.14, 0.86], [0.09, 0.9], [0.04, 0.92], [0.03, 0.95], [0.05, 0.98], [0.03, 1.02], [0, 1.03]].map(([r, y]) => new THREE.Vector2(r, y));
  add(g, new THREE.LatheGeometry(lid, 48), M.carrara);
  for (const s of [-1, 1]) {
    const c = new THREE.CubicBezierCurve3(new THREE.Vector3(s * 0.12, 0.7, 0), new THREE.Vector3(s * 0.32, 0.76, 0),
                                          new THREE.Vector3(s * 0.34, 0.5, 0), new THREE.Vector3(s * 0.24, 0.47, 0));
    add(g, new THREE.TubeGeometry(c, 24, 0.017, 10), M.carrara);
    add(g, new THREE.SphereGeometry(0.026, 12, 10), M.carrara, s * 0.24, 0.47, 0);
    add(g, new THREE.SphereGeometry(0.022, 12, 10), M.carrara, s * 0.125, 0.7, 0);
  }
  return g;
}

// Pedestal: moulded base and cornice, black-and-gold die with an inset gilt panel on each face.
function buildPlinth() {
  const g = new THREE.Group();
  const rb = (w, h, r) => new THREE.RoundedBoxGeometry(w, h, w, 3, r);
  add(g, box(0.78, 0.12, 0.78), M.portoroBlock, 0, 0.06, 0);
  add(g, rb(0.72, 0.08, 0.035), M.carrara, 0, 0.16, 0);
  add(g, box(0.66, 0.04, 0.66), M.carrara, 0, 0.215, 0);
  add(g, rb(0.62, 0.05, 0.022), M.goldSmooth, 0, 0.25, 0);
  add(g, box(0.56, 0.74, 0.56), M.portoroBlock, 0, 0.64, 0);
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2, pnl = new THREE.Group();
    add(pnl, ringGeo(0.4, 0.56, 0.37, 0.53, 0.008, 0.004), M.goldSmooth);
    pnl.position.set(Math.sin(a) * 0.281, 0.64, Math.cos(a) * 0.281); pnl.rotation.y = a; g.add(pnl);
  }
  add(g, rb(0.62, 0.05, 0.022), M.goldSmooth, 0, 1.035, 0);
  add(g, rb(0.68, 0.07, 0.03), M.carrara, 0, 1.09, 0);
  add(g, box(0.74, 0.07, 0.74), M.carrara, 0, 1.155, 0);
  return g;
}

function shadowDecal(parent, w, d, x, z, opacity = 0.55) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), M.shadow.clone());
  m.material.opacity = opacity;
  m.material.polygonOffset = true; m.material.polygonOffsetFactor = -4; m.material.polygonOffsetUnits = -4;
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.012, z); m.renderOrder = 3;
  parent.add(m); return m;
}

/* Wall lamp in the style of a Victorian cast-brass sconce: an ornate cartouche backplate with a
   stepped relief and a domed boss, a swan-neck arm into a brass cup, and a scalloped tulip shade of
   frosted glass, etched with a pattern, glowing warm from the bulb inside. The glass hides the bulb,
   so there is no hot point to flare or fringe. Built facing +z with its back on the wall. */
let etchedTex = null;
function etchedGlass() {
  if (etchedTex) return etchedTex;
  const W = 512, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  // along the shade (canvas bottom = neck): dim at the neck, brightest where the bulb sits, soft at the rim
  const gr = g.createLinearGradient(0, H, 0, 0);
  gr.addColorStop(0, '#8a5f3c'); gr.addColorStop(0.2, '#e0a878'); gr.addColorStop(0.42, '#ffe2b4');
  gr.addColorStop(0.68, '#ffd6a0'); gr.addColorStop(1, '#f0bf86');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  // frosting: fine grain
  for (let i = 0; i < 5200; i++) { g.fillStyle = `rgba(${200 + Math.random() * 55 | 0},${170 + Math.random() * 50 | 0},${130 + Math.random() * 50 | 0},${Math.random() * 0.16})`; g.fillRect(Math.random() * W, Math.random() * H, 1.6, 1.6); }
  // etched pattern, ten panels round: a fan of leaves, a stem and a scalloped band near the rim
  const N = 10, pw = W / N;
  g.lineCap = 'round';
  for (let i = 0; i < N; i++) {
    const cx = (i + 0.5) * pw;
    g.strokeStyle = 'rgba(120,78,44,0.36)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx, H * 0.86); g.lineTo(cx, H * 0.36); g.stroke();
    for (let k = -3; k <= 3; k++) {
      const a = k * 0.27, len = H * (0.28 - Math.abs(k) * 0.02);
      const ex = cx + Math.sin(a) * len, ey = H * 0.5 - Math.cos(a) * len * 0.9;
      g.beginPath(); g.moveTo(cx, H * 0.5); g.quadraticCurveTo(cx + Math.sin(a) * len * 0.35 + 6 * k, H * 0.5 - len * 0.55, ex, ey); g.stroke();
      g.beginPath(); g.ellipse(ex, ey + 2, 3.2, 8, a, 0, Math.PI * 2); g.stroke();
    }
    g.beginPath(); g.arc(cx, H * 0.16, pw * 0.36, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();      // scallops
    g.strokeStyle = 'rgba(255,252,240,0.5)'; g.lineWidth = 1;
    g.beginPath(); g.arc(cx, H * 0.16 + 2, pw * 0.36, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
  }
  etchedTex = new THREE.CanvasTexture(c);
  etchedTex.encoding = THREE.sRGBEncoding; etchedTex.wrapS = THREE.RepeatWrapping; etchedTex.anisotropy = maxAniso;
  return etchedTex;
}
function sconceGeos() {
  if (sconceGeos.cache) return sconceGeos.cache;
  const sm = (v, a, b) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  // backplate outline: one side through scroll lobes and a waist, mirrored
  const right = [[0.0, 0.245], [0.028, 0.232], [0.05, 0.205], [0.072, 0.17], [0.088, 0.148], [0.074, 0.126], [0.052, 0.108], [0.058, 0.088],
    [0.088, 0.062], [0.101, 0.02], [0.097, -0.03], [0.078, -0.07], [0.093, -0.1], [0.103, -0.138], [0.088, -0.168], [0.058, -0.182],
    [0.042, -0.212], [0.022, -0.242], [0.0, -0.262]].map(([x, y]) => new THREE.Vector2(x, y));
  const spl = new THREE.SplineCurve(right).getPoints(90);
  const outline = spl.concat(spl.slice(1, -1).reverse().map(p => new THREE.Vector2(-p.x, p.y)));
  const plate = (k) => new THREE.Shape(outline.map(p => new THREE.Vector2(p.x * k * 1.14, p.y * k)));
  const g = {};
  g.plate = new THREE.ExtrudeGeometry(plate(1), { depth: 0.016, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 3, curveSegments: 1 });
  g.inlay = new THREE.ExtrudeGeometry(plate(0.88), { depth: 0.005, bevelEnabled: false, curveSegments: 1 });
  g.inner = new THREE.ExtrudeGeometry(plate(0.7), { depth: 0.006, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 2, curveSegments: 1 });
  g.boss = new THREE.SphereGeometry(1, 28, 18);
  g.ring = new THREE.TorusGeometry(0.075, 0.0065, 8, 44);
  g.arm = new THREE.TubeGeometry(new THREE.CubicBezierCurve3(new THREE.Vector3(0, -0.03, 0.04), new THREE.Vector3(0, -0.13, 0.085), new THREE.Vector3(0, -0.14, 0.18), new THREE.Vector3(0, -0.04, 0.215)), 28, 0.011, 10);
  g.knop = new THREE.SphereGeometry(0.02, 14, 10);
  g.cup = new THREE.LatheGeometry([[0, 0], [0.02, 0], [0.025, 0.008], [0.019, 0.02], [0.029, 0.032], [0.044, 0.04], [0.052, 0.048], [0.044, 0.053], [0, 0.053]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
  // the tulip shade with a scalloped lip: ten notches, matching the ten etched panels
  const sh = new THREE.LatheGeometry([[0.027, 0.0], [0.034, 0.014], [0.049, 0.038], [0.064, 0.07], [0.071, 0.105], [0.07, 0.138], [0.068, 0.165], [0.074, 0.19], [0.088, 0.212], [0.098, 0.228]].map(([r, y]) => new THREE.Vector2(r, y)), 50, 0, Math.PI * 2);
  const P = sh.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), r = Math.hypot(x, z), th = Math.atan2(z, x), t = sm(y, 0.175, 0.228);
    const sc = Math.cos(th * 10), k = 1 + 0.06 * t * sc;
    P.setXYZ(i, x * k, y - 0.014 * t * (0.5 - 0.5 * sc), z * k);
  }
  sh.computeVertexNormals();
  g.shade = sh;
  g.bulb = new THREE.SphereGeometry(0.022, 12, 10);
  g.drop = new THREE.ConeGeometry(0.014, 0.05, 10);
  return (sconceGeos.cache = g);
}
function buildSconce() {
  const G = sconceGeos(), grp = new THREE.Group();
  add(grp, G.plate, M.goldSmooth);
  add(grp, G.inlay, M.patina, 0, 0, 0.0245);                      // aged-brass recess round the relief: reads as cast detail
  add(grp, G.inner, M.goldSmooth, 0, 0, 0.0295);
  const boss = add(grp, G.boss, M.goldSmooth, 0, -0.01, 0.036); boss.scale.set(0.058, 0.082, 0.026);
  const ring = add(grp, G.ring, M.goldSmooth, 0, -0.01, 0.04); ring.scale.set(1, 1.3, 1);
  add(grp, G.drop, M.goldSmooth, 0, -0.272, 0.022).rotation.x = Math.PI;
  add(grp, G.arm, M.goldSmooth);
  add(grp, G.knop, M.goldSmooth, 0, -0.092, 0.127);
  add(grp, G.cup, M.goldSmooth, 0, -0.034, 0.215);
  const shade = add(grp, G.shade, M.etched, 0, 0.016, 0.215);
  add(grp, G.bulb, M.bulb, 0, 0.1, 0.215);
  return grp;
}
const flames = [];

// Warm light washing up the vault from hidden lamps on the cornice: an additive
// overlay just inside the vault, bright at the springing and fading to the crown.
const coveMats = [];
function coveGlow(parent, r, len, springY, zc, k) {
  const geo = new THREE.CylinderGeometry(r, r, len, 48, 1, true, Math.PI / 2, Math.PI);
  geo.rotateX(Math.PI / 2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const h = Math.max(0, pos.getY(i)) / r;                   // 0 at the springing, 1 at the crown
    const g = Math.pow(1 - h, 2.2) * k + 0.04;
    col[i * 3] = g * 1.0; col[i * 3 + 1] = g * 0.62; col[i * 3 + 2] = g * 0.3;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide }));
  coveMats.push(m.material);
  m.position.set(0, springY, zc); m.renderOrder = 4; parent.add(m);
}

/* Contact shading. 'edge': dark along the top edge, fading downward. 'box': a soft-edged dark rectangle. */
function aoTexture(kind) {
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), im = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let a;
    if (kind === 'edge') a = Math.pow(1 - y / (N - 1), 2.6);
    else { const f = t => { const d = Math.min(t, N - 1 - t) / (N * 0.2); const q = Math.min(1, d); return q * q * (3 - 2 * q); }; a = f(x) * f(y); }
    const i = (y * N + x) * 4; im.data[i] = im.data[i + 1] = im.data[i + 2] = 255; im.data[i + 3] = a * 255;
  }
  g.putImageData(im, 0, 0); return new THREE.CanvasTexture(c);
}
// A shading strip on a side wall: w along the hall, h tall; turn = 0 dark at the top, 1 bottom, 2 left, 3 right.
function wallShade(parent, side, x, y, z, w, h, turn = 0) {
  const g = new THREE.PlaneGeometry(w, h);          // w is the length of the dark edge, whichever way it is turned
  g.rotateZ([0, Math.PI, Math.PI / 2, -Math.PI / 2][turn]);
  const m = add(parent, g, M.aoEdge, x, y, z); m.rotation.y = -side * Math.PI / 2; m.renderOrder = 2; return m;
}

/* An acanthus leaf: broad and lobed, rising against the bell of a capital and curling out at the tip. */
let _leaf = null;
function acanthus() {
  if (_leaf) return _leaf;
  const nu = 8, nv = 11, pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const v = j / nv, u = i / nu * 2 - 1;
    const lobes = 0.80 + 0.20 * Math.abs(Math.sin(v * Math.PI * 4.0)), w = 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.18 + v * 0.80)), 0.65) * lobes;
    const curl = Math.max(0, (v - 0.62) / 0.38), rib = Math.exp(-u * u * 18) * 0.05, flute = 0.022 * Math.cos(u * 15) * (1 - v * 0.5);
    pos.push(u * w, v * (1 - 0.10 * curl) - 0.26 * curl * curl, 0.05 + 0.10 * v + 0.42 * curl * curl + rib + flute - 0.16 * u * u); uv.push(i / nu, v);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; idx.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return (_leaf = g);
}
// The scroll at a capital's corner.
let _volute = null;
function volute() {
  if (_volute) return _volute;
  const p = []; for (let i = 0; i <= 60; i++) { const t = i / 60, a = t * Math.PI * 4.2, r = 0.072 * Math.pow(1 - t, 0.8) + 0.008; p.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0.012 * t)); }
  return (_volute = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), 44, 0.011, 5));
}
/* Leaves and scrolls dressing a pilaster capital. Faces +z, centred, y = 0 at the bottom of the bell. */
function dressCapital(w, h, mat) {
  const g = new THREE.Group();
  for (const [n, y, s, z] of [[3, h * 0.12, h * 0.84, 0.0], [4, 0, h * 0.56, 0.022]]) for (let i = 0; i < n; i++) {
    const l = add(g, acanthus(), mat, ((i + 0.5) / n - 0.5) * w, y, z); l.scale.set(w / n * 1.12, s, s * 0.42);
  }
  for (const sx of [-1, 1]) { const v = add(g, volute(), mat, sx * (w / 2 - 0.005), h * 0.86, 0.075); v.scale.set(sx, 1, 1); add(g, new THREE.SphereGeometry(0.014, 10, 8), mat, sx * (w / 2 - 0.005), h * 0.86, 0.09); }
  return g;
}

/* Brass nameplate under a painting, letters cut into it. */
function namePlate(title, sub) {
  const W = 640, H = 176, mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return [c, c.getContext('2d')]; };
  const draw = (g, bg, ink) => {
    g.fillStyle = bg; g.fillRect(0, 0, W, H); g.strokeStyle = ink; g.lineWidth = 3; g.strokeRect(14, 14, W - 28, H - 28);
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
    let fs = 62; do { g.font = `600 ${fs}px "Cormorant Garamond", "Times New Roman", serif`; fs -= 2; } while (g.measureText(title).width > W - 90 && fs > 20);
    g.fillText(title, W / 2, sub ? 72 : 90);
    if (sub) { let f2 = 31; do { g.font = `italic 500 ${f2}px "Cormorant Garamond", "Times New Roman", serif`; f2 -= 1; } while (g.measureText(sub).width > W - 80 && f2 > 12); g.fillText(sub, W / 2, 125); }
    for (const x of [30, W - 30]) { g.beginPath(); g.arc(x, H / 2, 6, 0, 7); g.fill(); }
  };
  const [c1, g1] = mk(), [c2, g2] = mk(); draw(g1, '#c79c55', '#2c1c0a'); draw(g2, '#fff', '#000');
  const m = M.engraved.clone(); m.map = new THREE.CanvasTexture(c1); m.map.encoding = THREE.sRGBEncoding; m.map.anisotropy = maxAniso; m.bumpMap = new THREE.CanvasTexture(c2); m.bumpScale = 0.0012;
  const g = new THREE.Group(); add(g, new THREE.RoundedBoxGeometry(0.47, 0.136, 0.014, 2, 0.005), M.brass); add(g, new THREE.PlaneGeometry(0.45, 0.124), m, 0, 0, 0.0076); return g;
}

// Radial falloff used for light thrown on walls around candles.
function glowSpot() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.45)'); gr.addColorStop(0.6, 'rgba(255,255,255,.1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/* A barrel vault whose crown is glazed, like the top-lit galleries in the references:
   coffered haunches, a glass laylight with white glazing bars and ribs, framed by
   plaster edges, and a white spine down the middle carrying track spotlights.
   The glass colour follows the time of day (see Daylight below). */
const skies = [];
function buildSkyVault(parent, r, len, springY, zc, halfW, cofferSize, phi) {
  const arc = Math.PI / 2 - phi, n = Math.max(1, Math.round(arc * r / cofferSize));
  const vm = new THREE.MeshStandardMaterial({ name: 'coffer', userData: { noShadow: true }, map: tex('coffer.jpg', n, len / cofferSize), normalMap: tex('coffer_n.jpg', n, len / cofferSize, false),
    normalScale: new THREE.Vector2(-1.2, 1.2), roughness: 0.8, side: THREE.BackSide, envMapIntensity: 0.3 });
  for (const t0 of [Math.PI / 2, Math.PI + phi]) {
    const v = add(parent, new THREE.CylinderGeometry(r, r, len, Math.ceil(40 * arc / Math.PI) + 2, 1, true, t0, arc), vm, 0, springY, zc);
    v.rotation.x = Math.PI / 2;
  }
  // the glass
  const glass = add(parent, new THREE.CylinderGeometry(r + 0.07, r + 0.07, len, 32, 1, true, Math.PI - phi, 2 * phi), M.sky, 0, springY, zc);
  glass.rotation.x = Math.PI / 2;
  // place a bar of cross-section (w x h) running the length, at angle a from the crown, radius rr
  const along = (w, h, a, rr, mat) => {
    const m = add(parent, box(w, h, len), mat, rr * Math.sin(a), springY + rr * Math.cos(a), zc);
    m.rotation.z = -a; return m;
  };
  for (const sd of [-1, 1]) along(0.3, 0.2, sd * phi, r - 0.02, M.plaster);          // plaster frame at the glass edges
  const nb = 9;
  for (let k = 1; k < nb; k++) { const a = -phi + (2 * phi) * k / nb; if (Math.abs(a) > 0.12) along(0.035, 0.06, a, r + 0.03, M.paint); }
  // transverse glazing ribs
  const ribGeo = new THREE.TorusGeometry(r + 0.03, 0.028, 6, 24, 2 * phi);
  for (let z = zc + len / 2 - 0.5; z > zc - len / 2; z -= 1.0) { const t = add(parent, ribGeo, M.paint, 0, springY, z); t.rotation.z = Math.PI / 2 - phi; }
  // spine with track spotlights
  along(0.44, 0.3, 0, r - 0.12, M.plaster);
  add(parent, box(0.12, 0.04, len), M.bronzeDark, 0, springY + r - 0.29, zc);
  const can = new THREE.CylinderGeometry(0.045, 0.055, 0.17, 14), lens = new THREE.CircleGeometry(0.04, 14);
  for (let z = zc + len / 2 - 0.8; z > zc - len / 2 + 0.4; z -= 1.6) for (const sd of [-1, 1]) {
    const grp = new THREE.Group();
    add(grp, can, M.bronzeDark);
    add(grp, lens, M.lensSoft, 0, -0.086, 0).rotation.x = Math.PI / 2;
    grp.position.set(sd * 0.1, springY + r - 0.42, z); grp.rotation.z = sd * 0.75; parent.add(grp);
  }
  skies.push({ r, springY, z0: zc + len / 2, z1: zc - len / 2, halfW, phi });
}

/* Statues: real museum scans (Statens Museum for Kunst, Copenhagen; Public Domain Mark),
   reduced to 40k triangles and stored as compact binaries by tools/make_statues.py. */
const STATUES = [
  { file: 'minerva', h: 1.95, yaw: Math.PI },        // Minerva Giustiniani
  { file: 'hebe', h: 1.85, yaw: Math.PI },           // Hebe
  { file: 'apollo', h: 1.95, yaw: Math.PI },         // Apollo Belvedere
];
const statueCache = {}, statuesPlaced = [];
function loadStatueGeo(file) {
  if (!statueCache[file]) statueCache[file] = fetch('models/' + file + '.json').then(r => r.json()).then(j => {
    const bin = atob(j.b64), buf = new ArrayBuffer(bin.length), u8 = new Uint8Array(buf);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const dv = new DataView(buf);
    const magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]), v2 = magic === 'STU2' || magic === 'STU3', v3 = magic === 'STU3';
    const nv = dv.getUint32(4, true), nt = dv.getUint32(8, true);
    const lo = [0, 1, 2].map(k => dv.getFloat32(12 + k * 4, true)), hi = [0, 1, 2].map(k => dv.getFloat32(24 + k * 4, true));
    const q = new Uint16Array(buf, 36, nv * 3);
    const pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv * 3; i++) { const k = i % 3; pos[i] = lo[k] + q[i] / 65535 * (hi[k] - lo[k]); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    let off = 36 + nv * 6;
    if (v2) {
      // baked occlusion -> vertex colour (folds, curls and recesses darker)
      // vertex colour carries data, not colour: r = baked occlusion, g = thinness (for light through the stone)
      const ao = new Uint8Array(buf, off, nv), th = v3 ? new Uint8Array(buf, off + nv, nv) : null, col = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) { col[i * 3] = Math.pow(ao[i] / 255, 1.35); col[i * 3 + 1] = th ? th[i] / 255 : 0; col[i * 3 + 2] = 1; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      off += nv * (v3 ? 2 : 1); off += (4 - off % 4) % 4;
      g.setIndex(new THREE.BufferAttribute(nv < 65536 ? new Uint16Array(buf.slice(off, off + nt * 6)) : new Uint32Array(buf.slice(off, off + nt * 12)), 1));
    } else {
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf.slice(off, off + nt * 12)), 1));
    }
    g.computeVertexNormals();
    // a few isolated vertices end up with a zero normal; NaNs from those render as bright specks
    const nr = g.attributes.normal.array;
    for (let i = 0; i < nr.length; i += 3) {
      const l = Math.hypot(nr[i], nr[i + 1], nr[i + 2]);
      if (!(l > 1e-6)) { nr[i] = 0; nr[i + 1] = 1; nr[i + 2] = 0; } else { nr[i] /= l; nr[i + 1] /= l; nr[i + 2] /= l; }
    }
    g.userData.height = hi[1] - lo[1];
    return g;
  });
  return statueCache[file];
}
/* A light version of a statue for when it is far off or seen in the floor: vertices that share a
   small cell are joined into one, keeping the carved normals and the baked shading. */
function lighter(g, cells) {
  const P = g.attributes.position.array, N = g.attributes.normal.array, C = g.attributes.color && g.attributes.color.array, I = g.index.array, n = P.length / 3;
  g.computeBoundingBox(); const b = g.boundingBox, s = cells / (b.max.y - b.min.y), W = Math.ceil((b.max.x - b.min.x) * s) + 1, H = cells + 2;
  const map = new Map(), id = new Uint32Array(n), pos = [], nor = [], col = [], cnt = [];
  for (let i = 0; i < n; i++) {
    const k = i * 3, key = (((P[k + 2] - b.min.z) * s | 0) * H + ((P[k + 1] - b.min.y) * s | 0)) * W + ((P[k] - b.min.x) * s | 0);
    // the two sides of a thin fold must not be joined: split by the way they face
    const key2 = key * 6 + (Math.abs(N[k]) > Math.abs(N[k + 2]) ? (N[k] > 0 ? 0 : 1) : (N[k + 2] > 0 ? 2 : 3));
    let v = map.get(key2); if (v === undefined) { v = cnt.length; map.set(key2, v); cnt.push(0); pos.push(0, 0, 0); nor.push(0, 0, 0); col.push(0, 0, 0); }
    id[i] = v; cnt[v]++; for (let a = 0; a < 3; a++) { pos[v * 3 + a] += P[k + a]; nor[v * 3 + a] += N[k + a]; col[v * 3 + a] += C ? C[k + a] : 1; }
  }
  for (let v = 0; v < cnt.length; v++) { const l = Math.hypot(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]); for (let a = 0; a < 3; a++) { pos[v * 3 + a] /= cnt[v]; col[v * 3 + a] /= cnt[v]; nor[v * 3 + a] = l > 1e-6 ? nor[v * 3 + a] / l : (a === 1 ? 1 : 0); } }
  const idx = []; for (let i = 0; i < I.length; i += 3) { const a = id[I[i]], c = id[I[i + 1]], d = id[I[i + 2]]; if (a !== c && c !== d && a !== d) idx.push(a, c, d); }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  if (C) o.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); o.setIndex(idx); return o;
}
const statueMeshes = [];
function statueDetail(camZ) { for (const m of statueMeshes) { const u = m.userData, d = Math.abs(u.z - camZ); m.geometry = d < (m.geometry === u.full ? 8.5 : 7.5) ? u.full : u.light; } }
function placeStatue(parent, spec, x, y, z, yaw) {
  loadStatueGeo(spec.file).then(g => {
    const m = new THREE.Mesh(g, M.statue);
    const s = spec.h / g.userData.height;
    m.scale.setScalar(s); m.position.set(x, y, z); m.rotation.y = yaw + spec.yaw;
    m.castShadow = true; m.receiveShadow = true; m.userData.noMerge = true;
    parent.add(m);
    if (!g.userData.light) g.userData.light = lighter(g, 96);
    m.userData.full = g; m.userData.light = g.userData.light; m.userData.z = z; statueMeshes.push(m);
    statuesPlaced.push({ x, y, z, h: spec.h, side: Math.sign(x) });
    // tight dark contact shadow where the base meets the pedestal
    g.computeBoundingBox();
    const bb = g.boundingBox, fw = (bb.max.x - bb.min.x) * s, fd = (bb.max.z - bb.min.z) * s;
    const cs = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), M.shadow.clone());
    cs.material.opacity = 0.85; cs.material.polygonOffset = true; cs.material.polygonOffsetFactor = -4; cs.material.polygonOffsetUnits = -4;
    cs.scale.set(Math.max(fw, fd) * 0.95, Math.max(fw, fd) * 0.95, 1); cs.rotation.x = -Math.PI / 2; cs.position.set(x, y + 0.003, z); cs.renderOrder = 3;
    cs.userData.keep = true; parent.add(cs);
    requestShadow();
    prewarm();
  }).catch(() => {});
}

/* Statuary marble: white Carrara with faint grey veining (mapped from three sides,
   since scans carry no UVs), baked occlusion in the folds, a soft polish, and a
   little light wrapping into the shadow side, the way real marble glows. */
function statueMaterial() {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xede7dc, roughness: 0.45, vertexColors: true, envMapIntensity: 0.9,
    clearcoat: 0.15, clearcoatRoughness: 0.25 });
  m.extensions = { derivatives: true };
  const marble = tex('carrara.jpg', 1, 1, false), grain = tex('velvet.jpg', 1, 1, false);
  m.userData.tex = [marble, grain];
  const tri = (t, s) => `(texture2D(${t}, (${s}).zy) * bw.x + texture2D(${t}, (${s}).xz) * bw.y + texture2D(${t}, (${s}).xy) * bw.z)`;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tMarble = { value: marble };
    sh.uniforms.tGrain = { value: grain };
    sh.vertexShader = 'varying vec3 vSP; varying vec3 vSN;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSP = position; vSN = normal;');
    sh.fragmentShader = 'uniform sampler2D tMarble; uniform sampler2D tGrain; varying vec3 vSP; varying vec3 vSN;\n' + sh.fragmentShader
      // colour: veining (60%), broad warm/grey patches, yellowing in recesses, faint streaks from ledges
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 bw = pow(abs(vSN) + 1e-4, vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
        vec3 sp = vSP * 0.022;
        vec3 mt = pow(${tri('tMarble', 'sp')}.rgb, vec3(2.2));
        float mtLum = dot(mt, vec3(0.333));
        float patchN = ${tri('tMarble', 'sp * 0.17 + 0.31')}.r;
        float aoV = vColor.r;
        diffuseColor.rgb *= mix(vec3(1.0), mt / 0.86, 0.6);
        diffuseColor.rgb *= mix(vec3(0.94, 0.925, 0.9), vec3(1.025, 1.01, 0.975), smoothstep(0.55, 0.95, patchN));
        diffuseColor.rgb *= mix(vec3(0.93, 0.89, 0.8), vec3(1.0), smoothstep(0.3, 0.92, aoV));
        float streak = texture2D(tMarble, vec2((vSP.x + vSP.z) * 0.09, vSP.y * 0.006)).r;
        diffuseColor.rgb *= 1.0 - 0.06 * smoothstep(0.75, 0.97, 1.0 - streak);`)
      // the r channel is occlusion (applied above); g is thinness, not colour
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= aoV;')
      // shine varies: veins and cloudy patches, rougher where dust sits in the cavities
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(0.36 + 0.14 * (1.0 - patchN) + 0.1 * (1.0 - mtLum) + 0.22 * (1.0 - aoV), 0.3, 0.72);`)
      // fine stone grain: a subtle bump from a tiling noise, faded with distance so it never shimmers
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float gh = ${tri('tGrain', 'vSP * 0.11')}.r * 0.6 + ${tri('tGrain', 'vSP * 0.37')}.r * 0.4;
          vec3 gSx = dFdx(-vViewPosition), gSy = dFdy(-vViewPosition);
          vec3 gR1 = cross(gSy, normal), gR2 = cross(normal, gSx);
          float gDet = dot(gSx, gR1);
          float grainAmt = 0.0022 * (1.0 - smoothstep(1.2, 4.0, length(vViewPosition)));
          vec2 gDh = vec2(dFdx(gh), dFdy(gh)) * grainAmt;
          normal = normalize(abs(gDet) * normal - sign(gDet) * (gDh.x * gR1 + gDh.y * gR2));
        }`)
      .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(
        'reflectedLight.directDiffuse += irradiance * BRDF_Diffuse_Lambert( material.diffuseColor );',
        // Fake subsurface scattering (diffuse only; the highlight keeps the true angle):
        //  - light wraps past the terminator, which warms as it goes into shadow;
        //  - thin parts (fingers, ears, drapery lips) glow when lit from behind or the side.
        `float wrapNL = saturate( ( dot( geometry.normal, directLight.direction ) + 0.3 ) / 1.3 );
        vec3 wrapTint = mix( vec3( 1.0 ), vec3( 1.0, 0.78, 0.65 ), smoothstep( 0.0, 0.4, 1.0 - wrapNL ) * step( 0.001, wrapNL ) );
        reflectedLight.directDiffuse += wrapNL * wrapTint * directLight.color * BRDF_Diffuse_Lambert( material.diffuseColor );
        vec3 sssH = normalize( directLight.direction + geometry.normal * 0.35 );
        float sssT = pow( saturate( dot( geometry.viewDir, -sssH ) ), 3.0 ) * ( 0.15 + 0.85 * vColor.g );
        reflectedLight.directDiffuse += sssT * 0.55 * vec3( 1.0, 0.72, 0.55 ) * directLight.color * BRDF_Diffuse_Lambert( material.diffuseColor );`));
  };
  return m;
}

/* ── Hall ── */
const NICHE = { r: 0.95, h: 2.6, d: 0.62 };   // half-width, height to the springing, depth (metres)
function buildHall(L) {
  L.sconces = [];
  const { hallW, wallH, vaultR, corniceH, corniceD, dadoH, pilW, pilD } = A;
  const half = hallW / 2;
  const z0 = L.entryZ, z1 = L.hallEndZ, len = z0 - z1, zc = (z0 + z1) / 2;
  const hall = new THREE.Group(); scene.add(hall); L.hallGroup = hall;

  // Floor (+ mirror underneath on high quality)
  buildFloor(hall, hallW, len, 0, zc);
  // Where the niches go: one opposite each painting, a pair in the entry bay.
  const part = L.part, entry = !part || part === 'entry';
  const entryMid = (z0 + (-L.boundaries[0] / PX)) / 2, nicheZ = { '-1': entry ? [entryMid] : [], '1': entry ? [entryMid] : [] };
  for (const st of L.stations) nicheZ[-st.side].push(-st.pos / PX);
  // Walls
  for (const side of [-1, 1]) {
    // the wall, with an arched opening cut for every niche on this side
    const ws = new THREE.Shape(); ws.moveTo(-len / 2, 0); ws.lineTo(len / 2, 0); ws.lineTo(len / 2, wallH); ws.lineTo(-len / 2, wallH); ws.lineTo(-len / 2, 0);
    for (const nz of nicheZ[side]) { const c = side * (nz - zc), p = new THREE.Path(), R = NICHE.r, y0 = dadoH + 0.25; p.moveTo(c - R, y0); p.lineTo(c - R, y0 + NICHE.h); p.absarc(c, y0 + NICHE.h, R, Math.PI, 0, true); p.lineTo(c + R, y0); p.lineTo(c - R, y0); ws.holes.push(p); }
    const w = add(hall, new THREE.ShapeGeometry(ws, 40), named('wall', new THREE.MeshStandardMaterial({ map: tex('wall_marble.jpg', 0.5, 0.5), roughness: 0.38, envMapIntensity: 0.6 })), side * half, 0, zc);
    w.rotation.y = -side * Math.PI / 2;
    wallShade(hall, side, side * (half - 0.004), wallH - 0.35, zc, len, 0.7, 0);                      // under the cornice
    wallShade(hall, side, side * (half - 0.004), dadoH + 0.07 + 0.11, zc, len, 0.22, 1);              // above the dado rail
    // dentils and a carved egg-and-dart band under the cornice
    const dn = new THREE.BoxGeometry(0.085, 0.085, 0.075);
    { const n = Math.round(len / 0.15); for (let i = 0, z = z0 - len / n / 2; i < n; i++, z -= len / n) add(hall, dn, M.plaster, side * (half - 0.13), wallH + 0.17, z); }
    const eg = new THREE.PlaneGeometry(len, 0.11); { const uv = eg.attributes.uv; for (let i = 0; i < uv.count; i++) { uv.setX(i, uv.getX(i) * len / 0.46); uv.setY(i, 0.56 + uv.getY(i) * 0.26); } }
    const em = add(hall, eg, M.giltCarved, side * (half - 0.062), wallH - 0.075, zc); em.rotation.y = -side * Math.PI / 2;
    add(hall, box(0.06, 0.13, len), M.goldSmooth, side * (half - 0.03), wallH - 0.075, zc);
    // Dado: black-and-gold Portoro panel, gilt rail, skirting
    add(hall, box(0.05, dadoH, len), named('dado', new THREE.MeshStandardMaterial({ map: tex('portoro.jpg', len / 2.2, dadoH / 2.2), roughness: 0.16, envMapIntensity: 0.9 })), side * (half - 0.025), dadoH / 2, zc);
    add(hall, box(0.09, 0.07, len), M.goldSmooth, side * (half - 0.045), dadoH + 0.035, zc);
    add(hall, box(0.09, 0.16, len), M.portoroBlock, side * (half - 0.045), 0.08, zc);
    // Cornice: extruded crown moulding along the wall, gilt fillet beneath.
    const prof = new THREE.Shape();
    prof.moveTo(0, 0); prof.lineTo(0.06, 0); prof.lineTo(0.06, 0.08); prof.quadraticCurveTo(0.08, 0.2, 0.18, 0.24);
    prof.lineTo(0.2, 0.32); prof.quadraticCurveTo(corniceD, 0.36, corniceD, corniceH - 0.06); prof.lineTo(corniceD + 0.02, corniceH);
    prof.lineTo(0, corniceH); prof.lineTo(0, 0);
    const cg = new THREE.ExtrudeGeometry(prof, { depth: len, bevelEnabled: false, curveSegments: 6 });
    const c = add(hall, cg, M.plaster, side * half, wallH, z0);
    c.scale.x = side; c.rotation.y = Math.PI; M.plaster.side = THREE.DoubleSide;
    add(hall, box(0.05, 0.05, len), M.goldSmooth, side * (half - 0.05), wallH + 0.02, zc);
  }
  // Barrel vault, coffered (inside of a half cylinder).
  const springY = wallH + corniceH;
  buildSkyVault(hall, vaultR, len, springY, zc, half, 1.35, 0.62);
  coveGlow(hall, vaultR - 0.02, len, springY, zc, 0.5);
  // Strip of flat ceiling between cornice lip and vault edge.
  for (const side of [-1, 1]) {
    const f = add(hall, new THREE.PlaneGeometry(half - vaultR, len), M.plaster, side * (vaultR + (half - vaultR) / 2), springY, zc);
    f.rotation.x = Math.PI / 2;
  }

  // Bays: pilasters + transverse arches at each boundary.
  if (part !== 'entry') for (const b of L.boundaries) buildPilasterPair(hall, -b / PX, springY);

  // Station bays: damask panel + painting on one side, niche with urn opposite.
  // Statues fill the niches in turn; past the last one, statues and urns alternate.
  const pick = (k) => k < STATUES.length ? STATUES[k] : (k % 2 ? null : STATUES[k % STATUES.length]);
  let niche = 0;
  if (entry) { buildNicheBay(hall, -1, entryMid, part ? false : pick(niche++)); buildNicheBay(hall, 1, entryMid, part ? false : pick(niche++)); }
  for (const st of L.stations) {
    const z = -st.pos / PX, side = st.side;
    buildDamaskBay(hall, side, z, L.spacingM);
    buildNicheBay(hall, -side, z, part ? false : pick(niche++));
  }
  if (entry) buildEntryWall(hall, z0, springY);
}

function buildFloor(parent, w, len, x, zc) {
  const fm = named('floor', new THREE.MeshStandardMaterial({ map: tex('floor_marble.jpg', w / 2.4, len / 2.4), roughness: 0.14, envMapIntensity: 0.6 }));
  if (Q.reflections) { fm.transparent = true; fm.opacity = 0.8; }
  floorMats.push(fm);
  const f = add(parent, new THREE.PlaneGeometry(w, len), fm, x, 0, zc);
  f.rotation.x = -Math.PI / 2; f.renderOrder = 1;
  // Black-and-gold border band along the walls.
  for (const s of [-1, 1]) {
    const b = add(parent, new THREE.PlaneGeometry(0.42, len), named('band', new THREE.MeshStandardMaterial({ map: tex('portoro.jpg', 0.2, len / 2.2), roughness: 0.12, envMapIntensity: 0.9,
      transparent: Q.reflections, opacity: Q.reflections ? 0.86 : 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })), x + s * (w / 2 - 0.21), 0.004, zc);
    b.rotation.x = -Math.PI / 2; b.renderOrder = 1;
    const g = add(parent, new THREE.PlaneGeometry(0.04, len), M.goldInlay, x + s * (w / 2 - 0.44), 0.008, zc);
    g.rotation.x = -Math.PI / 2;
    // soft shadow where floor meets wall
    const sh = shadowDecal(parent, 0.9, len, x + s * (w / 2 - 0.05), zc, 0.35);
    sh.scale.x = 0.6;
  }
}

function buildPilasterPair(parent, z, springY) {
  const { hallW, wallH, pilW, pilD, vaultR } = A, half = hallW / 2;
  const rb = (w, h, d, r) => new THREE.RoundedBoxGeometry(d, h, w, 3, r);
  for (const side of [-1, 1]) {
    const x = side * (half - pilD / 2);
    const at = (d) => side * (half - d / 2);
    // Attic base: plinth, torus, scotia, torus.
    add(parent, box(pilD + 0.12, 0.3, pilW + 0.2), M.portoroBlock, at(pilD + 0.12), 0.15, z);
    add(parent, rb(pilW + 0.16, 0.1, pilD + 0.1, 0.045), M.carrara, at(pilD + 0.1), 0.35, z);
    add(parent, box(pilD + 0.03, 0.06, pilW + 0.06), M.carrara, at(pilD + 0.03), 0.43, z);
    add(parent, rb(pilW + 0.1, 0.07, pilD + 0.07, 0.03), M.carrara, at(pilD + 0.07), 0.49, z);
    add(parent, box(pilD + 0.05, 0.02, pilW + 0.1), M.goldSmooth, at(pilD + 0.05), 0.535, z);
    // Fluted shaft.
    const sh = wallH - 1.12;
    add(parent, box(pilD, sh, pilW), M.carraraTall, x, 0.55 + sh / 2, z);
    for (const k of [-2, -1, 0, 1, 2]) add(parent, rb(0.07, sh - 0.4, 0.012, 0.005), M.flute, side * (half - pilD - 0.002), 0.75 + (sh - 0.4) / 2, z + k * 0.11);
    // Capital: astragal, necking, echinus, gilt fillet, abacus.
    const cy = wallH - 0.57;
    add(parent, rb(pilW + 0.06, 0.06, pilD + 0.05, 0.028), M.goldSmooth, at(pilD + 0.05), cy, z);
    add(parent, box(pilD + 0.02, 0.33, pilW + 0.02), M.carrara, at(pilD + 0.02), cy + 0.195, z);   // the bell the leaves grow up
    add(parent, box(pilD + 0.15, 0.025, pilW + 0.24), M.goldSmooth, at(pilD + 0.15), cy + 0.36, z);
    add(parent, box(pilD + 0.18, 0.14, pilW + 0.3), M.carrara, at(pilD + 0.18), cy + 0.445, z);
    // Carved leaves and scrolls: a gilded Corinthian dressing over the bell
    { const d = dressCapital(pilW + 0.03, 0.33, M.giltLeaf); d.position.set(side * (half - pilD - 0.018), cy + 0.03, z); d.rotation.y = -side * Math.PI / 2; parent.add(d); }
    // shading where the pilaster meets the wall
    for (const e of [-1, 1]) wallShade(parent, side, side * (half - 0.0035), 0.9 + wallH / 2 - 0.45, z + e * (pilW / 2 + 0.16), wallH - 0.95, 0.32, e * side > 0 ? 2 : 3);
    // Candle sconce on each pilaster, with the warm glow it throws on the marble.
    const sc = buildSconce(); sc.position.set(side * (half - pilD), 2.85, z); sc.rotation.y = -side * Math.PI / 2; parent.add(sc);
    const gl = add(parent, new THREE.PlaneGeometry(1.1, 1.45), M.glow, side * (half - pilD - 0.006), 3.05, z);
    gl.rotation.y = -side * Math.PI / 2; gl.renderOrder = 5;
    L.sconces.push({ x: side * (half - pilD - 1.1), y: 2.6, z });
  }
  // Transverse arch (rib) across the vault, with gilt beading on its inner edge.
  const s = new THREE.Shape();
  s.absarc(0, 0, vaultR + 0.02, 0, Math.PI, false);
  s.lineTo(-(vaultR - 0.3), 0);
  s.absarc(0, 0, vaultR - 0.3, Math.PI, 0, true);
  s.lineTo(vaultR + 0.02, 0);
  const rib = add(parent, new THREE.ExtrudeGeometry(s, { depth: pilW, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 48 }), M.plaster, 0, springY, z - pilW / 2);
  const bead = add(parent, new THREE.TorusGeometry(vaultR - 0.3, 0.03, 8, 64, Math.PI), M.goldSmooth, 0, springY, z + pilW / 2 + 0.02);
  const bead2 = bead.clone(); bead2.position.z = z - pilW / 2 - 0.02; parent.add(bead2);
}

function buildDamaskBay(parent, side, z, bayLen) {
  const { hallW, dadoH, wallH } = A, half = hallW / 2;
  const w = bayLen - A.pilW - 0.7, h = 3.3, yc = A.artCY;   // centred on the painting
  const p = add(parent, box(0.02, h, w), panelMat('hall', w, h), side * (half - 0.01), yc, z);
  // gilt moulding round the panel
  const t = 0.07;
  add(parent, box(0.05, t, w + 2 * t), M.gold, side * (half - 0.025), yc + h / 2 + t / 2, z);
  add(parent, box(0.05, t, w + 2 * t), M.gold, side * (half - 0.025), yc - h / 2 - t / 2, z);
  add(parent, box(0.05, h, t), M.gold, side * (half - 0.025), yc, z + w / 2 + t / 2);
  add(parent, box(0.05, h, t), M.gold, side * (half - 0.025), yc, z - w / 2 - t / 2);
  for (const [t2, yy, zz, ww, hh] of [[0, yc + h / 2 - 0.1, z, w, 0.2], [1, yc - h / 2 + 0.05, z, w, 0.1], [2, yc, z - side * (w / 2 - 0.06), h, 0.12], [3, yc, z + side * (w / 2 - 0.06), h, 0.12]]) wallShade(parent, side, side * (half - 0.0225), yy, zz, ww, hh, t2);
  // raised gilt panel on the black marble below
  { const rp = new THREE.Group(); for (const k of [-1, 0, 1]) add(rp, ringGeo(w / 3 - 0.16, 0.6, w / 3 - 0.215, 0.545, 0.012, 0.007), M.goldSmooth, k * w / 3, 0, 0); rp.position.set(side * (half - 0.05), 0.6, z); rp.rotation.y = -side * Math.PI / 2; parent.add(rp); }
  // spotlight housing on the cornice, aimed at the painting
  const hs = new THREE.Group();
  add(hs, new THREE.CylinderGeometry(0.07, 0.09, 0.22, 20), M.bronzeDark);
  add(hs, new THREE.CircleGeometry(0.075, 20), M.lens, 0, -0.111, 0).rotation.x = Math.PI / 2;
  hs.position.set(side * (half - 0.45), A.wallH + 0.12, z); hs.rotation.z = side * 0.55; parent.add(hs);
}

function buildNicheBay(parent, side, z, statue) {
  const { hallW, dadoH } = A, half = hallW / 2;
  // A true recess: a curved back in pale marble under a carved scallop shell, framed in gilt.
  const r = NICHE.r, ah = NICHE.h, D = NICHE.d, y0 = dadoH + 0.25;
  const panel = new THREE.Group(); panel.position.set(side * (half - 0.004), y0, z); panel.rotation.y = -side * Math.PI / 2; parent.add(panel);
  const shells = [], surf = (nu, nv, f, ao, su, sv) => {
    const pos = [], uv = [], col = [], idx = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = j / nv, q = f(u, v), k = ao(u, v); pos.push(...q); uv.push(u * su, v * sv); col.push(k, k * (0.93 + 0.07 * k), k * (0.84 + 0.16 * k)); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; idx.push(a, a + nu + 2, a + 1, a, a + nu + 1, a + nu + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); shells.push(g);
  };
  const dp = (u) => Math.sin(u * Math.PI);                                   // 0 at the wall, 1 at the back
  surf(36, 14, (u, v) => [-Math.cos(u * Math.PI) * r, v * ah, -dp(u) * D], (u, v) => (0.98 - 0.50 * Math.pow(dp(u), 0.8)) * (0.52 + 0.48 * Math.min(1, v * 4)) * (1 - 0.16 * v), 1.1, 1.3);
  surf(36, 5, (u, v) => [-Math.cos(u * Math.PI) * r * v, 0.002, -dp(u) * D * v], (u, v) => 0.62 - 0.3 * v * dp(u), 1, 0.4);
  const F = 11;                                                              // flutes of the shell, fanning from the middle of the springing line
  surf(132, 18, (u, v) => {
    const th = u * Math.PI, e = v * Math.PI / 2, fl = Math.abs(Math.sin(u * Math.PI * F)), k = 1 - 0.085 * (1 - Math.pow(fl, 0.7)) * Math.min(1, v * 3) ;
    return [-Math.cos(th) * r * Math.sin(e) * (0.985 + 0.015 * k), ah + Math.sin(th) * r * Math.sin(e) * (0.985 + 0.015 * k), -Math.cos(e) * D * 0.98 * k + (1 - k) * 0.9 * Math.sin(e)];
  }, (u, v) => (0.50 + 0.46 * v) * (0.62 + 0.38 * Math.pow(Math.abs(Math.sin(u * Math.PI * F)), 0.55)), 2, 0.8);
  { const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(shells, false), M.niche); m.userData.noMerge = true; m.receiveShadow = true; panel.add(m); }
  add(panel, new THREE.SphereGeometry(0.11, 24, 14), M.goldSmooth, 0, ah + 0.01, -D * 0.93).scale.set(1.25, 0.8, 0.5);
  { const pts = []; for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI; pts.push(new THREE.Vector3(-Math.cos(a) * r * 0.985, ah - 0.02, -Math.sin(a) * D * 0.97)); }
    add(panel, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.022, 7), M.goldSmooth); }   // gilt string course where the shell springs
  const o = new THREE.Shape();
  const ro = r + 0.08;
  o.moveTo(-ro, 0); o.lineTo(ro, 0); o.lineTo(ro, ah); o.absarc(0, ah, ro, 0, Math.PI, false); o.lineTo(-ro, 0);
  const hole = new THREE.Path(); hole.moveTo(-r, 0); hole.lineTo(-r, ah); hole.absarc(0, ah, r, Math.PI, 0, true); hole.lineTo(r, 0); hole.lineTo(-r, 0);
  o.holes.push(hole);
  const rim = new THREE.Mesh(new THREE.ExtrudeGeometry(o, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2, curveSegments: 40 }), M.goldSmooth);
  rim.position.copy(panel.position); rim.rotation.copy(panel.rotation); parent.add(rim);
  const key = add(panel, new THREE.RoundedBoxGeometry(0.2, 0.3, 0.13, 2, 0.02), M.carrara, 0, ah + r + 0.07, 0.05); key.scale.set(1, 1, 1);   // keystone
  add(panel, box(2 * r + 0.3, 0.07, 0.12), M.carrara, 0, -0.045, 0.03);                                                               // sill
  // Plinth + urn in front.
  const px = side * (half - 0.75);
  const pl = buildPlinth(); pl.position.set(px, 0, z); parent.add(pl);
  L.pedestals && L.pedestals.push([px, 1.19, z, -side * Math.PI / 2]);
  if (statue) placeStatue(parent, statue, px, 1.19, z, -side * Math.PI / 2);
  else if (statue !== false) { const urn = buildUrn(); urn.traverse(o => { o.userData.keep = true; }); urn.position.set(px, 1.2, z); urn.scale.setScalar(1.15); parent.add(urn); }
  shadowDecal(parent, 1.3, 1.3, px, z, 0.7);
}

function buildEntryWall(parent, z, springY) {
  const { hallW, vaultR } = A, half = hallW / 2;
  // Wall with a lunette following the vault.
  const s = new THREE.Shape();
  s.moveTo(-half, 0); s.lineTo(half, 0); s.lineTo(half, springY); s.lineTo(vaultR, springY); s.absarc(0, springY, vaultR, 0, Math.PI, false); s.lineTo(-half, springY); s.lineTo(-half, 0);
  const w = new THREE.Mesh(new THREE.ShapeGeometry(s, 40), wallMat(6, 8)); w.position.set(0, 0, z); w.rotation.y = Math.PI; parent.add(w);
  // Grand doors: walnut leaves in a Carrara architrave.
  const dw = 2.6, dh = 4.0;
  add(parent, box(dw + 0.7, dh + 0.5, 0.12), M.carrara, 0, (dh + 0.5) / 2, z - 0.06);
  for (const s2 of [-1, 1]) {
    add(parent, box(dw / 2 - 0.03, dh, 0.1), M.walnut, s2 * dw / 4, dh / 2, z - 0.1);
    for (const yy of [1.1, 2.9]) add(parent, ringGeo(dw / 2 - 0.35, 1.3, dw / 2 - 0.45, 1.2, 0.02, 0.01), M.goldSmooth, s2 * dw / 4, yy, z - 0.16).rotation.y = Math.PI;
    add(parent, new THREE.CylinderGeometry(0.025, 0.025, 0.5, 12), M.goldSmooth, s2 * 0.12, 1.9, z - 0.2);
  }
}

/* ── The grand room ── */
function buildRoom(L, finaleTex) {
  const R = A.room, half = R.w / 2;
  const z0 = L.hallEndZ, z1 = z0 - R.len, zc = (z0 + z1) / 2;
  const g = new THREE.Group(); scene.add(g); L.roomGroup = g;
  buildFloor(g, R.w, R.len, 0, zc);
  // inlaid medallion under the bench
  const med = add(g, new THREE.PlaneGeometry(4.2, 4.2), M.medallion, 0, 0.003, L.benchZ);
  med.rotation.x = -Math.PI / 2; med.renderOrder = 2;
  for (const side of [-1, 1]) {
    const w = add(g, new THREE.PlaneGeometry(R.len, R.wallH), wallMat(R.len, R.wallH), side * half, R.wallH / 2, zc);
    w.rotation.y = -side * Math.PI / 2;
    add(g, box(0.05, A.dadoH, R.len), named('dado', new THREE.MeshStandardMaterial({ map: tex('portoro.jpg', R.len / 2.2, A.dadoH / 2.2), roughness: 0.16, envMapIntensity: 0.9 })), side * (half - 0.025), A.dadoH / 2, zc);
    add(g, box(0.09, 0.07, R.len), M.goldSmooth, side * (half - 0.045), A.dadoH + 0.035, zc);
    // tall damask panels between pilasters, each with a pair of sconces
    const nb = 3, bl = R.len / nb;
    for (let k = 0; k < nb; k++) {
      const bz = z0 - bl * (k + 0.5);
      const pw = bl - 1.2, ph = R.wallH - A.dadoH - 1.1, py = A.dadoH + 0.35 + ph / 2;
      add(g, box(0.02, ph, pw), named('damask', new THREE.MeshStandardMaterial({ map: tex('damask.jpg', pw / 0.62, ph / 0.93), roughness: 0.62, envMapIntensity: 0.2 })), side * (half - 0.01), py, bz);
      for (const [dy, dz, ww, hh] of [[ph / 2 + 0.04, 0, 0.05, pw + 0.16], [-ph / 2 - 0.04, 0, 0.05, pw + 0.16]]) add(g, box(0.05, 0.08, hh), M.gold, side * (half - 0.025), py + dy, bz);
      for (const dz of [pw / 2 + 0.04, -pw / 2 - 0.04]) add(g, box(0.05, ph, 0.08), M.gold, side * (half - 0.025), py, bz + dz);
      for (const dz of [-pw / 3, pw / 3]) {
        const sc = buildSconce(); sc.scale.setScalar(1.4); sc.position.set(side * (half - 0.02), 3.1, bz + dz); sc.rotation.y = -side * Math.PI / 2; g.add(sc);
        const gl = add(g, new THREE.PlaneGeometry(1.55, 1.95), M.glow, side * (half - 0.025), 3.5, bz + dz); gl.rotation.y = -side * Math.PI / 2; gl.renderOrder = 5;
      }
    }
    for (let k = 0; k <= nb; k++) {
      const pz = z0 - bl * k;
      add(g, box(0.3, R.wallH - 0.6, 0.8), M.carraraTall, side * (half - 0.15), 0.3 + (R.wallH - 0.6) / 2, pz);
      add(g, box(0.38, 0.6, 0.95), M.portoroBlock, side * (half - 0.19), 0.3, pz);
      add(g, box(0.42, 0.5, 1.0), M.carrara, side * (half - 0.21), R.wallH - 0.25, pz);
      add(g, box(0.46, 0.08, 1.06), M.goldSmooth, side * (half - 0.23), R.wallH - 0.52, pz);
    }
    // cornice
    add(g, box(0.4, 0.6, R.len), M.plaster, side * (half - 0.2), R.wallH + 0.3, zc);
    add(g, box(0.06, 0.06, R.len), M.goldSmooth, side * (half - 0.42), R.wallH + 0.02, zc);
  }
  // vault
  const springY = R.wallH + 0.6, vr = half - 0.4;
  const len = R.len;
  buildSkyVault(g, vr, len, springY, zc, half, 1.5, 0.55);
  coveGlow(g, vr - 0.03, len, springY, zc, 0.6);
  for (const side of [-1, 1]) { const f = add(g, new THREE.PlaneGeometry(0.4, len), M.plaster, side * (vr + 0.2), springY, zc); f.rotation.x = Math.PI / 2; }
  for (let k = 0; k <= 3; k++) {
    const rz = z0 - (R.len / 3) * k;
    const bead = add(g, new THREE.TorusGeometry(vr - 0.02, 0.06, 10, 80, Math.PI), M.goldSmooth, 0, springY, rz);
  }

  // Front wall (with the archway you enter through) and end wall (lunette with an oculus).
  const lunette = (hole) => {
    const s = new THREE.Shape();
    s.moveTo(-half, 0); s.lineTo(half, 0); s.lineTo(half, springY); s.lineTo(vr, springY); s.absarc(0, springY, vr, 0, Math.PI, false); s.lineTo(-half, springY); s.lineTo(-half, 0);
    if (hole) {
      const hh = A.wallH + A.corniceH, hr = A.vaultR, hw = A.hallW / 2;
      const p = new THREE.Path(); p.moveTo(-hw, 0); p.lineTo(-hw, hh); p.lineTo(-hr, hh); p.absarc(0, hh, hr, Math.PI, 0, true); p.lineTo(hw, hh); p.lineTo(hw, 0); p.lineTo(-hw, 0);
      s.holes.push(p);
    }
    return new THREE.ShapeGeometry(s, 48);
  };
  const fw = add(g, lunette(true), wallMat(R.w, 13), 0, 0, z0); fw.rotation.y = Math.PI; fw.material.side = THREE.DoubleSide; fw.material.name = 'wall2';
  // gilt archivolt around the opening
  const arch = add(g, new THREE.TorusGeometry(A.vaultR + 0.12, 0.09, 10, 64, Math.PI), M.goldSmooth, 0, A.wallH + A.corniceH, z0 - 0.02);
  for (const s of [-1, 1]) add(g, box(0.26, A.wallH + A.corniceH, 0.16), M.goldSmooth, s * (A.hallW / 2 + 0.1), (A.wallH + A.corniceH) / 2, z0 - 0.04);
  const ew = add(g, lunette(false), wallMat(R.w, 13), 0, 0, z1);
  // oculus: a round window of warm evening light
  const oy = springY + vr * 0.48;
  L.oculus = add(g, new THREE.CircleGeometry(1.25, 48), new THREE.MeshBasicMaterial({ map: glowTexture(), color: new THREE.Color(1.7, 1.25, 0.78), fog: false }), 0, oy, z1 + 0.02);
  add(g, new THREE.TorusGeometry(1.3, 0.11, 12, 64), M.goldSmooth, 0, oy, z1 + 0.05);
  add(g, new THREE.TorusGeometry(0.62, 0.03, 8, 48), M.goldSmooth, 0, oy, z1 + 0.04);

  // Crouching Venus on a pedestal, to the left as you come through the arch.
  {
    const vx = -3.3, vz = z0 - 3.2;
    const ped = buildPlinth(); ped.position.set(vx, 0, vz); ped.scale.set(1.25, 0.85, 1.25); g.add(ped);
    if (!L.part) placeStatue(g, { file: 'venus', h: 1.45, yaw: Math.PI }, vx, 0.99, vz, 3 * Math.PI / 4);
    shadowDecal(g, 1.7, 1.7, vx, vz, 0.7);
  }
  // Brass stanchions and a velvet rope keeping visitors back from the final piece.
  {
    const rz = z1 + 1.9, posts = [-2.6, 0, 2.6];
    const post = [[0, 0], [0.16, 0], [0.16, 0.02], [0.12, 0.04], [0.03, 0.07], [0.022, 0.12], [0.022, 0.86], [0.035, 0.89], [0.03, 0.92],
      [0.05, 0.96], [0.04, 1.0], [0, 1.01]].map(([r2, y]) => new THREE.Vector2(r2, y));
    const pg = new THREE.LatheGeometry(post, 28);
    for (const x of posts) { add(g, pg, M.brass, x, 0, rz); add(g, new THREE.SphereGeometry(0.045, 16, 12), M.brass, x, 1.03, rz); }
    for (let k = 0; k < posts.length - 1; k++) {
      const a = new THREE.Vector3(posts[k] + 0.04, 0.93, rz), b = new THREE.Vector3(posts[k + 1] - 0.04, 0.93, rz);
      const pts = []; for (let j = 0; j <= 24; j++) { const t = j / 24; const p = a.clone().lerp(b, t); p.y -= 0.28 * 4 * t * (1 - t); pts.push(p); }
      add(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.022, 10), M.rope);
      for (const e of [a, b]) add(g, new THREE.CylinderGeometry(0.026, 0.026, 0.07, 12), M.brass, e.x, e.y, e.z).rotation.z = Math.PI / 2;
    }
    shadowDecal(g, 6.2, 0.6, 0, rz, 0.35);
  }
  // Crimson damask hanging behind the finale painting, framed in gilt.
  {
    const bw = 8.2, bh = 5.6, by = A.finaleArt.cy;
    add(g, box(bw, bh, 0.02), named('damask', new THREE.MeshStandardMaterial({ map: tex('damask.jpg', bw / 0.62, bh / 0.93), roughness: 0.62, envMapIntensity: 0.3 })), 0, by, z1 + 0.01);
    for (const sy of [-1, 1]) add(g, box(bw + 0.24, 0.12, 0.06), M.gold, 0, by + sy * (bh / 2 + 0.06), z1 + 0.03);
    for (const sx of [-1, 1]) add(g, box(0.12, bh, 0.06), M.gold, sx * (bw / 2 + 0.06), by, z1 + 0.03);
  }
  // The finale painting.
  const fa = A.finaleArt;
  const ratio = finaleTex.image ? finaleTex.image.width / finaleTex.image.height : fa.w / fa.h;
  const fw2 = Math.min(fa.w, fa.h * ratio), fh2 = fw2 / ratio;
  const fr = buildFrame(fw2, fh2, 0.36); fr.position.set(0, fa.cy, z1 + 0.025); g.add(fr);
  const cv = canvasMesh(finaleTex, fw2, fh2); cv.position.set(0, fa.cy, z1 + 0.025 + 0.36 * 0.06); g.add(cv);
  L.finale.w = (fw2 + 0.72) * PX; L.finale.h = (fh2 + 0.72) * PX;
  L.finale.mesh = cv; L.finale.frame = fr;
  fr.traverse(o => { if (o.isMesh) o.castShadow = true; });
  { const px = new THREE.Group(); px.position.set(0, fa.cy, z1); g.add(px); addProxy(px, fw2 + 0.72, fh2 + 0.72, 0.15, L.finale); }
  // picture light above it
  const pl = add(g, new THREE.CylinderGeometry(0.06, 0.06, fw2 * 0.6, 20), M.brass, 0, fa.cy + fh2 / 2 + 0.62, z1 + 0.32); pl.rotation.z = Math.PI / 2;
  add(g, box(fw2 * 0.58, 0.02, 0.04), named('lampStrip', new THREE.MeshBasicMaterial({ color: new THREE.Color(1.25, 1.05, 0.8) })), 0, fa.cy + fh2 / 2 + 0.57, z1 + 0.34);

  // Deep-buttoned velvet bench: tufted top with a rolled edge, carved gilt apron, turned legs.
  const bench = new THREE.Group();
  {
    const BW = 2.5, BD = 0.6, top = 0.56;
    const tg = new THREE.PlaneGeometry(BW, BD, 150, 36); tg.rotateX(-Math.PI / 2);
    const tp = tg.attributes.position, tufts = [];
    const cols = 9, rows = 2;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = -BW / 2 + (i + 0.5 + (j % 2) * 0.5) * BW / (cols + 0.5), z = -BD / 2 + (j + 0.75) * BD / (rows + 0.5);
      tufts.push([x, z]);
    }
    for (let k = 0; k < tp.count; k++) {
      const x = tp.getX(k), z = tp.getZ(k);
      const ex = 1 - Math.pow(Math.abs(x) / (BW / 2), 10), ez = 1 - Math.pow(Math.abs(z) / (BD / 2), 6);
      let y = 0.055 * Math.sqrt(Math.max(0, ex * ez));                 // domed cushion, rolled edge
      for (const [tx, tz] of tufts) { const d2 = (x - tx) ** 2 + (z - tz) ** 2; y -= 0.03 * Math.exp(-d2 / 0.0018); }
      tp.setY(k, y);
    }
    tg.computeVertexNormals();
    add(bench, tg, M.velvet, 0, top, 0);
    add(bench, new THREE.RoundedBoxGeometry(BW, 0.1, BD, 4, 0.045), M.velvet, 0, top - 0.04, 0);
    for (const [tx, tz] of tufts) add(bench, new THREE.SphereGeometry(0.011, 8, 6), M.velvet, tx, top + 0.026, tz);
    // apron: walnut with a carved gilt band
    add(bench, box(BW - 0.06, 0.1, BD - 0.06), M.walnut, 0, top - 0.14, 0);
    const band = new THREE.Group();
    add(band, mouldingGeo(BW - 0.08, BD - 0.08, [[0, 0, 0.2], [0.006, 0.012, 0.25], [0.014, 0.018, 0.32], [0.022, 0.012, 0.4], [0.026, 0, 0.45]], 0.12), M.giltCarved);
    band.rotation.x = -Math.PI / 2; band.position.y = top - 0.1; bench.add(band);
    // turned legs
    const leg = [[0, 0], [0.03, 0], [0.034, 0.02], [0.022, 0.05], [0.028, 0.09], [0.02, 0.12], [0.018, 0.22], [0.03, 0.27], [0.036, 0.31], [0.03, 0.34], [0.04, 0.36], [0, 0.37]]
      .map(([r2, y]) => new THREE.Vector2(r2, y));
    const lg = new THREE.LatheGeometry(leg, 20);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(bench, lg, M.goldSmooth, sx * (BW / 2 - 0.1), 0, sz * (BD / 2 - 0.08));
    // stretcher between the legs
    const st2 = add(bench, new THREE.CylinderGeometry(0.012, 0.012, BW - 0.2, 10), M.goldSmooth, 0, 0.1, 0); st2.rotation.z = Math.PI / 2;
  }
  bench.position.set(0, 0, L.benchZ); g.add(bench); L.bench = bench;
  shadowDecal(g, 3.4, 1.4, 0, L.benchZ, 0.75);
  bench.traverse(o => { if (o.isMesh) o.castShadow = true; });
  { const px = new THREE.Group(); px.position.set(0, 0.35, L.benchZ); g.add(px); const m = addProxy(px, 2.7, 0.7, 0, 'bench'); m.rotation.x = -Math.PI / 2; m.position.y = 0.25; }

  // Chandelier: baluster column, scrolled arms to candle cups, crystal festoons and pendants.
  const ch = new THREE.Group(), chY = 7.4;
  add(ch, new THREE.CylinderGeometry(0.012, 0.012, springY + vr - chY - 0.6, 6), M.bronzeDark, 0, (springY + vr - chY) / 2 + 0.3, 0);
  const col = [[0, 0.45], [0.05, 0.45], [0.09, 0.38], [0.06, 0.3], [0.12, 0.18], [0.16, 0.05], [0.1, -0.1], [0.05, -0.2], [0.07, -0.32],
    [0.17, -0.42], [0.12, -0.5], [0.05, -0.6], [0.03, -0.75], [0.06, -0.85], [0, -0.9]].map(([r2, y]) => new THREE.Vector2(r2, y));
  add(ch, new THREE.LatheGeometry(col, 32), M.goldSmooth);
  const beads = [], pendants = [];
  const tiers = [{ r: 1.05, y: -0.3, n: 12, from: -0.42 }, { r: 0.6, y: 0.12, n: 8, from: 0.05 }];
  for (const T of tiers) {
    const tips = [];
    for (let k = 0; k < T.n; k++) {
      const a = (k + (T.n === 8 ? 0.5 : 0)) / T.n * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a);
      const P = (rad, y) => new THREE.Vector3(cx * rad, y, cz * rad);
      const arm = new THREE.CubicBezierCurve3(P(0.13, T.from), P(T.r * 0.45, T.from - 0.28), P(T.r * 1.05, T.y - 0.25), P(T.r, T.y));
      add(ch, new THREE.TubeGeometry(arm, 20, 0.013, 8), M.goldSmooth);
      const tip = P(T.r, T.y);
      add(ch, new THREE.CylinderGeometry(0.06, 0.03, 0.02, 18), M.goldSmooth, tip.x, tip.y + 0.01, tip.z);
      add(ch, new THREE.CylinderGeometry(0.026, 0.03, 0.05, 14), M.goldSmooth, tip.x, tip.y + 0.04, tip.z);
      add(ch, new THREE.CylinderGeometry(0.017, 0.018, 0.19, 12), M.wax, tip.x, tip.y + 0.16, tip.z);
      const fl = add(ch, new THREE.SphereGeometry(0.02, 10, 8), M.flame, tip.x, tip.y + 0.28, tip.z); fl.scale.set(1, 1.9, 1); fl.userData.flicker = Math.random() * 10; flames.push(fl);
      tips.push(tip);
      pendants.push(new THREE.Vector3(tip.x, tip.y - 0.06, tip.z));
    }
    // festoons of crystal beads hanging between neighbouring arms
    for (let k = 0; k < tips.length; k++) {
      const a = tips[k], b = tips[(k + 1) % tips.length], n = 14, sag = 0.16;
      for (let j = 1; j < n; j++) {
        const t = j / n, p = a.clone().lerp(b, t);
        p.y -= 0.01 + sag * 4 * t * (1 - t);
        beads.push(p);
      }
      const mid = a.clone().lerp(b, 0.5); mid.y -= 0.01 + sag + 0.07; pendants.push(mid);
    }
  }
  // strands from the crown down to the lower tier
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * Math.PI * 2;
    for (let j = 0; j <= 10; j++) { const t = j / 10; beads.push(new THREE.Vector3(Math.cos(a) * (0.1 + 0.85 * t), 0.4 - 0.6 * t - 0.12 * Math.sin(t * Math.PI), Math.sin(a) * (0.1 + 0.85 * t))); }
  }
  const dm = new THREE.Matrix4(), dq = new THREE.Quaternion();
  const beadMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.014, 0), M.crystal, beads.length);
  beads.forEach((p, i) => { dm.compose(p, dq, new THREE.Vector3(1, 1, 1)); beadMesh.setMatrixAt(i, dm); });
  const dropMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.03, 0), M.crystal, pendants.length);
  pendants.forEach((p, i) => { dm.compose(p.clone().setY(p.y - 0.05), dq, new THREE.Vector3(0.9, 2.2, 0.9)); dropMesh.setMatrixAt(i, dm); });
  ch.add(beadMesh, dropMesh);
  ch.position.set(0, chY, L.benchZ + 1.2); g.add(ch);
  L.chandelier = ch;
  return { z0, z1, zc, springY, vr };
}

/* ── Paintings in the hall ── */
const liveArts = [];   // animated paintings, ticked every frame
// The soft shadow a frame throws on the wall behind it; open in the middle so it can never lie over the canvas.
function frameShadow(g, w, h, F, z) {
  const sw = w + 2 * F + 0.5, sh = h + 2 * F + 0.5, dy = 0.1, o = new THREE.Shape(), i = new THREE.Path(), a = w / 2 + 0.06, b = h / 2 + 0.06;
  o.moveTo(-sw / 2, -sh / 2 - dy); o.lineTo(sw / 2, -sh / 2 - dy); o.lineTo(sw / 2, sh / 2 - dy); o.lineTo(-sw / 2, sh / 2 - dy); o.lineTo(-sw / 2, -sh / 2 - dy);
  i.moveTo(-a, -b); i.lineTo(-a, b); i.lineTo(a, b); i.lineTo(a, -b); i.lineTo(-a, -b); o.holes.push(i);
  const sg = new THREE.ShapeGeometry(o), p = sg.attributes.position, uv = sg.attributes.uv; for (let k = 0; k < p.count; k++) uv.setXY(k, p.getX(k) / sw + 0.5, (p.getY(k) + dy) / sh + 0.5);
  add(g, sg, M.aoBox, 0, 0, z).renderOrder = 2;
}
function hangPainting(st, texture) {
  const half = A.hallW / 2;
  const img = texture.image;
  const live = st.p.live && window.GalleryLiveArt ? GalleryLiveArt.create(st.p.live, { brightness: 0.82, low: Q.low }) : null;
  const ratio = live ? live.aspect : img ? img.width / img.height : 4 / 3;
  const maxW = 2.6, maxH = 1.95;
  const w = Math.min(maxW, maxH * ratio), h = w / ratio, F = 0.2;
  const g = new THREE.Group();
  g.add(buildFrame(w, h, F));
  const cv = live ? new THREE.Mesh(new THREE.PlaneGeometry(w, h), live.material) : canvasMesh(texture, w, h);
  cv.position.z = F * 0.06; g.add(cv);
  if (live) { live.z = -st.pos / PX; liveArts.push(live); cv.userData.noMerge = true;
    live.material.transparent = true; cv.renderOrder = 7.5; }      // painted after the sun patches, so sunlight on the wall never washes out a glowing picture
  // brass picture light: wall plate, swan-neck arm, half-round hood
  const ly = h / 2 + F + 0.2, lw = w * 0.55;
  add(g, new THREE.RoundedBoxGeometry(0.09, 0.14, 0.02, 2, 0.008), M.brass, 0, h / 2 + F + 0.04, 0.01);
  const arm = new THREE.CubicBezierCurve3(new THREE.Vector3(0, h / 2 + F + 0.04, 0.02), new THREE.Vector3(0, h / 2 + F + 0.2, 0.02),
                                          new THREE.Vector3(0, ly + 0.03, 0.12), new THREE.Vector3(0, ly + 0.02, 0.26));
  add(g, new THREE.TubeGeometry(arm, 16, 0.009, 8), M.brass);
  const hood = add(g, new THREE.CylinderGeometry(0.045, 0.045, lw, 24, 1, false, 0, Math.PI), M.brass, 0, ly, 0.26);
  hood.rotation.z = Math.PI / 2; hood.rotation.x = Math.PI / 2 + 0.5;
  for (const sx of [-1, 1]) add(g, new THREE.CylinderGeometry(0.048, 0.048, 0.006, 24), M.brass, sx * lw / 2, ly, 0.26).rotation.z = Math.PI / 2;
  add(g, box(lw * 0.97, 0.01, 0.035), M.lensSoft, 0, ly - 0.025, 0.27);
  frameShadow(g, w, h, F, 0.0065);
  { const np = namePlate(st.p.title || '', st.p.plate || ''); np.position.set(0, -h / 2 - F - 0.17, 0.02); g.add(np); }
  g.position.set(st.side * (half - 0.03), A.eye + st.artYm, -st.pos / PX);
  g.rotation.y = -st.side * Math.PI / 2;
  scene.add(g);
  st.w = (w + 2 * F) * PX; st.h = (h + 2 * F) * PX;
  st.frame = g;
  mergeStatic(g, false);
  g.traverse(o => { if (o.isMesh) { o.castShadow = o.material === M.giltCarved; o.receiveShadow = true; } });   // the frame casts; the picture-light hood doesn't
  addProxy(g, w + 2 * F, h + 2 * F, 0.1, st);
  if (renderer) requestShadow();
}

/* ── Lights ──
   Kept deliberately few (every light costs on every pixel): two spotlights that
   follow you to the nearest paintings, two candle lights on the nearest sconces,
   and the grand room's spotlight and chandelier. Shadows are rendered only when
   a light moves, not every frame. Sconce glows and the vault uplight are faked. */
let shadowDirty = 0;   // time a shadow refresh was requested (0 = none)
function requestShadow() { if (!shadowDirty) shadowDirty = performance.now(); }
let spotPool = [], fillPool = [], finaleSpot, chandLight, hemi, statueSpot, statueBounce, statueFor = null;
function shadowed(light, size) {
  if (!Q.shadows) return;
  light.castShadow = true;
  light.shadow.mapSize.set(size, size);
  light.shadow.bias = -0.0004; light.shadow.normalBias = 0.02;
  light.shadow.camera.near = 0.5; light.shadow.camera.far = 16;
  light.shadow.radius = 3;
}
function buildLights(L, room) {
  hemi = new THREE.HemisphereLight(0xfff0dc, 0x4a2e1a, 0.2); scene.add(hemi);
  for (let i = 0; i < 2; i++) {
    const s = new THREE.SpotLight(0xffe7cc, 110, 16, 0.29, 0.55, 1);
    shadowed(s, 1024);
    scene.add(s); scene.add(s.target); spotPool.push(s);
  }
  finaleSpot = new THREE.SpotLight(0xffd6a4, 300, 22, 0.3, 0.85, 2);
  finaleSpot.position.set(0, room.springY + 0.5, room.z1 + 9);
  finaleSpot.target.position.set(0, A.finaleArt.cy, room.z1);
  shadowed(finaleSpot, 1024);
  scene.add(finaleSpot, finaleSpot.target);
  sunLight = new THREE.DirectionalLight(0xffffff, 0); scene.add(sunLight, sunLight.target);
  statueSpot = new THREE.SpotLight(0xffe6c8, 85, 14, 0.3, 0.8, 2); shadowed(statueSpot, 2048);
  statueSpot.shadow.bias = -0.0004; statueSpot.shadow.normalBias = 0.02; statueSpot.shadow.radius = 2; scene.add(statueSpot, statueSpot.target);
  statueBounce = new THREE.PointLight(0xffc89a, 3.2, 3.5, 2); scene.add(statueBounce);   // warm light bounced up from the floor
  chandLight = new THREE.PointLight(0xffc584, 75, 18, 2);
  chandLight.position.copy(L.chandelier.position).add(new THREE.Vector3(0, -0.3, 0));
  scene.add(chandLight);
}

// Move the pooled lights to the pieces and sconces nearest the camera.
const spotFor = [];
function updateLights(L, camZ) {
  const half = A.hallW / 2;
  const sts = L.stations.slice().sort((a, b) => Math.abs(-a.pos / PX - camZ) - Math.abs(-b.pos / PX - camZ));
  spotPool.forEach((s, i) => {
    const st = sts[i];
    if (!st) { s.intensity = 0; return; }
    if (spotFor[i] !== st) {
      spotFor[i] = st;
      const z = -st.pos / PX, y = A.eye + st.artYm;
      s.position.set(-st.side * 0.7, A.wallH + A.corniceH + A.vaultR - 0.6, z + 0.5);   // from the far side of the spine, so it lands frontally
      s.target.position.set(st.side * half, y - 0.3, z);
      s.target.updateMatrixWorld();
      requestShadow();
    }
    s.intensity = 110 * (st === hoverSt ? 1.25 : 1);
  });
  // one spotlight follows you to the nearest statue: light from high and in front, so the folds cast shadows
  if (statueSpot && statuesPlaced.length) {
    const sp = statuesPlaced.reduce((a, b) => Math.abs(b.z - camZ) < Math.abs(a.z - camZ) ? b : a);
    if (sp !== statueFor) {
      statueFor = sp;
      // from high and ~45° off to the side, so the carving reads in raking light
      const fx = -sp.side || 1;                           // the statue faces this way across the room
      statueSpot.position.set(sp.x + fx * 2.0, Math.max(6.0, sp.y + sp.h + 3.6), sp.z + 2.0);
      statueBounce.position.set(sp.x + fx * 0.9, sp.y - 0.35, sp.z);
      statueSpot.target.position.set(sp.x, sp.y + sp.h * 0.55, sp.z); statueSpot.target.updateMatrixWorld();
      requestShadow();
    }
  }
  const sc = L.sconces.slice().sort((p, q) => Math.abs(p.z - camZ) - Math.abs(q.z - camZ));
  fillPool.forEach((p, i) => { const q = sc[i]; if (q) p.position.set(q.x, q.y + 0.25, q.z); });
}

/* ── Daylight ──
   The skylights follow the visitor's own clock. Every half minute we read the local
   time (or ?time=17:30 to preview), look up the light for that hour and set: the
   glass colour, a sun (direction, colour, strength), soft beams falling through the
   glass, the pane pattern where they land, the sky fill, and how much the candles
   and cove lights carry the room. Night keeps only the gallery's own lights. */
// Light by the sun's real height in the sky (degrees): sky glass rgb, sun rgb, sun strength, beams, daylight fill, candlelight share.
const SUN_KEYS = [
  [-90, [0.004, 0.006, 0.016], [0, 0, 0],         0,    0,    0,    1],
  [-12, [0.004, 0.006, 0.016], [0, 0, 0],         0,    0,    0,    1],
  [-6,  [0.03, 0.035, 0.09],   [0, 0, 0],         0,    0,    0.03, 0.95],
  [-2,  [0.3, 0.16, 0.2],      [1.0, 0.34, 0.2],  0.12, 0.05, 0.06, 0.88],
  [1,   [0.62, 0.3, 0.3],      [1.0, 0.34, 0.2],  0.45, 0.3,  0.1,  0.8],
  [5,   [1.8, 0.62, 0.26],     [1.0, 0.46, 0.2],  1.6,  0.8,  0.2,  0.6],
  [12,  [2.3, 1.05, 0.38],     [1.0, 0.6, 0.28],  2.6,  0.85, 0.32, 0.45],
  [25,  [1.9, 1.55, 1.1],      [1.0, 0.82, 0.6],  2.8,  0.4,  0.44, 0.36],
  [45,  [1.8, 1.85, 1.9],      [1.0, 0.92, 0.82], 3.0,  0.2,  0.5,  0.32],
  [90,  [1.9, 1.98, 2.1],      [1.0, 0.96, 0.9],  3.0,  0.14, 0.52, 0.32]];

// Where the visitor is, from their time zone alone (no permission prompt): the zone's city.
const ZONES = {
  'America/New_York': [40.7, -74], 'America/Chicago': [41.9, -87.6], 'America/Denver': [39.7, -105], 'America/Phoenix': [33.4, -112],
  'America/Los_Angeles': [34.05, -118.2], 'America/Anchorage': [61.2, -149.9], 'America/Halifax': [44.6, -63.6], 'America/St_Johns': [47.6, -52.7],
  'America/Toronto': [43.7, -79.4], 'America/Vancouver': [49.3, -123.1], 'America/Edmonton': [53.5, -113.5], 'America/Winnipeg': [49.9, -97.1],
  'America/Regina': [50.4, -104.6], 'America/Montreal': [45.5, -73.6], 'America/Detroit': [42.3, -83], 'America/Indiana/Indianapolis': [39.8, -86.2],
  'America/Boise': [43.6, -116.2], 'America/Mexico_City': [19.4, -99.1], 'America/Monterrey': [25.7, -100.3], 'America/Tijuana': [32.5, -117],
  'America/Cancun': [21.2, -86.8], 'America/Guatemala': [14.6, -90.5], 'America/El_Salvador': [13.7, -89.2], 'America/Costa_Rica': [9.9, -84.1],
  'America/Panama': [9, -79.5], 'America/Bogota': [4.7, -74.1], 'America/Lima': [-12, -77], 'America/Caracas': [10.5, -66.9],
  'America/Santiago': [-33.4, -70.7], 'America/Argentina/Buenos_Aires': [-34.6, -58.4], 'America/Sao_Paulo': [-23.5, -46.6],
  'America/Montevideo': [-34.9, -56.2], 'America/La_Paz': [-16.5, -68.1], 'America/Guayaquil': [-2.2, -79.9], 'America/Havana': [23.1, -82.4],
  'America/Jamaica': [18, -76.8], 'America/Puerto_Rico': [18.5, -66.1], 'America/Santo_Domingo': [18.5, -69.9], 'America/Port-au-Prince': [18.5, -72.3],
  'America/Manaus': [-3.1, -60], 'America/Asuncion': [-25.3, -57.6], 'Pacific/Honolulu': [21.3, -157.9],
  'Europe/London': [51.5, -0.1], 'Europe/Dublin': [53.35, -6.26], 'Europe/Lisbon': [38.7, -9.1], 'Europe/Madrid': [40.4, -3.7],
  'Europe/Paris': [48.86, 2.35], 'Europe/Brussels': [50.85, 4.35], 'Europe/Amsterdam': [52.37, 4.9], 'Europe/Berlin': [52.52, 13.4],
  'Europe/Zurich': [47.4, 8.5], 'Europe/Rome': [41.9, 12.5], 'Europe/Vienna': [48.2, 16.4], 'Europe/Prague': [50.1, 14.4],
  'Europe/Warsaw': [52.2, 21], 'Europe/Budapest': [47.5, 19], 'Europe/Stockholm': [59.3, 18.1], 'Europe/Oslo': [59.9, 10.75],
  'Europe/Copenhagen': [55.7, 12.6], 'Europe/Helsinki': [60.2, 24.9], 'Europe/Athens': [37.98, 23.7], 'Europe/Istanbul': [41, 29],
  'Europe/Bucharest': [44.4, 26.1], 'Europe/Kiev': [50.45, 30.5], 'Europe/Kyiv': [50.45, 30.5], 'Europe/Moscow': [55.75, 37.6],
  'Europe/Belgrade': [44.8, 20.5], 'Europe/Sofia': [42.7, 23.3], 'Europe/Zagreb': [45.8, 16], 'Europe/Minsk': [53.9, 27.6],
  'Europe/Riga': [56.9, 24.1], 'Europe/Vilnius': [54.7, 25.3], 'Europe/Tallinn': [59.4, 24.75], 'Europe/Luxembourg': [49.6, 6.1],
  'Europe/Monaco': [43.7, 7.4], 'Europe/Malta': [35.9, 14.5], 'Atlantic/Reykjavik': [64.1, -21.9], 'Atlantic/Canary': [28.1, -15.4],
  'Atlantic/Azores': [37.7, -25.7], 'Africa/Cairo': [30, 31.2], 'Africa/Lagos': [6.5, 3.4], 'Africa/Johannesburg': [-26.2, 28],
  'Africa/Nairobi': [-1.3, 36.8], 'Africa/Casablanca': [33.6, -7.6], 'Africa/Algiers': [36.75, 3.05], 'Africa/Tunis': [36.8, 10.2],
  'Africa/Accra': [5.6, -0.2], 'Africa/Addis_Ababa': [9, 38.75], 'Africa/Khartoum': [15.5, 32.5], 'Africa/Dar_es_Salaam': [-6.8, 39.3],
  'Africa/Kinshasa': [-4.3, 15.3], 'Africa/Abidjan': [5.3, -4], 'Africa/Dakar': [14.7, -17.4], 'Africa/Maputo': [-25.9, 32.6],
  'Africa/Harare': [-17.8, 31], 'Africa/Lusaka': [-15.4, 28.3], 'Africa/Kampala': [0.35, 32.6], 'Africa/Luanda': [-8.8, 13.2],
  'Africa/Tripoli': [32.9, 13.2], 'Asia/Dubai': [25.2, 55.3], 'Asia/Riyadh': [24.7, 46.7], 'Asia/Tehran': [35.7, 51.4],
  'Asia/Baghdad': [33.3, 44.4], 'Asia/Jerusalem': [31.8, 35.2], 'Asia/Beirut': [33.9, 35.5], 'Asia/Amman': [31.95, 35.9],
  'Asia/Kuwait': [29.4, 48], 'Asia/Qatar': [25.3, 51.5], 'Asia/Bahrain': [26.2, 50.6], 'Asia/Muscat': [23.6, 58.4],
  'Asia/Karachi': [24.9, 67], 'Asia/Kolkata': [28.6, 77.2], 'Asia/Calcutta': [28.6, 77.2], 'Asia/Kathmandu': [27.7, 85.3],
  'Asia/Dhaka': [23.8, 90.4], 'Asia/Colombo': [6.9, 79.9], 'Asia/Bangkok': [13.75, 100.5], 'Asia/Ho_Chi_Minh': [10.8, 106.7],
  'Asia/Jakarta': [-6.2, 106.8], 'Asia/Singapore': [1.35, 103.8], 'Asia/Kuala_Lumpur': [3.1, 101.7], 'Asia/Manila': [14.6, 121],
  'Asia/Hong_Kong': [22.3, 114.2], 'Asia/Shanghai': [31.2, 121.5], 'Asia/Taipei': [25, 121.5], 'Asia/Seoul': [37.6, 127],
  'Asia/Tokyo': [35.7, 139.7], 'Asia/Tashkent': [41.3, 69.3], 'Asia/Almaty': [43.2, 76.9], 'Asia/Kabul': [34.5, 69.2],
  'Asia/Yangon': [16.8, 96.2], 'Asia/Baku': [40.4, 49.9], 'Asia/Tbilisi': [41.7, 44.8], 'Asia/Yerevan': [40.2, 44.5],
  'Asia/Ulaanbaatar': [47.9, 106.9], 'Asia/Vladivostok': [43.1, 131.9], 'Asia/Yekaterinburg': [56.8, 60.6], 'Asia/Novosibirsk': [55, 82.9],
  'Australia/Sydney': [-33.9, 151.2], 'Australia/Melbourne': [-37.8, 145], 'Australia/Brisbane': [-27.5, 153], 'Australia/Perth': [-31.95, 115.9],
  'Australia/Adelaide': [-34.9, 138.6], 'Australia/Darwin': [-12.5, 130.8], 'Australia/Hobart': [-42.9, 147.3],
  'Pacific/Auckland': [-36.85, 174.8], 'Pacific/Fiji': [-18.1, 178.4], 'Pacific/Guam': [13.4, 144.8] };
const PLACE = (() => {
  let tz = 'UTC';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) {}
  const q = new URLSearchParams(location.search).get('tz');
  if (q) tz = q;
  if (ZONES[tz]) return { tz, lat: ZONES[tz][0], lon: ZONES[tz][1], city: tz.split('/').pop().replace(/_/g, ' '), exact: true };
  // Unknown zone: longitude from the standard (non-DST) UTC offset, latitude from the region.
  const y = new Date().getFullYear();
  const std = Math.max(new Date(y, 0, 1).getTimezoneOffset(), new Date(y, 6, 1).getTimezoneOffset());
  const region = { America: 38, Europe: 48, Africa: 5, Asia: 30, Australia: -30, Pacific: -15, Atlantic: 35, Indian: -10, Antarctica: -75 }[tz.split('/')[0]];
  return { tz, lat: region == null ? 35 : region, lon: -std / 60 * 15, city: tz.includes('/') ? tz.split('/').pop().replace(/_/g, ' ') : '', exact: false };
})();

// Sun position (NOAA-style approximation, good to a fraction of a degree). Azimuth from north, clockwise.
function sunPosition(date, lat, lon) {
  const rad = Math.PI / 180, n = date.getTime() / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, eps = (23.439 - 0.0000004 * n) * rad;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const ha = (gmst * 15 + lon) * rad - ra, la = lat * rad;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));
  return { el: el / rad, az: ((az / rad) + 360) % 360 };
}

// Wall-clock hour and minute of a moment in the visitor's zone.
function wallTime(d) {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: PLACE.tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(d);
    const g = t => +p.find(x => x.type === t).value;
    return { h: g('hour') % 24, m: g('minute') };
  } catch (e) { return { h: d.getHours(), m: d.getMinutes() }; }
}
// The moment to light: now, or ?time=17:30 (today, on the visitor's clock) to preview.
function localMoment() {
  const q = new URLSearchParams(location.search).get('time');
  const now = new Date();
  if (q && /^\d{1,2}(:\d{2})?$/.test(q)) {
    const [h, m] = q.split(':').map(Number), w = wallTime(now);
    return { d: new Date(now.getTime() + ((h * 60 + (m || 0)) - (w.h * 60 + w.m)) * 60000), preview: true };
  }
  return { d: now, preview: false };
}
function dayState(d) {
  const { el, az } = sunPosition(d, PLACE.lat, PLACE.lon);
  const rising = sunPosition(new Date(d.getTime() + 600000), PLACE.lat, PLACE.lon).el > el;
  let i = 0; while (i < SUN_KEYS.length - 2 && SUN_KEYS[i + 1][0] <= el) i++;
  const a = SUN_KEYS[i], b = SUN_KEYS[i + 1], t = Math.min(1, Math.max(0, (el - a[0]) / (b[0] - a[0])));
  const mix = (x, y) => Array.isArray(x) ? x.map((v, k) => v + (y[k] - v) * t) : x + (y - x) * t;
  const [, sky, sunC, sunI, beams, fill, night] = a.map((v, k) => k ? mix(v, b[k]) : v);
  // scene axes: -z north, +x east, +y up
  const e = Math.max(el, 0) * Math.PI / 180, z = az * Math.PI / 180;
  const dir = new THREE.Vector3(Math.sin(z) * Math.cos(e), Math.sin(e), -Math.cos(z) * Math.cos(e)).normalize();
  const wt = wallTime(d), hr = wt.h + wt.m / 60;
  const phase = el < -12 ? 'Night' : el < -6 ? (rising ? 'Before dawn' : 'Late dusk') : el < -0.8 ? (rising ? 'Dawn' : 'Dusk')
    : el < 4 ? (rising ? 'Sunrise' : 'Sunset') : el < 12 ? (rising ? 'Morning light' : 'Golden hour')
    : (hr >= 11 && hr < 14) ? 'Midday' : rising ? 'Morning' : 'Afternoon';
  return { sky, sunC, sunI, dir, beams, fill, night, phase, el };
}

let sunLight, beamMesh, patchMesh, dayTimer = -1, dayNow = null;
const beamMat = new THREE.ShaderMaterial({
  uniforms: { color: { value: new THREE.Color() }, strength: { value: 0 }, time: { value: 0 } },
  vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
  fragmentShader: `uniform vec3 color; uniform float strength, time; varying vec2 vUv; varying vec3 vW;
    void main(){
      float ux = clamp(vUv.x, 0.0, 1.0);
      float edge = smoothstep(0.0, 0.5, ux) * smoothstep(1.0, 0.5, ux);   // soft sides; can never go negative (no NaN on real GPUs)
      edge *= edge;
      float fall = mix(1.0, 0.18, vUv.y);
      float dust = 0.82 + 0.18 * sin(vW.x * 3.1 + vW.z * 2.3 + time * 0.35) * sin(vW.y * 4.7 - time * 0.27);
      gl_FragColor = vec4(max(color * strength * edge * fall * dust, vec3(0.0)), 1.0);
    }`,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
function paneTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256);
  g.filter = 'blur(6px)'; g.fillStyle = '#fff';
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) g.fillRect(22 + i * 54, 26 + j * 70, 46, 60);
  return new THREE.CanvasTexture(c);
}
const patchMat = new THREE.MeshBasicMaterial({ map: paneTexture(), color: new THREE.Color(), transparent: true, blending: THREE.AdditiveBlending,
  depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });

// Beams of sun through the glass: for each glass bay a soft prism from the glass to
// where the light lands (floor, or a wall when the sun is low), plus the pane pattern there.
function rebuildBeams(dir) {
  const bp = [], bu = [], pp = [], pu = [];
  if (dir.y > 0.03) {
    const hz = new THREE.Vector2(dir.x, dir.z); const hl = hz.length() || 1;
    const el = Math.max(Math.asin(Math.min(1, dir.y)), 0.95);   // ≥ ~54°: low sun still reaches the floor
    const d = new THREE.Vector3(-dir.x / hl * Math.cos(el), -Math.sin(el), -dir.z / hl * Math.cos(el));
    if (baked) { const s = GalleryHall.sun; s.dir.value.copy(d); skies.slice(0, 2).forEach((S, i) => { s.box.value[i].set(S.r, S.springY, S.z0, S.z1); s.half.value.setComponent(i, S.r * Math.sin(S.phi) - 0.15); }); }
    for (const S of skies) {
      const xw = S.r * Math.sin(S.phi) - 0.15;
      for (let z = S.z0 - 0.6; z - 1.8 > S.z1 + 0.2; z -= 2.4) for (const [xa, xb] of [[-xw, -0.3], [0.3, xw]]) {
        const yA = S.springY + Math.sqrt(S.r * S.r - xa * xa), yB = S.springY + Math.sqrt(S.r * S.r - xb * xb);
        const T = [[xa, yA, z], [xb, yB, z], [xb, yB, z - 1.8], [xa, yA, z - 1.8]].map(p => new THREE.Vector3(...p));
        // where does the centre ray land?
        const c = T.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(0.25);
        const tFloor = (c.y - 0.01) / -d.y;
        const wallX = Math.sign(d.x || 1) * (S.halfW - 0.06);
        const tWall = Math.abs(d.x) > 1e-4 ? (wallX - c.x) / d.x : Infinity;
        const onWall = tWall > 0 && tWall < tFloor;
        const hit = p => { const t = onWall ? (wallX - p.x) / d.x : (p.y - 0.01) / -d.y; return p.clone().addScaledVector(d, t); };
        const B = T.map(hit);
        const cz = B.reduce((a2, p) => a2 + p.z, 0) / 4;
        if (cz > S.z0 - 0.2 || cz < S.z1 + 0.2 || B.some(p => p.y < -0.05)) continue;
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          for (const [p, u] of [[T[i], [0, 0]], [T[j], [1, 0]], [B[j], [1, 1]], [T[i], [0, 0]], [B[j], [1, 1]], [B[i], [0, 1]]]) { bp.push(p.x, p.y, p.z); bu.push(...u); }
        }
        for (const [p, u] of [[B[0], [0, 0]], [B[1], [1, 0]], [B[2], [1, 1]], [B[0], [0, 0]], [B[2], [1, 1]], [B[3], [0, 1]]]) { pp.push(p.x, p.y, p.z); pu.push(...u); }
      }
    }
  }
  const mk = (pos, uv) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); return g; };
  if (!beamMesh) { beamMesh = new THREE.Mesh(mk(bp, bu), beamMat); beamMesh.renderOrder = 8; beamMesh.frustumCulled = false; scene.add(beamMesh); }
  else { beamMesh.geometry.dispose(); beamMesh.geometry = mk(bp, bu); }
  if (!patchMesh) { patchMesh = new THREE.Mesh(mk(pp, pu), patchMat); patchMesh.renderOrder = 7; patchMesh.frustumCulled = false; scene.add(patchMesh); }
  else { patchMesh.geometry.dispose(); patchMesh.geometry = mk(pp, pu); }
  patchMesh.visible = !baked;              // the modelled hall catches the sun itself (GalleryHall.sunny)
}

const _c = new THREE.Color();
/* ── The hall from Blender ──
   buildHall and buildRoom have just run, so the lamps, statues, urns, skylights and click targets are all in place;
   here their plain marble and gilding is lifted out and the modelled, light-baked version set down in its stead. */
let baked = false;
const LITBYSTATUE = new Set(['floor', 'niche', 'carrara', 'portoroBlock', 'wall', 'paper', 'damask', 'dado', 'goldSmooth']);
const HALL_SPEC = { gold: 1.7, goldSmooth: 1.7, giltCarved: 1.7, giltLeaf: 1.8, brass: 1.5, patina: 1.2, goldInlay: 1.4, bronzeDark: 0.8 };   // the panoramas are the real thing, so metal needs little help
const hallMats = {}, tiny = [];             // tiny: carving too fine to make out in the polished floor, so the mirror skips it
function hallMaterial(name) {
  if (hallMats[name]) return hallMats[name];
  const std = (o) => new THREE.MeshStandardMaterial(o), glide = Q.reflections;
  const own = {
    wall: () => std({ map: tex('wall_marble.jpg'), roughness: 0.34 }), wall2: () => std({ map: tex('wall_marble.jpg'), roughness: 0.34, side: THREE.DoubleSide }),
    dado: () => std({ map: tex('portoro.jpg'), roughness: 0.16 }), coffer: () => std({ color: 0xe9dcc4, roughness: 0.85 }),
    paper: () => std({ map: tex(WALL.hall.file), bumpMap: tex(WALL.hall.file, 1, 1, false), bumpScale: 0.0016, roughness: 0.86 }), damask: () => std({ map: tex('damask.jpg'), roughness: 0.62 }),
    floor: () => std({ map: tex('floor_marble.jpg'), roughness: 0.14, transparent: glide, opacity: glide ? 0.8 : 1 }),
    band: () => std({ map: tex('portoro.jpg'), roughness: 0.12, transparent: glide, opacity: glide ? 0.86 : 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    lampStrip: () => new THREE.MeshBasicMaterial({ color: new THREE.Color(1.25, 1.05, 0.8) }),
  }[name];
  const m = own ? own() : M[name].isMeshBasicMaterial ? M[name] : M[name].clone();
  m.name = name; if (m.isMeshStandardMaterial) { m.vertexColors = false; m.envMapIntensity = HALL_SPEC[name] || 1; }
  return (hallMats[name] = m);
}
function layFloor(name, geo, z, flip) {          // world position decides the tile, so the pattern runs unbroken from the doors to the arch
  const p = geo.attributes.position, uv = geo.attributes.uv = geo.attributes.uv.clone(), room = z <= L.hallEndZ + 1e-6, w = room ? A.room.w : A.hallW, from = room ? L.hallEndZ : L.entryZ;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) * (flip ? -1 : 1), wz = p.getZ(i) + z; if (name === 'floor') uv.setXY(i, (x + w / 2) / 2.4, (from - wz) / 2.4); else uv.setY(i, (from - wz) / 2.2); }
}
function useBakedHall() {
  const H = GalleryHall; H.shadows = Q.shadows;
  M.statue.envMapIntensity *= 1.4; M.carrara.envMapIntensity *= 1.4;          // statues and urns are not in the bake: the brighter room around them has to come from its reflection
  for (const k in M) if (M[k].isMeshStandardMaterial && !M[k].transparent) H.sunny(M[k]);      // statues, urns and frames stand in the same sun
  const gone = new Set(['shadow', 'glow', 'aoEdge', 'flute', 'giltLeaf', 'giltCarved']), out = [];
  for (const k in H.parts) for (const m of H.parts[k].meshes) gone.add(m.mat);
  for (const o of [L.finale.frame, L.finale.mesh]) o.traverse(q => { q.userData.keep = true; });
  for (const g of [L.hallGroup, L.roomGroup]) g.traverse(o => { if (o.isMesh && !o.isInstancedMesh && !o.userData.keep && (gone.has(o.material.name) || coveMats.includes(o.material))) out.push(o); });
  for (const o of out) { o.parent.remove(o); o.geometry.dispose(); }
  floorMats.length = 0;
  const opt = { matt: new Set(['coffer', 'plaster', 'paint']), floor: layFloor, dress(o, m) {
    o.matrixAutoUpdate = false; o.userData.noMerge = true;
    if (m.mat === 'floor' || m.mat === 'band') { o.renderOrder = 1; if (!floorMats.includes(o.material)) floorMats.push(o.material); }
    if (m.mat === 'medallion') o.renderOrder = 2;
    if (m.mat === 'giltLeaf' || m.mat === 'patina' || m.mat === 'velvet' || (m.mat === 'plaster' && m.kind === 'vx')) tiny.push(o);
  } };
  L.baked = [H.build('entry', hallMaterial, -L.boundaries[0] / PX, false, opt), ...L.stations.map((st, k) => H.build('bay', hallMaterial, -L.boundaries[k] / PX, st.side < 0, opt)), H.build('room', hallMaterial, L.hallEndZ, false, opt)];
  for (const b of L.baked) scene.add(b);
  { const f = L.finale, g = new THREE.Group(); g.position.copy(f.mesh.position); L.roomGroup.add(g); frameShadow(g, f.w / PX - 0.72, f.h / PX - 0.72, 0.36, L.hallEndZ - A.room.len + 0.0235 - g.position.z); }
  for (const s of [...spotPool, finaleSpot]) s.castShadow = false;      // their shadows are in the bake; only the statue's moves
}

// How strongly each baked light shines at this hour. The bake was made with glass of brightness 1, so its colour goes straight in.
let envAt = -1;
function mixBaked(st, candle, sun) {
  const l = GalleryHall.light;
  l.sky.value.setRGB(st.sky[0] * 0.93, st.sky[1], st.sky[2] * 1.12).multiplyScalar(BAKE.sky); l.lamp.value.setRGB(...BAKE.tint).multiplyScalar(BAKE.lamp * candle ** 2.4); l.sun.value.copy(sun).multiplyScalar(st.sunI * BAKE.sun);
  GalleryHall.sun.color.value.copy(sun).multiplyScalar(st.dir.y > 0.03 ? st.sunI * BAKE.ray : 0);
  const Y = c => 0.3 * c.r + 0.5 * c.g + 0.2 * c.b;
  l.level.value = Math.max(0.02, (0.14 * Y(l.sky.value) + 0.22 * Y(l.lamp.value) + 0.02 * Y(l.sun.value)) * BAKE.open);
  const key = l.sky.value.r * 7 + l.sky.value.b * 3 + candle + l.sun.value.r;
  if (Math.abs(key - envAt) > 0.004) { envAt = key; scene.environment = GalleryHall.reflect(renderer); }
}
const BAKE = { sky: 0.52, lamp: 1.15, tint: [0.92, 1.12, 1.36], sun: 0.35, ray: 1.35, open: 0.8 };      // tint: the bake's lamps are a deep amber; this brings them back to candlelight

function applyDaylight(force) {
  const { d, preview } = localMoment();
  const wt = wallTime(d), h = wt.h + wt.m / 60;
  const st = dayState(d);
  const same = dayNow && Math.abs(dayNow.h - h) < 0.005;
  if (same && !force) return;
  dayNow = { h, ...st };
  M.sky.color.setRGB(...st.sky);
  if (L.oculus) L.oculus.material.color.setRGB(st.sky[0] * 0.9 + 0.05, st.sky[1] * 0.85 + 0.03, st.sky[2] * 0.75 + 0.02);
  _c.setRGB(...st.sunC);
  sunLight.color.copy(_c); sunLight.intensity = st.sunI * 0.45;
  sunLight.position.copy(st.dir).multiplyScalar(40); sunLight.target.position.set(0, 0, 0);
  beamMat.uniforms.color.value.copy(_c); beamMat.uniforms.strength.value = st.beams * st.sunI * 0.13;
  patchMat.color.copy(_c).multiplyScalar(st.sunI * 0.32);
  hemi.intensity = 0.2 + st.fill * 0.55;
  hemi.color.setRGB(0.6 + st.sky[0] * 0.2, 0.55 + st.sky[1] * 0.2, 0.5 + st.sky[2] * 0.22);
  const candle = 0.45 + 0.55 * st.night;
  M.glow.color.setRGB(0.3 * candle, 0.17 * candle, 0.075 * candle);
  for (const m of coveMats) m.color.setScalar(0.35 + 0.65 * st.night);
  if (baked) mixBaked(st, candle, _c);
  for (const p of fillPool) p.intensity = 7 * candle;
  scene.fog.color.setRGB(0.11 + st.fill * 0.12, 0.07 + st.fill * 0.1, 0.045 + st.fill * 0.08);
  grade.uniforms.exposure.value = 1.15 * (1 - 0.3 * Math.max(0, st.night - 0.5) * 2);
  rebuildBeams(st.dir);
  // HUD chip
  const el = document.getElementById('tod');
  if (el) {
    const hh = Math.floor(h) % 24, mm = Math.floor((h % 1) * 60);
    const t12 = `${(hh % 12) || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'am' : 'pm'}`;
    el.querySelector('span').textContent = `${t12} · ${st.phase}${PLACE.city ? ' · ' + PLACE.city : ''}${preview ? ' (preview)' : ''}`;
    el.title = `Skylights follow the real sun over ${PLACE.city || PLACE.tz} (from your time zone). Sun ${st.el.toFixed(0)}° above the horizon.`;
    el.dataset.phase = st.night > 0.85 ? 'night' : st.sunI > 1.8 ? 'day' : 'dusk';
  }
}

/* ── Post-processing: bloom, then tone-map + grade + vignette + grain ── */
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, exposure: { value: 1.15 }, time: { value: 0 }, res: { value: new THREE.Vector2(1, 1) }, vignette: { value: 0.38 }, grain: { value: 0.028 }, fade: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float exposure, time, vignette, grain, fade; uniform vec2 res; varying vec2 vUv;
    vec3 aces(vec3 x){ const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14; return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.,1.); }
    void main(){
      vec2 d = vUv - 0.5; float r2 = dot(d, d);
      vec3 col;
      col = texture2D(tDiffuse, vUv).rgb;   // no colour fringing: it tinted bright lamps red and green
      col = aces(col * exposure);
      col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
      // warm, slightly golden grade; deeper, richer shadows
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, col * vec3(1.03, 1.0, 0.95), 0.25);
      col *= mix(vec3(0.965, 1.0, 1.05), vec3(1.0, 1.0, 0.99), smoothstep(0.0, 0.45, l));   // shadows lean cool, as skylight does, so the lamps read as warm
      col = mix(vec3(l), col, 1.06);
      col = col * col * (3.0 - 2.0 * col) * 0.42 + col * 0.58;
      float v = smoothstep(0.85, 0.2, length(d * vec2(1.0, 0.9)));
      col *= mix(1.0 - vignette, 1.0, v);
      float n = fract(sin(dot(vUv * res + fract(time) * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * grain;
      gl_FragColor = vec4(col * fade, 1.0);
    }`
};

/* ── Public API ── */
let L = null, hoverSt = null;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();

function init(container, layout, onProgress) {
  L = layout;
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  scale = Math.min(devicePixelRatio || 1, Q.startScale);
  renderer.setPixelRatio(scale);
  renderer.shadowMap.enabled = Q.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // with shadow.radius this looks the same as PCFSoft at lower cost
  renderer.shadowMap.autoUpdate = false;
  renderer.setSize(innerWidth, innerHeight);
  renderer.physicallyCorrectLights = true;
  renderer.outputEncoding = THREE.LinearEncoding;     // the grade pass does gamma
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = false;
  container.appendChild(renderer.domElement);
  maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x120c09);
  scene.fog = new THREE.FogExp2(0x1c120b, Q.low ? 0.024 : 0.026);
  camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 90);
  camera.rotation.order = 'YXZ';
  clock = new THREE.Clock();

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(warmEnvironment(), 0.03).texture;

  loadMgr.onProgress = (url, n, total) => onProgress && onProgress(n / total);
  makeMaterials();
  // The Blender hall (js/hall.js). ?procedural, an old browser or a failed download gives the hall drawn by this file alone.
  const plain = /[?&]procedural/.test(location.search) || !window.GalleryHall;
  if (!plain) loadMgr.itemStart('hall');
  const hallReady = plain ? Promise.resolve(false) : GalleryHall.load(texLoader, Q.low).then(() => true, e => { console.warn('Showing the plain hall:', e.message); return false; }).then(ok => { loadMgr.itemEnd('hall'); return ok; });

  // Paintings: load each cover, hang it when it arrives.
  for (const st of L.stations) {
    st.artYm = -st.artY / PX;
    texLoader.load(st.p.cover || 'tex/finale.jpg', t => { t.encoding = THREE.sRGBEncoding; t.anisotropy = maxAniso; hangPainting(st, t); },
      undefined, () => hangPainting(st, placeholderTexture(st.p)));
  }
  hallReady.then(ok => { baked = ok; buildHall(L); texLoader.load(L.finale.p.cover || 'tex/finale.jpg', t => {
    t.encoding = THREE.sRGBEncoding; t.anisotropy = maxAniso;
    const room = buildRoom(L, t); buildLights(L, room);
    if (baked) useBakedHall();
    mergeStatic(L.hallGroup); mergeStatic(L.roomGroup); mergeStatic(L.chandelier, false); mergeStatic(L.bench, false);
    instanceFlames();
    // ceilings, vaults and cornices never sit in a frame/statue/bench shadow: skip the shadow lookups there
    for (const grp of [L.hallGroup, L.roomGroup]) grp.traverse(o => { if (o.isMesh && o.material.blending !== THREE.AdditiveBlending) o.receiveShadow = !o.material.userData.noShadow && o.position.y < 6.2; });
    if (baked) for (const b of L.baked) b.traverse(o => { if (o.isMesh) o.receiveShadow = LITBYSTATUE.has(o.name); });
    renderer.shadowMap.needsUpdate = true;
    applyDaylight(true);
    prewarm();                                    // compile shaders and upload textures now, not on the first steps
    ready = true;
  }); });

  if (Q.reflections) {
    const total = (L.entryZ - L.hallEndZ) + A.room.len;
    const zc = (L.entryZ + L.hallEndZ - A.room.len) / 2;
    reflector = new THREE.Reflector(new THREE.PlaneGeometry(A.room.w, total), {
      clipBias: 0.003, textureWidth: Math.floor(innerWidth * 0.4), textureHeight: Math.floor(innerHeight * 0.4), color: 0x8a8580 });
    reflector.rotation.x = -Math.PI / 2; reflector.position.set(0, -0.001, zc);
    scene.add(reflector);
    const mirror = reflector.onBeforeRender;       // the floor sees the light statues, never the 90,000-triangle ones
    reflector.onBeforeRender = function (...a) {
      const was = statueMeshes.map(m => m.geometry); statueMeshes.forEach(m => { m.geometry = m.userData.light; }); tiny.forEach(o => { o.visible = false; });
      mirror.apply(this, a); tiny.forEach(o => { o.visible = true; }); statueMeshes.forEach((m, i) => { m.geometry = was[i]; });
    };
  }

  const ctx = renderer.getContext();
  const canHalf = renderer.capabilities.isWebGL2 && (renderer.extensions.get('EXT_color_buffer_float') || renderer.extensions.get('EXT_color_buffer_half_float'));
  const rtOpts = { type: canHalf ? THREE.HalfFloatType : THREE.UnsignedByteType, format: THREE.RGBAFormat };
  let rt;
  if (renderer.capabilities.isWebGL2 && !Q.low) { rt = new THREE.WebGLMultisampleRenderTarget(innerWidth, innerHeight, rtOpts); rt.samples = 4; rt.stencilBuffer = true; }      // three r128 gives a multisampled buffer 16-bit depth unless it also has a stencil; 24 bits stop far surfaces flickering through each other
  else { rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, rtOpts); rt.stencilBuffer = true; }
  composer = new THREE.EffectComposer(renderer, rt);
  composer.addPass(new THREE.RenderPass(scene, camera));
  bloom = new THREE.UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.38, 0.55, 2.0);
  composer.addPass(bloom);
  grade = new THREE.ShaderPass(GradeShader);
  composer.addPass(grade);
  resize();
  addEventListener('resize', resize);
}
let ready = false;

// Compile every shader and upload every texture up front (again when a statue arrives),
// so nothing freezes the first time it comes into view.
let prewarmTimer = 0;
function prewarm() {
  clearTimeout(prewarmTimer);
  prewarmTimer = setTimeout(() => {
    if (!renderer) return;
    scene.traverse(o => {
      const mats = o.material ? [].concat(o.material) : [];
      for (const m of mats) for (const k of ['map', 'normalMap', 'bumpMap', 'roughnessMap', 'alphaMap'])
        if (m[k] && m[k].image && !m[k].__warm) { renderer.initTexture(m[k]); m[k].__warm = true; }
    });
    if (M.statue && M.statue.userData.tex) for (const t of M.statue.userData.tex) if (t.image) renderer.initTexture(t);
    renderer.compile(scene, camera);
  }, 60);
}

// Reflection environment: a dim warm room with a few candle-coloured light cards,
// so gilt and polished stone catch warm highlights without flooding everything with light.
function warmEnvironment() {
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.BoxGeometry(30, 14, 30), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.032, 0.02), side: THREE.BackSide })));
  const card = (w, h, x, y, z, c) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m); };
  const warm = new THREE.Color(5, 3.2, 1.6), soft = new THREE.Color(1.2, 0.8, 0.45);
  card(8, 1, 0, 6.5, -6, warm); card(8, 1, 0, 6.5, 6, warm);
  card(1.2, 3, -9, 2, 0, soft); card(1.2, 3, 9, 2, 0, soft);
  card(0.4, 0.4, -4, 3, -9, warm); card(0.4, 0.4, 4, 3, 9, warm); card(0.4, 0.4, 6, 3, -8, warm);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.18, 0.15, 0.12) }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -6.9; env.add(floor);
  return env;
}

// Merge every static mesh under root that shares a material into a single mesh:
// hundreds of mouldings, pilasters and sconces become a few dozen draw calls.
function mergeStatic(root, skipPickables = true) {
  root.updateMatrixWorld(true);
  const keep = new Set();
  if (skipPickables) for (const p of pickables) p.obj.traverse(o => keep.add(o));
  for (const f of flames) keep.add(f);
  const groups = new Map(), victims = [];
  root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || keep.has(o) || o.userData.noMerge) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (o.matrixWorld.determinant() < 0) {        // mirrored: flip winding back
      g = g.index ? g.toNonIndexed() : g;
      const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
      for (let i = 0; i < pos.count; i += 3) for (const a of [pos, nor, uv]) if (a) {
        for (let k = 0; k < a.itemSize; k++) { const t = a.array[(i + 1) * a.itemSize + k]; a.array[(i + 1) * a.itemSize + k] = a.array[(i + 2) * a.itemSize + k]; a.array[(i + 2) * a.itemSize + k] = t; }
      }
    }
    if (g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.clearGroups();
    // group by material AND by bay along the hall, so the GPU can skip what's behind you and draw near things first
    g.computeBoundingBox();
    const bb = g.boundingBox, span = bb.max.z - bb.min.z;
    const chunk = span > 8 ? 'long' : Math.floor((bb.min.z + bb.max.z) / 2 / 11);
    const key = o.material.uuid + '|' + chunk;
    if (!groups.has(key)) groups.set(key, { mat: o.material, geos: [], order: o.renderOrder });
    groups.get(key).geos.push(g);
    victims.push(o);
  });
  for (const o of victims) o.parent.remove(o);
  for (const { mat, geos, order } of groups.values()) {
    const merged = THREE.BufferGeometryUtils.mergeBufferGeometries(geos, false);
    if (!merged) continue;
    // centre each chunk on its own origin so depth sorting (near first) and culling work
    merged.computeBoundingBox();
    const c = merged.boundingBox.getCenter(new THREE.Vector3());
    merged.translate(-c.x, -c.y, -c.z);
    merged.computeBoundingSphere();
    const m = new THREE.Mesh(merged, mat); m.renderOrder = order; m.position.copy(c);
    // geometry is in world space: cancel the root's own transform
    m.applyMatrix4(new THREE.Matrix4().copy(root.matrixWorld).invert());
    root.add(m);
  }
}

// All candle flames as one instanced mesh; render() flickers them.
let flameMesh = null; const flameBase = [];
function instanceFlames() {
  const live = flames.filter(f => f.parent);
  flameMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), M.flame, live.length);
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  live.forEach((f, i) => {
    f.updateMatrixWorld(true); f.matrixWorld.decompose(p, q, sc);
    const rad = f.geometry.parameters.radius;
    flameBase.push({ p: p.clone(), r: sc.x * rad, ry: sc.y / sc.x, seed: f.userData.flicker || 0 });
    f.parent.remove(f);
  });
  scene.add(flameMesh);
}
const _fm = new THREE.Matrix4(), _fq = new THREE.Quaternion(), _fs = new THREE.Vector3();
function flickerFlames(t) {
  if (!flameMesh) return;
  flameBase.forEach((b, i) => {
    const k = 1 + Math.sin(t * 9 + b.seed) * 0.08 + Math.sin(t * 23 + b.seed * 2) * 0.05;
    _fs.set(b.r * k, b.r * b.ry * k, b.r * k);
    _fm.compose(b.p, _fq, _fs);
    flameMesh.setMatrixAt(i, _fm);
  });
  flameMesh.instanceMatrix.needsUpdate = true;
}

// Soft radial glow (warm centre fading to amber at the rim) for the oculus glass.
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), gr = g.createRadialGradient(128, 110, 10, 128, 128, 128);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.45, '#f3d9b0'); gr.addColorStop(1, '#7a5530');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t;
}

function placeholderTexture(p) {
  const c = document.createElement('canvas'); c.width = 800; c.height = 600;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 800, 600); gr.addColorStop(0, '#3b2a1c'); gr.addColorStop(1, '#120c08');
  g.fillStyle = gr; g.fillRect(0, 0, 800, 600);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t;
}

let scale = 1;
function resize() {
  if (!renderer) return;
  const dpr = scale;
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight);
  composer.setPixelRatio && composer.setPixelRatio(dpr);
  composer.setSize(innerWidth, innerHeight);
  grade.uniforms.res.value.set(innerWidth * dpr, innerHeight * dpr);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  if (reflector) reflector.getRenderTarget().setSize(Math.floor(innerWidth * 0.4 * Math.min(1, dpr)), Math.floor(innerHeight * 0.4 * Math.min(1, dpr)));
}

// Slow machine: switch the mirror floor off (it redraws the whole room) and make the floor opaque polished stone.
const floorMats = [];
function dropReflections() {
  reflector.visible = false;
  for (const m of floorMats) { m.transparent = false; m.opacity = 1; m.envMapIntensity = Math.max(m.envMapIntensity, 0.9); m.needsUpdate = true; }
}

/* Dynamic resolution: watch the real frame time and trade sharpness for smoothness.
   Aims for ~60fps; drops resolution quickly when slow, raises it slowly when there's headroom. */
let ftAvg = 16, ftN = 0, lastScaleChange = 0;
function adaptScale(dtMs, now) {
  if (dtMs > 200) return;                         // tab switch or a hitch: ignore
  ftAvg += (dtMs - ftAvg) * 0.05; ftN++;
  if (ftN < 90 || now - lastScaleChange < 2.5) return;
  if (stillFor < 0.4 && ftAvg < 30) return;       // never resize mid-walk unless it's really struggling
  const max = Math.min(devicePixelRatio || 1, Q.maxScale);
  let next = scale;
  // locked to 60 on fast screens: "holding 60" means headroom; otherwise aim for the display's own rate
  const slow = hiRefresh ? 19.5 : 21, roomy = hiRefresh ? 17.4 : 13.5;
  if (ftAvg > slow + 6 && reflector && reflector.visible && scale <= 0.8) { dropReflections(); lastScaleChange = now; ftN = 60; return; }
  if (ftAvg > slow) next = Math.max(0.6, scale * 0.88);
  else if (ftAvg < roomy && scale < max) next = Math.min(max, scale * 1.06);
  if (Math.abs(next - scale) > 0.02) { scale = next; lastScaleChange = now; resize(); }
}

// state: cam {x,y,z} px (engine space), yaw, pitch, roll (rad), focal px, head offsets px
let lastT = 0, lastPose = null, stillFor = 0, skip = false;
// Frame pacing. On 120 Hz screens (MacBook Pro, many gaming laptops) a heavy scene lands
// somewhere between 60 and 120 fps with uneven frame times, which reads as judder. A locked,
// perfectly even 60 looks smoother, so on fast displays we draw every second refresh.
const rafGaps = []; let hiRefresh = null, tick = 0, lastDrawn = 0;
function render(s) {
  if (!renderer) return;
  const t = clock.getElapsedTime();
  const dt = t - lastT; lastT = t;
  if (hiRefresh === null) {
    if (dt > 0 && dt < 0.1) rafGaps.push(dt);
    if (rafGaps.length >= 90) { const m = rafGaps.slice().sort((a, b) => a - b)[45]; hiRefresh = m < 0.0125; }
  }
  if (hiRefresh && /[?&]fps=120/.test(location.search) === false && (++tick & 1)) return;
  const drawGap = t - lastDrawn; lastDrawn = t;
  adaptScale(drawGap * 1000, t);
  // Standing still: render at half rate (breathing and candle flicker don't need 60fps).
  const pose = [s.cam.x, s.cam.y, s.cam.z, s.yaw * 300, s.pitch * 300];
  const moved = !lastPose || pose.some((v, i) => Math.abs(v - lastPose[i]) > 0.25);
  lastPose = pose;
  stillFor = moved ? 0 : stillFor + dt;
  if (stillFor > 0.6 && s.fade >= 0.99) { skip = !skip; if (skip) return; }
  camera.fov = 2 * Math.atan((innerHeight / 2) / s.focal) * 180 / Math.PI;
  camera.updateProjectionMatrix();
  camera.position.set(s.cam.x / PX, A.eye - s.cam.y / PX - s.headY / PX, s.cam.z / PX);
  camera.rotation.set(s.pitch, -s.yaw, -s.roll);
  camera.translateX(s.headX / PX);
  if (window.__cam) { const c = window.__cam; camera.position.set(c.x, c.y, c.z); camera.rotation.set(c.pitch, c.yaw, 0); } // debug only
  // Shadow maps re-render all at once; do it when you've (nearly) stopped, never mid-stride.
  if (shadowDirty && (stillFor > 0.12 || performance.now() - shadowDirty > 1600)) { renderer.shadowMap.needsUpdate = true; shadowDirty = 0; }
  if (ready) { updateLights(L, camera.position.z); if (t - dayTimer > 30) { dayTimer = t; applyDaylight(false); } beamMat.uniforms.time.value = t; }
  flickerFlames(t); statueDetail(camera.position.z);
  for (const a of liveArts) if (Math.abs(camera.position.z - a.z) < 24) a.update(t, renderer);   // only repaint while you're near it
  if (chandLight) chandLight.intensity = 60 * (1 + Math.sin(t * 7.1) * 0.025 + Math.sin(t * 13.7) * 0.02);
  grade.uniforms.time.value = t;
  grade.uniforms.fade.value = s.fade == null ? 1 : s.fade;
  renderer.info.reset();
  composer.render();
}

function pick(x, y) {
  if (!camera) return null;
  ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(proxies, false)[0];
  return hit && hit.distance < 18 ? hit.object.userData.st : null;
}

function setHover(st) { hoverSt = st; }

function stats() {
  let meshes = 0; scene.traverse(o => { if (o.isMesh) meshes++; });
  return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, meshes, programs: renderer.info.programs.length };
}

/* For tools/blender: the hall in pieces, as plain numbers. Every surface carries the name of its material;
   painted-on shadows and glows are left out, because Blender computes the real ones. */
function exportPart(kind) {
  const b = L.boundaries, sp = b[1] - b[0], keepSky = skies.length, keepCove = coveMats.length;
  const P = { ...L, part: kind, pedestals: [], sconces: [] };
  if (kind === 'entry') Object.assign(P, { entryZ: sp / PX, hallEndZ: 0, boundaries: [0], stations: [] });
  else Object.assign(P, { entryZ: 0, hallEndZ: -sp / PX, boundaries: [0], stations: [{ side: 1, pos: sp / 2 }] });
  let root;
  if (kind === 'room') {
    Object.assign(P, { hallEndZ: 0, benchZ: L.benchZ - L.hallEndZ, finale: { p: {} } });
    buildRoom(P, { image: null }); root = P.roomGroup; buildPilasterPair(root, 0, A.wallH + A.corniceH);
    for (const o of [P.finale.mesh, P.finale.frame]) o.parent.remove(o);
  } else { P.pedestals = []; const was = L; L = P; buildHall(P); L = was; root = P.hallGroup; }
  skies.length = keepSky; coveMats.length = keepCove;
  scene.remove(root); root.updateMatrixWorld(true);
  const out = [];
  root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || !o.material.name || ['aoEdge', 'aoBox', 'shadow', 'glow', 'flame'].includes(o.material.name) || o.material.blending === THREE.AdditiveBlending) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld), t = o.material.map || o.material.bumpMap, own = !M[o.material.name];
    const uv = g.attributes.uv ? Array.from(g.attributes.uv.array) : new Array(g.attributes.position.count * 2).fill(0);
    if (own && t) for (let i = 0; i < uv.length; i += 2) { uv[i] *= t.repeat.x; uv[i + 1] *= t.repeat.y; }
    out.push({ mat: o.material.name, geo: o.geometry.type, pos: Array.from(g.attributes.position.array, v => +v.toFixed(5)), nor: Array.from(g.attributes.normal.array, v => +v.toFixed(3)), uv: uv.map(v => +v.toFixed(5)) });
  });
  return { kind, length: sp / PX, meshes: out, pedestals: P.pedestals, sconces: P.sconces, benchZ: P.benchZ };
}

if (/[?&]debug/.test(location.search)) window.__dbg = { M, hallMats, BAKE, mix: () => applyDaylight(true), get grade() { return grade; } };
return { init, render, exportPart, pick, setHover, stats, A, PX, Q, get ready() { return ready; } };
})();
