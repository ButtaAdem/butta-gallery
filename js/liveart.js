/*
 * "Alpine Year": an original living painting for the gallery.
 *
 * A mountain lake drawn as a grid of glowing dots, cycling through the seasons:
 * snow line, foliage, meadow, sky, light and the things drifting through the
 * air (petals, pollen, leaves, snow) all change with the year. Everything is
 * computed on the GPU per dot, so it costs almost nothing.
 *
 * GalleryLiveArt.create(name) -> { material, aspect, update(t) }
 */
window.GalleryLiveArt = (() => {
'use strict';

const frag = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform vec2 uGrid;        // dots across, dots down
uniform float uBright;
uniform float uGamma;

#define PI 3.14159265

float hash1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hash1f(float n) { return fract(sin(n * 91.345) * 47453.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float ridged(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * (1.0 - abs(vnoise(p) * 2.0 - 1.0)); p = p * 2.1 + 3.7; a *= 0.5; } return s; }
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

// --- the year: 4 seasons, 9 s each, cross-fading over 2.5 s -------------------
vec4 seasonWeights(float t) {
  float T = 9.0, F = 2.5, y = mod(t, 4.0 * T);
  vec4 w = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    float a = float(k) * T, d = y - a; if (d < -F) d += 4.0 * T;
    float on = smoothstep(-F, 0.0, d) * (1.0 - smoothstep(T - F, T, d));
    if (k == 0) w.x = on; else if (k == 1) w.y = on; else if (k == 2) w.z = on; else w.w = on;
  }
  return w / max(1e-3, w.x + w.y + w.z + w.w);
}
vec3 pick(vec4 w, vec3 sp, vec3 su, vec3 au, vec3 wi) { return sp * w.x + su * w.y + au * w.z + wi * w.w; }
float pickf(vec4 w, float sp, float su, float au, float wi) { return sp * w.x + su * w.y + au * w.z + wi * w.w; }

const vec2 SUN = vec2(0.74, 0.8);
const float SHORE = 0.43, LAKE_BOT = 0.2;

float peak(float x, float c, float w, float h) { return h * max(0.0, 1.0 - abs(x - c) / w); }
// three named summits with jagged ridges between them
float farShape(float x) { return max(peak(x, 0.2, 0.26, 1.0), max(peak(x, 0.47, 0.2, 0.72), peak(x, 0.86, 0.28, 0.88))); }
float farRidge(float x) {
  float m = farShape(x);
  float rough = ridged(vec2(x * 5.0, 1.7));
  return 0.53 + 0.36 * m * (0.8 + 0.25 * rough) + 0.035 * rough + 0.018 * ridged(vec2(x * 22.0, 4.1));
}
float nearRidge(float x) { return 0.5 + 0.09 * fbm(vec2(x * 4.2, 9.3)) + 0.04 * sin(x * 5.0 + 1.0); }

// the land above the lake (also used, mirrored, for its reflection)
vec3 land(vec2 p, float t, vec4 w, out float isSky) {
  isSky = 0.0;
  float snowLine = pickf(w, 0.72, 0.78, 0.74, 0.6);
  vec3 rock = pick(w, lin(vec3(0.42, 0.45, 0.52)), lin(vec3(0.38, 0.42, 0.5)), lin(vec3(0.46, 0.4, 0.42)), lin(vec3(0.55, 0.6, 0.68)));
  vec3 forest = pick(w, lin(vec3(0.2, 0.42, 0.22)), lin(vec3(0.1, 0.3, 0.14)), lin(vec3(0.5, 0.26, 0.08)), lin(vec3(0.32, 0.38, 0.4)));
  vec3 snow = lin(vec3(0.94, 0.95, 1.0));
  float light = pickf(w, 1.0, 1.1, 0.95, 0.85);

  float h1 = farRidge(p.x);
  if (p.y < h1) {
    // far peaks: shaded by slope against the sun, snow above the snow line
    // rock faces: lit on the sun side, crags and strata, snow lying in the gullies
    float slope = (farShape(p.x + 0.01) - farShape(p.x - 0.01)) / 0.02 + 0.6 * (vnoise(p * vec2(14.0, 7.0)) - 0.5);
    float crag = ridged(p * vec2(7.0, 7.0) + vec2(p.y * 4.0, 0.0));
    float shade = clamp(0.55 + slope * 0.25, 0.3, 1.05) * (0.7 + 0.5 * crag);
    float gully = fbm(p * vec2(26.0, 9.0) + vec2(p.y * 6.0, 0.0));
    float s = smoothstep(snowLine - 0.04, snowLine + 0.03, p.y + 0.09 * (gully - 0.5) + 0.04 * (crag - 0.5));
    vec3 c = mix(rock, snow, s) * shade;
    c = mix(c, lin(vec3(0.72, 0.8, 0.92)), 0.35 * (1.0 - smoothstep(SHORE, h1, p.y)));   // haze
    // forest band with pines
    float h2 = nearRidge(p.x);
    float cw = 0.016, cid = floor(p.x / cw), cx = (cid + 0.5) * cw;
    float top = h2 + 0.03 + 0.03 * hash1f(cid);
    float tree = step(abs(p.x - cx), (top - p.y) * 0.32) * step(p.y, top);
    if (p.y < h2 || tree > 0.5) {
      float g = 0.75 + 0.35 * vnoise(p * vec2(90.0, 60.0));
      float wint = w.w * (0.35 + 0.5 * smoothstep(0.45, 0.75, vnoise(p * vec2(45.0, 80.0) + 3.0)) + 0.25 * tree);   // snow-laden pines
      c = mix(forest * g, snow * 0.85, wint) * (0.8 + 0.25 * (p.y - SHORE) / 0.1);
    }
    return c * light;
  }
  // sky
  isSky = 1.0;
  vec3 top = pick(w, lin(vec3(0.42, 0.62, 0.88)), lin(vec3(0.2, 0.45, 0.85)), lin(vec3(0.52, 0.48, 0.62)), lin(vec3(0.6, 0.68, 0.78)));
  vec3 hor = pick(w, lin(vec3(0.92, 0.86, 0.8)), lin(vec3(0.75, 0.86, 0.95)), lin(vec3(1.0, 0.68, 0.42)), lin(vec3(0.88, 0.88, 0.9)));
  vec3 c = mix(hor, top, smoothstep(0.5, 1.0, p.y));
  // sun, halo and rays falling between the peaks
  vec2 d = p - SUN; d.x *= 1.33;
  float r = length(d), ang = atan(d.y, d.x);
  vec3 sunC = pick(w, lin(vec3(1.0, 0.95, 0.82)), lin(vec3(1.0, 0.98, 0.9)), lin(vec3(1.0, 0.72, 0.4)), lin(vec3(0.95, 0.95, 1.0)));
  c += sunC * (smoothstep(0.05, 0.035, r) * 2.2 + 0.35 * exp(-r * 7.0));
  float rays = pow(max(0.0, sin(ang * 11.0 + t * 0.15) * 0.5 + 0.5), 6.0) * exp(-r * 2.6) * pickf(w, 0.5, 0.6, 0.7, 0.25);
  c += sunC * rays;
  // drifting clouds
  float cl = fbm(vec2(p.x * 3.0 - t * 0.025, p.y * 7.0));
  float cover = pickf(w, 0.55, 0.62, 0.5, 0.45);
  c = mix(c, mix(lin(vec3(1.0)), sunC, 0.25) * (0.85 + 0.3 * (1.0 - r)), smoothstep(cover, cover + 0.2, cl) * smoothstep(0.62, 0.8, p.y) * 0.85);
  // birds in spring and summer: little Vs crossing the sky
  float bt = mod(t * 0.05, 1.6) - 0.3;
  for (int k = 0; k < 5; k++) {
    float fk = float(k);
    vec2 b = vec2(bt + 0.04 * fk - 0.012 * fk * fk * 0.3, 0.82 - abs(fk - 2.0) * 0.025 + 0.01 * sin(t * 2.0 + fk));
    vec2 q = p - b; q.x *= 1.3;
    float flap = 0.6 + 0.4 * sin(t * 9.0 + fk);
    float v = smoothstep(0.004, 0.0, abs(q.y - abs(q.x) * 0.6 * flap)) * step(abs(q.x), 0.012);   // a V: two wings
    c = mix(c, lin(vec3(0.12, 0.12, 0.16)), v * (w.x + w.y) * 0.9);
  }
  return c * light;
}

vec3 scene(vec2 p, float t) {
  vec4 w = seasonWeights(t);
  float wind = 0.5 + 0.5 * sin(t * 0.7) * sin(t * 0.23 + 1.0);
  float isSky;
  vec3 c;
  float shore = SHORE + 0.006 * sin(p.x * 30.0);
  float meadowTop = LAKE_BOT + 0.035 * sin(p.x * 6.0 + 1.0) + 0.02 * vnoise(vec2(p.x * 20.0, 1.0));
  if (p.y >= shore) {
    c = land(p, t, w, isSky);
  } else if (p.y >= meadowTop) {
    // the lake: mirrored land, broken by ripples; glitter along the sun's path
    float depth = (shore - p.y) / (shore - LAKE_BOT);
    vec2 q = vec2(p.x + 0.004 * sin(p.y * 160.0 + t * 1.6) * (0.4 + depth), 2.0 * shore - p.y);
    c = land(q, t, w, isSky) * 0.72;
    vec3 water = pick(w, lin(vec3(0.2, 0.42, 0.5)), lin(vec3(0.1, 0.38, 0.48)), lin(vec3(0.22, 0.3, 0.38)), lin(vec3(0.45, 0.55, 0.62)));
    c = mix(c, water, 0.35 + 0.35 * depth);
    float path = exp(-pow((p.x - SUN.x) / (0.05 + 0.12 * depth), 2.0));
    float glint = step(0.93, hash1(floor(p * vec2(220.0, 160.0)) + floor(t * 6.0)));
    c += lin(vec3(1.0, 0.95, 0.8)) * glint * path * pickf(w, 1.6, 2.0, 1.4, 0.8);
    // winter: the lake freezes over at the edges
    c = mix(c, lin(vec3(0.8, 0.86, 0.92)), w.w * smoothstep(0.55, 0.95, depth + 0.3 * vnoise(p * 30.0)) * 0.7);
  } else {
    // meadow: grass that sways in the wind, flowers in spring and summer
    vec3 grass = pick(w, lin(vec3(0.4, 0.68, 0.25)), lin(vec3(0.3, 0.56, 0.16)), lin(vec3(0.78, 0.6, 0.22)), lin(vec3(0.9, 0.92, 0.96)));
    float blade = vnoise(vec2(p.x * 160.0 + sin(p.y * 40.0 + t * 2.2) * (1.5 + 2.5 * wind), p.y * 30.0));
    float shade = 0.6 + 0.5 * blade + 0.25 * sin(p.x * 18.0 - t * 1.8) * wind;
    c = grass * shade * (0.7 + 0.6 * p.y / LAKE_BOT);
    float fl = step(0.965, hash1(floor(p * vec2(140.0, 110.0))));
    vec3 flower = mix(lin(vec3(1.0, 0.55, 0.7)), lin(vec3(1.0, 0.9, 0.3)), hash1(floor(p * vec2(140.0, 110.0)) + 7.0));
    c = mix(c, flower, fl * (w.x + 0.6 * w.y));
  }
  // a lone pine on a boulder, left foreground
  vec2 b = p - vec2(0.12, 0.13);
  float boulder = step(length(b * vec2(1.0, 1.6)), 0.08);
  vec3 stone = lin(vec3(0.5, 0.48, 0.45)) * (0.55 + 0.4 * vnoise(p * 50.0)) * (0.55 + 0.9 * clamp(b.y / 0.05 + 0.5, 0.0, 1.0)) * (0.8 + 0.4 * clamp(b.x / 0.08 + 0.5, 0.0, 1.0));
  c = mix(c, mix(stone, lin(vec3(0.95)), w.w * step(0.02, b.y)), boulder);
  float sway = 0.01 * sin(t * 0.9) * wind;
  vec2 tp = p - vec2(0.13, 0.17);
  float trunk = step(abs(tp.x - sway * tp.y * 2.0), 0.008) * step(0.0, tp.y) * step(tp.y, 0.55);
  float tiers = 0.0;
  for (int k = 0; k < 6; k++) {
    float fk = float(k), base = 0.06 + fk * 0.075, ht = 0.15;
    float yy = tp.y - base, wdt = (ht - yy) * (0.75 - fk * 0.08);
    tiers = max(tiers, step(0.0, yy) * step(yy, ht) * step(abs(tp.x - sway * (tp.y * 2.0)), wdt));
  }
  vec3 needles = pick(w, lin(vec3(0.16, 0.36, 0.18)), lin(vec3(0.08, 0.26, 0.12)), lin(vec3(0.14, 0.24, 0.1)), lin(vec3(0.2, 0.26, 0.24)));
  needles *= (0.7 + 0.5 * vnoise(p * vec2(80.0, 40.0))) * (0.75 + 0.7 * smoothstep(-0.03, 0.06, tp.x - sway * tp.y * 2.0));
  needles = mix(needles, lin(vec3(0.95)), w.w * step(0.6, vnoise(p * vec2(120.0, 30.0))));
  c = mix(c, lin(vec3(0.22, 0.14, 0.09)), trunk);
  c = mix(c, needles, tiers);
  // things in the air: petals, pollen, leaves, snow
  vec3 pc = pick(w, lin(vec3(1.0, 0.7, 0.8)), lin(vec3(1.0, 0.95, 0.6)), lin(vec3(0.95, 0.45, 0.12)), lin(vec3(1.0)));
  float amount = pickf(w, 0.6, 0.35, 0.8, 1.0);
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    vec2 g = vec2(18.0 + fk * 9.0, 12.0 + fk * 6.0);
    vec2 q = p * g + vec2(t * (0.3 + 0.4 * wind) + fk * 3.1, t * pickf(w, 0.4, 0.15, 0.55, 0.7) * (1.0 + fk * 0.5));
    vec2 id = floor(q), f = fract(q) - 0.5;
    float h = hash1(id + fk * 11.0);
    vec2 o = vec2(hash1(id + 3.0) - 0.5, hash1(id + 5.0) - 0.5) * 0.6 + vec2(0.15 * sin(t * 2.0 + h * 6.28), 0.0);
    float part = smoothstep(0.12, 0.0, length(f - o)) * step(1.0 - amount * 0.45, h);
    c = mix(c, pc * 1.2, part);
  }
  return c;
}

void main() {
  vec2 cells = uGrid;
  vec2 g = vUv * cells;
  vec2 id = floor(g), f = fract(g) - 0.5;
  vec3 col = scene((id + 0.5) / cells, uTime);
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float rad = 0.34 + 0.12 * smoothstep(0.0, 0.8, lum);
  float d = length(f);
  float aa = fwidth(d) * 1.2 + 0.02;
  float dotMask = smoothstep(rad + aa, rad - aa, d);
  vec3 bg = vec3(0.004, 0.006, 0.005);
  vec3 outc = mix(bg, col * 1.15, dotMask) + col * 0.12 * exp(-d * d * 10.0);   // dot + faint glow between dots
  gl_FragColor = vec4(pow(outc * uBright, vec3(uGamma)), 1.0);
}`;

const vert = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

function create(name, opts = {}) {
  const aspect = opts.aspect || 4 / 3;
  const across = opts.dots || 150;
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uGrid: { value: new THREE.Vector2(across, Math.round(across / aspect)) }, uBright: { value: opts.brightness || 1.0 }, uGamma: { value: opts.gamma || 1.0 } },
    vertexShader: vert, fragmentShader: frag
  });
  material.extensions = { derivatives: true };
  return { material, aspect, update(t) { material.uniforms.uTime.value = t; } };
}

return { create };
})();
