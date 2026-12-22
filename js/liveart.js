/*
 * "Alpine Year": an original living painting for the gallery.
 *
 * A mountain lake through four seasons, each lived as one day: dawn over the pass, noon,
 * alpenglow, a night of stars, and the next season arriving before sunrise. Shown as a
 * grid of small glowing dots.
 *
 * The landscape itself was modelled and ray-traced offline (tools/alpine): simulated river
 * erosion carved the range, and the images in art/alpine/ hold its surface colours plus how
 * much light each pixel gets from the sky and from the sun at six moments of the day. So the
 * page only has to do the living part, on the GPU, while you are near the painting:
 *   1. clouds   - sunlit cumulus, marched through a slab of drifting noise
 *   2. land     - sky, stars, clouds, and the mountains relit by the moving sun, haze and mist
 *   3. picture  - the lake reflecting (2), the bank and trees in the wind, snow, leaves, birds
 *   4. dots     - the frame shows (3) as round, softly glowing dots
 *
 * GalleryLiveArt.create(name, opts) -> { material, aspect, update(t, renderer) }
 */
window.GalleryLiveArt = (() => {
'use strict';

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const DAY = 34;              // seconds per season
const START = 5;             // where in the year the clock starts (seconds): spring, just after sunrise
const RISE = 0.055, SET = 0.74;      // sunrise and sunset, as fractions of a season
const MORPH0 = 0.88, MORPH = 0.27;   // the next season spreads from here, for this long
// Sun path: azimuth (degrees right of the view), height. Entries 1-6 are the six baked moments.
const SUN_PATH = [[8, -7], [13, 7.5], [38, 19], [66, 36], [98, 42], [126, 26], [150, 9], [163, -7]];
const LMAX = 1.5;            // light value stored as white by tools/alpine/pack.py

const COMMON = /* glsl */`
precision highp float;
uniform sampler2D uNoise;
uniform float T;
uniform vec3 uSun, uSunCol, uAmb, uMoon, uMoonCol, uZen, uHor, uWarm;
uniform vec4 W;                     // season weights: spring, summer, autumn, winter
uniform float uEl, uNight, uTwi;    // sun height (degrees), night 0-1, low-sun colour 0-1
#define HZ 0.36
#define KX 1.04113                  // tangent of the field of view across the picture
#define KY 0.78085
vec3 ray(vec2 p) { return vec3((p.x - 0.5) * KX, 1.0, (p.y - HZ) * KY); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return texture2D(uNoise, (i + f + 0.5) / 256.0).r; }
float n3(vec3 p) {                  // 3D noise from a 2D texture: g holds the next slice of r
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  vec2 rg = texture2D(uNoise, (i.xy + vec2(37.0, 239.0) * i.z + f.xy + 0.5) / 256.0).rg; return mix(rg.x, rg.y, f.z);
}
float fbm2(vec2 p) { return n2(p) * 0.5 + n2(p * 2.03 + 7.1) * 0.25 + n2(p * 4.1 + 3.7) * 0.15 + n2(p * 8.3 + 1.9) * 0.1; }
float sq(float x) { return x * x; }
`;

/* ---------------------------------------------------------------- 1. clouds
   r = sunlight scattered toward you, g = sky light, b = how solid. */
const CLOUD_FRAG = COMMON + /* glsl */`
uniform vec2 uRes; uniform float uCover;
const float LO = 1500.0, HI = 3100.0;
float dens(vec3 q, float fine) {
  float h = (q.z - LO) / (HI - LO); if (h < 0.0 || h > 1.0) return 0.0;
  vec3 w = q + vec3(T * 62.0, T * 14.0, 0.0);
  float big = n2(w.xy / 4300.0 + 3.0);
  float d = n3(w / 1250.0) * 0.50 + n3(w / 520.0 + vec3(0.0, 0.0, T * 0.02)) * 0.29;
  if (fine > 0.5) d += n3(w / 215.0 + vec3(0.0, 0.0, T * 0.05)) * 0.145 + n3(w / 92.0 - vec3(0.0, 0.0, T * 0.08)) * 0.065; else d += 0.105;
  float top = mix(0.42, 1.0, big);                                   // some clouds tower, most stay low
  float shape = smoothstep(0.0, 0.07, h) * (1.0 - smoothstep(top * 0.35, top, h));
  return clamp((d + (big - 0.5) * 0.3 - (1.0 - uCover) - (1.0 - shape) * 0.36) * 8.0, 0.0, 1.0);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x / uRes.x, HZ + gl_FragCoord.y / uRes.y * (1.0 - HZ));
  vec3 v = normalize(ray(p));
  vec3 L = uNight > 0.6 ? uMoon : uSun;
  if (v.z < 0.028) { gl_FragColor = vec4(0.0); return; }
  float t0 = LO / v.z, t1 = min(HI / v.z, 34000.0);
  float dt = (t1 - t0) / float(STEPS), t = t0 + dt * hash(gl_FragCoord.xy + 0.37);
  float mu = dot(v, L), Tr = 1.0, sun = 0.0, amb = 0.0;
  float ph = 0.55 + 0.45 * sq(max(mu, 0.0)) + 2.6 * pow(max(mu, 0.0), 24.0);     // bright edges when the sun is behind
  for (int i = 0; i < STEPS; i++) {
    vec3 q = v * t; float d = dens(q, 1.0);
    if (d > 0.004) {
      float od = 0.0, s = 110.0;
      for (int k = 0; k < 4; k++) { od += dens(q + L * s, 0.0) * s; s *= 1.9; }
      float a = 1.0 - exp(-d * dt * 0.0062), h = (q.z - LO) / (HI - LO);
      float lit = 0.68 * exp(-od * 0.0040) + 0.32 * exp(-od * 0.00065);             // direct, plus light that has bounced around inside
      sun += Tr * a * lit * (1.0 - 0.4 * exp(-d * 5.0)); amb += Tr * a * (0.62 + 0.7 * h); Tr *= 1.0 - a;
      if (Tr < 0.02) break;
    }
    t += dt;
  }
  float far = exp(-t0 / 26000.0) * smoothstep(0.028, 0.06, v.z);
  gl_FragColor = vec4(sun * ph * 0.78, amb, (1.0 - Tr), far);
}`;

/* ------------------------------------------------------------ 2. sky and land */
const LAND_FRAG = COMMON + /* glsl */`
uniform vec2 uRes, uCabin, uSunP, uMoonP;
uniform sampler2D uCloud, uFarA, uFarB, uFL0, uFL1, uFD;
uniform vec3 uW0, uW1, uMW0; uniform float uMorph, uKeyDir, uAurora;
vec3 sky(vec3 v, float horizonOnly) {
  float h = max(v.z, 0.0), mu = dot(v, uSun);
  vec3 c = mix(uHor, uZen, 1.0 - exp(-h * 3.1));
  // low sun: a band of orange on its side of the sky, rose and violet opposite
  float side = 0.5 + 0.5 * mu;
  c = mix(c, mix(vec3(0.62, 0.38, 0.50), uWarm, smoothstep(0.72, 1.0, side)) * (0.4 + 0.75 * side), uTwi * exp(-h * 4.6) * 0.85);
  c = mix(c, vec3(0.34, 0.27, 0.46) * 0.8, uTwi * 0.35 * exp(-sq((h - 0.24) / 0.16)));
  float m = max(mu, 0.0);
  c += uSunCol * (0.035 * pow(m, 6.0) + 0.10 * pow(m, 60.0) + 0.5 * pow(m, 900.0)) * (1.0 - horizonOnly * 0.6);
  return c;
}
void main() {
  vec2 p = gl_FragCoord.xy / uRes; vec3 rv = ray(p), v = normalize(rv);
  vec4 fd = texture2D(uFD, p); float cov = fd.b;
  vec3 c = sky(v, 0.0);
  if (cov < 0.995) {
    // ---- night: stars that twinkle, the Milky Way, a moon with seas, northern lights in winter
    if (uNight > 0.01) {
      vec2 sp = p * vec2(320.0, 240.0) + vec2(T * 0.10, -T * 0.03), id = floor(sp);
      float hs = hash(id), tw = 0.65 + 0.35 * sin(T * (1.5 + 4.0 * hash(id + 7.0)) + hs * 60.0);
      float band = exp(-sq((p.y - 0.42 - (p.x - 0.1) * 0.62) / 0.13)), mw = band * (0.35 + 0.9 * fbm2(p * vec2(9.0, 12.0) + 4.0));
      float st = smoothstep(0.985 - 0.02 * band, 1.0, hs) * (0.35 + 1.6 * pow(hash(id + 3.0), 6.0)) * tw;
      vec3 night = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.7), hash(id + 5.0)) * st * 0.42 + vec3(0.30, 0.32, 0.46) * mw * 0.055 * (0.6 + 0.8 * fbm2(p * 26.0));
      float ss = floor(T / 7.0), q = fract(T / 7.0) * 7.0;                     // now and then a shooting star
      vec2 a = vec2(0.3 + 0.5 * hash(vec2(ss, 1.0)), 0.93), dr = normalize(vec2(-0.8, -0.35)), r = p - a - dr * q * 0.75;
      float al = dot(r, -dr); night += vec3(0.9, 0.95, 1.0) * smoothstep(0.0035, 0.0, length(r + dr * al)) * smoothstep(0.16, 0.0, al) * step(0.0, al) * step(q, 0.55) * 1.2;
      c += night * uNight * smoothstep(0.0, 0.16, v.z);
      vec2 md = (p - uMoonP) * vec2(1.3333, 1.0); float mr = length(md);
      float disc = smoothstep(0.0265, 0.0225, mr);
      c += uMoonCol * (disc * (0.75 + 0.4 * fbm2(md * 95.0 + 2.0)) * 3.2 + 0.32 * exp(-mr * 24.0) + 0.09 * exp(-mr * 6.0)) * 1.4;
      if (uAurora > 0.01) {
        vec3 au = vec3(0.0);
        for (int k = 0; k < 3; k++) {
          float fk = float(k), x = p.x * 2.2 + 0.35 * sin(p.x * 5.0 + T * 0.22 + fk * 2.0) + 0.2 * n2(vec2(p.x * 6.0 + T * 0.2, fk * 9.0));
          float base = 0.60 + 0.07 * fk + 0.05 * sin(x * 2.4 + T * 0.17 + fk) + 0.03 * n2(vec2(x * 5.0, T * 0.3 + fk));
          float y = p.y - base, rays = 0.35 + 0.9 * n2(vec2(x * 34.0 + T * 0.7, fk * 5.0 + T * 0.15)) * n2(vec2(x * 11.0 - T * 0.35, fk));
          float s = smoothstep(-0.008, 0.012, y) * exp(-max(y, 0.0) * (8.5 - 2.0 * fk)) * rays * smoothstep(0.1, 0.55, n2(vec2(x * 1.4 - T * 0.08, fk * 3.0)));
          au += mix(vec3(0.10, 0.85, 0.42), vec3(0.42, 0.18, 0.75), smoothstep(0.02, 0.24, y)) * s;
        }
        c += au * uAurora * 0.62;
      }
    }
    // the sun's own disc
    vec2 sd = (p - uSunP) * vec2(1.3333, 1.0); float sr = length(sd);
    c += uSunCol * (smoothstep(0.024, 0.018, sr) * 4.5 + 0.22 * exp(-sr * 16.0));
    // high thin cirrus, then the cumulus
    vec2 cp = rv.xy / max(rv.z, 0.02);
    float ci = smoothstep(0.42, 0.85, fbm2(vec2(cp.x * 0.42 + T * 0.012, cp.y * 0.16) + 0.6 * n2(cp * 0.2))) * smoothstep(0.05, 0.3, rv.z) * 0.38;
    c = mix(c, uSunCol * 0.27 + uAmb * 0.9 + uMoonCol * 0.1, ci * (1.0 - 0.7 * uNight));
    if (p.y > HZ) {
      vec4 cl = texture2D(uCloud, vec2(p.x, (p.y - HZ) / (1.0 - HZ)));
      vec3 lit = uSunCol * cl.r * 0.66 + uMoonCol * cl.r * 0.7 * uNight + uAmb * cl.g * 0.62;
      vec3 bg = sky(normalize(vec3(v.xy, 0.03)), 1.0);
      c = mix(c, mix(bg * cl.b, lit, cl.a) + c * (1.0 - cl.b), step(0.001, cl.b));
    }
  }
  if (cov > 0.004) {
    // ---- the land: this season's colours, the next spreading over them
    float dist = 100.0 * exp2(fd.g * 7.0); vec3 P = rv * dist; P.z += 2.6;
    float key = clamp(uKeyDir > 0.5 ? (0.86 - p.y) * 1.9 : uKeyDir < -0.5 ? (p.y - 0.34) * 1.9 : 0.5, 0.0, 1.0);
    key = mix(n2(p * 190.0) * 0.6 + n2(p * 24.0) * 0.4, key, abs(uKeyDir) * 0.75);
    float m = smoothstep(key * 0.75, key * 0.75 + 0.25, uMorph);
    vec3 alb = pow(mix(texture2D(uFarA, p).rgb, texture2D(uFarB, p).rgb, m), vec3(2.2));
    vec3 l0 = texture2D(uFL0, p).rgb, l1 = texture2D(uFL1, p).rgb; l0 *= l0; l1 *= l1;
    float sun = (dot(l0, uW0) + dot(l1, uW1)) * LMAX, moon = dot(l0, uMW0) * LMAX, ao = fd.r * fd.r * LMAX;
    // shadows of the clouds sailing over the slopes
    float cs = 1.0 - 0.72 * smoothstep(0.47, 0.62, fbm2((P.xy + vec2(T * 62.0, T * 14.0)) / 1250.0)) * smoothstep(8.0, 22.0, uEl);
    vec3 li = uSunCol * sun * cs + uMoonCol * moon + uAmb * ao * 1.05;
    vec3 lc = alb * li;
    // a cabin with a lamp in the window after dark
    vec2 cw = (p - uCabin) * vec2(320.0, 240.0);
    float win = smoothstep(0.95, 0.45, abs(cw.x)) * smoothstep(1.0, 0.5, abs(cw.y)) + smoothstep(0.95, 0.45, abs(cw.x - 5.0)) * smoothstep(1.0, 0.5, abs(cw.y));
    float lamp = smoothstep(0.35, 0.85, uNight) * (0.92 + 0.08 * sin(T * 7.0) * sin(T * 3.1));
    lc += vec3(1.0, 0.5, 0.16) * (win * 1.5 + 0.075 * exp(-dot(cw, cw) * 0.02)) * lamp;
    // air between you and the mountain, and mist lying on the water early and late
    vec3 hz = mix(sky(normalize(vec3(v.xy, 0.035)), 1.0), uAmb * 1.05 + uSunCol * 0.05, 0.45);   // the air is lit by the whole sky, so it stays bluer than the horizon
    float air = 1.0 - exp(-dist / mix(24000.0, 14000.0, uTwi * 0.7 + W.w * 0.3));
    lc = mix(lc, hz, air * 0.92);
    float mist = exp(-max(P.z, 0.0) / (26.0 + dist * 0.017)) * smoothstep(120.0, 900.0, dist) * (0.25 + 1.1 * fbm2(vec2(P.x / 210.0 + T * 0.10, P.z / 28.0 - T * 0.04 + dist * 0.002)));
    mist *= dot(W, vec4(0.55, 0.3, 0.8, 0.6)) * (0.12 + 0.95 * max(uTwi, uNight * 0.6));
    lc = mix(lc, hz * 0.85 + uSunCol * 0.05 + uAmb * 0.12, clamp(mist, 0.0, 0.86));
    c = mix(c, lc, cov);
  }
  // smoke from the cabin chimney, leaning with the wind
  vec2 sm = p - uCabin - vec2(0.0165, 0.021);
  if (sm.y > 0.0 && sm.y < 0.2) {
    float lean = 0.16 * sm.y + 1.1 * sm.y * sm.y + 0.012 * (n2(vec2(sm.y * 34.0 - T * 0.9, 3.0)) - 0.5) * smoothstep(0.0, 0.05, sm.y);
    float wd = 0.0022 + 0.075 * sm.y, k = exp(-sq((sm.x - lean) / wd)) * (0.35 + 0.9 * n2(vec2((sm.x - lean) * 150.0, sm.y * 85.0 - T * 1.9)));
    k *= exp(-sm.y * 21.0) * dot(W, vec4(0.45, 0.2, 0.7, 0.95)) * 0.75;
    c = mix(c, uAmb * 0.75 + uSunCol * 0.16 + uMoonCol * 0.12, clamp(k, 0.0, 1.0));
  }
  gl_FragColor = vec4(c, cov);
}`;

/* ------------------------------------------------ 3. lake, bank, weather, wildlife */
const PIC_FRAG = COMMON + /* glsl */`
uniform vec2 uRes, uSunP, uMoonP, uCabin;
uniform sampler2D uLand, uNA, uNB, uA0, uA1, uAS, uB0, uB1, uBS;
uniform vec3 uW0, uW1, uMW0; uniform float uMorph, uKeyDir, uExp, uWind;
vec3 landAt(vec2 p) { return texture2D(uLand, clamp(p, vec2(0.002), vec2(0.998))).rgb; }

// slope of the water at a spot (metres), waves too small to see at that distance left out
vec2 slope(vec2 q, float px, float amp) {
  vec2 s = vec2(0.0); float a = 1.0, wl = 9.0;
  mat2 R = mat2(0.86, 0.5, -0.5, 0.86); vec2 u = q;
  for (int i = 0; i < 5; i++) {
    float see = 1.0 - smoothstep(0.25, 0.8, px / wl);
    vec2 w = u / wl * vec2(0.62, 1.55) + vec2(0.3, -1.0) * T * (0.42 + 0.17 * float(i));
    float h = n2(w), e = 0.22;
    s += a * see * vec2(n2(w + vec2(e, 0.0)) - h, n2(w + vec2(0.0, e)) - h) / e * vec2(0.62, 1.55);
    wl *= 0.46; a *= 0.80; u = R * u + 31.7;
  }
  return s * amp;
}
vec3 lake(vec2 p) {
  float below = max(HZ - p.y, 0.0012), D = 2.6 / (below * KY); vec3 v = normalize(ray(p));
  vec2 q = vec2((p.x - 0.5) * KX * D, D);
  float px = D * D * KY / uRes.y / 2.6 * 0.42;                               // depth of water one dot covers
  float gust = smoothstep(0.35, 0.75, fbm2(vec2(q.x / 34.0 + T * 0.10, q.y / 90.0 + T * 0.035)));   // cat's-paws
  float ice = smoothstep(0.35, 0.95, W.w);
  float amp = mix(0.018, 0.052, gust) * (0.7 + 0.6 * uWind) * (1.0 - 0.86 * ice);
  vec2 s = slope(q, px, amp);
  // a trout rises now and then: rings spread and die away
  for (int k = 0; k < 2; k++) {
    float per = 7.0 + 4.0 * float(k), id = floor(T / per + 0.37 * float(k)), a = fract(T / per + 0.37 * float(k)) * per;
    vec2 o = vec2(-3.0 + 9.0 * hash(vec2(id, 3.0 + float(k))), 17.0 + 15.0 * hash(vec2(id, 5.0 + float(k)))), r = q - o; float rr = length(r * vec2(1.0, 0.8));
    s += r / max(rr, 0.1) * sin((rr - a * 0.85) * 7.0) * exp(-sq((rr - a * 0.85) * 1.5)) * exp(-a * 0.75) * 0.10 * (1.0 - ice);
  }
  float rough = amp * (0.35 + 1.5 * smoothstep(0.2, 2.5, px));               // what the hidden wavelets do: smear
  // mirror image of the land and sky, bent up and down by the slopes
  vec2 mp = vec2(p.x + s.x * 0.35 / KX, 2.0 * HZ - p.y);
  vec3 refl = vec3(0.0); float wsum = 0.0, jit = hash(gl_FragCoord.xy) - 0.5;
  for (int i = 0; i < 7; i++) {
    float g = (float(i) - 3.0 + jit * 0.8) / 3.0, w = exp(-g * g * 1.6);
    float y = mp.y + (abs(s.y + v.z * -0.0) * 0.9 + s.y * 0.7 + g * rough * 1.5) / KY;
    refl += landAt(vec2(mp.x + g * rough * 0.12, max(y, HZ + 0.004))) * w; wsum += w;
  }
  refl /= wsum;
  vec3 n = normalize(vec3(-s.x, -s.y, 1.0)); float cs = clamp(dot(-v, n), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(clamp(1.0 - cs, 0.0, 1.0), 5.0); F = mix(F, max(F, 0.18), ice);
  // looking into the water: deep blue-green, paler over the stones by the bank
  vec3 li = uSunCol * max(uSun.z, 0.0) + uAmb + uMoonCol * 0.3;
  float shoal = smoothstep(19.0, 9.5, D + 2.2 * n2(q * 0.8));
  vec3 bed = mix(vec3(0.10, 0.105, 0.075), vec3(0.23, 0.21, 0.15), n2(q * 5.0 + s * 9.0)) * (0.75 + 0.5 * n2(q * 13.0 + s * 20.0));
  float caus = pow(max(1.0 - abs(n2(q * 2.4 + s * 6.0 + T * 0.35) * 2.0 - 1.0), 0.0), 7.0);   // light rippling over the stones
  vec3 body = mix(vec3(0.010, 0.040, 0.046), bed * (0.62 + 0.9 * caus * uSun.z), shoal * 0.62) * li;
  vec3 c = mix(body, refl * vec3(0.95, 0.98, 1.0), F);
  // glitter: facets that happen to mirror the sun (or moon) straight at you
  vec2 s2 = s + (vec2(n2(q * 6.0 + T * 1.7), n2(q * 6.0 + 40.0 - T * 1.9)) - 0.5) * amp * 3.6 * (1.0 + smoothstep(0.1, 1.5, px));
  vec3 R = reflect(v, normalize(vec3(-s2.x, -s2.y, 1.0)));
  float gs = pow(max(dot(R, uSun), 0.0), 520.0), gm = pow(max(dot(R, uMoon), 0.0), 420.0);
  c += (uSunCol * gs * 5.5 * smoothstep(1.0, 7.0, uEl) + uMoonCol * gm * 7.5) * (1.0 - 0.55 * ice);
  // winter: dark ice with wind-blown snow lying on it
  float drift = smoothstep(0.46, 0.62, fbm2(q * vec2(0.055, 0.03) + 5.0) + 0.10 * n2(q * vec2(0.6, 0.35)) - 0.03) * ice;
  c = mix(c, vec3(0.86, 0.9, 0.96) * (uSunCol * max(uSun.z, 0.05) + uAmb * 0.9 + uMoonCol * 0.28), drift * 0.72 * smoothstep(420.0, 60.0, D));
  // a thin bright line where water meets the far shore
  return c + (uAmb * 0.05 + uSunCol * 0.02) * smoothstep(0.006, 0.0, below) * (1.0 - uNight);
}

vec4 near(vec2 p) {
  // wind: trunks lean slowly, twigs and leaves shiver, gusts run through the grass; rock stays put
  float mask = texture2D(uAS, p).g, up = smoothstep(0.30, 0.95, p.y);
  float g = n2(vec2(p.x * 5.0 - T * 0.85, p.y * 3.0 + T * 0.1));
  vec2 o = vec2(sin(T * 0.8 + p.x * 3.0) * 0.55 + sin(T * 1.9 + p.y * 9.0) * 0.25, 0.0) * up * 0.0085 * (0.4 + uWind);
  vec2 fl = vec2(n2(p * vec2(60.0, 48.0) + vec2(T * 1.5, 0.0)), n2(p * vec2(60.0, 48.0) + vec2(20.0, T * 1.3))) - 0.5;
  o += fl * mix(0.0055, 0.0085 * step(0.6, p.x), step(0.33, p.y)) * (0.35 + 0.9 * uWind);
  o.x += (g - 0.42) * 0.016 * (0.3 + uWind) * step(p.y, 0.33);
  vec2 q = p + o * smoothstep(0.02, 0.4, max(mask, max(texture2D(uAS, p + vec2(0.006, 0.0)).g, texture2D(uAS, p - vec2(0.006, 0.0)).g)));
  vec4 a = texture2D(uNA, q), b = texture2D(uNB, q);
  float key = mix(hash(floor(q * uRes)) * 0.75 + n2(q * 20.0) * 0.25, clamp(uKeyDir > 0.5 ? 1.0 - p.y : p.y, 0.0, 1.0), abs(uKeyDir) * 0.4);
  float m = smoothstep(key * 0.86, key * 0.86 + 0.14, uMorph);
  vec3 a0 = texture2D(uA0, q).rgb, a1 = texture2D(uA1, q).rgb, b0 = texture2D(uB0, q).rgb, b1 = texture2D(uB1, q).rgb;
  vec3 l0 = mix(a0 * a0, b0 * b0, m), l1 = mix(a1 * a1, b1 * b1, m); float ao = mix(sq(texture2D(uAS, q).r), sq(texture2D(uBS, q).r), m) * LMAX;
  vec3 alb = pow(mix(a.rgb, b.rgb, m), vec3(2.2));
  float sun = (dot(l0, uW0) + dot(l1, uW1)) * LMAX, moon = dot(l0, uMW0) * LMAX;
  float cs = 1.0 - 0.6 * smoothstep(0.48, 0.6, fbm2((vec2(p.x * 12.0, 12.0) + vec2(T * 62.0, T * 14.0)) / 1250.0)) * smoothstep(8.0, 22.0, uEl);
  // leaves and grass let some light through when the sun is behind them, and flash as they turn
  float thin = mask * smoothstep(0.3, 1.0, uSun.y) * (0.35 + 0.65 * n2(p * 70.0 + T * 0.6));
  vec3 li = uSunCol * (sun * (1.0 + 0.22 * mask * (g - 0.4)) + thin * 0.34) * cs + uMoonCol * moon + uAmb * ao;
  return vec4(alb * li, mix(a.a, b.a, m));
}

void flake(inout vec3 c, vec2 p, vec3 col, float a) { c = mix(c, col, clamp(a, 0.0, 1.0)); }
void main() {
  vec2 p = gl_FragCoord.xy / uRes; vec4 ld = texture2D(uLand, p);
  vec3 c = ld.rgb;
  if (p.y < HZ + 0.002) c = mix(lake(p), c, smoothstep(0.35, 0.65, ld.a));
  vec3 li = uSunCol * 0.55 + uAmb + uMoonCol * 0.35;

  // birds: a skein of geese in spring and autumn, swifts in summer
  float day = (1.0 - uNight) * (1.0 - W.w); float bt = fract(T * 0.021 + 0.1) * 1.9 - 0.35;
  for (int k = 0; k < 9; k++) {
    float fk = float(k), arm = mod(fk, 2.0) * 2.0 - 1.0, r = floor((fk + 1.0) * 0.5);
    vec2 b = vec2(bt - r * 0.021 + 0.004 * sin(T * 0.6 + fk), 0.80 + 0.05 * sin(bt * 2.6) + arm * r * 0.0115 + 0.004 * sin(T * 0.9 + fk * 1.7));
    b = mix(b, vec2(0.5 + 0.3 * sin(T * (0.31 + 0.03 * fk) + fk * 2.1), 0.70 + 0.12 * sin(T * (0.43 + 0.04 * fk) + fk * 4.0)), step(0.5, W.y));
    vec2 q = (p - b) * vec2(1.3333, 1.0); float fl = sin(T * (7.5 + 0.4 * fk) + fk * 1.3), x = abs(q.x);
    float wing = q.y - x * 0.75 * fl + x * x * 34.0 * (0.4 + fl * 0.5);
    float a = smoothstep(0.0030, 0.0008, abs(wing)) * smoothstep(0.0135, 0.0095, x) + smoothstep(0.0036, 0.0016, length(q * vec2(1.0, 1.4)));
    c = mix(c, uAmb * 0.09 + uSunCol * 0.03, clamp(a, 0.0, 1.0) * day * 0.85 * step(fk, mix(8.5, 4.5, W.y)));
  }

  // light shafts when the sun stands low in the pass: the bright sky smeared away from the sun
  if (uTwi * uSun.y > 0.05 && uEl > -1.0) {
    vec3 ray = vec3(0.0); vec2 st = (uSunP - p) / 14.0, q = p + st * hash(gl_FragCoord.xy + 3.0);
    for (int i = 0; i < 12; i++) { vec4 s = texture2D(uLand, clamp(q, vec2(0.002), vec2(0.998))); ray += min(s.rgb, vec3(3.0)) * (1.0 - s.a) * step(HZ, q.y); q += st; }
    float d = length((p - uSunP) * vec2(1.3333, 1.0));
    c += ray / 12.0 * uSunCol * exp(-d * 2.6) * 0.16 * uTwi * smoothstep(-1.0, 5.0, uEl);
  }

  vec4 nr = near(p); c = mix(c, nr.rgb, nr.a);

  // ---- what the air carries
  vec2 uv = p * vec2(1.3333, 1.0);
  if (W.w > 0.02) for (int k = 0; k < 5; k++) {                              // snow, five depths
    float fk = float(k), z = 1.0 + fk * 0.75; vec2 q = uv * (34.0 / z) + vec2(T * (0.5 + 0.9 * uWind) + 0.35 * sin(T * 0.7 + uv.y * 6.0 + fk), T * (1.5 + 0.18 * fk)) + fk * 17.3;
    vec2 id = floor(q), f = fract(q) - 0.5; float h = hash(id + fk); vec2 o = (vec2(hash(id + 2.0), hash(id + 4.0)) - 0.5) * 0.7; o.x += 0.13 * sin(T * 1.6 + h * 30.0);
    float r = (0.05 + 0.05 * hash(id + 9.0)) * (1.0 - 0.09 * fk); flake(c, p, vec3(0.93, 0.96, 1.0) * (li * 0.75 + 0.06), smoothstep(r + 0.03, r * 0.3, length((f - o) * vec2(1.0, 0.8))) * step(0.5 + 0.09 * fk, h) * W.w * (0.8 - 0.09 * fk));
  }
  if (W.z > 0.02) for (int k = 0; k < 3; k++) {                              // aspen leaves, tumbling
    float fk = float(k); vec2 q = uv * (15.0 - 3.6 * fk) + vec2(T * (0.75 + 1.1 * uWind), T * (0.85 + 0.2 * fk)) + vec2(0.4 * sin(T * 1.1 + uv.y * 7.0 + fk * 2.0), 0.0) + fk * 11.7;
    vec2 id = floor(q), f = fract(q) - 0.5; float h = hash(id + 3.0 * fk), an = T * (1.5 + 3.0 * h) + h * 40.0; vec2 o = (vec2(hash(id + 2.0), hash(id + 4.0)) - 0.5) * 0.55, e = f - o;
    e = mat2(cos(an), -sin(an), sin(an), cos(an)) * e; e.y /= 0.25 + 0.75 * abs(sin(an * 1.3)); float gate = step(0.93 - 0.30 * smoothstep(0.45, 1.0, p.x), h);
    flake(c, p, mix(vec3(0.75, 0.24, 0.03), vec3(0.95, 0.62, 0.08), hash(id + 8.0)) * li * (0.30 + 0.42 * abs(sin(an * 1.3))), smoothstep(0.105, 0.05, length(e * vec2(1.0, 1.35))) * gate * W.z);
  }
  if (W.x + W.y > 0.02) for (int k = 0; k < 2; k++) {                        // seeds on the breeze by day, fireflies on summer nights
    float fk = float(k); vec2 q = uv * (13.0 + 6.0 * fk) + vec2(T * 0.32 + 0.3 * sin(T * 0.5 + uv.y * 5.0), -T * 0.07 + 0.25 * sin(T * 0.63 + uv.x * 8.0)) + fk * 9.1;
    vec2 id = floor(q), f = fract(q) - 0.5; float h = hash(id + fk * 5.0); vec2 o = (vec2(hash(id + 2.0), hash(id + 4.0)) - 0.5) * 0.6; float d = length(f - o);
    float back = 0.35 + 1.5 * smoothstep(0.2, 1.0, uSun.y) * uTwi;
    c += (uSunCol * 0.13 * back + uAmb * 0.05) * smoothstep(0.09, 0.0, d) * step(0.80, h) * (W.x + 0.6 * W.y) * (1.0 - uNight) * smoothstep(0.62, 0.36, p.y);
    float bl = pow(max(sin(T * (0.8 + h) + h * 50.0), 0.0), 5.0) * uNight * W.y * step(0.6, h) * smoothstep(0.46, 0.22, p.y);
    c += vec3(0.75, 0.95, 0.22) * (smoothstep(0.08, 0.02, d) * 0.55 + 0.05 * exp(-d * 9.0)) * bl;
  }

  // the eye adapts: longer exposure at night; highlights roll off softly; a touch more colour
  c *= uExp; float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = max(mix(vec3(l), c, 1.13), 0.0);
  c = c * (1.0 + c * 0.16) / (1.0 + c * 0.62);
  gl_FragColor = vec4(pow(clamp(c / 1.6, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);       // stored with headroom for highlights
}`;

/* --------------------------------------------------------------------- 4. dots */
const SHOW_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex; uniform vec2 uGrid; uniform float uBright, uGamma, uFade;
#define MINDOT 3.3
#if __VERSION__ < 300
#define textureLod(t, p, l) texture2D(t, p)
#endif
// the picture as lit beads, in cells of 2^level dots
vec3 beads(float level, float px, vec3 soft) {
  float s = exp2(level); vec2 grid = uGrid / s, g = vUv * grid, id = floor(g), f = fract(g) - 0.5;
  vec3 dotc = pow(textureLod(uTex, (id + 0.5) / grid, level).rgb, vec3(2.2)) * 1.6;
  float lum = dot(dotc, vec3(0.2126, 0.7152, 0.0722)), rad = 0.41 + 0.09 * smoothstep(0.0, 0.9, lum);   // brighter dots are a little bigger
  float d = length(f), aa = max(px / s * 0.75, 0.03), m = smoothstep(rad + aa, rad - aa, d);
  return dotc * mix(0.27, 1.20 - 0.45 * d * d, m) + soft * 0.05;           // each bead over the glow of its neighbours
}
void main() {
  float px = max(fwidth(vUv.x) * uGrid.x, fwidth(vUv.y) * uGrid.y);         // finest dots per screen pixel
  vec3 soft = pow(texture2D(uTex, vUv).rgb, vec3(2.2)) * 1.6;              // smooth, mip-mapped picture for far away
  // From across the room you see big dots; walk up and each one splits into four finer ones.
  float lv = clamp(log2(max(px * MINDOT, 1e-3)), 0.0, 2.0), l0 = floor(lv), t = smoothstep(0.55, 0.95, lv - l0);
  vec3 c = beads(l0, px, soft); if (t > 0.001) c = mix(c, beads(min(l0 + 1.0, 2.0), px, soft), t);
  c = mix(c, soft * 0.93, smoothstep(4.6, 8.0, px * MINDOT));
  vec2 v = vUv - 0.5; c *= 1.0 - 0.6 * dot(v, v);
  gl_FragColor = vec4(pow(max(c, 0.0) * uBright * uFade, vec3(uGamma)), 1.0);
}`;
const FULL_VERT = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
const SHOW_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// 256² noise; g is r shifted, so one lookup gives two neighbouring slices of a 3D noise
function noiseTexture() {
  const N = 256, r = new Uint8Array(N * N), d = new Uint8Array(N * N * 4); let s = 12345;
  for (let i = 0; i < r.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; r[i] = s >>> 24; }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4; d[i] = r[y * N + x]; d[i + 1] = r[((y + 239) % N) * N + (x + 37) % N]; d[i + 3] = 255; }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

const dirOf = (az, el) => { const a = az * Math.PI / 180, e = el * Math.PI / 180; return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)]; };
const screenOf = ([x, y, z]) => y > 0.05 ? [0.5 + x / y / 1.04113, 0.36 + z / y / 0.78085] : [9, 9];
// sunlight after its path through the air: white overhead, amber then red as it sinks
function sunlight(el) {
  const e = Math.max(el, -1), am = 1 / (Math.sin(Math.max(e, 0) * Math.PI / 180) + 0.50572 * Math.pow(Math.max(e, 0) + 6.07995, -1.6364));
  const k = 3.1 * smooth(-3.5, 4, el); return [0.055, 0.105, 0.225].map(t => k * Math.exp(-t * Math.min(am, 17)));
}

/* A flipbook: the Matrix dove, 24 frames at 12 a second, packed three to a tile (one per colour channel). */
const FLIP_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; uniform sampler2D uTex; uniform float uFrame, uBright, uGamma, uFade;
void main() {
  float tile = floor(uFrame / 3.0 + 0.001), ch = uFrame - tile * 3.0;
  vec2 cell = vec2(mod(tile, 4.0), 1.0 - floor(tile / 4.0 + 0.001)), p = clamp(vUv, 0.004, 0.996);
  vec3 s = texture2D(uTex, (cell + p) / vec2(4.0, 2.0), -0.4).rgb;
  float a = ch < 0.5 ? s.r : ch < 1.5 ? s.g : s.b; a *= a;
  vec2 v = vUv - 0.5;
  vec3 c = vec3(0.0045, 0.0045, 0.005) + a * vec3(1.02, 1.0, 0.94) * (1.0 - 0.5 * dot(v, v));
  gl_FragColor = vec4(pow(max(c * uBright * uFade, 0.0), vec3(uGamma)), 1.0);
}`;
function flipbook(name, opts) {
  let ready = false, shownAt = -1;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tex = new THREE.TextureLoader().load((opts.base || 'art/') + name + '-frames.webp', () => { ready = true; }, undefined, () => console.warn('liveart: missing ' + name));
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.anisotropy = 4;
  const material = new THREE.ShaderMaterial({ uniforms: { uTex: { value: tex }, uFrame: { value: 7 }, uBright: { value: (opts.brightness || 1) * 1.1 }, uGamma: { value: opts.gamma || 1 }, uFade: { value: 0 } }, vertexShader: SHOW_VERT, fragmentShader: FLIP_FRAG });
  return { material, aspect: 4 / 3, get ready() { return ready; },
    update(t) { if (!ready) return; if (shownAt < 0) shownAt = t; material.uniforms.uFade.value = smooth(0, 1.2, t - shownAt + 0.02); if (!still) material.uniforms.uFrame.value = Math.floor(t * 12) % 24; } };
}

function create(name, opts = {}) {
  if (name === 'dove') return flipbook(name, opts);
  const aspect = opts.aspect || 4 / 3, low = !!opts.low;
  const across = opts.dots || (low ? 256 : 320), down = Math.round(across / aspect), base = (opts.base || 'art/') + name + '/';
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat); blank.needsUpdate = true;
  const tex = {}, wanted = ['far_light0', 'far_light1', 'far_data']; let left = 0;
  for (const s of SEASONS) wanted.push('far_' + s, 'near_' + s, `near_${s}_light0`, `near_${s}_light1`, `near_${s}_sky`);
  const loader = new THREE.TextureLoader();
  for (const w of wanted) {
    left++;
    tex[w] = loader.load(base + w + '.webp', t => { t.needsUpdate = true; left--; }, undefined, () => console.warn('liveart: missing ' + w));
    tex[w].premultiplyAlpha = false; tex[w].minFilter = THREE.LinearMipmapLinearFilter;
  }
  const U = { uNoise: { value: noiseTexture() }, T: { value: 0 }, W: { value: new THREE.Vector4() }, uEl: { value: 0 }, uNight: { value: 0 }, uTwi: { value: 0 },
    uRes: { value: new THREE.Vector2(across, down) }, uMorph: { value: 0 }, uKeyDir: { value: 0 }, uExp: { value: 1 }, uWind: { value: 0 }, uCover: { value: 0.5 }, uAurora: { value: 0 } };
  for (const k of ['uSun', 'uSunCol', 'uAmb', 'uMoon', 'uMoonCol', 'uZen', 'uHor', 'uWarm', 'uW0', 'uW1', 'uMW0']) U[k] = { value: new THREE.Vector3() };
  for (const k of ['uSunP', 'uMoonP', 'uCabin']) U[k] = { value: new THREE.Vector2() };
  for (const k of ['uCloud', 'uLand', 'uFarA', 'uFarB', 'uFL0', 'uFL1', 'uFD', 'uNA', 'uNB', 'uA0', 'uA1', 'uAS', 'uB0', 'uB1', 'uBS']) U[k] = { value: blank };
  U.uCabin.value.set(0.2775, 0.3745);
  const moonDir = dirOf(14, 18.5); U.uMoon.value.set(...moonDir); U.uMoonP.value.set(...screenOf(moonDir)); U.uMW0.value.set(0.45, 0.55, 0);

  const mat = (frag, extra = {}) => new THREE.ShaderMaterial({ uniforms: Object.assign({}, U, extra), vertexShader: FULL_VERT, fragmentShader: frag, depthTest: false, depthWrite: false, defines: { STEPS: low ? 18 : 30, LMAX: LMAX.toFixed(2) } });
  const cw = low ? 144 : 200, ch = low ? 96 : 132;
  const mats = [mat(CLOUD_FRAG, { uRes: { value: new THREE.Vector2(cw, ch) } }), mat(LAND_FRAG), mat(PIC_FRAG)];
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mats[0]); quad.frustumCulled = false;
  const scn = new THREE.Scene(); scn.add(quad); const cam = new THREE.Camera();
  let rts = null;
  const material = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: blank }, uGrid: { value: new THREE.Vector2(across, down) }, uBright: { value: opts.brightness || 1 }, uGamma: { value: opts.gamma || 1 }, uFade: { value: 0 } },
    vertexShader: SHOW_VERT, fragmentShader: SHOW_FRAG
  });
  material.extensions = { derivatives: true };
  function targets(renderer) {
    const two = renderer.capabilities.isWebGL2, half = two && (renderer.extensions.get('EXT_color_buffer_float') || renderer.extensions.get('EXT_color_buffer_half_float'));
    const o = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, type: half ? THREE.HalfFloatType : THREE.UnsignedByteType };
    const pic = new THREE.WebGLRenderTarget(across, down, { depthBuffer: false, stencilBuffer: false, magFilter: THREE.LinearFilter, minFilter: two ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, generateMipmaps: two });
    rts = [new THREE.WebGLRenderTarget(cw, ch, o), new THREE.WebGLRenderTarget(across, down, o), pic];
    U.uCloud.value = rts[0].texture; U.uLand.value = rts[1].texture; material.uniforms.uTex.value = pic.texture;
  }

  // everything about the light and the weather at time t (seconds)
  function almanac(t) {
    const year = (t + START) / DAY, k = Math.floor(year), u = year - k, si = ((k % 4) + 4) % 4;
    // season: the change runs from late night into the next morning
    let a = si, b = (si + 1) % 4, q = 0;
    if (u >= MORPH0) q = (u - MORPH0) / MORPH; else if (u < MORPH0 + MORPH - 1) { a = (si + 3) % 4; b = si; q = (u + 1 - MORPH0) / MORPH; }
    const w = [0, 0, 0, 0], ws = smooth(0, 1, q); w[a] += 1 - ws; w[b] += ws;
    U.T.value = t; U.W.value.set(...w); U.uMorph.value = q; U.uKeyDir.value = b === 3 ? 1 : b === 0 ? -1 : 0;     // snow comes down the mountain, melts back up it
    const A = SEASONS[a], B = SEASONS[b];
    U.uFarA.value = tex['far_' + A]; U.uFarB.value = tex['far_' + B]; U.uFL0.value = tex.far_light0; U.uFL1.value = tex.far_light1; U.uFD.value = tex.far_data;
    U.uNA.value = tex['near_' + A]; U.uNB.value = tex['near_' + B];
    U.uA0.value = tex[`near_${A}_light0`]; U.uA1.value = tex[`near_${A}_light1`]; U.uAS.value = tex[`near_${A}_sky`];
    U.uB0.value = tex[`near_${B}_light0`]; U.uB1.value = tex[`near_${B}_light1`]; U.uBS.value = tex[`near_${B}_sky`];
    // sun: along its path, blending between the baked moments on either side
    const n = SUN_PATH.length - 1, s = clamp((u - RISE + 0.075) / (SET - RISE + 0.15), 0, 1) * n, i = Math.min(n - 1, Math.floor(s)), f = s - i;
    const P = SUN_PATH, az = P[i][0] + (P[i + 1][0] - P[i][0]) * f, el = P[i][1] + (P[i + 1][1] - P[i][1]) * f;
    const L = [0, 0, 0, 0, 0, 0]; const fs = smooth(0, 1, f); L[clamp(i - 1, 0, 5)] += 1 - fs; L[clamp(i, 0, 5)] += fs;
    U.uW0.value.set(L[0], L[1], L[2]); U.uW1.value.set(L[3], L[4], L[5]);
    const sd = dirOf(az, el), sc = sunlight(el); U.uSun.value.set(...sd); U.uSunCol.value.set(...sc); U.uSunP.value.set(...screenOf(sd)); U.uEl.value = el;
    const day = smooth(-6, 14, el), night = 1 - smooth(-7, 0.5, el), low2 = smooth(-7, 1, el) * (1 - smooth(9, 27, el));
    U.uNight.value = night; U.uTwi.value = low2;
    const sky = [[[.15, .33, .74], [.66, .80, .95]], [[.085, .25, .68], [.56, .74, .94]], [[.13, .28, .62], [.70, .76, .84]], [[.22, .38, .68], [.74, .81, .90]]];
    let zen = [0, 0, 0], hor = [0, 0, 0]; w.forEach((v, j) => { zen = zen.map((x, c) => x + v * sky[j][0][c]); hor = hor.map((x, c) => x + v * sky[j][1][c]); });
    const nz = [.0035, .0065, .019], nh = [.012, .019, .043], tz = [.10, .13, .30];
    zen = mix(mix(nz, tz, smooth(-7, 2, el)), zen, smooth(0, 20, el)); hor = mix(mix(nh, [.40, .34, .46], smooth(-7, 2, el)), hor, smooth(2, 20, el));
    U.uZen.value.set(...zen); U.uHor.value.set(...hor); U.uWarm.value.set(1.15, .50 + .008 * Math.max(el, 0), .20 + .01 * Math.max(el, 0));
    const amb = mix(mix([.012, .019, .042], [.23, .20, .34], smooth(-7, 3, el)), [.46, .60, .86], day * smooth(2, 18, el)); U.uAmb.value.set(...amb);
    const mo = night * smooth(0, .06, Math.min(u > .5 ? u - .78 : 1, u < .5 ? 1 : 1)); U.uMoonCol.value.set(.105 * mo, .13 * mo, .19 * mo);
    U.uExp.value = (0.92 + 0.42 * low2) * (1 - 0.30 * w[3]) + (2.75 - 0.35 * w[3]) * Math.pow(night, 1.5);
    U.uWind.value = clamp(0.45 + 0.35 * Math.sin(t * 0.37) + 0.25 * Math.sin(t * 0.91 + 1.3), 0, 1);
    U.uCover.value = w[0] * .455 + w[1] * .435 + w[2] * .455 + w[3] * .475 - .05 * night + .02 * Math.sin(t * .11);
    U.uAurora.value = night * w[3];
    return { season: SEASONS[ws > .5 ? b : a], u, el };
  }

  let last = -1, shownAt = -1;
  return {
    material, aspect, almanac,
    get ready() { return left === 0; },
    update(t, renderer) {
      if (!renderer || Math.abs(t - last) < 1 / 70) return;
      if (!rts) targets(renderer);
      if (left) return;                                     // pictures still on their way
      if (shownAt < 0) shownAt = t;
      material.uniforms.uFade.value = smooth(0, 1.6, t - shownAt + 0.02);
      last = t; almanac(t);
      const prev = renderer.getRenderTarget();
      for (let i = 0; i < 3; i++) { quad.material = mats[i]; renderer.setRenderTarget(rts[i]); renderer.render(scn, cam); }
      renderer.setRenderTarget(prev);
    }
  };
}

return { create, DAY, START };
})();
