/* Sound: a classical playlist (public-domain Musopen recordings) that fades in
 * when you enter, swells a little when you sit, and fades out when muted.
 * Optional synthesized footsteps (off by default, see TUNE.footsteps). */
window.GalleryAudio = (() => {
  const PLAYLIST = [
    { src: 'audio/beethoven.mp3', title: 'Beethoven: String Quartet No. 6, Adagio ma non troppo' },
    { src: 'audio/bach.mp3', title: 'Bach: Goldberg Variations, Aria' },
  ];
  const BASE = 0.42, SWELL = 0.6;
  let muted = false, started = false, idx = 0, target = BASE, raf = 0;
  try { muted = localStorage.getItem('gallery-muted') === '1'; } catch (e) {}

  const el = new Audio();
  el.preload = 'auto';
  el.volume = 0;
  el.src = PLAYLIST[0].src;
  el.addEventListener('ended', () => { idx = (idx + 1) % PLAYLIST.length; el.src = PLAYLIST[idx].src; el.play().catch(() => {}); });

  function rampTo(v, secs) {
    cancelAnimationFrame(raf);
    const from = el.volume, t0 = performance.now();
    const tick = () => {
      const k = Math.min(1, (performance.now() - t0) / (secs * 1000));
      el.volume = from + (v - from) * (k * k * (3 - 2 * k));
      if (k < 1) raf = requestAnimationFrame(tick);
      else if (v === 0) el.pause();
    };
    tick();
  }
  // Must be called from a click / key press (browser autoplay rules).
  function start() {
    started = true;
    initFx();
    if (muted) return;
    el.play().then(() => rampTo(target, 5)).catch(() => {});
  }
  function setMuted(m) {
    muted = m;
    try { localStorage.setItem('gallery-muted', m ? '1' : '0'); } catch (e) {}
    if (!started) return;
    if (m) rampTo(0, 1.2);
    else el.play().then(() => rampTo(target, 2)).catch(() => {});
  }
  function swell(on) { target = on ? SWELL : BASE; if (started && !muted) rampTo(target, 4); }

  // Footsteps: soft stone steps with a hall reverb.
  let ac, dry, send, noise;
  function initFx() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac = new AC();
    const sr = ac.sampleRate, master = ac.createGain();
    master.gain.value = 0.35; master.connect(ac.destination);
    dry = ac.createGain(); dry.connect(master);
    const len = Math.floor(sr * 2.6), ir = ac.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.4); }
    const conv = ac.createConvolver(); conv.buffer = ir;
    const wet = ac.createGain(); wet.gain.value = 0.5;
    send = ac.createGain(); send.connect(conv); conv.connect(wet); wet.connect(master);
    noise = ac.createBuffer(1, Math.floor(sr * 0.2), sr);
    const n = noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  }
  function step(power, odd) {
    if (!ac || muted || ac.state !== 'running') return;
    const t = ac.currentTime, src = ac.createBufferSource(); src.buffer = noise;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 650 + Math.random() * 350 + (odd ? 90 : 0);
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.42 * power, t + 0.006); g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    src.connect(lp); lp.connect(g); g.connect(dry); g.connect(send); src.start(t); src.stop(t + 0.2);
  }

  return { start, setMuted, swell, step, PLAYLIST, get muted() { return muted; } };
})();
