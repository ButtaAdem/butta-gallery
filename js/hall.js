/*
 * The hall as modelled and lit in Blender (tools/blender).
 *
 * Three parts come from models/hall: the entry, one bay (repeated for every project, mirrored to
 * alternate sides) and the grand room. Each carries its light with it, worked out by Cycles for
 * three separate sources: `sky` (daylight through the glass), `lamp` (every lamp in the building)
 * and `sun` (what sunshine on the floor throws back up). scene.js turns the three up and down with
 * the time of day through GalleryHall.light, so one bake serves dawn, noon and night.
 */
window.GalleryHall = (() => {
'use strict';
const RIGS = ['sky', 'lamp', 'sun'], DIR = 'models/hall/';
const light = { sky: { value: new THREE.Color(0, 0, 0) }, lamp: { value: new THREE.Color(0, 0, 0) }, sun: { value: new THREE.Color(0, 0, 0) }, level: { value: 0.3 } };
let parts = null, pictures = {}, probes = {}, probeRig = null;
const envs = {};                       // where -> current reflection map
const users = { hall: [], room: [] };  // materials that reflect each place

async function part(name) {
  const r = await fetch(DIR + name + '.bin.gz'); if (!r.ok) throw new Error(name + ' ' + r.status);
  let b = await r.arrayBuffer();
  if (new Uint8Array(b, 0, 2)[0] === 0x1f) b = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const dv = new DataView(b); if (dv.getUint32(0, true) !== 0x4c4c4148) throw new Error('bad ' + name);
  const n = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 8, n))), at = 8 + n;
  for (const m of head.meshes) {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(m.n * 3), q = new Uint16Array(b, at + m.pos, m.n * 4), uq = new Uint16Array(b, at + m.uv, m.n * 2), uv = new Float32Array(m.n * 2);
    for (let i = 0; i < m.n; i++) { for (let k = 0; k < 3; k++) pos[i * 3 + k] = m.lo[k] + q[i * 4 + k] / 65535 * m.ext[k]; for (let k = 0; k < 2; k++) uv[i * 2 + k] = m.ulo[k] + uq[i * 2 + k] / 65535 * m.uext[k]; }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const four = (o, T) => new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new T(b, at + o, m.n * 4), 4), 3, 0, true);
    g.setAttribute('normal', four(m.nor, Int8Array));
    if (m.uv2 != null) g.setAttribute('uv2', new THREE.BufferAttribute(new Uint16Array(b, at + m.uv2, m.n * 2), 2, true));
    if (m.sky != null) for (const w of RIGS) g.setAttribute('l_' + w, four(m[w], Uint8Array));
    g.setIndex(new THREE.BufferAttribute(m.n > 65535 ? new Uint32Array(b, at + m.idx, m.ni) : new Uint16Array(b, at + m.idx, m.ni), 1));
    g.computeBoundingBox(); g.computeBoundingSphere(); m.geo = g;
  }
  return head;
}
const picture = (file, loader, low) => new Promise((ok, no) => loader.load(DIR + file, t => {
  if (low && t.image.width > 1024) { const c = document.createElement('canvas'); c.width = c.height = 1024; c.getContext('2d').drawImage(t.image, 0, 0, 1024, 1024); t.image = c; }
  t.encoding = THREE.LinearEncoding; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; ok(t); }, undefined, () => no(new Error(file))));

/* Fetch everything. Rejects if the browser can't unpack it; scene.js then builds the plain hall instead. */
async function load(loader, low) {
  if (typeof DecompressionStream === 'undefined') throw new Error('no DecompressionStream');
  const names = ['entry', 'bay', 'room'], jobs = [];
  parts = {};
  for (const n of names) { jobs.push(part(n).then(h => { parts[n] = h; })); for (const w of RIGS) jobs.push(picture(`${n}-${w}.webp`, loader, low).then(t => { pictures[n + w] = t; })); }
  for (const p of ['hall', 'room']) for (const w of RIGS) jobs.push(picture(`probe-${p}-${w}.webp`, loader).then(t => { t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; probes[p + w] = t; }));
  await Promise.all(jobs);
  return parts;
}

/* Swap a standard material's guessed ambient light for the computed one. The lamps' matt light is already in
   the bake, so live lights only add their shine; the one spotlight that follows you to a statue still lands in full. */
const CH = THREE.ShaderChunk, opt = { shadows: true };
function lit(mat, where, kind, matt, pool) {        // pool: how much of the picture spotlights' own matt light to add on top (the wallpaper right behind a painting)
  const place = where === 'room' ? 'room' : 'hall', top = parts[where].top, spec = mat.userData.spec == null ? 1 : mat.userData.spec;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { cSky: light.sky, cLamp: light.lamp, cSun: light.sun, level: light.level, top: { value: new THREE.Vector3(top.sky, top.lamp, top.sun) } });
    if (kind === 'lm') Object.assign(sh.uniforms, { tSky: { value: pictures[where + 'sky'] }, tLamp: { value: pictures[where + 'lamp'] }, tSun: { value: pictures[where + 'sun'] } });
    const at = kind === 'lm' ? 'attribute vec2 uv2; varying vec2 vL;' : 'attribute vec3 l_sky, l_lamp, l_sun; varying vec3 vSky, vLamp, vSunB;';
    sh.vertexShader = at + '\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (kind === 'lm' ? 'vL = uv2;' : 'vSky = l_sky; vLamp = l_lamp; vSunB = l_sun;'));
    const get = kind === 'lm' ? 'vec3 a = texture2D(tSky, vL).rgb, b = texture2D(tLamp, vL).rgb, c = texture2D(tSun, vL).rgb;' : 'vec3 a = clamp(vSky, 0.0, 1.0), b = clamp(vLamp, 0.0, 1.0), c = clamp(vSunB, 0.0, 1.0);'      /* on slivers the chip extrapolates past the corners, which would sparkle */;
    let begin = CH.lights_fragment_begin;
    if (matt) begin = begin.replace(/#if \( NUM_POINT_LIGHTS > 0 \)[\s\S]*?(?=#if defined\( RE_IndirectDiffuse \))/, '');
    else begin = begin
      .replace(/#if \( NUM_DIR_LIGHTS > 0 \)[\s\S]*?(?=#if \( NUM_RECT_AREA_LIGHTS)/, '')
      .replace(/(pointLight, geometry, directLight \);[\s\S]*?)RE_Direct\( directLight, geometry, material, reflectedLight \);/, '$1 keep = reflectedLight.directDiffuse; RE_Direct( directLight, geometry, material, reflectedLight );\n#if UNROLLED_LOOP_INDEX != 0\n reflectedLight.directDiffuse = keep;\n#endif\n')
      .replace(/(spotLight, geometry, directLight \);[\s\S]*?)RE_Direct\( directLight, geometry, material, reflectedLight \);/, `$1 keep = reflectedLight.directDiffuse; RE_Direct( directLight, geometry, material, reflectedLight );\n#if UNROLLED_LOOP_INDEX != STATUE_SPOT\n reflectedLight.directDiffuse = mix(keep, reflectedLight.directDiffuse, float(${pool || 0}));\n#endif\n`)
      .replace('IncidentLight directLight;', 'IncidentLight directLight; vec3 keep;');
    // three sorts shadow-casting lights to the front
    sh.fragmentShader = `#define STATUE_SPOT ${opt.shadows ? 0 : 3}\n` + 'uniform vec3 cSky, cLamp, cSun, top; uniform float level;\n' + (kind === 'lm' ? 'uniform sampler2D tSky, tLamp, tSun; varying vec2 vL;' : 'varying vec3 vSky, vLamp, vSunB;') + '\n' + sh.fragmentShader
      .replace('#include <lights_fragment_begin>', begin)
      .replace('#include <lights_fragment_maps>', CH.lights_fragment_maps + `
        { ${get}
          vec3 baked = a * a * top.x * cSky + b * b * top.y * cLamp + c * c * top.z * cSun;
          irradiance = baked * PI; iblIrradiance = vec3(0.0);
          // reflections die away where little light reaches: nooks, undersides, behind the leaves
          float open = clamp(dot(baked, vec3(0.3, 0.5, 0.2)) / level, 0.0, 1.0); open = mix(mix(0.12, 0.4, metalnessFactor), 1.0, sqrt(open));
          if (metalnessFactor < 0.5) radiance = min(radiance, vec3(1.6));                // stone never glints like metal
          radiance *= open * ${spec.toFixed(3)};
        }`);
  };
  mat.customProgramCacheKey = () => ['hall', kind, matt ? 1 : 0, spec, pool || 0].join();
  users[place].push(mat);
  return mat;
}

/* Sunshine through the glass, worked out for every point it lands on: follow the ray back up to the vault
   and see which pane it came through. So it bends over mouldings and statues, gold flares and black marble stays black.
   `box`: radius, springing height, near end and far end of each skylight; `half`: half-width of its glass. */
const sun = { dir: { value: new THREE.Vector3(0, -1, 0) }, color: { value: new THREE.Color(0, 0, 0) }, box: { value: [new THREE.Vector4(1, 0, 0, 0), new THREE.Vector4(1, 0, 0, 0)] }, half: { value: new THREE.Vector2(1, 1) } };
function sunny(mat) {
  if (mat.userData.sunny || !mat.isMeshStandardMaterial) return mat;
  mat.userData.sunny = true;
  const before = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, r) => {
    before.call(mat, sh, r);
    Object.assign(sh.uniforms, { sunDir: sun.dir, sunCol: sun.color, sunBox: sun.box, sunHalf: sun.half });
    sh.vertexShader = 'varying vec3 vSunP;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 q = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        q = instanceMatrix * q;
      #endif
        vSunP = (modelMatrix * q).xyz; }`);
    sh.fragmentShader = `varying vec3 vSunP; uniform vec3 sunDir, sunCol; uniform vec4 sunBox[2]; uniform vec2 sunHalf;
      float sunBars(float x, float start, float pitch, float w, float n) { float l = x - start - clamp(floor((x - start + 4.0) / pitch), 0.0, n - 1.0) * pitch; return smoothstep(-7.0, 7.0, l) * (1.0 - smoothstep(w - 7.0, w + 7.0, l)); }
      float sunPane(vec3 p, vec4 b, float xw) {
        vec2 c = vec2(p.x, p.y - b.y), u = -sunDir.xy; float a = dot(u, u), h = dot(c, u), q = dot(c, c) - b.x * b.x, disc = h * h - a * q;
        if (disc <= 0.0 || (c.y > 0.0 && q > -0.1)) return 0.0;
        float t = (sqrt(disc) - h) / max(a, 1e-4); vec3 g = p - sunDir * t;
        float ax = (abs(g.x) - 0.3) / (xw - 0.3), z = (b.z - 0.6 - g.z) / 2.4, k = floor(z), az = (z - k) * 2.4 / 1.8;
        if (t < 0.0 || g.y < b.y || ax < 0.0 || ax > 1.0 || az > 1.0 || k < 0.0 || b.z - 2.4 - 2.4 * k < b.w + 0.2) return 0.0;
        return sunBars(ax * 256.0, 24.0, 54.0, 46.0, 4.0) * sunBars(az * 256.0, 28.0, 70.0, 60.0, 3.0);
      }
      ` + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        if (sunCol.r > 0.0) {
          float pane = vSunP.z > sunBox[0].w ? sunPane(vSunP, sunBox[0], sunHalf.x) : sunPane(vSunP, sunBox[1], sunHalf.y);
          if (pane > 0.0) {
            IncidentLight ray; ray.color = sunCol * pane; ray.visible = true; ray.direction = normalize((viewMatrix * vec4(-sunDir, 0.0)).xyz);
            vec3 shine = reflectedLight.directSpecular; reflectedLight.directSpecular = vec3(0.0);
            RE_Direct(ray, geometry, material, reflectedLight);
            reflectedLight.directSpecular = shine + min(reflectedLight.directSpecular, vec3(mix(0.35, 1.4, metalnessFactor)));
          }
        }`);
  };
  mat.customProgramCacheKey = () => key + '|sun';
  mat.needsUpdate = true;
  return mat;
}

/* What polished things mirror: three panoramas mixed like the light itself, refreshed when the hour moves on. */
function reflect(renderer) {
  if (!probeRig) {
    const s = new THREE.Scene(), m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { a: { value: null }, b: { value: null }, c: { value: null }, cSky: light.sky, cLamp: light.lamp, cSun: light.sun },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D a, b, c; uniform vec3 cSky, cLamp, cSun; varying vec3 d;
        void main(){ vec3 n = normalize(d); vec2 u = vec2(atan(n.x, -n.z) / 6.2831853 + 0.5, asin(clamp(n.y, -1.0, 1.0)) / 3.14159265 + 0.5);
          vec3 x = texture2D(a, u).rgb, y = texture2D(b, u).rgb, z = texture2D(c, u).rgb; gl_FragColor = vec4(8.0 * (x * x * cSky + y * y * cLamp + z * z * cSun), 1.0);
          #include <encodings_fragment>
        }` });
    s.add(new THREE.Mesh(new THREE.SphereGeometry(20, 48, 32), m)); probeRig = { s, m, g: new THREE.PMREMGenerator(renderer) };
  }
  for (const p of ['hall', 'room']) {
    const u = probeRig.m.uniforms; u.a.value = probes[p + 'sky']; u.b.value = probes[p + 'lamp']; u.c.value = probes[p + 'sun'];
    const rt = probeRig.g.fromScene(probeRig.s, 0, 0.1, 50); if (envs[p]) envs[p].dispose(); envs[p] = rt;
    for (const m of users[p]) m.envMap = rt.texture;
  }
  return envs.hall.texture;
}

/* One part, as meshes. `make(name)` gives the plain material; `opt.floor(geo, x, z, mirrored)` re-lays the floor so its pattern runs on. */
const cache = {};
function build(where, make, z, flip, opt) {
  const grp = new THREE.Group(); grp.position.z = z; if (flip) grp.scale.x = -1;
  for (const m of parts[where].meshes) {
    let mat = make(m.mat), geo = m.geo;
    if (m.kind !== 'un') { const key = where + m.kind + m.mat; mat = cache[key] || (cache[key] = sunny(lit(mat.clone(), where, m.kind, opt.matt.has(m.mat), m.mat === 'paper' ? 0.4 : 0))); }
    if (m.mat === 'floor' || m.mat === 'band') { geo = geo.clone(); opt.floor(m.mat, geo, z, flip); }
    const o = new THREE.Mesh(geo, mat); o.name = m.mat; opt.dress(o, m); grp.add(o);
  }
  return grp;
}
return { load, build, reflect, light, sun, sunny, set shadows(v) { opt.shadows = v; }, get parts() { return parts; } };
})();
