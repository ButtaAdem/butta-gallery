/*
 * "Alpine Year": an original living painting for the gallery.
 *
 * A mountain lake drawn as a grid of glowing dots, cycling through the four
 * seasons. Two stages, both on the GPU:
 *   1. the scene is painted (with 2x2 anti-aliasing) into a tiny off-screen
 *      image, one pixel per dot, only while you are near the painting;
 *   2. the frame shows that image as round, softly glowing dots.
 *
 * GalleryLiveArt.create(name, opts) -> { material, aspect, update(t, renderer) }
 */
window.GalleryLiveArt = (() => {
'use strict';

const NOISE = /* glsl */`
precision highp float;
#define PI 3.14159265
float hash1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hash1f(float n) { return fract(sin(n * 91.345) * 47453.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2(1.0, 0.0)), f.x), mix(hash1(i + vec2(0.0, 1.0)), hash1(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm3(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s / 0.875; }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s / 0.96875; }
float ridged(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * (1.0 - abs(vnoise(p) * 2.0 - 1.0)); p = p * 2.1 + 3.7; a *= 0.5; } return s / 0.9375; }
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
`;

const SCENE_FRAG = NOISE + /* glsl */`
uniform vec2 uRes;
uniform float uTime;
vec4 W;      // season weights: spring, summer, autumn, winter
float T;

// --- the year: four seasons, each held ~10 s and cross-faded over ~3 s -----------
vec4 seasonWeights(float t) {
  float L = 10.0, F = 3.0, y = mod(t, 4.0 * L);
  vec4 w = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    float d = y - float(k) * L; if (d < -F) d += 4.0 * L;
    float on = smoothstep(-F, 0.0, d) * (1.0 - smoothstep(L - F, L, d));
    if (k == 0) w.x = on; else if (k == 1) w.y = on; else if (k == 2) w.z = on; else w.w = on;
  }
  return w / max(1e-3, w.x + w.y + w.z + w.w);
}
vec3 pick(vec3 sp, vec3 su, vec3 au, vec3 wi) { return sp * W.x + su * W.y + au * W.z + wi * W.w; }
float pickf(float sp, float su, float au, float wi) { return sp * W.x + su * W.y + au * W.z + wi * W.w; }

const vec2 SUN = vec2(0.70, 0.80);
const float SHORE = 0.40, LAKE_BOT = 0.12;

vec3 sunColor() { return pick(lin(vec3(1.0, 0.93, 0.8)), lin(vec3(1.0, 0.97, 0.88)), lin(vec3(1.0, 0.66, 0.32)), lin(vec3(1.0, 0.96, 0.94))); }
vec3 hazeColor() { return pick(lin(vec3(0.86, 0.8, 0.86)), lin(vec3(0.72, 0.84, 0.96)), lin(vec3(0.96, 0.68, 0.5)), lin(vec3(0.8, 0.84, 0.9))); }

// ---------------------------------------------------------------- sky and clouds
// Cloud density on a ground plane seen in perspective: clouds near the horizon are small, thin and far away.
float cloudDens(vec2 p) {
  float hz = max(p.y - 0.4, 0.001);
  vec2 cp = vec2((p.x - 0.5) / (hz + 0.07) * 0.6 + T * 0.014, 1.0 / (hz + 0.07) * 0.95);
  cp += 0.4 * vec2(fbm3(cp * 0.8 + T * 0.01), fbm3(cp * 0.8 + 9.0));
  return fbm(cp * vec2(2.7, 2.1));
}
vec3 skyCol(vec2 p) {
  float h = clamp((p.y - 0.4) / 0.6, 0.0, 1.0);                 // 0 at the horizon, 1 at the zenith
  vec3 sc = sunColor();
  vec3 zen = pick(lin(vec3(0.2, 0.42, 0.82)), lin(vec3(0.06, 0.28, 0.72)), lin(vec3(0.22, 0.28, 0.52)), lin(vec3(0.38, 0.48, 0.66)));
  vec3 mid = pick(lin(vec3(0.44, 0.64, 0.92)), lin(vec3(0.26, 0.54, 0.9)), lin(vec3(0.5, 0.5, 0.7)), lin(vec3(0.56, 0.64, 0.78)));
  vec3 hor = hazeColor();
  // Rayleigh-style gradient: deep overhead, paler and warmer toward the horizon
  vec3 c = mix(hor, mid, smoothstep(0.0, 0.32, h));
  c = mix(c, zen, pow(smoothstep(0.2, 1.0, h), 1.2));
  vec2 d = p - SUN; d.x *= 1.333; float r = length(d);
  // Mie scattering: a warm glow around the sun and a brighter horizon on the sun's side
  c += sc * 0.3 * exp(-abs(p.x - SUN.x) * 1.7) * exp(-h * 7.0);
  c += sc * (0.16 * exp(-r * 3.2) + 0.55 * exp(-r * 13.0));
  c += sc * smoothstep(0.042, 0.026, r) * 8.0;
  // clouds
  float hz = p.y - 0.4;
  if (hz > 0.0) {
    float d1 = cloudDens(p);
    float cover = pickf(0.47, 0.53, 0.43, 0.38);
    float dens = smoothstep(cover, cover + 0.14, d1);
    // lighting: compare density here with a step toward the sun; thinner toward the sun = lit side
    vec2 toSun = normalize(SUN - p + vec2(1e-4, 1e-4));
    float ds = cloudDens(p + toSun * 0.02);
    float shade = clamp((d1 - ds) * 12.0 + 0.5, 0.0, 1.0);
    float thin = 1.0 - smoothstep(cover, cover + 0.32, d1);       // thin edges let the sun shine through
    vec3 amb = mix(c, lin(vec3(0.46, 0.52, 0.68)), 0.55) * 0.8;
    vec3 litc = mix(vec3(1.05), sc, 0.4) * (1.0 + 0.5 * exp(-r * 2.2));
    vec3 cc = mix(amb, litc, shade) + sc * thin * 0.6 * exp(-r * 1.6);
    cc = mix(cc, c, 0.35 * smoothstep(0.2, 0.0, hz) );
    c = mix(c, cc, dens * 0.96 * smoothstep(0.0, 0.05, hz));
    // high, thin cirrus streaks
    vec2 ci = vec2(p.x * 1.2 + T * 0.008, p.y * 26.0 + 0.5 * fbm3(vec2(p.x * 3.0, p.y * 4.0)));
    float cir = smoothstep(0.52, 0.95, fbm3(ci)) * smoothstep(0.62, 0.9, p.y) * 0.3;
    c = mix(c, mix(vec3(1.0), sc, 0.3) * 1.05, cir);
  }
  return c;
}

// ------------------------------------------------------------------- mountains
float peak(float x, float c, float w, float h) { return h * max(0.0, 1.0 - abs(x - c) / w); }
float farShape(float x0) {
  float x = x0 + 0.06 * (fbm3(vec2(x0 * 3.2, 2.0)) - 0.5);
  float m = max(peak(x, 0.17, 0.25, 1.0), max(peak(x, 0.46, 0.2, 0.68), peak(x, 0.84, 0.3, 0.92)));
  return m * (0.9 + 0.2 * fbm3(vec2(x0 * 7.0, 8.0)));
}
float farH(float x) {
  float m = farShape(x), r = ridged(vec2(x * 5.0, 1.7));
  return 0.55 + 0.33 * m * (0.8 + 0.25 * r) + 0.03 * r + 0.016 * ridged(vec2(x * 24.0, 4.1));
}
float midH(float x) { return 0.52 + 0.08 * fbm(vec2(x * 3.1, 5.0)) + 0.06 * ridged(vec2(x * 7.0, 2.0)) + 0.045 * smoothstep(0.0, 0.5, 0.5 - abs(x - 0.64)); }
float nearH(float x) { return 0.465 + 0.05 * fbm(vec2(x * 5.0, 9.0)) + 0.02 * sin(x * 7.0 + 1.0); }

vec3 farMountain(vec2 p, float h) {
  float below = h - p.y;
  vec2 fq = vec2(p.x * 8.0, p.y * 11.0 + p.x * 3.0);
  float f = ridged(fq), fx = ridged(fq + vec2(0.06, 0.0)) - f;
  float slope = (farShape(p.x + 0.012) - farShape(p.x - 0.012)) / 0.024;   // >0: face looking away from the sun
  float light = clamp(0.58 - slope * 0.3 - fx * 6.5, 0.08, 1.4);
  float gully = fbm(p * vec2(26.0, 9.0) + vec2(p.y * 6.0, 0.0));
  float snowLine = pickf(0.7, 0.77, 0.72, 0.56);
  float sn = smoothstep(snowLine - 0.04, snowLine + 0.02, p.y + 0.12 * (gully - 0.5) + 0.07 * (f - 0.5));
  vec3 rock = pick(lin(vec3(0.36, 0.38, 0.47)), lin(vec3(0.32, 0.36, 0.46)), lin(vec3(0.44, 0.36, 0.36)), lin(vec3(0.5, 0.54, 0.62)));
  rock *= 0.55 + 0.85 * fbm3(p * vec2(34.0, 70.0));
  vec3 sc = sunColor();
  vec3 snowLit = mix(lin(vec3(1.0, 0.98, 0.96)), sc, 0.25), snowShade = lin(vec3(0.46, 0.56, 0.82));
  vec3 c = mix(rock * light * mix(vec3(0.8, 0.85, 1.0), sc, clamp(light, 0.0, 1.0)), mix(snowShade, snowLit, clamp(light * 1.6 - 0.35, 0.0, 1.0)) * (0.78 + 0.4 * f), sn);
  c += sc * smoothstep(0.016, 0.0, below) * clamp(-slope, 0.0, 1.0) * 1.4;   // sunlit crest
  float haze = 0.08 + 0.3 * smoothstep(0.9, 0.5, p.y);
  return mix(c, hazeColor(), haze);
}
vec3 midRidge(vec2 p, float h) {
  vec3 c = pick(lin(vec3(0.3, 0.42, 0.52)), lin(vec3(0.24, 0.4, 0.5)), lin(vec3(0.46, 0.34, 0.34)), lin(vec3(0.5, 0.58, 0.66)));
  c *= 0.65 + 0.6 * fbm3(p * vec2(22.0, 40.0)) + 0.25 * smoothstep(-0.3, 0.3, 0.5 - p.x);
  float snow = W.w * smoothstep(0.35, 0.8, fbm3(p * vec2(18.0, 30.0)));
  c = mix(c, lin(vec3(0.9, 0.93, 0.98)), snow);
  vec3 pines = pick(lin(vec3(0.1, 0.24, 0.2)), lin(vec3(0.05, 0.2, 0.18)), lin(vec3(0.34, 0.2, 0.1)), lin(vec3(0.3, 0.36, 0.42))) * (0.6 + 0.7 * vnoise(p * vec2(120.0, 70.0)));
  c = mix(c, pines, 0.8 * smoothstep(0.6, 0.48, p.y) * (1.0 - W.w * 0.4));
  return mix(c, hazeColor(), 0.28);
}
// pines along the shore: a body of forest plus individual trees against the ridge
vec3 forest(vec2 p, float h, out float cover) {
  float cw = 0.017, cid = floor(p.x / cw), tx = fract(p.x / cw) - 0.5;
  float hv = hash1f(cid * 1.7);
  float top = h + 0.02 + 0.05 * hash1f(cid);
  float tree = step(abs(tx) * cw, (top - p.y) * 0.34) * step(p.y, top) * step(h - 0.03, p.y);
  cover = max(step(p.y, h), tree);
  vec3 base = pick(lin(vec3(0.12, 0.3, 0.14)), lin(vec3(0.05, 0.22, 0.1)), lin(vec3(0.5, 0.2, 0.05)), lin(vec3(0.2, 0.27, 0.3)));
  vec3 au = mix(lin(vec3(0.55, 0.2, 0.05)), lin(vec3(0.9, 0.58, 0.1)), hv);
  base = mix(base, au, W.z * 0.9);
  float lit = 0.4 + 0.7 * smoothstep(-0.45, 0.5, tx) + 0.35 * smoothstep(0.4, 0.55, p.y);
  vec3 c = base * lit * (0.65 + 0.6 * vnoise(p * vec2(160.0, 80.0)));
  float snow = W.w * (0.25 + 0.4 * smoothstep(0.3, 0.9, fbm3(p * vec2(60.0, 90.0) + 3.0))) * (0.6 + 0.4 * step(p.y, top)) * (0.6 + 0.5 * smoothstep(-0.4, 0.5, tx));
  c = mix(c, lin(vec3(0.88, 0.93, 1.0)), snow);
  return c * (0.85 + 0.4 * smoothstep(0.38, 0.5, p.y));
}

vec3 land(vec2 p) {
  vec3 c;
  float hN = nearH(p.x), hM = midH(p.x), hF = farH(p.x);
  float cov;
  vec3 fc = forest(p, hN, cov);
  if (cov > 0.5) c = fc;
  else if (p.y < hM) c = midRidge(p, hM);
  else if (p.y < hF) c = farMountain(p, hF);
  else c = skyCol(p);
  // morning mist lying on the water
  float m = smoothstep(0.045, 0.0, p.y - SHORE) * (0.3 + 0.5 * fbm(vec2(p.x * 4.5 + T * 0.03, p.y * 24.0))) * pickf(0.6, 0.25, 0.55, 0.8);
  c = mix(c, hazeColor(), clamp(m, 0.0, 0.7));
  return c;
}

// ------------------------------------------------------------------------ lake
float waveH(vec2 q, float t) {
  float h = 0.0;
  h += vnoise(vec2(q.x * 1.0 + t * 0.22, q.y * 2.4 - t * 0.38)) * 0.55;
  h += vnoise(vec2(q.x * 2.3 - t * 0.33, q.y * 5.2 + t * 0.6)) * 0.3;
  h += vnoise(vec2(q.x * 5.1 + t * 0.5, q.y * 11.0 - t * 0.8)) * 0.15;
  return h;
}
vec3 lake(vec2 p) {
  float depth = clamp((SHORE - p.y) / (SHORE - LAKE_BOT), 0.0, 1.0);     // 0 at the far shore, 1 near you
  float persp = 1.0 / (0.1 + depth * 1.25);                               // ripples shrink toward the horizon
  vec2 wp = vec2(p.x * 7.0 * persp, persp * 3.2);
  float h0 = waveH(wp, T), hx = waveH(wp + vec2(0.06, 0.0), T), hy = waveH(wp + vec2(0.0, 0.06), T);
  vec2 n = vec2(hx - h0, hy - h0) * 16.0;                                 // surface slope
  float calm = 0.5 + 0.5 * smoothstep(0.35, 0.8, vnoise(vec2(p.x * 2.5 + T * 0.04, p.y * 14.0)));   // wind lanes: calm and rough bands
  vec2 sl = n * calm;
  // reflection: mirror image of everything above, bent by the slope (more near you, where waves look bigger)
  vec2 q = vec2(p.x + sl.x * 0.016 * (0.25 + depth), 2.0 * SHORE - p.y + sl.y * 0.03 * (0.25 + depth));
  vec3 refl = land(q);
  // the water itself: deep blue-green far out, clearer and greener in the shallows
  vec3 deepC = pick(lin(vec3(0.05, 0.2, 0.28)), lin(vec3(0.03, 0.2, 0.32)), lin(vec3(0.08, 0.16, 0.24)), lin(vec3(0.3, 0.4, 0.48)));
  vec3 shallow = pick(lin(vec3(0.16, 0.42, 0.4)), lin(vec3(0.1, 0.44, 0.42)), lin(vec3(0.22, 0.36, 0.32)), lin(vec3(0.6, 0.7, 0.74)));
  vec3 body = mix(deepC, shallow, smoothstep(0.55, 1.0, depth) * (0.7 + 0.5 * vnoise(p * vec2(40.0, 30.0))));
  body += sunColor() * 0.06 * smoothstep(0.35, 0.9, h0) * calm;           // sun glows through the wave crests
  // Fresnel: low angles reflect like a mirror; looking down you see into the water
  float F = mix(0.88, 0.42, smoothstep(0.0, 1.0, depth)) * (1.0 - 0.28 * length(sl) * (0.3 + depth));
  vec3 c = mix(body, refl * (0.92 - 0.12 * depth), clamp(F, 0.0, 1.0));
  // sun glitter: tiny facets facing the sun, in a path that widens toward you
  float pathW = 0.03 + 0.16 * depth;
  float path = exp(-pow((p.x - SUN.x) / pathW, 2.0));
  float facet = smoothstep(0.66, 0.9, waveH(wp * 1.9 + 3.1, T * 1.3) + 0.25 * (sl.y + 0.3)) * calm;
  float sp = step(0.93, hash1(floor(p * vec2(320.0, 240.0)) + floor(T * 6.0)));
  c += sunColor() * (facet * path * pickf(2.2, 2.8, 2.0, 1.1) + sp * path * 1.3 + 0.12 * path * (0.5 + 0.5 * smoothstep(0.4, 0.8, h0)));
  // ice at the edges in winter
  float ice = W.w * smoothstep(0.55, 0.95, depth + 0.3 * vnoise(p * 26.0) + 0.1);
  c = mix(c, lin(vec3(0.78, 0.86, 0.94)) * (0.8 + 0.3 * vnoise(p * vec2(60.0, 20.0))), ice * 0.75);
  // foam where the little waves reach the shore
  float mt = LAKE_BOT + 0.01 + 0.018 * sin(p.x * 6.0 + 1.0) + 0.012 * vnoise(vec2(p.x * 20.0, 1.0));
  float lap = 0.5 + 0.5 * sin(p.x * 50.0 + T * 1.1) * sin(T * 0.8 + p.x * 9.0);
  float foam = smoothstep(0.016, 0.0, p.y - mt - 0.005 * lap) * (0.6 + 0.6 * vnoise(vec2(p.x * 90.0 + T, p.y * 90.0))) * (1.0 - W.w * 0.6);
  c = mix(c, lin(vec3(0.95, 0.97, 1.0)), clamp(foam, 0.0, 0.8));
  return c;
}

// ---------------------------------------------------------------------- meadow
vec3 meadow(vec2 p, float wind) {
  float depth = clamp((p.y) / LAKE_BOT, 0.0, 1.0);          // 0 at the bottom edge, 1 at the shore
  vec3 grass = pick(lin(vec3(0.34, 0.66, 0.22)), lin(vec3(0.26, 0.55, 0.14)), lin(vec3(0.75, 0.56, 0.2)), lin(vec3(0.82, 0.86, 0.94)));
  float sway = sin(p.y * 30.0 + T * 2.0) * (0.5 + 1.0 * wind);
  float b1 = vnoise(vec2(p.x * 230.0 + sway, p.y * 22.0));
  float b2 = vnoise(vec2(p.x * 120.0 + sway * 0.7 + 9.0, p.y * 40.0));
  float shade = 0.5 + 0.55 * b1 + 0.35 * b2 + 0.28 * sin(p.x * 16.0 - T * 1.7) * wind;
  vec3 c = grass * shade * (0.5 + 0.55 * (1.0 - depth) + 0.2 * depth);
  c = mix(c, c * mix(vec3(0.4, 0.5, 0.35), vec3(1.4, 1.3, 1.0), smoothstep(0.2, 0.9, p.x)), 0.35);   // sun comes from the right
  // flowers in spring and summer
  vec2 fc = floor(p * vec2(120.0, 90.0)), ff = fract(p * vec2(120.0, 90.0)) - 0.5;
  float fh = hash1(fc), on = step(0.93, fh) * (W.x + 0.7 * W.y);
  vec3 fcol = mix(mix(lin(vec3(1.0, 0.55, 0.72)), lin(vec3(1.0, 0.95, 0.4)), hash1(fc + 4.0)), lin(vec3(0.6, 0.65, 1.0)), step(0.8, hash1(fc + 9.0)) * W.y);
  c = mix(c, fcol * 1.3, on * smoothstep(0.34, 0.2, length(ff + vec2(0.0, 0.1))));
  // autumn litter, winter sparkle
  float litter = W.z * step(0.9, hash1(floor(p * vec2(160.0, 120.0)) + 3.0));
  c = mix(c, lin(vec3(0.85, 0.35, 0.08)), litter * 0.8);
  c += lin(vec3(1.0)) * W.w * step(0.985, hash1(floor(p * vec2(240.0, 180.0)) + floor(T * 4.0))) * 1.6;
  return c;
}

// ---------------------------------------------------------- pine and boulder
vec4 boulder(vec2 p) {
  vec2 b = p - vec2(0.125, 0.085);
  float e = length(b * vec2(1.0, 1.7)), m = smoothstep(0.088, 0.082, e);
  float nz = fbm3(p * 55.0);
  vec3 stone = lin(vec3(0.5, 0.48, 0.45)) * (0.45 + 0.7 * nz);
  float lt = 0.45 + 1.0 * clamp(b.x / 0.17 + 0.5 + b.y * 3.0, 0.0, 1.0);
  vec3 moss = pick(lin(vec3(0.28, 0.5, 0.2)), lin(vec3(0.22, 0.42, 0.14)), lin(vec3(0.5, 0.4, 0.14)), lin(vec3(0.92)));
  stone = mix(stone, moss * (0.6 + 0.8 * nz), smoothstep(0.0, 0.05, b.y + 0.02 * nz) * 0.85);
  return vec4(stone * lt, m);
}
vec4 pine(vec2 p, float wind) {
  vec2 o = p - vec2(0.13, 0.11);
  float x = o.x - 0.012 * sin(T * 0.9 + o.y * 3.0) * wind * o.y * 3.0;
  float trunk = step(abs(x), 0.006 + 0.004 * (1.0 - o.y)) * step(0.0, o.y) * step(o.y, 0.5);
  float tiers = 0.0, lit = 0.0, snowTop = 0.0;
  for (int k = 0; k < 7; k++) {
    float fk = float(k), base = 0.04 + fk * 0.066, ht = 0.155 - fk * 0.007, yy = o.y - base;
    float jag = 0.009 * sin(x * 130.0 + fk * 2.0) + 0.006 * hash1(vec2(floor(x * 70.0), fk));
    float wdt = (ht - yy) * (0.74 - fk * 0.08) + jag;
    float m = step(0.0, yy) * step(yy, ht) * step(abs(x), wdt);
    if (m > 0.5) { lit = 0.45 + 0.65 * smoothstep(-0.05, 0.09, x) + 0.3 * (yy / ht); tiers = 1.0; snowTop = smoothstep(0.1, 0.55, yy / ht + 0.35 * (hash1(vec2(floor(p.x * 90.0), fk)) - 0.5)); }
  }
  vec3 needles = pick(lin(vec3(0.15, 0.36, 0.18)), lin(vec3(0.07, 0.26, 0.12)), lin(vec3(0.14, 0.26, 0.1)), lin(vec3(0.2, 0.27, 0.25)));
  needles *= (0.6 + 0.7 * vnoise(p * vec2(170.0, 70.0))) * lit;
  needles = mix(needles, lin(vec3(0.96, 0.98, 1.0)) * (0.7 + 0.5 * lit), W.w * snowTop * smoothstep(0.35, 0.7, vnoise(p * vec2(90.0, 60.0) + 2.0) + 0.3));
  vec3 c = mix(lin(vec3(0.2, 0.13, 0.09)) * (0.6 + 0.8 * smoothstep(-0.01, 0.01, x)), needles, tiers);
  return vec4(c, max(trunk, tiers));
}

// -------------------------------------------------------------- things in the air
vec4 airborne(vec2 p, float wind) {
  vec3 pc = pick(lin(vec3(1.0, 0.72, 0.82)), lin(vec3(1.0, 0.95, 0.6)), lin(vec3(0.95, 0.45, 0.12)), lin(vec3(1.0)));
  float amount = pickf(0.4, 0.22, 0.5, 0.75);
  vec4 res = vec4(0.0);
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    vec2 g = vec2(16.0 + fk * 9.0, 11.0 + fk * 6.0);
    vec2 q = p * g + vec2(T * (0.3 + 0.4 * wind) * (1.0 + fk * 0.4) + fk * 3.1, T * pickf(0.4, 0.12, 0.55, 0.75) * (1.0 + fk * 0.45));
    vec2 id = floor(q), f = fract(q) - 0.5;
    float h = hash1(id + fk * 11.0);
    vec2 o = (vec2(hash1(id + 3.0), hash1(id + 5.0)) - 0.5) * 0.55 + vec2(0.15 * sin(T * 2.0 + h * 6.28), 0.05 * cos(T * 1.6 + h * 9.0));
    float rr = 0.085 + 0.04 * fk;
    float a = smoothstep(rr, rr * 0.3, length((f - o) * vec2(1.0, 1.0 + W.z))) * step(1.0 - amount * 0.4, h);
    res = vec4(mix(res.rgb, pc, a), max(res.a, a));
  }
  return res;
}
vec3 birds(vec2 p, vec3 c) {
  float bt = mod(T * 0.05, 1.7) - 0.3;
  for (int k = 0; k < 5; k++) {
    float fk = float(k);
    vec2 b = vec2(bt + 0.045 * fk, 0.84 - abs(fk - 2.0) * 0.026 + 0.008 * sin(T * 2.0 + fk));
    vec2 q = p - b; q.x *= 1.3;
    float flap = 0.5 + 0.5 * sin(T * 8.0 + fk * 0.7);
    float v = smoothstep(0.0035, 0.0, abs(q.y - abs(q.x) * (0.9 * flap - 0.1))) * step(abs(q.x), 0.013);
    c = mix(c, lin(vec3(0.1, 0.1, 0.14)), v * (W.x + W.y) * 0.9);
  }
  return c;
}

vec3 scene(vec2 p) {
  float wind = 0.5 + 0.5 * sin(T * 0.7) * sin(T * 0.23 + 1.0);
  float edge = 0.018 * sin(p.x * 6.0 + 1.0) + 0.012 * vnoise(vec2(p.x * 20.0, 1.0));
  float meadowTop = LAKE_BOT + 0.01 + edge;
  vec3 c;
  if (p.y >= SHORE) c = land(p);
  else if (p.y >= meadowTop) c = lake(p);
  else c = meadow(p, wind);
  c = birds(p, c);
  vec4 bo = boulder(p); c = mix(c, bo.rgb, bo.a);
  vec4 pn = pine(p, wind); c = mix(c, pn.rgb, pn.a);
  // light shafts from the sun, washing across everything
  vec2 d = p - SUN; d.x *= 1.333;
  float r = length(d), ang = atan(d.y, d.x);
  float rays = pow(max(0.0, 0.5 + 0.5 * sin(ang * 9.0 + T * 0.12) + 0.3 * sin(ang * 23.0 - T * 0.2)), 4.0) * exp(-r * 1.9) * pickf(0.5, 0.55, 0.7, 0.28);
  c += sunColor() * rays * (0.05 + 0.09 * smoothstep(0.3, 0.8, p.y));
  vec4 air = airborne(p, wind);
  c = mix(c, air.rgb * 1.3, air.a);
  return c;
}

void main() {
  T = uTime; W = seasonWeights(T);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) {
    vec2 o = vec2(float(i), float(j)) * 0.5 - 0.25;
    acc += scene((gl_FragCoord.xy + o) / uRes);
  }
  vec3 col = acc * 0.25;
  gl_FragColor = vec4(pow(clamp(col / 1.6, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);   // stored with headroom for highlights
}`;

const SCENE_VERT = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';

const SHOW_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uGrid;
uniform float uBright, uGamma;
void main() {
  vec2 g = vUv * uGrid, id = floor(g), f = fract(g) - 0.5;
  vec3 col = pow(texture2D(uTex, (id + 0.5) / uGrid).rgb, vec3(2.2)) * 1.6;
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float pitch = 1.0 / max(fwidth(g.x), 1e-4);                    // dot spacing in screen pixels
  float rad = 0.36 + 0.13 * smoothstep(0.0, 1.2, lum);
  float d = length(f), aa = fwidth(d) * 1.1 + 0.015;
  float m = smoothstep(rad + aa, rad - aa, d);
  float fade = smoothstep(2.0, 4.0, pitch);                       // too small to see as dots: melt into a smooth image
  m = mix(0.62, m, fade);
  vec3 bg = vec3(0.003, 0.004, 0.004);
  vec3 outc = mix(bg, col * 1.2, m) + col * 0.16 * exp(-d * d * 9.0) * fade;   // each dot glows a little into the dark
  vec2 v = vUv - 0.5;
  outc *= 1.0 - 0.55 * dot(v, v) * 1.5;                           // soft vignette
  gl_FragColor = vec4(pow(outc * uBright, vec3(uGamma)), 1.0);
}`;
const SHOW_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

function create(name, opts = {}) {
  const aspect = opts.aspect || 4 / 3;
  const across = opts.dots || 210, down = Math.round(across / aspect);
  const rt = new THREE.WebGLRenderTarget(across, down, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false });
  rt.texture.generateMipmaps = false;
  const sceneMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uRes: { value: new THREE.Vector2(across, down) } }, vertexShader: SCENE_VERT, fragmentShader: SCENE_FRAG, depthTest: false, depthWrite: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sceneMat); quad.frustumCulled = false;
  const scn = new THREE.Scene(); scn.add(quad);
  const cam = new THREE.Camera();
  const material = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: rt.texture }, uGrid: { value: new THREE.Vector2(across, down) }, uBright: { value: opts.brightness || 1.0 }, uGamma: { value: opts.gamma || 1.0 } },
    vertexShader: SHOW_VERT, fragmentShader: SHOW_FRAG
  });
  material.extensions = { derivatives: true };
  let last = -1;
  return {
    material, aspect,
    update(t, renderer) {
      if (!renderer || Math.abs(t - last) < 1 / 90) return;      // at most ~90 repaints a second
      last = t;
      sceneMat.uniforms.uTime.value = t;
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(rt); renderer.render(scn, cam); renderer.setRenderTarget(prev);
    }
  };
}

return { create };
})();
