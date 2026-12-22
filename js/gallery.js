/*
 * Gallery walk — movement, looking, stopping at pieces, stepping up to them,
 * and sitting on the bench in the grand room at the end.
 *
 * How it works, in one paragraph:
 * You only ever walk along the hall (one axis, `pos`). Every input — wheel,
 * trackpad, touch swipe, keys, the rail — just moves a target (`posT`).
 * The body then walks to that target with real acceleration and braking, so
 * a scroll never teleports you. Each piece owns its bay; slow down in it and
 * your head turns to the piece, stop and you stroll over to stand in front of
 * it. Stepping up to a piece flies the camera in and opens the info panel.
 * scene.js draws everything; this file decides where the camera is.
 *
 * All the feel lives in TUNE below. Units are px (110 px = 1 metre).
 */
(() => {
'use strict';

const TUNE = {
  // Hall layout
  hallWidth: 660,
  firstStop: 560,       // distance from the start to the first piece
  spacing: 600,         // distance between pieces (they alternate walls)
  artY: -143,           // painting centre height relative to eye (negative = above): 2.95 m

  // Walking
  scrollGain: 1.1,      // world px per scrolled px
  touchGain: 1.6,       // world px per swiped px on touch screens
  touchFling: 0.32,     // how far a touch flick carries (seconds of velocity)
  maxLead: 520,         // a scroll can queue at most this far ahead of you
  walkSpeed: 330,       // cruising speed (px/s)
  briskSpeed: 560,      // speed when scrolling hard
  backSpeed: 230,       // walking backwards is slower
  travelSpeed: 1500,    // jumping via rail / Space over long distances
  accel: 950,           // how quickly you get going (px/s²)
  decel: 1150,          // how quickly you can brake
  keyLead: 170,         // held W/↑ keeps the target this far ahead

  // Stopping at pieces. Each piece owns its bay: the stretch of hall from
  // halfway-to-the-previous-piece to halfway-to-the-next (0%–100%).
  attendSpeed: 190,     // slow below this anywhere in a bay and your head turns to its piece
  releaseSpeed: 290,    // speed back up past this and your head returns to the path
  attendDelay: 0.15,    // seconds you must be slow before the head commits (no flicking)
  headSnap: 4.5,        // how quickly the head locks onto the piece once it commits
  snapDelay: 260,       // ms of no input before you stroll to the piece's viewing spot
  settleSpeed: 150,     // that stroll is slow and unhurried (px/s)...
  settleAccel: 420,     // ...and eases in
  standOff: 130,        // while looking at a piece you drift toward the opposite wall to take it in
  maxGazeAngle: 1.75,   // a piece more than this far round (~100°) is behind you: don't twist to look

  // Looking
  maxYaw: 2.0,          // radians either side (~115°)
  wheelLook: 0.0034,    // rad per px of horizontal trackpad swipe
  dragLook: 0.0045,     // rad per px of drag
  keyLook: 1.7,         // rad/s holding A/D/←/→
  hoverLook: [0.07, 0.04], // desktop: head drifts slightly toward the cursor
  lookReturn: 1.3,      // how fast a manual look relaxes back while walking

  // Head motion
  headTurn: 7,          // head turn spring stiffness (higher = snappier)
  bob: [1.0, 1.7, 0.12],// sway x px, bob y px, roll degrees
  breathe: [0.9, 0.006],// standing still: breathing rise (px) and a slight drift of the gaze (rad)
  strideLen: 88,        // px per footstep
  footsteps: false,     // synthesized footsteps under the music (off: the music carries the mood)

  // The grand room
  seatEye: 1.13,        // eye height when seated on the bench (m)
};

const PX = 110;
const S = window.GalleryScene, A = S.A;
const PROJECTS = window.GALLERY_PROJECTS || [];
const FINALE = window.GALLERY_FINALE || { id: 'finale', title: 'The final piece', cover: 'tex/finale.jpg' };
const $ = id => document.getElementById(id);
const view = $('view'), panel = $('panel');
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = matchMedia('(pointer: fine)').matches;
const debug = /[?&]debug/.test(location.search);
const now = () => performance.now();

/* ───────────────────────── Layout ───────────────────────── */

const halfW = TUNE.hallWidth / 2;
const artX = halfW - 14;          // painting surface, px from the hall's centre line
const stations = PROJECTS.map((p, i) => {
  const side = p.side === 'right' ? 1 : p.side === 'left' ? -1 : (i % 2 ? 1 : -1);
  const pos = TUNE.firstStop + i * TUNE.spacing;
  return { kind: 'art', p, i, side, pos, yaw: side * Math.PI / 2, artY: TUNE.artY,
           tx: side * artX, ty: TUNE.artY, tz: -pos, nx: -side, nz: 0, w: 0, h: 0 };
});
const boundaries = [TUNE.firstStop - TUNE.spacing / 2, ...stations.map(s => s.pos + TUNE.spacing / 2)];
const entryPos = boundaries[0] - TUNE.spacing;            // the doors behind you
const hallEnd = boundaries[boundaries.length - 1];         // the arch into the grand room
const endWall = hallEnd + A.room.len * PX;
const benchPos = endWall - A.benchFromEnd * PX;
const finale = {
  kind: 'finale', p: FINALE, i: stations.length, side: 0, pos: benchPos - 1.45 * PX, yaw: 0,
  tx: 0, ty: -(A.finaleArt.cy - A.eye) * PX, tz: -(endWall - 0.08 * PX), nx: 0, nz: 1, w: 0, h: 0
};
const all = [...stations, finale];
const minPos = entryPos + 1.2 * PX, walkEnd = finale.pos + 0.25 * PX;

const layout = { stations, finale, boundaries, spacingM: TUNE.spacing / PX, entryZ: -entryPos / PX, hallEndZ: -hallEnd / PX, benchZ: -benchPos / PX };

/* ───────────────────────── State ───────────────────────── */

let pos = minPos, posT = minPos, posTs = minPos, vel = 0;
let travelling = false, pendingOpen = null, pendingSit = false;
let lastWalkInput = -1e9, lastDir = 1, snapArmed = false, origin = null, settling = false;
let attend = null, gazeSt = null, attendW = 0, slowFor = 0, attendZone = null, idle = 0;
let yaw = 0, yawV = 0, pitch = 0, pitchV = 0;
let lookOff = 0, pitchOff = 0, lastLook = -1e9;
let hoverYaw = 0, hoverPitch = 0, mouseNX = 0, mouseNY = 0, mouseIn = false;
const cam = { x: 0, y: 0, z: -minPos }, camV = { x: 0, y: 0, z: 0 }, camS = { x: 0, y: 0, z: -minPos };
let mode = 'walk', current = null;
let phase = 0, bobAmp = 0, lastStep = 0, dip = 0, dipV = 0, prevSpeed = 0;
let keyWalking = false, focal = 800, fovK = 1, introGone = false, entered = false, fade = 0.55, fadeT = 0.55;
const keys = new Set();

function spring(x, v, target, omega, dt) {
  const f = 1 + 2 * dt * omega, oo = omega * omega, hoo = dt * oo, hhoo = dt * hoo, det = 1 / (f + hhoo);
  return [(f * x + dt * v + hhoo * target) * det, (v + hoo * (target - x)) * det];
}
function nearest(p) {
  let best = null, bd = Infinity;
  for (const st of stations) { const d = Math.abs(st.pos - p); if (d < bd) { bd = d; best = st; } }
  return best;
}
// The piece whose bay contains p (its 0%–100% stretch), or the grand room.
function zoneOf(p) {
  if (p > hallEnd + 1.2 * PX) return finale;
  const st = nearest(p);
  return st && Math.abs(st.pos - p) <= TUNE.spacing / 2 ? st : null;
}
function settledAt() {
  const st = zoneOf(pos);
  return st && Math.abs(st.pos - pos) < 6 && Math.abs(vel) < 20 ? st : null;
}

/* ───────────────────────── Actions ───────────────────────── */

function walkBy(delta) {
  if (!delta || !entered) return;
  if (travelling) { posT = pos + vel * 0.2; travelling = false; }
  pendingOpen = null; pendingSit = false; settling = false;
  if (!snapArmed) origin = settledAt();
  posT = clamp(clamp(posT + delta, pos - TUNE.maxLead, pos + TUNE.maxLead), minPos, walkEnd);
  lastDir = Math.sign(delta);
  lastWalkInput = now();
  snapArmed = true;
  hideIntro();
}
function look(dYaw, dPitch = 0) {
  lookOff = clamp(lookOff + dYaw, -2 * TUNE.maxYaw, 2 * TUNE.maxYaw);
  pitchOff = clamp(pitchOff + dPitch, -0.55, 0.55);
  lastLook = now();
  hideIntro();
}
function goTo(st, { open = false } = {}) {
  if (!st) return;
  if (mode === 'inspect') { if (current === st && open) return; closeInspect(); }
  if (mode === 'sit') stand();
  travelling = Math.abs(st.pos - pos) > 900;
  posT = st.pos; snapArmed = false; settling = false; pendingOpen = open ? st : null; pendingSit = false;
  lookOff *= 0.3;
  hideIntro();
}
function step(dir) {
  const ref = (mode === 'inspect' || mode === 'sit') && current ? current.pos : posT;
  const list = dir > 0 ? all.filter(s => s.pos > ref + 20) : all.filter(s => s.pos < ref - 20).reverse();
  if (list[0]) goTo(list[0], { open: mode === 'inspect' });
  else if (dir < 0 && mode === 'walk') { travelling = pos > 900; posT = minPos; snapArmed = false; }
}

function openInspect(st) {
  if (!st) return;
  if (mode === 'sit') { mode = 'walk'; document.body.classList.remove('seated'); }
  pendingOpen = null; pendingSit = false; travelling = false;
  mode = 'inspect'; current = st;
  camV.z = -vel; vel = 0;
  lookOff = 0; pitchOff = 0;
  fillPanel(st);
  document.body.classList.add('inspecting');
  panel.setAttribute('aria-hidden', 'false');
  panel.scrollTop = 0;
  history.replaceState(null, '', '#' + encodeURIComponent(st.p.id));
  setTimeout(() => $('pTitle').focus({ preventScroll: true }), 50);
  hideIntro();
}
function closeInspect() {
  if (mode !== 'inspect') return;
  mode = 'walk';
  pos = clamp(-cam.z, minPos, walkEnd); vel = clamp(-camV.z, -300, 300);
  posT = current.pos; snapArmed = false; settling = true;
  attend = gazeSt = attendZone = current; attendW = 1; slowFor = 1; // still looking at it as you step back
  current = null; inspectScroll = 0;
  document.body.classList.remove('inspecting');
  panel.setAttribute('aria-hidden', 'true');
  history.replaceState(null, '', location.pathname + location.search);
  if (panel.contains(document.activeElement)) document.activeElement.blur();
}

// Sit on the bench in front of the final piece.
function sit() {
  if (mode === 'inspect') closeInspect();
  mode = 'sit'; current = finale; pendingSit = false; pendingOpen = null; travelling = false;
  camV.z = -vel; vel = 0; lookOff = 0; pitchOff = 0;
  document.body.classList.add('seated');
  GalleryAudio.swell(true);
  hideIntro();
}
function stand() {
  if (mode !== 'sit') return;
  mode = 'walk';
  pos = clamp(-cam.z, minPos, walkEnd); vel = 0;
  posT = finale.pos; settling = true; snapArmed = false;
  attend = gazeSt = attendZone = finale; attendW = 1; slowFor = 1;
  current = null;
  document.body.classList.remove('seated');
  GalleryAudio.swell(false);
}

/* ───────────────────────── Info panel ───────────────────────── */

function fillPanel(st) {
  const p = st.p;
  $('pKicker').textContent = st.kind === 'finale' ? 'The final room' : `No. ${String(st.i + 1).padStart(2, '0')}${p.year ? ' · ' + p.year : ''}${p.role ? ' · ' + p.role : ''}`;
  $('pTitle').textContent = p.title;
  $('pTagline').textContent = p.tagline || '';
  const media = [{ src: p.cover, caption: p.title }, ...(p.media || [])].filter(m => m.src);
  const thumbs = $('pThumbs'); thumbs.innerHTML = '';
  const show = i => {
    $('pImg').src = media[i].src;
    $('pImg').alt = media[i].caption || p.title;
    $('pCaption').textContent = i ? media[i].caption || '' : '';
    [...thumbs.children].forEach((b, j) => b.setAttribute('aria-pressed', i === j));
  };
  if (media.length > 1) media.forEach((m, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('aria-label', m.caption || 'Image ' + (i + 1));
    const im = new Image(); im.src = m.src; im.alt = '';
    b.append(im); b.onclick = () => show(i); thumbs.append(b);
  });
  $('pFigure').hidden = !media.length;
  if (media.length) show(media.length > 1 ? 1 : 0);
  const body = $('pBody'); body.innerHTML = '';
  for (const para of [].concat(p.description || [])) { const el = document.createElement('p'); el.textContent = para; body.append(el); }
  const tags = $('pTags'); tags.innerHTML = '';
  for (const t of p.tags || []) { const li = document.createElement('li'); li.textContent = t; tags.append(li); }
  const links = $('pLinks'); links.innerHTML = '';
  for (const l of p.links || []) {
    const a = document.createElement('a'); a.href = l.url; a.textContent = l.label + ' ↗';
    if (/^mailto:/.test(l.url)) a.textContent = l.label; else { a.target = '_blank'; a.rel = 'noopener'; }
    links.append(a);
  }
  $('pPrev').disabled = st.i === 0;
  $('pNext').disabled = st.i === all.length - 1;
}
$('pClose').onclick = closeInspect;
$('pPrev').onclick = () => step(-1);
$('pNext').onclick = () => step(1);

/* ───────────────────────── Rail (progress / navigation) ───────────────────────── */

const rail = $('rail'), railMarker = $('railMarker');
const railFrac = p => clamp((p - minPos) / (walkEnd - minPos), 0, 1) * 100 + '%';
for (const st of all) {
  const b = document.createElement('button');
  b.className = 'stop' + (st === finale ? ' finale' : ''); b.type = 'button';
  b.style.top = railFrac(st.pos);
  b.innerHTML = '<span></span>';
  b.querySelector('span').textContent = st.p.title;
  b.setAttribute('aria-label', 'Walk to ' + st.p.title);
  b.onclick = () => goTo(st);
  rail.append(b); st.railBtn = b;
}

/* ───────────────────────── Input: wheel / trackpad ───────────────────────── */

const gesture = { axis: null, t: 0 };
let inspectScroll = 0, inspectScrollT = 0, pinchAcc = 0, pinchT = 0;

addEventListener('wheel', e => {
  if (e.target.closest && e.target.closest('#panel')) {
    if (e.deltaY < 0 && panel.scrollTop <= 0) accumulateInspectScroll(e.deltaY);
    return;
  }
  e.preventDefault();
  if (!entered) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
  let dx = e.deltaX * unit, dy = e.deltaY * unit;
  if (e.shiftKey && !dx) { dx = dy; dy = 0; }
  dx = clamp(dx, -240, 240); dy = clamp(dy, -240, 240);

  const t = now();
  if (e.ctrlKey) { // trackpad pinch (and ctrl+wheel): spread to step up / sit, pinch to step back
    if (t - pinchT > 250) pinchAcc = 0;
    pinchT = t; pinchAcc -= dy;
    if (mode === 'walk' && pinchAcc > 35) { act(); pinchAcc = 0; }
    else if (mode === 'inspect' && pinchAcc < -35) { closeInspect(); pinchAcc = 0; }
    else if (mode === 'sit' && pinchAcc < -35) { stand(); pinchAcc = 0; }
    return;
  }

  if (t - gesture.t > 140) { gesture.axis = null; gesture.swallow = false; }
  gesture.t = t;
  if (!gesture.axis) {
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    gesture.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
  }

  if (gesture.swallow) return;
  if (mode === 'inspect') {
    if (gesture.axis === 'y') {
      const before = panel.scrollTop;
      panel.scrollTop += dy;
      if (panel.scrollTop === before) accumulateInspectScroll(dy);
    }
    return;
  }
  if (mode === 'sit') {
    if (gesture.axis === 'y' && Math.abs(dy) > 4) { stand(); gesture.swallow = true; }
    else if (gesture.axis === 'x') look(dx * TUNE.wheelLook);
    return;
  }
  if (gesture.axis === 'y') walkBy(dy * TUNE.scrollGain);
  else look(dx * TUNE.wheelLook);
}, { passive: false });

function accumulateInspectScroll(dy) {
  const t = now();
  if (t - inspectScrollT > 350) inspectScroll = 0;
  inspectScrollT = t; inspectScroll += dy;
  if (inspectScroll < -90) { closeInspect(); gesture.swallow = true; }
  else if (inspectScroll > 160) { closeInspect(); gesture.swallow = true; walkBy(120); }
}

/* ───────────────────────── Input: pointer ───────────────────────── */

let drag = null;
view.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !entered) return;
  drag = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY,
           travel: 0, axis: null, vy: 0, t: now() };
  view.setPointerCapture(e.pointerId);
  view.classList.add('dragging');
});
let hoverPending = null;
view.addEventListener('pointermove', e => {
  if (finePointer && e.pointerType === 'mouse') {
    mouseNX = e.clientX / innerWidth - 0.5; mouseNY = e.clientY / innerHeight - 0.5; mouseIn = true;
    if (!drag) hoverPending = [e.clientX, e.clientY];
  }
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y, t = now(), dt = Math.max(1, t - drag.t);
  drag.travel += Math.abs(dx) + Math.abs(dy);
  drag.x = e.clientX; drag.y = e.clientY; drag.t = t;

  if (drag.type === 'mouse') {
    if (drag.travel > 3) look(-dx * TUNE.dragLook, dy * TUNE.dragLook * 0.7);
    return;
  }
  if (!drag.axis) {
    const tx = e.clientX - drag.sx, ty = e.clientY - drag.sy;
    if (Math.hypot(tx, ty) < 9) return;
    drag.axis = Math.abs(ty) > Math.abs(tx) ? 'y' : 'x';
  }
  if (drag.axis === 'y') {
    drag.vy = lerp(drag.vy, dy / dt * 1000, 0.35);
    if (mode === 'inspect') { if (dy > 0) accumulateInspectScroll(-dy * 1.5); }
    else if (mode === 'sit') { if (Math.abs(drag.y - drag.sy) > 30) stand(); }
    else walkBy(-dy * TUNE.touchGain);
  } else if (mode !== 'inspect') look(-dx * TUNE.dragLook * 1.1);
});
view.addEventListener('pointerup', e => {
  if (!drag || drag.id !== e.pointerId) return;
  const d = drag; drag = null;
  view.classList.remove('dragging');
  if (d.travel < 8) return handleTap(e.clientX, e.clientY);
  if (d.type !== 'mouse' && d.axis === 'y' && mode === 'walk' && now() - d.t < 80) {
    walkBy(-d.vy * TUNE.touchFling * TUNE.touchGain);
  }
});
view.addEventListener('pointercancel', () => { drag = null; view.classList.remove('dragging'); });
view.addEventListener('pointerleave', () => { mouseIn = false; setHover(null); });

function handleTap(x, y) {
  const hit = S.pick(x, y);
  if (mode === 'inspect') { if (hit !== current) closeInspect(); return; }
  if (mode === 'sit') { if (hit === finale) openInspect(finale); return; }
  if (hit === 'bench') {
    if (pos > hallEnd + 2 * PX) sit();
    else { goTo(finale); pendingSit = true; }
    return;
  }
  if (!hit) return;
  if (hit === attend || settledAt() === hit || Math.abs(hit.pos - pos) < 40) openInspect(hit);
  else goTo(hit, { open: true });
}
let hovered = null;
function setHover(h) {
  if (h === hovered) return;
  hovered = h;
  S.setHover(h && h !== 'bench' ? h : null);
  view.classList.toggle('over-art', !!h);
}

/* ───────────────────────── Input: keyboard ───────────────────────── */

const WALK_KEYS = ['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown'], LOOK_KEYS = ['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'];
addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('input,textarea,[contenteditable]')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const c = e.code;
  if (!entered) { if ((c === 'Enter' || c === 'Space') && S.ready) { e.preventDefault(); enter(); } return; }
  if (c === 'Escape') { if (mode === 'inspect') { e.preventDefault(); closeInspect(); } else if (mode === 'sit') stand(); return; }
  if (c === 'KeyM' && !e.repeat) { toggleMute(); return; }
  const inButton = e.target.closest && e.target.closest('button,a');
  if (mode === 'inspect') {
    if (WALK_KEYS.includes(c) && !panel.contains(e.target)) { e.preventDefault(); closeInspect(); }
    if (c === 'ArrowRight' && !inButton) step(1);
    if (c === 'ArrowLeft' && !inButton) step(-1);
    return;
  }
  if (mode === 'sit') {
    if (WALK_KEYS.includes(c)) { e.preventDefault(); stand(); return; }
    if ((c === 'Enter' || c === 'KeyE') && !inButton) { e.preventDefault(); openInspect(finale); return; }
  }
  if ((c === 'Enter' || c === 'KeyE') && !e.repeat && !inButton) { e.preventDefault(); act(); return; }
  if (c === 'Space' && !inButton) { e.preventDefault(); step(e.shiftKey ? -1 : 1); return; }
  if (c === 'PageDown') { e.preventDefault(); step(1); return; }
  if (c === 'PageUp') { e.preventDefault(); step(-1); return; }
  if (c === 'Home') { e.preventDefault(); goTo(stations[0] || finale); return; }
  if (c === 'End') { e.preventDefault(); goTo(finale); return; }
  if (WALK_KEYS.includes(c) || LOOK_KEYS.includes(c)) { e.preventDefault(); keys.add(c); hideIntro(); }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); drag = null; });

/* ───────────────────────── HUD ───────────────────────── */

const prompt = $('prompt'), intro = $('intro'), muteBtn = $('mute');
function focusStation() {
  if (attend && attendW > 0.5) return attend;
  const st = zoneOf(pos);
  return st && Math.abs(st.pos - pos) < 120 ? st : null;
}
// The main action where you are: step up to a painting, or sit on the bench.
function act() {
  const st = focusStation();
  if (!st) return;
  if (st === finale) sit(); else openInspect(st);
}
function hideIntro() { if (!introGone && entered) { introGone = true; intro.classList.add('gone'); } }
function toggleMute() {
  GalleryAudio.setMuted(!GalleryAudio.muted);
  syncMute();
}
function syncMute() {
  muteBtn.setAttribute('aria-pressed', GalleryAudio.muted);
  muteBtn.querySelector('span').textContent = GalleryAudio.muted ? 'Music off' : 'Music on';
}
muteBtn.onclick = toggleMute;
syncMute();
prompt.onclick = act;
if (!finePointer) document.body.classList.add('touch');

/* ───────────────────────── Entrance ───────────────────────── */

const entrance = $('entrance'), enterBtn = $('enterBtn'), loadBar = $('loadBar');
function enter() {
  if (entered) return;
  entered = true;
  entrance.classList.add('gone');
  document.body.classList.add('entered');
  GalleryAudio.start();
  fadeT = 1;
  // a few unhurried steps in through the doors
  posT = Math.max(posT, 0); snapArmed = false; settling = true;
  const st = fromHash();
  if (st) { goTo(st, { open: st !== finale }); if (st === finale) pendingSit = true; }
  setTimeout(() => { if (!introGone) intro.classList.add('show'); }, 2200);
  setTimeout(() => { introGone = true; intro.classList.add('gone'); }, 11000);
}
enterBtn.onclick = enter;

/* ───────────────────────── Deep links ───────────────────────── */

function fromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  return all.find(s => s.p.id === id) || null;
}
addEventListener('hashchange', () => { const st = fromHash(); if (st && entered) goTo(st, { open: true }); });

/* ───────────────────────── Frame loop ───────────────────────── */

const dbg = debug ? Object.assign(document.body.appendChild(document.createElement('pre')), { id: 'debug' }) : null;
let prev = now(), dtS = 1 / 60;
const maxDt = /[?&]fast/.test(location.search) ? 0.4 : 0.05; // ?fast: for slow test renderers only

function inspectTarget(st) {
  // Stand so the piece fills the free part of the screen beside the panel.
  const W = innerWidth, Hh = innerHeight, wide = W >= 760;
  const panelW = wide ? Math.min(460, W * 0.42) : 0, sheetH = wide ? 0 : Hh * 0.52;
  const availW = W - panelW, availH = Hh - sheetH;
  const w = st.w || 300, h = st.h || 220;
  const dist = Math.max(90, focal * Math.max(w / (availW * 0.8), h / (availH * 0.74)));
  // Screen-right when facing the piece is (nz, -nx); shifting the camera that way
  // moves the piece left, clear of the panel.
  const off = (panelW / 2) * dist / focal;
  return {
    x: st.tx + st.nx * dist + st.nz * off,
    y: st.ty + (Hh / 2 - availH / 2) * dist / focal,
    z: st.tz + st.nz * dist - st.nx * off
  };
}
function gazeAngles(st) {
  const dx = st.tx - cam.x, dz = cam.z - st.tz;
  return { yaw: Math.atan2(dx, dz), pitch: Math.atan2(cam.y - st.ty, Math.hypot(dx, dz)) };
}

function frame() {
  const t = now(), rawDt = Math.min(maxDt, (t - prev) / 1000); prev = t;
  dtS += (rawDt - dtS) * (maxDt > 0.1 ? 1 : 0.25);          // even out frame-timing noise
  const dt = dtS;
  // Seated, the view widens a little to take in the whole room.
  fovK += ((mode === 'sit' ? 0.8 : 1) - fovK) * (1 - Math.exp(-1.2 * dt));
  focal = Math.min(innerWidth * 0.85, innerHeight * 0.92) * fovK;
  if (hoverPending && mode !== 'inspect') { setHover(S.pick(hoverPending[0], hoverPending[1])); hoverPending = null; }

  let yawTarget, pitchTarget, speed = 0;

  if (mode === 'walk') {
    const kf = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    if (kf) {
      if (!keyWalking && !snapArmed) origin = settledAt();
      travelling = false; pendingOpen = null; pendingSit = false; keyWalking = true; settling = false;
      posT = clamp(pos + kf * TUNE.keyLead, minPos, walkEnd);
      lastDir = kf; lastWalkInput = t; snapArmed = true;
    } else if (keyWalking) {
      keyWalking = false; posT = clamp(pos + vel * 0.25, minPos, walkEnd); lastWalkInput = t;
    }
    const kl = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    if (kl) look(kl * TUNE.keyLook * dt);

    // Stop anywhere inside a bay and you stroll over to stand in front of its piece
    // (except the one you just walked away from).
    if (snapArmed && !travelling && !drag && t - lastWalkInput > TUNE.snapDelay) {
      snapArmed = false;
      const z = zoneOf(posT);
      if (z && z !== origin && Math.abs(z.pos - posT) > 1) { posT = z.pos; settling = true; }
    }

    // Integrate in fixed small steps so walking stays smooth and stable even when frames are slow.
    const nSub = Math.min(24, Math.ceil(dt / (1 / 120)) || 1), h = dt / nSub;
    for (let k = 0; k < nSub; k++) {
      posTs += (posT - posTs) * (1 - Math.exp(-(settling || travelling ? 30 : 9) * h));
      const gap = posTs - pos;
      const vmax = travelling ? TUNE.travelSpeed : settling ? TUNE.settleSpeed
        : gap >= 0 ? lerp(TUNE.walkSpeed, TUNE.briskSpeed, smooth(260, TUNE.maxLead, gap)) : TUNE.backSpeed;
      const vd = Math.sign(gap) * Math.min(vmax, Math.sqrt(2 * TUNE.decel * Math.abs(gap)), Math.abs(gap) * 6);
      const slowing = Math.abs(vd) < Math.abs(vel) || vd * vel < 0;
      const rate = slowing ? TUNE.decel * 1.5 : settling ? TUNE.settleAccel : TUNE.accel * (travelling ? 2 : 1);
      vel += clamp(vd - vel, -rate * h, rate * h);
      pos = clamp(pos + vel * h, minPos, walkEnd);
    }
    if (Math.abs(posT - pos) < 0.4 && Math.abs(posT - posTs) < 0.4 && Math.abs(vel) < 4) { pos = posTs = posT; vel = 0; }
    if (travelling && Math.abs(posT - pos) < 3) travelling = false;
    if (settling && Math.abs(posT - pos) < 1) settling = false;
    if (pendingOpen && Math.abs(pendingOpen.pos - pos) < 8 && Math.abs(vel) < 40) openInspect(pendingOpen);
    else if (pendingSit && Math.abs(finale.pos - pos) < 8 && Math.abs(vel) < 40) sit();
    speed = Math.abs(vel);
  }

  if (mode === 'walk') {
    // Attention: slow down inside a bay and your head commits to its piece.
    const zone = zoneOf(pos);
    if (zone !== attendZone) { attendZone = zone; slowFor = 0; if (attend !== zone) attend = null; }
    slowFor = speed < TUNE.attendSpeed && !travelling ? slowFor + dt : 0;
    const angleTo = s2 => Math.abs(gazeAngles(s2).yaw);
    if (!attend && zone && slowFor > TUNE.attendDelay && angleTo(zone) < TUNE.maxGazeAngle - 0.15) attend = zone;
    if (attend && (speed > TUNE.releaseSpeed || travelling || angleTo(attend) > TUNE.maxGazeAngle + 0.1)) attend = null;
    if (pendingOpen && Math.abs(pendingOpen.pos - pos) < 400) attend = pendingOpen;
    if (attend) gazeSt = attend;
    attendW += ((attend ? 1 : 0) - attendW) * (1 - Math.exp(-(attend ? TUNE.headSnap : 3.4) * dt));

    let auto = 0, autoPitch = 0;
    if (gazeSt && attendW > 0.001) {
      const g = gazeAngles(gazeSt);
      auto = g.yaw * attendW; autoPitch = g.pitch * attendW * (gazeSt === finale ? 0.8 : 1);
    }
    if (speed > 40 && t - lastLook > 900) lookOff *= Math.exp(-TUNE.lookReturn * dt);
    if (t - lastLook > 1600) pitchOff *= Math.exp(-1.2 * dt);
    lookOff = clamp(lookOff, -TUNE.maxYaw - auto, TUNE.maxYaw - auto);
    const hov = finePointer && mouseIn && !drag ? 1 : 0;
    hoverYaw = lerp(hoverYaw, mouseNX * TUNE.hoverLook[0] * hov, 1 - Math.exp(-4 * dt));
    hoverPitch = lerp(hoverPitch, -mouseNY * TUNE.hoverLook[1] * hov, 1 - Math.exp(-4 * dt));
    yawTarget = auto + lookOff + hoverYaw;
    pitchTarget = autoPitch + pitchOff + hoverPitch;

    cam.z = -pos; camV.z = -vel;
    const st = gazeSt;
    const standX = st && st.side ? -st.side * TUNE.standOff * attendW * (1 - 0.6 * smooth(150, 450, speed)) : 0;
    [cam.x, camV.x] = spring(cam.x, camV.x, standX, 4, dt);
    [cam.y, camV.y] = spring(cam.y, camV.y, 0, 3.5, dt);
  } else if (mode === 'inspect') {
    const tg = inspectTarget(current);
    for (const k of ['x', 'y', 'z']) [cam[k], camV[k]] = spring(cam[k], camV[k], tg[k], 4.2, dt);
    hoverYaw = lerp(hoverYaw, 0, 1 - Math.exp(-4 * dt));
    hoverPitch = lerp(hoverPitch, 0, 1 - Math.exp(-4 * dt));
    yawTarget = current.yaw; pitchTarget = 0;
  } else { // sit
    const seat = { x: 0, y: (A.eye - TUNE.seatEye) * PX, z: -benchPos + 0.08 * PX };
    for (const k of ['x', 'y', 'z']) [cam[k], camV[k]] = spring(cam[k], camV[k], seat[k], 2.2, dt);
    const g = gazeAngles(finale);
    const kl = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    if (kl) look(kl * TUNE.keyLook * dt);
    if (t - lastLook > 2500) { lookOff *= Math.exp(-0.6 * dt); pitchOff *= Math.exp(-0.6 * dt); }
    const hov = finePointer && mouseIn && !drag ? 1 : 0;
    hoverYaw = lerp(hoverYaw, mouseNX * TUNE.hoverLook[0] * 1.5 * hov, 1 - Math.exp(-3 * dt));
    hoverPitch = lerp(hoverPitch, -mouseNY * TUNE.hoverLook[1] * 1.5 * hov, 1 - Math.exp(-3 * dt));
    yawTarget = g.yaw + lookOff + hoverYaw;
    pitchTarget = g.pitch * 0.72 + pitchOff + hoverPitch;
  }

  const omega = t - lastLook < 150 ? 13 : mode === 'sit' ? 2.5 : TUNE.headTurn;
  [yaw, yawV] = spring(yaw, yawV, yawTarget, omega, dt);
  [pitch, pitchV] = spring(pitch, pitchV, pitchTarget, omega, dt);

  // Head bob and footsteps follow distance walked, not time.
  phase += speed * dt * Math.PI / TUNE.strideLen;
  const ampT = reduceMotion ? 0 : smooth(0, 300, speed) * (1 - 0.7 * smooth(650, 1300, speed));
  bobAmp += (ampT - bobAmp) * (1 - Math.exp(-6 * dt));
  const si = Math.floor(phase / Math.PI);
  if (si !== lastStep) { lastStep = si; if (TUNE.footsteps && speed > 30 && speed < 800) GalleryAudio.step(clamp(speed / 380, 0.3, 1), si & 1); }
  const braking = mode === 'walk' && speed < prevSpeed && !keyWalking && t - lastWalkInput > 60;
  if (braking && !reduceMotion) dipV += (prevSpeed - speed) * 0.035;
  dipV += (-120 * dip - 14 * dipV) * dt; dip = clamp(dip + dipV * dt, -4, 4); prevSpeed = speed;

  idle += ((speed < 8 && !reduceMotion ? 1 : 0) - idle) * (1 - Math.exp(-1.5 * dt));
  const ts = t / 1000;
  const breathY = Math.sin(ts * 2 * Math.PI / 4.6) * TUNE.breathe[0] * idle;
  const driftYaw = (Math.sin(ts * 0.31) * 0.6 + Math.sin(ts * 0.73 + 1) * 0.4) * TUNE.breathe[1] * idle;
  const driftPitch = Math.sin(ts * 0.47 + 2) * TUNE.breathe[1] * 0.5 * idle;

  const bobX = Math.sin(phase) * TUNE.bob[0] * bobAmp;
  const bobY = Math.sin(phase * 2) * TUNE.bob[1] * bobAmp + dip + breathY;
  const roll = Math.sin(phase) * TUNE.bob[2] * bobAmp * Math.PI / 180;

  fade += (fadeT - fade) * (1 - Math.exp(-1.2 * dt));
  // A last, very light smoothing of the camera removes the small jolts when acceleration starts or stops.
  const kS = 1 - Math.exp(-22 * dt);
  for (const k of ['x', 'y', 'z']) camS[k] += (cam[k] - camS[k]) * kS;
  S.render({ cam: camS, yaw: yaw + driftYaw, pitch: pitch + driftPitch, roll, headX: bobX, headY: bobY, focal, fade });

  // HUD
  const fs = mode === 'walk' && speed < 120 && entered ? focusStation() : null;
  for (const st of all) st.railBtn.classList.toggle('here', st === fs || st === current);
  prompt.hidden = !fs;
  if (fs && !introGone) { introGone = true; intro.classList.add('gone'); }
  if (fs) prompt.textContent = fs === finale ? 'Take a seat' : (finePointer ? 'Click the painting to step closer' : 'Tap the painting to step closer');
  railMarker.style.top = railFrac(clamp(-cam.z, minPos, walkEnd));
  if (dbg) dbg.textContent = `pos ${pos.toFixed(0)} → ${posT.toFixed(0)}  vel ${vel.toFixed(0)}\nyaw ${(yaw * 57.3).toFixed(0)}° pitch ${(pitch * 57.3).toFixed(0)}°  ${mode}${travelling ? ' travel' : ''}${settling ? ' settle' : ''}\nattend ${attend ? attend.p.id : '-'} ${attendW.toFixed(2)}  zone ${attendZone ? attendZone.p.id : '-'}`;

  requestAnimationFrame(frame);
}

/* ───────────────────────── Boot ───────────────────────── */

try { S.init(view, layout, f => { loadBar.style.transform = `scaleX(${f})`; }); }
catch (err) {        // no WebGL here: the work is still a click away
  console.warn('Gallery could not start:', err);
  entrance.classList.add('failed');
  entrance.querySelector('.quick').innerHTML = "This browser can't draw the 3D gallery. <a href=\"work.html\">Read the catalogue instead</a>";
  return;
}
(function waitReady() {
  if (S.ready) { entrance.classList.add('ready'); enterBtn.disabled = false; enterBtn.focus({ preventScroll: true }); }
  else requestAnimationFrame(waitReady);
})();
requestAnimationFrame(frame);

window.gallery = { look: (y, p) => look(y, p || 0), jump: id => { const st = all.find(s => s.p.id === id); if (st) { pos = posT = posTs = st.pos; cam.z = camS.z = -pos; vel = 0; } }, goTo: id => goTo(all.find(s => s.p.id === id), { open: true }), sit, stand, enter, TUNE, stations, finale };
})();
