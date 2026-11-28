# Butta BA gallery: statue setup (three.js r128)
Live site: https://buttaadem.github.io/butta-gallery/
Repo: https://github.com/ButtaAdem/butta-gallery
Full source: https://raw.githubusercontent.com/ButtaAdem/butta-gallery/main/js/scene.js
Screenshots: https://raw.githubusercontent.com/ButtaAdem/butta-gallery/main/docs/statue-minerva.png , https://raw.githubusercontent.com/ButtaAdem/butta-gallery/main/docs/statue-venus.png , https://raw.githubusercontent.com/ButtaAdem/butta-gallery/main/docs/hall.png

Statues: SMK Copenhagen public-domain scans (Minerva Giustiniani, Hebe, Apollo Belvedere, Crouching Venus), decimated to 90k tris by tools/make_statues.py, which also repairs folded slivers and bakes occlusion. Renderer: physicallyCorrectLights, PCF soft shadows (updated only when lights move), 4x MSAA half-float target, UnrealBloom, custom ACES grade pass. Lights: hemisphere fill, 2 pooled painting spots, 1 shadowed statue spot that follows the visitor, 2 pooled candle point lights, sun DirectionalLight driven by the real sun position.

## Statue material: Carrara marble, triplanar veining, baked occlusion, diffuse light wrap

```js
/* Statuary marble: white Carrara with faint grey veining (mapped from three sides,
   since scans carry no UVs), baked occlusion in the folds, a soft polish, and a
   little light wrapping into the shadow side, the way real marble glows. */
function statueMaterial() {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xece6db, roughness: 0.52, specularIntensity: 0.6, 
    vertexColors: true, envMapIntensity: 0.55 });
  const marble = tex('carrara.jpg', 1, 1, false);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tMarble = { value: marble };
    sh.vertexShader = 'varying vec3 vSP; varying vec3 vSN;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSP = position; vSN = normal;');
    sh.fragmentShader = 'uniform sampler2D tMarble; varying vec3 vSP; varying vec3 vSN;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 bw = pow(abs(vSN) + 1e-4, vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
        vec3 sp = vSP * 0.022;
        vec3 mt = texture2D(tMarble, sp.zy).rgb * bw.x + texture2D(tMarble, sp.xz).rgb * bw.y + texture2D(tMarble, sp.xy).rgb * bw.z;
        mt = pow(mt, vec3(2.2));
        diffuseColor.rgb *= mix(vec3(1.0), mt / 0.86, 0.75);`)
      .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(
        'reflectedLight.directDiffuse += irradiance * BRDF_Diffuse_Lambert( material.diffuseColor );',
        // light wraps softly into the shadow side (diffuse only; the highlight keeps the true angle)
        'float wrapNL = saturate( ( dot( geometry.normal, directLight.direction ) + 0.3 ) / 1.3 );\n' +
        '\treflectedLight.directDiffuse += wrapNL * directLight.color * BRDF_Diffuse_Lambert( material.diffuseColor );'));
  };
  return m;
}
```

## Statue loading and placement (museum scans, 90k triangles, baked occlusion in vertex colours)

```js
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
    const v2 = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) === 'STU2';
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
      const ao = new Uint8Array(buf, off, nv), col = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) { const a2 = Math.pow(ao[i] / 255, 1.35); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = a2; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      off += nv; off += (4 - off % 4) % 4;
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
function placeStatue(parent, spec, x, y, z, yaw) {
  loadStatueGeo(spec.file).then(g => {
    const m = new THREE.Mesh(g, M.statue);
    const s = spec.h / g.userData.height;
    m.scale.setScalar(s); m.position.set(x, y, z); m.rotation.y = yaw + spec.yaw;
    m.castShadow = true; m.receiveShadow = true; m.userData.noMerge = true;
    parent.add(m);
    statuesPlaced.push({ x, y, z, h: spec.h, side: Math.sign(x) });
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }).catch(() => {});
}
```

## Lights, including the statue spotlight

```js
/* ── Lights ──
   Kept deliberately few (every light costs on every pixel): two spotlights that
   follow you to the nearest paintings, two candle lights on the nearest sconces,
   and the grand room's spotlight and chandelier. Shadows are rendered only when
   a light moves, not every frame. Sconce glows and the vault uplight are faked. */
let spotPool = [], fillPool = [], finaleSpot, chandLight, hemi, statueSpot, statueFor = null;
function shadowed(light, size) {
  if (!Q.shadows) return;
  light.castShadow = true;
  light.shadow.mapSize.set(size, size);
  light.shadow.bias = -0.0004; light.shadow.normalBias = 0.02;
  light.shadow.camera.near = 0.5; light.shadow.camera.far = 16;
  light.shadow.radius = 3;
}
function buildLights(L, room) {
  hemi = new THREE.HemisphereLight(0xffdcb4, 0x1a0f08, 0.12); scene.add(hemi);
  for (let i = 0; i < 2; i++) {
    const s = new THREE.SpotLight(0xffd29a, 260, 15, 0.34, 0.95, 2);
    shadowed(s, 1024);
    scene.add(s); scene.add(s.target); spotPool.push(s);
  }
  for (let i = 0; i < 2; i++) { const p = new THREE.PointLight(0xffa858, 7, 8, 2); scene.add(p); fillPool.push(p); }
  finaleSpot = new THREE.SpotLight(0xffd6a4, 300, 22, 0.3, 0.85, 2);
  finaleSpot.position.set(0, room.springY + 0.5, room.z1 + 9);
  finaleSpot.target.position.set(0, A.finaleArt.cy, room.z1);
  shadowed(finaleSpot, 1024);
  scene.add(finaleSpot, finaleSpot.target);
  sunLight = new THREE.DirectionalLight(0xffffff, 0); scene.add(sunLight, sunLight.target);
  statueSpot = new THREE.SpotLight(0xffe6c8, 62, 13, 0.3, 0.8, 2); shadowed(statueSpot, 1024);
  statueSpot.shadow.bias = -0.0006; statueSpot.shadow.normalBias = 0.045; scene.add(statueSpot, statueSpot.target);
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
      s.position.set(st.side * 0.3, A.wallH + A.corniceH + A.vaultR - 0.45, z + 0.5);   // from the spine
      s.target.position.set(st.side * half, y - 0.1, z);
      s.target.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true;
    }
    s.intensity = 260 * (st === hoverSt ? 1.3 : 1);
  });
  // one spotlight follows you to the nearest statue: light from high and in front, so the folds cast shadows
  if (statueSpot && statuesPlaced.length) {
    const sp = statuesPlaced.reduce((a, b) => Math.abs(b.z - camZ) < Math.abs(a.z - camZ) ? b : a);
    if (sp !== statueFor) {
      statueFor = sp;
      statueSpot.position.set(sp.x * 0.15, Math.max(5.6, sp.y + sp.h + 3.2), sp.z + 1.4);
      statueSpot.target.position.set(sp.x, sp.y + sp.h * 0.55, sp.z); statueSpot.target.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true;
    }
  }
  const sc = L.sconces.slice().sort((p, q) => Math.abs(p.z - camZ) - Math.abs(q.z - camZ));
  fillPool.forEach((p, i) => { const q = sc[i]; if (q) p.position.set(q.x, q.y + 0.25, q.z); });
}
```

## Renderer, shadows, environment and post-processing

```js
function init(container, layout, onProgress) {
  L = layout;
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  scale = Math.min(devicePixelRatio || 1, Q.startScale);
  renderer.setPixelRatio(scale);
  renderer.shadowMap.enabled = Q.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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

  // Paintings: load each cover, hang it when it arrives.
  for (const st of L.stations) {
    st.artYm = -st.artY / PX;
    texLoader.load(st.p.cover || 'tex/finale.jpg', t => { t.encoding = THREE.sRGBEncoding; t.anisotropy = maxAniso; hangPainting(st, t); },
      undefined, () => hangPainting(st, placeholderTexture(st.p)));
  }
  buildHall(L);
  const finaleTex = texLoader.load(L.finale.p.cover || 'tex/finale.jpg', t => {
    t.encoding = THREE.sRGBEncoding; t.anisotropy = maxAniso;
    const room = buildRoom(L, t); buildLights(L, room);
    mergeStatic(L.hallGroup); mergeStatic(L.roomGroup); mergeStatic(L.chandelier, false); mergeStatic(L.bench, false);
    instanceFlames();
    for (const grp of [L.hallGroup, L.roomGroup]) grp.traverse(o => { if (o.isMesh && o.material.blending !== THREE.AdditiveBlending) o.receiveShadow = true; });
    renderer.shadowMap.needsUpdate = true;
    applyDaylight(true);
    renderer.compile(scene, camera);              // compile shaders now, not on the first steps
    ready = true;
  });

  if (Q.reflections) {
    const total = (L.entryZ - L.hallEndZ) + A.room.len;
    const zc = (L.entryZ + L.hallEndZ - A.room.len) / 2;
    reflector = new THREE.Reflector(new THREE.PlaneGeometry(A.room.w, total), {
      clipBias: 0.003, textureWidth: Math.floor(innerWidth * 0.4), textureHeight: Math.floor(innerHeight * 0.4), color: 0x8a8580 });
    reflector.rotation.x = -Math.PI / 2; reflector.position.set(0, -0.001, zc);
    scene.add(reflector);
  }

  const ctx = renderer.getContext();
  const canHalf = renderer.capabilities.isWebGL2 && (renderer.extensions.get('EXT_color_buffer_float') || renderer.extensions.get('EXT_color_buffer_half_float'));
  const rtOpts = { type: canHalf ? THREE.HalfFloatType : THREE.UnsignedByteType, format: THREE.RGBAFormat };
  let rt;
  if (renderer.capabilities.isWebGL2 && !Q.low) { rt = new THREE.WebGLMultisampleRenderTarget(innerWidth, innerHeight, rtOpts); rt.samples = 4; }
  else rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, rtOpts);
  composer = new THREE.EffectComposer(renderer, rt);
  composer.addPass(new THREE.RenderPass(scene, camera));
  bloom = new THREE.UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.65, 0.6, 1.6);
  composer.addPass(bloom);
  grade = new THREE.ShaderPass(GradeShader);
  composer.addPass(grade);
  resize();
  addEventListener('resize', resize);
}
```

## Colour grade (tone mapping, warm grade, vignette, grain)

```js
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, exposure: { value: 1.15 }, time: { value: 0 }, res: { value: new THREE.Vector2(1, 1) }, vignette: { value: 0.5 }, grain: { value: 0.028 }, fade: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float exposure, time, vignette, grain, fade; uniform vec2 res; varying vec2 vUv;
    vec3 aces(vec3 x){ const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14; return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.,1.); }
    void main(){
      vec2 d = vUv - 0.5; float r2 = dot(d, d);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv - d * r2 * 0.005).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv + d * r2 * 0.005).b;
      col = aces(col * exposure);
      col = pow(col, vec3(1.0 / 2.2));
      // warm, slightly golden grade; deeper, richer shadows
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, col * vec3(1.05, 1.0, 0.9), 0.7);
      col = mix(vec3(l), col, 1.08);
      col = col * col * (3.0 - 2.0 * col) * 0.25 + col * 0.75;
      float v = smoothstep(0.85, 0.2, length(d * vec2(1.0, 0.9)));
      col *= mix(1.0 - vignette, 1.0, v);
      float n = fract(sin(dot(vUv * res + fract(time) * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * grain;
      gl_FragColor = vec4(col * fade, 1.0);
    }`
};
```
