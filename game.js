/* =====================================================================
   SPRAY RUSH: NEON WARD
   An original skate-and-graffiti game. Three.js, no build step.
   ===================================================================== */

/* =====================================================================
   USER-EDITABLE SETTINGS — tweak the feel of the game here
   ===================================================================== */
export const CONFIG = {
  // --- Skating ---
  maxSpeed: 22,             // normal top speed (metres per second)
  boostSpeed: 34,           // top speed while boosting
  accel: 16,                // how fast you pick up speed
  boostAccel: 40,           // acceleration while boosting
  coastDecel: 3.5,          // slowdown when you let go of the controls
  brakeDecel: 32,           // slowdown when you push against your direction
  turnRate: 4.4,            // turning speed at low speed (radians per second)
  highSpeedTurnFactor: 0.5, // share of turnRate left at top speed
  gravity: 36,
  jumpVelocity: 13.5,
  airControl: 2.4,          // steering in the air (radians per second)
  stepHeight: 0.55,         // curbs lower than this are rolled over

  // --- Grinding & wall rides ---
  grindSnapDistance: 1.35,  // how close you must be to catch a rail
  grindMinSpeed: 16,
  grindSlopeGravity: 0.35,  // how much sloped rails speed you up or slow you down
  wallRideTime: 1.4,        // seconds you can ride a wall
  wallRideMinSpeed: 11,
  wallRideGravity: 5,
  wallJumpPush: 9,

  // --- Boost meter (filled by combos) ---
  boostStart: 60,           // percent at the start of a run
  boostDrainPerSec: 28,     // percent used per second of boosting

  // --- Tagging ---
  tagRange: 4.5,            // metres from a marked wall
  smallTagCost: 1,          // spray cans per small tag
  largeTagCost: 3,          // spray cans per big tag
  largeTagSteps: 5,         // arrow inputs for a big tag
  largeTagTimeLimit: 7,     // seconds to finish a big tag

  // --- Run setup ---
  timeLimit: 300,           // seconds to paint every spot
  startCans: 8,
  maxCans: 30,
  canRespawnTime: 25,       // seconds before a collected can comes back
  maxHealth: 100,

  // --- Clamper drones ---
  maxDrones: 5,
  droneSpeed: 14,
  droneDamage: 20,
  droneStunTime: 6,
  firstDroneAfterTags: 1,   // drones appear after this many tags
  tagsPerExtraDrone: 3,     // one more drone every N tags

  // --- Camera ---
  cameraDistance: 7.5,
  cameraHeight: 3.2,
  cameraLag: 4,             // higher = camera swings round faster
  fov: 68,
  boostFovKick: 10,

  // --- Audio ---
  musicVolume: 0.32,
  sfxVolume: 0.55,
  musicTempo: 112,          // beats per minute

  // --- Graphics ---
  shadows: true,
  maxPixelRatio: 2,
};
/* ===================================================================== */

import * as THREE from 'three';

// ---------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = a => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const $ = id => document.getElementById(id);
const PLAYER_RADIUS = 0.45;
const WORLD_LIMIT = 66.5;

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}

// ---------------------------------------------------------------------
// Materials: toon shading + ink outlines
// ---------------------------------------------------------------------
let GRADIENT = null;
function gradientMap() {
  if (GRADIENT) return GRADIENT;
  const data = new Uint8Array([70, 150, 255]);
  GRADIENT = new THREE.DataTexture(data, 3, 1, THREE.RedFormat);
  GRADIENT.minFilter = THREE.NearestFilter;
  GRADIENT.magFilter = THREE.NearestFilter;
  GRADIENT.generateMipmaps = false;
  GRADIENT.needsUpdate = true;
  return GRADIENT;
}
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: gradientMap(), ...extra });

const outlineCache = new Map();
function outlineMaterial(thickness) {
  const key = thickness.toFixed(3);
  if (outlineCache.has(key)) return outlineCache.get(key);
  const m = new THREE.ShaderMaterial({
    uniforms: { thickness: { value: thickness }, color: { value: new THREE.Color(0x14081f) } },
    vertexShader: `uniform float thickness;
      void main(){ vec3 p = position + normal * thickness; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `uniform vec3 color; void main(){ gl_FragColor = vec4(color, 1.0); }`,
    side: THREE.BackSide,
  });
  outlineCache.set(key, m);
  return m;
}
function outlined(mesh, thickness = 0.035) {
  const o = new THREE.Mesh(mesh.geometry, outlineMaterial(thickness));
  o.raycast = () => {};
  mesh.add(o);
  mesh.castShadow = true;
  return mesh;
}
const EDGE_MAT = new THREE.LineBasicMaterial({ color: 0x14081f });

// ---------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------
function windowTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const x = 14 + i * 64, y = 16 + j * 64;
    g.fillStyle = '#2a2350'; g.fillRect(x, y, 36, 34);
    g.fillStyle = '#6f63c9'; g.fillRect(x + 3, y + 3, 12, 28);
    g.fillStyle = '#14081f'; g.fillRect(x - 3, y + 34, 42, 5);
  }
  g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, 124, 128, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function groundTexture() {
  const S = 1024, k = S / 160;
  const c = makeCanvas(S, S), g = c.getContext('2d');
  const px = v => (v + 80) * k;
  g.fillStyle = '#cdb9f5'; g.fillRect(0, 0, S, S);
  // sidewalk tiles
  g.strokeStyle = 'rgba(80,50,140,0.18)'; g.lineWidth = 1;
  for (let i = 0; i <= S; i += k * 2) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(S, i); g.stroke(); }
  // streets
  g.fillStyle = '#3b3356';
  g.fillRect(px(-9), 0, 18 * k, S);
  g.fillRect(0, px(-9), S, 18 * k);
  // curbs
  g.fillStyle = '#ffd23f';
  for (const v of [-9, 9]) { g.fillRect(px(v) - 2, 0, 4, S); g.fillRect(0, px(v) - 2, S, 4); }
  // lane dashes
  g.fillStyle = '#fff2a8';
  for (let v = -80; v < 80; v += 6) {
    if (Math.abs(v) < 16) continue;
    g.fillRect(px(-0.2), px(v), 0.4 * k, 3 * k);
    g.fillRect(px(v), px(-0.2), 3 * k, 0.4 * k);
  }
  // crosswalks
  g.fillStyle = '#f4efff';
  for (const side of [-1, 1]) for (let i = -8; i < 8; i += 1.6) {
    g.fillRect(px(i), px(side * 16) - 2 * k * (side < 0 ? 0 : 1), 0.8 * k, 2 * k);
    g.fillRect(px(side * 16) - 2 * k * (side < 0 ? 0 : 1), px(i), 2 * k, 0.8 * k);
  }
  // plaza
  const grd = g.createRadialGradient(px(0), px(0), 10, px(0), px(0), 14 * k);
  grd.addColorStop(0, '#ffb3dc'); grd.addColorStop(1, '#ff6fb5');
  g.fillStyle = grd; g.beginPath(); g.arc(px(0), px(0), 14 * k, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#ffffff'; g.lineWidth = 4;
  for (const r of [6, 10, 14]) { g.beginPath(); g.arc(px(0), px(0), r * k, 0, Math.PI * 2); g.stroke(); }
  // paint splats
  const rnd = seeded(77);
  const splat = ['#3dd6ff', '#ffd23f', '#3dff8b', '#ff5fa2', '#9b6bff'];
  for (let i = 0; i < 40; i++) {
    g.fillStyle = splat[i % splat.length]; g.globalAlpha = 0.55;
    const x = rnd() * S, y = rnd() * S, r = 4 + rnd() * 10;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    for (let j = 0; j < 5; j++) { g.beginPath(); g.arc(x + (rnd() - 0.5) * r * 4, y + (rnd() - 0.5) * r * 4, r * 0.3, 0, Math.PI * 2); g.fill(); }
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const TAG_WORDS = ['KIKO', 'RUSH', 'NEON', 'ZOOM', 'FUNK', 'GLOW', 'DASH', 'VIBE', 'ZAP', 'FLY', 'KASA', 'LOUD', 'WARP', 'BOP', 'JUMP', 'SPIN', 'POW', 'YEAH'];
const TAG_PALETTES = [
  ['#ff3d7f', '#fff200', '#3dd6ff'], ['#3dff8b', '#1f7aff', '#ffffff'], ['#ff8c42', '#ff2e63', '#fff2a8'],
  ['#b84dff', '#4dfff3', '#ffffff'], ['#fff200', '#ff3dbb', '#2b1b6b'], ['#5ce1e6', '#ffd23f', '#ff5fa2'],
];

// Draws an original bubble-letter tag on a canvas.
function drawTag(canvas, word, palette, seed) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height, rnd = seeded(seed);
  const [a, b, c] = palette;
  g.clearRect(0, 0, W, H);
  // background splash
  g.save();
  g.translate(W / 2, H / 2);
  g.beginPath();
  const pts = 18;
  for (let i = 0; i <= pts; i++) {
    const ang = (i / pts) * Math.PI * 2;
    const r = 0.42 + rnd() * 0.12;
    const x = Math.cos(ang) * W * r, y = Math.sin(ang) * H * (r + 0.02);
    i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
  }
  g.closePath();
  g.fillStyle = c; g.globalAlpha = 0.9; g.fill();
  g.globalAlpha = 1; g.lineWidth = Math.max(4, W * 0.012); g.strokeStyle = '#14081f'; g.stroke();
  g.restore();
  // stars
  for (let i = 0; i < 5; i++) {
    const x = rnd() * W, y = rnd() * H, r = W * (0.015 + rnd() * 0.02);
    g.fillStyle = i % 2 ? a : '#ffffff';
    g.beginPath();
    for (let k = 0; k < 10; k++) { const ang = k * Math.PI / 5; const rr = k % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr); }
    g.closePath(); g.fill(); g.lineWidth = 2; g.strokeStyle = '#14081f'; g.stroke();
  }
  // letters
  const size = Math.min(H * 0.62, (W * 0.86) / (word.length * 0.72));
  g.font = `900 ${size}px "Arial Black", Impact, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const spacing = size * 0.72, startX = W / 2 - (spacing * (word.length - 1)) / 2;
  const grad = g.createLinearGradient(0, H * 0.25, 0, H * 0.75);
  grad.addColorStop(0, a); grad.addColorStop(1, b);
  const letters = [...word].map((ch, i) => ({ ch, x: startX + i * spacing, y: H / 2 + (rnd() - 0.5) * size * 0.25, r: (rnd() - 0.5) * 0.35 }));
  const pass = (fn) => letters.forEach(L => { g.save(); g.translate(L.x, L.y); g.rotate(L.r); fn(L); g.restore(); });
  pass(L => { g.lineWidth = size * 0.34; g.strokeStyle = '#14081f'; g.strokeText(L.ch, 0, 0); });
  pass(L => { g.lineWidth = size * 0.16; g.strokeStyle = '#ffffff'; g.strokeText(L.ch, 0, 0); });
  pass(L => { g.fillStyle = grad; g.fillText(L.ch, 0, 0); });
  pass(L => { g.lineWidth = size * 0.04; g.strokeStyle = 'rgba(255,255,255,0.75)'; g.strokeText(L.ch, -size * 0.04, -size * 0.05); });
  // drips
  for (let i = 0; i < 6; i++) {
    const x = W * (0.2 + rnd() * 0.6), y = H * 0.68, len = H * (0.08 + rnd() * 0.18);
    g.strokeStyle = b; g.lineWidth = W * 0.012; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + len); g.stroke();
    g.fillStyle = b; g.beginPath(); g.arc(x, y + len, W * 0.011, 0, Math.PI * 2); g.fill();
  }
}

function markerTexture() {
  const c = makeCanvas(256, 170), g = c.getContext('2d');
  g.clearRect(0, 0, 256, 170);
  g.fillStyle = 'rgba(255,242,0,0.18)'; g.fillRect(8, 8, 240, 154);
  g.setLineDash([18, 12]); g.lineWidth = 10; g.strokeStyle = '#fff200'; g.strokeRect(10, 10, 236, 150);
  g.setLineDash([]);
  // spray can icon
  g.fillStyle = '#ff3d7f'; g.fillRect(108, 58, 40, 70);
  g.fillStyle = '#14081f'; g.fillRect(118, 44, 20, 16);
  g.fillStyle = '#ffffff'; g.fillRect(114, 74, 28, 10);
  g.strokeStyle = '#14081f'; g.lineWidth = 5; g.strokeRect(108, 58, 40, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------
// Audio: original procedural soundtrack + sound effects (Web Audio)
// ---------------------------------------------------------------------
class AudioEngine {
  constructor() { this.ctx = null; this.musicOn = true; this.step = 0; this.nextTime = 0; this.timer = null; this.grind = null; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const ctx = this.ctx;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.connect(ctx.destination);
    this.music = ctx.createGain(); this.music.gain.value = CONFIG.musicVolume; this.music.connect(this.comp);
    this.sfx = ctx.createGain(); this.sfx.gain.value = CONFIG.sfxVolume; this.sfx.connect(this.comp);
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startMusic();
  }
  freq(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  env(node, t, peak, attack, decay) {
    node.gain.setValueAtTime(0.0001, t);
    node.gain.exponentialRampToValueAtTime(peak, t + attack);
    node.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  noiseSrc() { const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; return s; }

  // --- drum machine & synths ---
  kick(t) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    this.env(g, t, 0.9, 0.003, 0.28); o.connect(g); g.connect(this.music); o.start(t); o.stop(t + 0.35);
  }
  snare(t) {
    const n = this.noiseSrc(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.7;
    this.env(g, t, 0.5, 0.002, 0.16); n.connect(f); f.connect(g); g.connect(this.music); n.start(t, Math.random()); n.stop(t + 0.2);
    const o = this.ctx.createOscillator(), og = this.ctx.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    this.env(og, t, 0.3, 0.002, 0.09); o.connect(og); og.connect(this.music); o.start(t); o.stop(t + 0.12);
  }
  hat(t, open, vol = 0.16) {
    const n = this.noiseSrc(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    f.type = 'highpass'; f.frequency.value = 7500;
    this.env(g, t, vol, 0.001, open ? 0.22 : 0.045); n.connect(f); f.connect(g); g.connect(this.music); n.start(t, Math.random()); n.stop(t + 0.3);
  }
  bass(t, midi, dur) {
    const o = this.ctx.createOscillator(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = this.freq(midi);
    f.type = 'lowpass'; f.Q.value = 9; f.frequency.setValueAtTime(1400, t); f.frequency.exponentialRampToValueAtTime(220, t + dur);
    this.env(g, t, 0.32, 0.005, dur); o.connect(f); f.connect(g); g.connect(this.music); o.start(t); o.stop(t + dur + 0.05);
  }
  stab(t, notes, dur) {
    for (const m of notes) {
      for (const det of [-6, 6]) {
        const o = this.ctx.createOscillator(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
        o.type = 'sawtooth'; o.frequency.value = this.freq(m); o.detune.value = det;
        f.type = 'lowpass'; f.frequency.value = 2200;
        this.env(g, t, 0.035, 0.01, dur); o.connect(f); f.connect(g); g.connect(this.music); o.start(t); o.stop(t + dur + 0.05);
      }
    }
  }
  lead(t, midi, dur) {
    const o = this.ctx.createOscillator(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    o.type = 'square'; o.frequency.value = this.freq(midi);
    f.type = 'lowpass'; f.frequency.value = 3000;
    this.env(g, t, 0.05, 0.01, dur); o.connect(f); f.connect(g); g.connect(this.music); o.start(t); o.stop(t + dur + 0.05);
  }
  startMusic() {
    if (!this.ctx || this.timer) return;
    // Original groove: A minor funk loop, 4 bars of 16 steps.
    const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [50, 53, 57, 62], [52, 56, 59, 62]];
    const roots = [45, 41, 38, 40];
    const bassPat = [0, null, null, 12, null, null, 0, null, 10, null, 12, null, null, 7, null, null];
    const kickPat = [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0];
    const snarePat = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1];
    const stabPat = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0];
    const scale = [69, 72, 74, 76, 79, 81, 84];
    const rnd = seeded(2026);
    const melody = Array.from({ length: 64 }, (_, i) => (i % 2 === 0 && rnd() < 0.45) ? scale[Math.floor(rnd() * scale.length)] : null);
    const stepDur = 60 / CONFIG.musicTempo / 4;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.step = 0;
    const tick = () => {
      if (!this.musicOn) return;
      while (this.nextTime < this.ctx.currentTime + 0.12) {
        const s = this.step % 16, bar = Math.floor(this.step / 16) % 4, t = this.nextTime;
        const swing = (s % 2) ? stepDur * 0.12 : 0;
        if (kickPat[s]) this.kick(t);
        if (snarePat[s]) this.snare(t + swing);
        if (s % 2 === 0) this.hat(t, s === 14, s % 4 === 0 ? 0.12 : 0.18); else if (Math.random() < 0.35) this.hat(t + swing, false, 0.07);
        if (bassPat[s] !== null) this.bass(t + swing, roots[bar] + bassPat[s], stepDur * 1.6);
        if (stabPat[s]) this.stab(t + swing, chords[bar], stepDur * 1.2);
        const mel = melody[(this.step % 64)];
        if (mel && Math.floor(this.step / 64) % 2 === 1) this.lead(t + swing, mel, stepDur * 1.8);
        this.nextTime += stepDur; this.step++;
      }
    };
    this.timer = setInterval(tick, 25);
  }
  stopMusic() { clearInterval(this.timer); this.timer = null; }
  toggleMusic() {
    this.musicOn = !this.musicOn;
    if (this.musicOn) this.startMusic(); else this.stopMusic();
    return this.musicOn;
  }

  // --- sound effects ---
  play(name) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, ctx = this.ctx;
    const tone = (type, f0, f1, dur, vol, delay = 0) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t + delay); o.frequency.exponentialRampToValueAtTime(f1, t + delay + dur);
      this.env(g, t + delay, vol, 0.005, dur); o.connect(g); g.connect(this.sfx); o.start(t + delay); o.stop(t + delay + dur + 0.05);
    };
    const hiss = (freq, dur, vol, type = 'bandpass') => {
      const n = this.noiseSrc(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = type; f.frequency.value = freq; this.env(g, t, vol, 0.01, dur);
      n.connect(f); f.connect(g); g.connect(this.sfx); n.start(t, Math.random()); n.stop(t + dur + 0.05);
    };
    switch (name) {
      case 'jump': tone('square', 300, 700, 0.12, 0.12); break;
      case 'land': hiss(400, 0.1, 0.3, 'lowpass'); break;
      case 'trick': tone('triangle', 500, 1200, 0.15, 0.15); break;
      case 'spray': hiss(5200, 0.45, 0.25); break;
      case 'sprayShort': hiss(5200, 0.18, 0.22); break;
      case 'can': tone('sine', 880, 880, 0.08, 0.2); tone('sine', 1320, 1320, 0.12, 0.2, 0.07); break;
      case 'hit': tone('sawtooth', 400, 80, 0.35, 0.25); hiss(800, 0.3, 0.3); break;
      case 'stomp': tone('square', 200, 900, 0.18, 0.18); break;
      case 'tag': [0, 4, 7, 12].forEach((s, i) => tone('triangle', 523 * Math.pow(2, s / 12), 523 * Math.pow(2, s / 12), 0.12, 0.18, i * 0.07)); break;
      case 'bigtag': [0, 4, 7, 12, 16, 19].forEach((s, i) => tone('square', 392 * Math.pow(2, s / 12), 392 * Math.pow(2, s / 12), 0.14, 0.12, i * 0.08)); break;
      case 'bank': tone('sine', 660, 1320, 0.25, 0.15); break;
      case 'bail': tone('sawtooth', 300, 60, 0.4, 0.2); break;
      case 'wrong': tone('square', 160, 120, 0.2, 0.15); break;
      case 'wall': hiss(1500, 0.3, 0.2); break;
      case 'win': [0, 4, 7, 12, 7, 12, 16].forEach((s, i) => tone('triangle', 523 * Math.pow(2, s / 12), 523 * Math.pow(2, s / 12), 0.2, 0.2, i * 0.12)); break;
      case 'lose': [12, 7, 4, 0].forEach((s, i) => tone('triangle', 330 * Math.pow(2, s / 12), 330 * Math.pow(2, s / 12), 0.25, 0.2, i * 0.18)); break;
    }
  }
  setGrind(on) {
    if (!this.ctx) return;
    if (on && !this.grind) {
      const n = this.noiseSrc(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
      f.type = 'bandpass'; f.frequency.value = 2600; f.Q.value = 3; g.gain.value = 0.12;
      n.connect(f); f.connect(g); g.connect(this.sfx); n.start();
      this.grind = { n, g };
    } else if (!on && this.grind) {
      this.grind.n.stop(); this.grind = null;
    }
  }
}

// ---------------------------------------------------------------------
// Input: keyboard, touch, gamepad
// ---------------------------------------------------------------------
class Input {
  constructor() {
    this.keys = new Set();
    this.edges = new Set();
    this.touch = { x: 0, y: 0, held: new Set(), edges: new Set(), lastMag: 0 };
    this.padPrev = {};
    this.padLastMag = 0;
    const block = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'];
    window.addEventListener('keydown', e => {
      if (!this.keys.has(e.code)) this.edges.add(e.code);
      this.keys.add(e.code);
      if (block.includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }
  bindTouch() {
    const zone = $('stick-zone'), base = $('stick-base'), knob = $('stick-knob');
    let id = null, ox = 0, oy = 0;
    const R = 55;
    const setKnob = (dx, dy) => { knob.style.transform = `translate(${dx}px, ${dy}px)`; };
    zone.addEventListener('pointerdown', e => {
      id = e.pointerId; zone.setPointerCapture && zone.setPointerCapture(id);
      const rect = base.getBoundingClientRect();
      ox = rect.left + rect.width / 2; oy = rect.top + rect.height / 2;
      if (Math.hypot(e.clientX - ox, e.clientY - oy) > 90) {
        base.style.left = (e.clientX - 65) + 'px'; base.style.bottom = (window.innerHeight - e.clientY - 65) + 'px';
        ox = e.clientX; oy = e.clientY;
      }
      move(e);
    });
    const move = e => {
      if (e.pointerId !== id) return;
      let dx = e.clientX - ox, dy = e.clientY - oy;
      const m = Math.hypot(dx, dy);
      if (m > R) { dx *= R / m; dy *= R / m; }
      this.touch.x = dx / R; this.touch.y = -dy / R;
      setKnob(dx, dy);
    };
    const end = e => { if (e.pointerId !== id) return; id = null; this.touch.x = 0; this.touch.y = 0; setKnob(0, 0); };
    zone.addEventListener('pointermove', move);
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    document.querySelectorAll('.tbtn').forEach(btn => {
      const name = btn.dataset.btn;
      btn.addEventListener('pointerdown', e => { e.preventDefault(); this.touch.held.add(name); this.touch.edges.add(name); btn.classList.add('active'); });
      const up = () => { this.touch.held.delete(name); btn.classList.remove('active'); };
      btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('pointerleave', up);
    });
  }
  // Reads everything into one frame snapshot.
  read() {
    const k = this.keys, e = this.edges, t = this.touch;
    let mx = 0, my = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) my += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) my -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) mx += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) mx -= 1;
    mx += t.x; my += t.y;
    let dir = null;
    const dirKeys = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right' };
    for (const code in dirKeys) if (e.has(code)) dir = dirKeys[code];
    const tMag = Math.hypot(t.x, t.y);
    if (tMag > 0.75 && t.lastMag <= 0.75) dir = Math.abs(t.x) > Math.abs(t.y) ? (t.x > 0 ? 'right' : 'left') : (t.y > 0 ? 'up' : 'down');
    t.lastMag = tMag;
    const out = {
      moveX: mx, moveY: my, dir,
      jump: e.has('Space') || t.edges.has('jump'),
      trick: e.has('KeyF') || e.has('KeyK') || t.edges.has('trick'),
      tag: e.has('KeyE') || e.has('KeyJ') || t.edges.has('tag'),
      boost: k.has('ShiftLeft') || k.has('ShiftRight') || t.held.has('boost'),
      pause: e.has('KeyP') || e.has('Escape'),
      music: e.has('KeyM'),
      camReset: e.has('KeyC'),
      start: e.has('Enter') || e.has('Space'),
    };
    // Gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && [...pads].find(p => p && p.connected);
    if (pad) {
      const dz = v => Math.abs(v) < 0.2 ? 0 : v;
      const ax = dz(pad.axes[0] || 0), ay = dz(pad.axes[1] || 0);
      out.moveX += ax; out.moveY -= ay;
      const b = i => pad.buttons[i] && pad.buttons[i].pressed;
      const edge = i => { const now = b(i); const was = this.padPrev[i]; this.padPrev[i] = now; return now && !was; };
      if (edge(0)) { out.jump = true; out.start = true; }
      if (edge(2)) out.tag = true;
      if (edge(1) || edge(3)) out.trick = true;
      if (b(5) || b(7)) out.boost = true;
      if (edge(9)) out.pause = true;
      if (edge(12)) out.dir = 'up'; if (edge(13)) out.dir = 'down'; if (edge(14)) out.dir = 'left'; if (edge(15)) out.dir = 'right';
      const m = Math.hypot(ax, ay);
      if (m > 0.75 && this.padLastMag <= 0.75) out.dir = Math.abs(ax) > Math.abs(ay) ? (ax > 0 ? 'right' : 'left') : (ay < 0 ? 'up' : 'down');
      this.padLastMag = m;
    }
    const mag = Math.hypot(out.moveX, out.moveY);
    if (mag > 1) { out.moveX /= mag; out.moveY /= mag; }
    e.clear(); t.edges.clear();
    return out;
  }
}

// ---------------------------------------------------------------------
// Level layout — Kasa Heights district (original)
// ---------------------------------------------------------------------
const PALETTE = [0xff5fa2, 0xffd23f, 0x3dd6ff, 0x9b6bff, 0xff8c42, 0x3dff8b, 0xf25cff, 0x5ce1e6, 0xff6f6f];

export function levelData() {
  const boxes = [];
  const add = (name, cx, cz, w, d, h, color, opts = {}) => {
    const b = { type: 'box', name, cx, cz, w, d, h, color, minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, maxY: h, ...opts };
    boxes.push(b);
    return b;
  };
  // Perimeter blocks
  const nh = [28, 22, 34, 18, 30, 24, 26], sh = [24, 30, 20, 16, 26, 34, 22];
  [-66, -44, -22, 0, 22, 44, 66].forEach((x, i) => {
    add('north' + i, x, -74, 22, 12, nh[i], PALETTE[i % PALETTE.length], { perimeter: true });
    add('south' + i, x, 74, 22, 12, sh[i], PALETTE[(i + 3) % PALETTE.length], { perimeter: true });
  });
  const wh = [26, 20, 30, 24, 18, 28], eh = [22, 28, 18, 32, 24, 20];
  [-57, -34.5, -11.5, 11.5, 34.5, 57].forEach((z, i) => {
    add('west' + i, -74, z, 12, i === 0 || i === 5 ? 23 : 23, wh[i], PALETTE[(i + 5) % PALETTE.length], { perimeter: true });
    add('east' + i, 74, z, 12, 23, eh[i], PALETTE[(i + 1) % PALETTE.length], { perimeter: true });
  });
  // Inner district
  const B1 = add('tower-nw', -48, -48, 20, 20, 30, 0x9b6bff);
  const B2 = add('roof-nw', -22, -28, 14, 14, 7, 0xffd23f, { ledges: true });
  const B3 = add('tower-ne', 46, -46, 22, 22, 24, 0x3dd6ff);
  const B4 = add('roof-ne', 24, -26, 14, 14, 7, 0xff8c42, { ledges: true });
  const B5 = add('tower-sw', -46, 46, 22, 22, 26, 0xff5fa2);
  const B6 = add('roof-sw', -24, 26, 14, 10, 3, 0x3dff8b, { ledges: true });
  const B7 = add('tower-se', 46, 46, 22, 22, 20, 0xf25cff);
  const B8 = add('wall-se', 26, 30, 4, 22, 2.5, 0x5ce1e6, { ledges: true, noWindows: true });
  const W1 = add('billboard-w', -11.5, 48, 1, 28, 10, 0xff8c42, { noWindows: true });
  const W2 = add('billboard-e', 11.5, -48, 1, 28, 10, 0x3dff8b, { noWindows: true });
  add('planter', 0, 0, 8, 8, 1.2, 0x3dff8b, { ledges: true, noWindows: true, planter: true });
  add('bench-w', -30, 12, 8, 1.5, 0.9, 0xffd23f, { ledges: true, noWindows: true });
  add('bench-e', 30, -12, 8, 1.5, 0.9, 0xffd23f, { ledges: true, noWindows: true });
  add('stage-se', 40, 20, 10, 6, 1.5, 0x9b6bff, { ledges: true, noWindows: true });

  const ramps = [];
  const ramp = (minX, maxX, minZ, maxZ, axis, low, high, h, color = 0xff5fa2) => {
    const r = { type: 'ramp', minX, maxX, minZ, maxZ, axis, low, high, h, color, maxY: h };
    ramps.push(r); return r;
  };
  ramp(-27, -19, -21, -10, 'z', -10, -21, 7, 0xffd23f);   // up to the NW roof
  ramp(-17, -10, 22, 30, 'x', -10, -17, 3, 0x3dff8b);     // up to the SW roof
  ramp(24, 28, 41, 47, 'z', 47, 41, 2.5, 0x5ce1e6);       // onto the SE wall
  ramp(-3, 3, -46, -40, 'z', -40, -46, 2.2);              // kickers
  ramp(-3, 3, 40, 46, 'z', 40, 46, 2.2);
  ramp(40, 46, -3, 3, 'x', 40, 46, 2.2);
  ramp(-46, -40, -3, 3, 'x', -40, -46, 2.2);

  const rails = [];
  const rail = (a, b, opts = {}) => rails.push({ a: new THREE.Vector3(...a), b: new THREE.Vector3(...b), ...opts });
  rail([-17, 7.35, -27], [19, 7.35, -27], { wire: true });           // high wire between roofs
  rail([24, 1.1, -9.5], [24, 7.35, -18.5]);                          // climbing rail to NE roof
  rail([-20, 3.5, 20.5], [-20, 1.0, 12]);                            // handrail down from SW roof
  rail([-5, 1.0, -7], [5, 1.0, -7]); rail([-5, 1.0, 7], [5, 1.0, 7]); // plaza square
  rail([-7, 1.0, -5], [-7, 1.0, 5]); rail([7, 1.0, -5], [7, 1.0, 5]);
  rail([7.5, 1.0, 18], [7.5, 1.0, 60]); rail([-7.5, 1.0, -18], [-7.5, 1.0, -60]);
  rail([18, 1.0, 7.5], [60, 1.0, 7.5]); rail([-18, 1.0, -7.5], [-60, 1.0, -7.5]);
  rail([-60, 1.4, 20], [-60, 4.5, 30]);                              // ramp rail west
  rail([58, 1.0, -30], [58, 1.0, -12]);
  // Ledge rails on low blocks
  for (const b of boxes) {
    if (!b.ledges) continue;
    const y = b.maxY + 0.02;
    const c = [[b.minX, b.minZ], [b.maxX, b.minZ], [b.maxX, b.maxZ], [b.minX, b.maxZ]];
    for (let i = 0; i < 4; i++) {
      const p = c[i], q = c[(i + 1) % 4];
      rail([p[0], y, p[1]], [q[0], y, q[1]], { ledge: true });
    }
  }

  const spots = [];
  const spot = (b, face, along, y, size) => {
    const big = size === 'L';
    let pos, normal;
    if (face === 'n') { pos = [b.cx + along, y, b.minZ]; normal = [0, 0, -1]; }
    if (face === 's') { pos = [b.cx + along, y, b.maxZ]; normal = [0, 0, 1]; }
    if (face === 'w') { pos = [b.minX, y, b.cz + along]; normal = [-1, 0, 0]; }
    if (face === 'e') { pos = [b.maxX, y, b.cz + along]; normal = [1, 0, 0]; }
    spots.push({ pos: new THREE.Vector3(...pos), normal: new THREE.Vector3(...normal), big, w: big ? 6 : 3, h: big ? 4 : 2, building: b.name });
  };
  const north0 = boxes.find(b => b.name === 'north3'), south0 = boxes.find(b => b.name === 'south3'), westMid = boxes.find(b => b.name === 'west3');
  spot(B1, 'e', 0, 3.2, 'L'); spot(B1, 's', 4, 2, 'S');
  spot(B2, 's', 5, 3.5, 'S');
  spot(B3, 'w', 0, 3.2, 'L'); spot(B3, 's', -4, 2, 'S');
  spot(B4, 'n', 0, 3.5, 'S');
  spot(B5, 'e', 0, 3.2, 'L'); spot(B5, 'n', 4, 2, 'S');
  spot(B6, 'n', -4, 1.5, 'S');
  spot(B7, 'w', 0, 3.2, 'L'); spot(B7, 'n', -4, 2, 'S');
  spot(W1, 'e', 6, 4, 'L'); spot(W1, 'e', -6, 2, 'S');
  spot(W2, 'w', -6, 4, 'L');
  spot(north0, 's', 0, 4, 'L');
  spot(south0, 'n', 0, 2, 'S');
  spot(B8, 'e', 0, 1.25, 'S');
  spot(westMid, 'e', -5, 2, 'S');

  const cans = [
    [0, -60], [0, -30], [0, -20], [0, 20], [0, 30], [0, 60], [20, 0], [30, 0], [55, 0], [-20, 0], [-30, 0], [-55, 0],
    [-30, -50], [30, -50], [-30, 50], [30, 50], [-55, -20], [55, 20], [-55, 20], [55, -20], [40, 30], [-40, -30],
  ].map(([x, z]) => new THREE.Vector3(x, 1, z));
  cans.push(
    new THREE.Vector3(-22, 8, -28), new THREE.Vector3(-25, 8, -31), new THREE.Vector3(24, 8, -26), new THREE.Vector3(28, 8, -30),
    new THREE.Vector3(-5, 8.5, -27), new THREE.Vector3(5, 8.5, -27), new THREE.Vector3(15, 8.5, -27),
    new THREE.Vector3(-24, 4, 26), new THREE.Vector3(26, 3.5, 30), new THREE.Vector3(0, 5.5, -50), new THREE.Vector3(24, 5.2, -14),
  );
  return { boxes, ramps, rails, spots, cans };
}

// ---------------------------------------------------------------------
// Collision world
// ---------------------------------------------------------------------
export class World {
  constructor(data) {
    this.solids = [...data.boxes, ...data.ramps];
    this.rails = data.rails.map(r => {
      const d = new THREE.Vector3().subVectors(r.b, r.a);
      const len = d.length();
      return { ...r, dir: d.normalize(), len, cooldown: 0 };
    });
  }
  static inFoot(s, x, z, m = 0) { return x >= s.minX - m && x <= s.maxX + m && z >= s.minZ - m && z <= s.maxZ + m; }
  static surface(s, x, z) {
    if (s.type === 'box') return s.maxY;
    const c = s.axis === 'x' ? x : z;
    return clamp((c - s.low) / (s.high - s.low), 0, 1) * s.h;
  }
  groundHeight(x, z, y, margin) {
    let g = 0;
    for (const s of this.solids) {
      if (!World.inFoot(s, x, z)) continue;
      const h = World.surface(s, x, z);
      if (h <= y + margin && h > g) g = h;
    }
    return g;
  }
  // Pushes p (Vector3) out of anything taller than a step. Returns the last wall hit.
  collide(p) {
    let hit = null;
    for (const s of this.solids) {
      if (!World.inFoot(s, p.x, p.z, PLAYER_RADIUS)) continue;
      const cx = clamp(p.x, s.minX, s.maxX), cz = clamp(p.z, s.minZ, s.maxZ);
      const h = World.surface(s, cx, cz);
      if (h <= p.y + CONFIG.stepHeight) continue;
      const pens = [
        { d: p.x - (s.minX - PLAYER_RADIUS), nx: -1, nz: 0 },
        { d: (s.maxX + PLAYER_RADIUS) - p.x, nx: 1, nz: 0 },
        { d: p.z - (s.minZ - PLAYER_RADIUS), nx: 0, nz: -1 },
        { d: (s.maxZ + PLAYER_RADIUS) - p.z, nx: 0, nz: 1 },
      ];
      let best = pens[0];
      for (const q of pens) if (q.d < best.d) best = q;
      p.x += best.nx * best.d; p.z += best.nz * best.d;
      hit = { normal: new THREE.Vector3(best.nx, 0, best.nz), solid: s, top: h };
    }
    p.x = clamp(p.x, -WORLD_LIMIT, WORLD_LIMIT);
    p.z = clamp(p.z, -WORLD_LIMIT, WORLD_LIMIT);
    return hit;
  }
  insideSolid(p) {
    for (const s of this.solids) if (World.inFoot(s, p.x, p.z) && World.surface(s, p.x, p.z) > p.y + 0.05) return s;
    return null;
  }
}

// ---------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------
class Game {
  constructor(opts) {
    this.headless = !!opts.headless;
    this.data = levelData();
    this.world = new World(this.data);
    this.audio = new AudioEngine();
    this.input = new Input();
    this.scene = new THREE.Scene();
    this.clock = 0;
    this.state = 'title';
    this.tmp = new THREE.Vector3();

    if (!this.headless) {
      const canvas = $('game');
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.maxPixelRatio));
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.renderer.shadowMap.enabled = CONFIG.shadows;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      window.addEventListener('resize', () => this.resize());
    }
    this.camera = new THREE.PerspectiveCamera(CONFIG.fov, (window.innerWidth || 16) / (window.innerHeight || 9), 0.1, 600);
    this.buildScene();
    this.buildPlayer();
    this.buildFx();
    this.resetRun();
    this.bindUI();
  }

  resize() {
    if (!this.renderer) return;
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  // ---------------- Scene ----------------
  buildScene() {
    const scene = this.scene;
    const fogColor = new THREE.Color(0xffa3c8);
    scene.fog = new THREE.Fog(fogColor, 80, 260);

    // Sky dome with a big stylised sun
    const sky = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x3a7bff) }, mid: { value: new THREE.Color(0xff9ad5) }, low: { value: new THREE.Color(0xffd27a) }, sunDir: { value: new THREE.Vector3(0.5, 0.25, -0.8).normalize() } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 low; uniform vec3 sunDir; varying vec3 vDir;
        void main(){ float h = vDir.y; vec3 c = mix(low, mid, smoothstep(-0.05, 0.18, h)); c = mix(c, top, smoothstep(0.18, 0.7, h));
          float s = dot(normalize(vDir), sunDir); c = mix(c, vec3(1.0, 0.95, 0.75), smoothstep(0.985, 0.99, s));
          c += vec3(1.0, 0.6, 0.4) * pow(max(s, 0.0), 24.0) * 0.35; gl_FragColor = vec4(c, 1.0); }`,
    }));
    sky.renderOrder = -1;
    scene.add(sky);
    this.sky = sky;

    // Lights
    scene.add(new THREE.HemisphereLight(0xfff0ff, 0x6a4c9c, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(40, 80, 30);
    sun.castShadow = CONFIG.shadows;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera; sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 220;
    sun.shadow.bias = -0.0008;
    scene.add(sun); scene.add(sun.target);
    this.sun = sun;

    // Ground
    const under = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshBasicMaterial({ color: 0x2a1d45 }));
    under.rotation.x = -Math.PI / 2; under.position.y = -0.05; scene.add(under);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), toon(0xffffff, { map: groundTexture() }));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

    // Distant skyline
    const skyline = seeded(9);
    const skyMat = [0x6b3fa0, 0x8a4fb8, 0x5a3a8c, 0x9d5fc7].map(c => new THREE.MeshBasicMaterial({ color: c }));
    for (let i = 0; i < 70; i++) {
      const a = (i / 70) * Math.PI * 2 + skyline() * 0.05, r = 110 + skyline() * 90;
      const h = 20 + skyline() * 70, w = 10 + skyline() * 16;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), skyMat[i % 4]);
      m.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      scene.add(m);
    }

    // Buildings
    this.cameraBlockers = [];
    const winTex = windowTexture();
    for (const b of this.data.boxes) {
      const geo = new THREE.BoxGeometry(b.w, b.h, b.d);
      let mats;
      if (b.noWindows) {
        mats = toon(b.color);
      } else {
        const sideX = winTex.clone(); sideX.repeat.set(b.d / 5, b.h / 5); sideX.needsUpdate = true;
        const sideZ = winTex.clone(); sideZ.repeat.set(b.w / 5, b.h / 5); sideZ.needsUpdate = true;
        const mx = toon(b.color, { map: sideX }), mz = toon(b.color, { map: sideZ });
        const topMat = toon(new THREE.Color(b.color).multiplyScalar(0.7));
        mats = [mx, mx, topMat, topMat, mz, mz];
      }
      const mesh = new THREE.Mesh(geo, mats);
      mesh.position.set(b.cx, b.h / 2, b.cz);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), EDGE_MAT));
      scene.add(mesh);
      this.cameraBlockers.push(mesh);
      if (b.planter) {
        const tree = new THREE.Group();
        const trunk = outlined(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 3, 8), toon(0x8a5a3c)));
        trunk.position.y = 2.7;
        const leaves = outlined(new THREE.Mesh(new THREE.IcosahedronGeometry(2.3, 0), toon(0x3dff8b)), 0.06);
        leaves.position.y = 5;
        tree.add(trunk, leaves); tree.position.set(b.cx, 0, b.cz); scene.add(tree);
      }
      if (!b.perimeter && b.h > 6 && !b.noWindows) {
        // rooftop details: AC units and a water tank
        const ac = outlined(new THREE.Mesh(new THREE.BoxGeometry(2, 1.2, 2), toon(0xdddddd)), 0.05);
        ac.position.set(b.cx + b.w * 0.25, b.h + 0.6, b.cz - b.d * 0.25); scene.add(ac);
      }
    }
    // Ramps (wedges)
    for (const r of this.data.ramps) {
      const w = r.maxX - r.minX, d = r.maxZ - r.minZ;
      const geo = new THREE.BoxGeometry(w, r.h, d);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i) + r.minX + w / 2, lz = pos.getZ(i) + r.minZ + d / 2;
        let y = pos.getY(i) + r.h / 2;
        if (y > 0.01) y = Math.max(0.02, World.surface(r, lx, lz));
        pos.setY(i, y);
      }
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, toon(r.color));
      mesh.position.set(r.minX + w / 2, 0, r.minZ + d / 2);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 20), EDGE_MAT));
      scene.add(mesh);
      // stripes on the slope
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(r.axis === 'x' ? 0.3 : w * 0.9, 0.05, r.axis === 'x' ? d * 0.9 : 0.3), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      const midC = (r.low + r.high) / 2;
      stripe.position.set(r.axis === 'x' ? midC : r.minX + w / 2, r.h / 2 + 0.06, r.axis === 'x' ? r.minZ + d / 2 : midC);
      const slope = Math.atan2(r.h, Math.abs(r.high - r.low)) * Math.sign(r.high - r.low);
      if (r.axis === 'x') stripe.rotation.z = slope; else stripe.rotation.x = -slope;
      scene.add(stripe);
    }
    // Rails
    const railMat = toon(0xe8e8ff), wireMat = toon(0xfff200), ledgeMat = toon(0xfff200), postMat = toon(0x55507a);
    for (const r of this.world.rails) {
      const mid = new THREE.Vector3().addVectors(r.a, r.b).multiplyScalar(0.5);
      const radius = r.ledge ? 0.07 : 0.1;
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, r.len, 8), r.ledge ? ledgeMat : r.wire ? wireMat : railMat);
      mesh.position.copy(mid);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), r.dir);
      if (!r.ledge) outlined(mesh, 0.03);
      scene.add(mesh);
      if (r.ledge) continue;
      const postCount = Math.max(2, Math.ceil(r.len / 4) + 1);
      const posts = r.wire ? [0, r.len] : Array.from({ length: postCount }, (_, i) => (i / (postCount - 1)) * r.len);
      for (const t of posts) {
        const p = r.a.clone().addScaledVector(r.dir, t);
        const base = this.world.groundHeight(p.x, p.z, p.y - 0.2, 0);
        const h = p.y - base;
        if (h < 0.1) continue;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, h, 6), postMat);
        post.position.set(p.x, base + h / 2, p.z);
        scene.add(post);
      }
    }
    // Graffiti spots
    const markTex = markerTexture();
    this.spots = this.data.spots.map((s, i) => {
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.normal);
      const marker = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), new THREE.MeshBasicMaterial({ map: markTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      marker.position.copy(s.pos).addScaledVector(s.normal, 0.05);
      marker.quaternion.copy(quat);
      scene.add(marker);
      const art = makeCanvas(s.big ? 512 : 256, s.big ? 340 : 170);
      drawTag(art, TAG_WORDS[i % TAG_WORDS.length], TAG_PALETTES[i % TAG_PALETTES.length], 1000 + i * 37);
      const shown = makeCanvas(art.width, art.height);
      const tex = new THREE.CanvasTexture(shown);
      tex.colorSpace = THREE.SRGBColorSpace;
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
      decal.position.copy(s.pos).addScaledVector(s.normal, 0.07);
      decal.quaternion.copy(quat);
      decal.visible = false;
      scene.add(decal);
      const arrow = outlined(new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.1, 4), toon(0xfff200)), 0.05);
      arrow.rotation.x = Math.PI;
      arrow.position.copy(s.pos).addScaledVector(s.normal, 1.2); arrow.position.y = s.pos.y + s.h / 2 + 1.2;
      scene.add(arrow);
      return { ...s, marker, decal, art, shown, tex, arrow, tagged: false, progress: 0, baseArrowY: arrow.position.y };
    });
    // Spray cans
    const canGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.7, 10);
    const capGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.18, 8);
    this.cans = this.data.cans.map((p, i) => {
      const g = new THREE.Group();
      const body = outlined(new THREE.Mesh(canGeo, toon(PALETTE[i % PALETTE.length])), 0.04);
      const cap = new THREE.Mesh(capGeo, toon(0x222222)); cap.position.y = 0.44;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.18, 10), toon(0xffffff)); band.position.y = 0.05;
      g.add(body, cap, band);
      g.position.copy(p);
      scene.add(g);
      return { group: g, pos: p.clone(), active: true, respawn: 0, phase: i };
    });
  }

  buildPlayer() {
    // "Kiko": an original skater — lime jacket, teal spiky hair, orange headphones.
    const P = new THREE.Group();
    const model = new THREE.Group();
    P.add(model);
    const skin = toon(0xf2c29b), jacket = toon(0xb6ff3d), pants = toon(0x7c3cff), boot = toon(0xffffff), wheel = toon(0xff3d7f), hair = toon(0x2fe6d0), phones = toon(0xff8c42), dark = toon(0x221a33);
    const mk = (geo, mat, t = 0.03) => outlined(new THREE.Mesh(geo, mat), t);
    const legs = [], arms = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group(); hip.position.set(side * 0.14, 0.95, 0);
      const leg = mk(new THREE.CapsuleGeometry(0.12, 0.5, 4, 8), pants); leg.position.y = -0.4;
      const skate = new THREE.Group(); skate.position.y = -0.76;
      const shoe = mk(new THREE.BoxGeometry(0.26, 0.24, 0.52), boot); shoe.position.set(0, 0, 0.06);
      skate.add(shoe);
      for (let i = 0; i < 4; i++) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.08, 8), wheel); w.rotation.z = Math.PI / 2; w.position.set(0, -0.14, -0.14 + i * 0.13 + 0.06); skate.add(w); }
      hip.add(leg, skate); model.add(hip); legs.push(hip);
      const shoulder = new THREE.Group(); shoulder.position.set(side * 0.36, 1.5, 0);
      const arm = mk(new THREE.CapsuleGeometry(0.09, 0.42, 4, 8), jacket); arm.position.y = -0.28;
      const hand = mk(new THREE.SphereGeometry(0.09, 8, 6), skin); hand.position.y = -0.56;
      shoulder.add(arm, hand); model.add(shoulder); arms.push(shoulder);
    }
    const torso = mk(new THREE.CapsuleGeometry(0.27, 0.42, 4, 10), jacket); torso.position.y = 1.3;
    const zip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.5, 0.02), dark); zip.position.set(0, 1.3, 0.27);
    const pack = mk(new THREE.BoxGeometry(0.42, 0.5, 0.22), toon(0xff3d7f)); pack.position.set(0, 1.32, -0.3);
    const head = new THREE.Group(); head.position.y = 1.9;
    const face = mk(new THREE.SphereGeometry(0.25, 14, 10), skin);
    const band = mk(new THREE.TorusGeometry(0.27, 0.04, 6, 16, Math.PI), phones); band.rotation.z = 0; band.position.y = 0.04;
    const cupL = mk(new THREE.CylinderGeometry(0.1, 0.1, 0.08, 10), phones); cupL.rotation.z = Math.PI / 2; cupL.position.set(-0.27, 0, 0);
    const cupR = cupL.clone(); cupR.position.x = 0.27;
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.06), dark); goggles.position.set(0, 0.05, 0.22);
    head.add(face, band, cupL, cupR, goggles);
    for (let i = 0; i < 6; i++) {
      const spike = mk(new THREE.ConeGeometry(0.09, 0.38, 6), hair, 0.02);
      const a = (i / 6) * Math.PI - Math.PI / 2;
      spike.position.set(Math.sin(a) * 0.15, 0.2, -0.05 - Math.cos(a) * 0.05 - 0.08);
      spike.rotation.set(-1.0, 0, -Math.sin(a) * 0.6);
      head.add(spike);
    }
    model.add(torso, zip, pack, head);
    model.traverse(o => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(P);
    this.playerObj = P;
    this.rig = { model, legs, arms, head, torso };
  }

  buildFx() {
    // spray particles
    this.particles = [];
    const geo = new THREE.SphereGeometry(0.08, 6, 4);
    for (let i = 0; i < 60; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true }));
      m.visible = false; this.scene.add(m);
      this.particles.push({ mesh: m, vel: new THREE.Vector3(), life: 0 });
    }
    // shadow blob for readability when airborne
    const blob = new THREE.Mesh(new THREE.CircleGeometry(0.6, 16), new THREE.MeshBasicMaterial({ color: 0x14081f, transparent: true, opacity: 0.35, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2; this.scene.add(blob); this.blob = blob;
  }

  makeDrone() {
    const g = new THREE.Group();
    const body = outlined(new THREE.Mesh(new THREE.SphereGeometry(0.6, 14, 10), toon(0x2b2540)), 0.05);
    body.scale.set(1, 0.7, 1);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.18, 0.2), new THREE.MeshBasicMaterial({ color: 0xff2e2e }));
    visor.position.set(0, 0.05, 0.5);
    const siren = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2e2e }));
    siren.position.y = 0.48;
    g.add(body, visor, siren);
    const rotors = [];
    for (const [x, z] of [[-0.75, -0.75], [0.75, -0.75], [-0.75, 0.75], [0.75, 0.75]]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.9), toon(0x55507a)); arm.position.set(x / 2, 0, z / 2); arm.lookAt(0, 0, 0);
      const rotor = outlined(new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.04, 12), toon(0xff3d3d)), 0.03);
      rotor.position.set(x, 0.12, z);
      g.add(arm, rotor); rotors.push(rotor);
    }
    g.traverse(o => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(g);
    return { group: g, siren, rotors, pos: new THREE.Vector3(), vel: new THREE.Vector3(), stun: 0, hitCd: 0 };
  }

  // ---------------- Run state ----------------
  resetRun() {
    const pl = this.player = {
      pos: new THREE.Vector3(0, 0, 24), vel: new THREE.Vector3(), heading: Math.PI, speed: 0,
      onGround: true, airTime: 0, slopeVy: 0,
      grind: null, wall: null, wallCd: 0, wallSolid: null,
      trick: null, grindTrick: 0, hitCd: 0, tagging: null, bigTag: null,
      animPhase: 0, flash: 0,
    };
    this.camYaw = pl.heading;
    this.camPos = new THREE.Vector3(0, 4, 32);
    this.score = 0;
    this.cansHeld = CONFIG.startCans;
    this.health = CONFIG.maxHealth;
    this.boost = CONFIG.boostStart;
    this.timeLeft = CONFIG.timeLimit;
    this.combo = { active: false, points: 0, mult: 1, timer: 0, count: 0 };
    this.stats = { tricks: 0, grindTime: 0, bestCombo: 0, stomps: 0, hits: 0 };
    this.endTimer = 0;
    for (const s of this.spots) {
      s.tagged = false; s.progress = 0; s.decal.visible = false; s.marker.visible = true; s.arrow.visible = true;
      s.shown.getContext('2d').clearRect(0, 0, s.shown.width, s.shown.height); s.tex.needsUpdate = true;
    }
    for (const c of this.cans) { c.active = true; c.group.visible = true; c.respawn = 0; }
    if (this.drones) for (const d of this.drones) this.scene.remove(d.group);
    this.drones = [];
    for (const r of this.world.rails) r.cooldown = 0;
    this.audio.setGrind(false);
    this.popupTimer = 0;
  }

  get tagsDone() { return this.spots.filter(s => s.tagged).length; }

  // ---------------- UI ----------------
  bindUI() {
    if (this.headless) return;
    const touchCapable = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0 && window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    this.touchUI = touchCapable;
    if (touchCapable) this.input.bindTouch();
    $('start-btn').addEventListener('click', () => this.start());
    $('restart-btn').addEventListener('click', () => this.start());
    $('restart-btn2').addEventListener('click', () => this.start());
    $('resume-btn').addEventListener('click', () => this.setPaused(false));
    $('pause-btn').addEventListener('click', () => this.setPaused(true));
    $('music-btn').addEventListener('click', () => this.toggleMusic());
    $('loading').classList.add('hidden');
    this.ui = {
      score: $('score'), combo: $('combo'), health: $('health-fill'), boost: $('boost-fill'), cans: $('cans'),
      timer: $('timer'), tags: $('tags'), popup: $('popup'), prompt: $('prompt'), seq: $('sequence'), map: $('minimap'),
    };
    this.ui.mapCtx = this.ui.map.getContext('2d');
  }
  toggleMusic() {
    const on = this.audio.toggleMusic();
    if (!this.headless) $('music-btn').textContent = 'MUSIC: ' + (on ? 'ON' : 'OFF');
    this.popup(on ? 'MUSIC ON' : 'MUSIC OFF', 0.8);
  }
  start() {
    this.audio.init();
    this.resetRun();
    this.state = 'playing';
    if (this.headless) return;
    for (const id of ['title', 'end', 'pause']) $(id).classList.add('hidden');
    $('hud').classList.remove('hidden');
    if (this.touchUI) $('touch').classList.remove('hidden');
    this.popup('PAINT THE WARD!', 1.6);
  }
  setPaused(p) {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    this.state = p ? 'paused' : 'playing';
    if (this.headless) return;
    $('pause').classList.toggle('hidden', !p);
    if (p) this.audio.setGrind(false);
  }
  finish(won) {
    this.state = won ? 'won' : 'lost';
    this.audio.setGrind(false);
    this.bankCombo();
    const timeBonus = won ? Math.floor(this.timeLeft) * 50 : 0;
    const healthBonus = won ? Math.floor(this.health) * 20 : 0;
    this.score += timeBonus + healthBonus;
    this.audio.play(won ? 'win' : 'lose');
    if (this.headless) return;
    $('end-title').textContent = won ? 'WARD PAINTED!' : (this.health <= 0 ? 'CLAMPED DOWN!' : 'TIME\'S UP!');
    $('end-stats').innerHTML = [
      `Tags: ${this.tagsDone} / ${this.spots.length}`,
      won ? `Time bonus: ${timeBonus.toLocaleString()}` : '',
      won ? `Health bonus: ${healthBonus.toLocaleString()}` : '',
      `Best combo: ${this.stats.bestCombo.toLocaleString()}`,
      `Tricks: ${this.stats.tricks} · Drones stomped: ${this.stats.stomps}`,
      `<b style="color:#fff200;font-size:30px">SCORE ${this.score.toLocaleString()}</b>`,
    ].filter(Boolean).join('<br>');
    $('end').classList.remove('hidden');
    $('hud').classList.add('hidden');
    $('touch').classList.add('hidden');
  }
  popup(text, dur = 1.0) {
    this.popupText = text; this.popupTimer = dur;
    if (this.headless || !this.ui) return;
    const el = this.ui.popup;
    el.textContent = text;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }

  // ---------------- Combo & scoring ----------------
  addAction(label, pts) {
    const c = this.combo;
    if (!c.active) { c.active = true; c.points = 0; c.mult = 0; c.count = 0; }
    c.mult = Math.min(c.mult + 1, 12);
    c.count++;
    c.points += pts;
    c.timer = 1.6;
    c.label = label;
    this.popup(label, 0.8);
  }
  addPoints(pts) {
    const c = this.combo;
    if (!c.active) return;
    c.points += pts;
    c.timer = Math.max(c.timer, 1.0);
  }
  bankCombo() {
    const c = this.combo;
    if (!c.active) return;
    const total = Math.round(c.points * Math.max(1, c.mult));
    this.score += total;
    this.stats.bestCombo = Math.max(this.stats.bestCombo, total);
    this.boost = Math.min(100, this.boost + Math.min(35, total / 150));
    c.active = false; c.points = 0; c.mult = 1;
    if (total > 0) { this.audio.play('bank'); if (c.count > 1) this.popup('+' + total.toLocaleString(), 0.9); }
  }
  loseCombo(label) {
    this.combo.active = false; this.combo.points = 0; this.combo.mult = 1;
    if (label) this.popup(label, 1.0);
  }

  // ---------------- Main update ----------------
  update(dt, inp) {
    this.clock += dt;
    if (inp.music) this.toggleMusic();
    if (this.state === 'title' || this.state === 'won' || this.state === 'lost') {
      if (inp.start && !this.headless && this.endTimer <= 0) this.start();
      this.endTimer = Math.max(0, this.endTimer - dt);
      this.idleAnimate(dt);
      return;
    }
    if (inp.pause) { this.setPaused(this.state !== 'paused'); return; }
    if (this.state === 'paused') return;

    this.timeLeft -= dt;
    if (this.timeLeft <= 0) { this.timeLeft = 0; this.endTimer = 1; this.finish(false); return; }

    const steps = Math.max(1, Math.ceil(dt / (1 / 90)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.updatePlayer(h, inp);
      if (i === 0) { inp = { ...inp, jump: false, trick: false, tag: false, dir: null }; }
    }
    this.updateTagging(dt);
    this.updateDrones(dt);
    this.updateCans(dt);
    this.updateCombo(dt);
    this.updateParticles(dt);
    for (const r of this.world.rails) r.cooldown = Math.max(0, r.cooldown - dt);
    if (this.health <= 0) { this.health = 0; this.endTimer = 1; this.finish(false); return; }
    if (this.tagsDone === this.spots.length && this.state === 'playing') {
      this.winDelay = (this.winDelay || 0) + dt;
      if (this.winDelay > 1.2) { this.winDelay = 0; this.endTimer = 1; this.finish(true); return; }
    }
    this.animate(dt);
  }

  wishDir(inp) {
    const f = new THREE.Vector3(Math.sin(this.camYaw), 0, Math.cos(this.camYaw));
    const r = new THREE.Vector3(-Math.cos(this.camYaw), 0, Math.sin(this.camYaw));
    return f.multiplyScalar(inp.moveY).addScaledVector(r, inp.moveX);
  }

  updatePlayer(dt, inp) {
    const pl = this.player;
    pl.hitCd = Math.max(0, pl.hitCd - dt);
    pl.wallCd = Math.max(0, pl.wallCd - dt);
    pl.grindTrick = Math.max(0, pl.grindTrick - dt);

    // Big tag mode: rooted in place, arrows drive the tag
    if (pl.bigTag) { this.updateBigTag(dt, inp); return; }

    const wish = this.wishDir(inp);
    const wishLen = Math.min(1, wish.length());
    const boosting = inp.boost && this.boost > 0 && (wishLen > 0.1 || pl.grind);
    if (boosting) this.boost = Math.max(0, this.boost - CONFIG.boostDrainPerSec * dt);
    this.boosting = boosting;

    if (inp.tag) this.tryTag();

    if (pl.grind) return this.updateGrind(dt, inp, boosting);
    if (pl.wall) return this.updateWallRide(dt, inp);

    if (pl.onGround) {
      // --- ground skating ---
      const cap = boosting ? CONFIG.boostSpeed : CONFIG.maxSpeed;
      const acc = boosting ? CONFIG.boostAccel : CONFIG.accel;
      if (wishLen > 0.1) {
        const target = Math.atan2(wish.x, wish.z);
        const diff = wrapAngle(target - pl.heading);
        if (Math.abs(diff) > 2.5 && pl.speed > 6) {
          pl.speed = Math.max(0, pl.speed - CONFIG.brakeDecel * dt);
        } else {
          const turn = pl.speed < 3 ? CONFIG.turnRate * 3 : CONFIG.turnRate * lerp(1, CONFIG.highSpeedTurnFactor, clamp(pl.speed / CONFIG.maxSpeed, 0, 1));
          pl.heading = wrapAngle(pl.heading + clamp(diff, -turn * dt, turn * dt));
          if (pl.speed < cap) pl.speed = Math.min(cap, pl.speed + acc * wishLen * dt);
        }
      } else {
        pl.speed = Math.max(0, pl.speed - CONFIG.coastDecel * dt);
      }
      if (pl.speed > cap) pl.speed = Math.max(cap, pl.speed - CONFIG.coastDecel * 2 * dt);
      if (pl.tagging) pl.speed = Math.min(pl.speed, CONFIG.maxSpeed * 0.7);
      pl.vel.set(Math.sin(pl.heading) * pl.speed, 0, Math.cos(pl.heading) * pl.speed);
      pl.pos.x += pl.vel.x * dt; pl.pos.z += pl.vel.z * dt;
      const hit = this.world.collide(pl.pos);
      if (hit) {
        // slide along the wall
        const vn = pl.vel.dot(hit.normal);
        if (vn < 0) { pl.vel.addScaledVector(hit.normal, -vn); pl.speed = Math.hypot(pl.vel.x, pl.vel.z); if (pl.speed > 0.5) pl.heading = Math.atan2(pl.vel.x, pl.vel.z); }
      }
      const g = this.world.groundHeight(pl.pos.x, pl.pos.z, pl.pos.y, CONFIG.stepHeight);
      if (g < pl.pos.y - 0.25) {
        pl.onGround = false; pl.vel.y = Math.max(0, pl.slopeVy); pl.airTime = 0;
      } else {
        const rise = g - pl.pos.y;
        pl.slopeVy = Math.abs(rise) < 0.5 ? clamp(rise / dt, -20, 20) : 0;
        pl.pos.y = g;
      }
      if (inp.jump && pl.onGround) {
        pl.onGround = false; pl.vel.y = CONFIG.jumpVelocity + Math.max(0, pl.slopeVy) * 0.5; pl.airTime = 0;
        this.audio.play('jump');
      }
    } else {
      // --- airborne ---
      pl.airTime += dt;
      pl.vel.y -= CONFIG.gravity * dt;
      const hs = Math.hypot(pl.vel.x, pl.vel.z);
      if (wishLen > 0.1) {
        const target = Math.atan2(wish.x, wish.z);
        const cur = hs > 1 ? Math.atan2(pl.vel.x, pl.vel.z) : pl.heading;
        const diff = wrapAngle(target - cur);
        const na = cur + clamp(diff, -CONFIG.airControl * dt, CONFIG.airControl * dt);
        const ns = hs > 1 ? hs : Math.min(4, hs + 6 * dt);
        pl.vel.x = Math.sin(na) * ns; pl.vel.z = Math.cos(na) * ns;
      }
      if (boosting && hs < CONFIG.boostSpeed) { pl.vel.x *= 1 + 0.6 * dt; pl.vel.z *= 1 + 0.6 * dt; }
      if (hs > 1) pl.heading = Math.atan2(pl.vel.x, pl.vel.z);
      const prevY = pl.pos.y;
      pl.pos.addScaledVector(pl.vel, dt);
      const hit = this.world.collide(pl.pos);
      if (hit) {
        if (this.tryWallRide(hit)) return;
        const vn = pl.vel.x * hit.normal.x + pl.vel.z * hit.normal.z;
        if (vn < 0) { pl.vel.x -= hit.normal.x * vn; pl.vel.z -= hit.normal.z * vn; }
      }
      // tricks
      if (inp.trick && !pl.trick) {
        pl.trick = { t: 0, dur: 0.55, kind: pick(['spin', 'flip', 'cork']) };
        this.audio.play('trick');
      }
      if (pl.trick) {
        pl.trick.t += dt;
        if (pl.trick.t >= pl.trick.dur) {
          const names = { spin: 'SPIN 360', flip: 'BACKFLIP', cork: 'CORKSCREW' };
          this.stats.tricks++;
          this.addAction(names[pl.trick.kind], 250);
          pl.trick = null;
        }
      }
      if (this.combo.active) this.addPoints(40 * dt);
      // rails
      if (this.tryGrind()) return;
      // landing
      const g = this.world.groundHeight(pl.pos.x, pl.pos.z, prevY, CONFIG.stepHeight + Math.abs(pl.vel.y) * dt + 0.05);
      if (pl.pos.y <= g && pl.vel.y <= 0) {
        pl.pos.y = g; pl.onGround = true;
        pl.speed = Math.hypot(pl.vel.x, pl.vel.z);
        pl.vel.y = 0; pl.slopeVy = 0;
        if (pl.trick) {
          pl.trick = null; pl.speed *= 0.4; this.stats.bails = (this.stats.bails || 0) + 1;
          this.loseCombo('BAIL!'); this.audio.play('bail');
        } else {
          if (pl.airTime > 0.5) this.addPoints(pl.airTime * 80);
          this.audio.play('land');
        }
      }
    }
  }

  tryGrind() {
    const pl = this.player;
    let best = null, bestD = CONFIG.grindSnapDistance;
    for (const r of this.world.rails) {
      if (r.cooldown > 0) continue;
      const t = clamp(this.tmp.subVectors(pl.pos, r.a).dot(r.dir), 0, r.len);
      const p = r.a.clone().addScaledVector(r.dir, t);
      if (pl.pos.y < p.y - 0.6 - (pl.vel.y > 0 ? 0.4 : 0)) continue; // catch rails from above, or on the way up
      const d = p.distanceTo(pl.pos);
      if (d < bestD) { bestD = d; best = { r, t }; }
    }
    if (!best) return false;
    const { r, t } = best;
    const hx = r.dir.x, hz = r.dir.z, hl = Math.hypot(hx, hz) || 1;
    let along = (pl.vel.x * hx + pl.vel.z * hz) / hl;
    if (Math.abs(along) < 0.5) along = Math.sin(pl.heading) * hx + Math.cos(pl.heading) * hz;
    const sign = along >= 0 ? 1 : -1;
    const speed = Math.max(CONFIG.grindMinSpeed, Math.hypot(pl.vel.x, pl.vel.z));
    pl.grind = { r, t, sign, speed };
    pl.onGround = false; pl.vel.y = 0;
    if (pl.trick) { this.stats.tricks++; this.addAction('TRICK INTO GRIND', 200); pl.trick = null; }
    this.addAction(r.wire ? 'WIRE GRIND' : r.ledge ? 'LEDGE GRIND' : 'GRIND', 150);
    this.audio.setGrind(true);
    return true;
  }

  updateGrind(dt, inp, boosting) {
    const pl = this.player, g = pl.grind, r = g.r;
    g.speed += -r.dir.y * g.sign * CONFIG.gravity * CONFIG.grindSlopeGravity * dt;
    if (boosting) g.speed = Math.min(CONFIG.boostSpeed, g.speed + CONFIG.boostAccel * 0.5 * dt);
    g.speed = clamp(g.speed, 6, CONFIG.boostSpeed);
    g.t += g.sign * g.speed * dt;
    this.stats.grindTime += dt;
    this.addPoints(110 * dt);
    const dir = r.dir.clone().multiplyScalar(g.sign);
    pl.heading = Math.atan2(dir.x, dir.z);
    const leave = (up) => {
      pl.grind = null; r.cooldown = 0.35;
      pl.vel.copy(dir).multiplyScalar(g.speed); pl.vel.y = up;
      pl.onGround = false; pl.airTime = 0;
      this.audio.setGrind(false);
    };
    if (g.t < 0 || g.t > r.len) { g.t = clamp(g.t, 0, r.len); pl.pos.copy(r.a).addScaledVector(r.dir, g.t); pl.pos.y += 0.12; leave(3 + Math.max(0, dir.y) * g.speed); return; }
    pl.pos.copy(r.a).addScaledVector(r.dir, g.t); pl.pos.y += 0.12;
    if (inp.trick && pl.grindTrick <= 0) { pl.grindTrick = 0.5; this.stats.tricks++; this.addAction('RAIL TRICK', 180); this.audio.play('trick'); }
    if (inp.jump) { leave(CONFIG.jumpVelocity); this.audio.play('jump'); }
  }

  tryWallRide(hit) {
    const pl = this.player;
    if (hit.solid.type !== 'box' || pl.wallCd > 0 && pl.wallSolid === hit.solid) return false;
    if (hit.top < pl.pos.y + 2) return false;
    const hs = Math.hypot(pl.vel.x, pl.vel.z);
    if (hs < CONFIG.wallRideMinSpeed) return false;
    const vdir = new THREE.Vector3(pl.vel.x / hs, 0, pl.vel.z / hs);
    if (Math.abs(vdir.dot(hit.normal)) > 0.85) return false;
    const tangent = vdir.addScaledVector(hit.normal, -vdir.dot(hit.normal)).normalize();
    pl.wall = { normal: hit.normal.clone(), tangent, speed: Math.max(hs, CONFIG.wallRideMinSpeed), timer: CONFIG.wallRideTime, solid: hit.solid };
    pl.vel.y = Math.max(pl.vel.y, 3);
    pl.trick = null;
    this.addAction('WALL RIDE', 200);
    this.audio.play('wall');
    return true;
  }

  updateWallRide(dt, inp) {
    const pl = this.player, w = pl.wall;
    w.timer -= dt;
    pl.vel.y -= CONFIG.wallRideGravity * dt;
    pl.pos.addScaledVector(w.tangent, w.speed * dt);
    pl.pos.y += pl.vel.y * dt;
    pl.heading = Math.atan2(w.tangent.x, w.tangent.z);
    this.addPoints(150 * dt);
    const probe = pl.pos.clone().addScaledVector(w.normal, -(PLAYER_RADIUS + 0.3));
    const s = w.solid;
    const touching = World.inFoot(s, probe.x, probe.z) && s.maxY > pl.pos.y + 0.5;
    const end = (push) => {
      pl.wall = null; pl.wallCd = 0.6; pl.wallSolid = s;
      pl.vel.x = w.tangent.x * w.speed + w.normal.x * push; pl.vel.z = w.tangent.z * w.speed + w.normal.z * push;
      pl.onGround = false;
    };
    if (inp.jump) { end(CONFIG.wallJumpPush); pl.vel.y = CONFIG.jumpVelocity; this.audio.play('jump'); this.addAction('WALL JUMP', 150); return; }
    if (w.timer <= 0 || !touching) { end(1.5); return; }
    this.world.collide(pl.pos);
    const g = this.world.groundHeight(pl.pos.x, pl.pos.z, pl.pos.y, CONFIG.stepHeight);
    if (pl.pos.y <= g) { end(0); pl.pos.y = g; pl.onGround = true; pl.speed = w.speed; pl.vel.y = 0; this.audio.play('land'); }
  }

  // ---------------- Tagging ----------------
  nearestSpot() {
    const pl = this.player;
    let best = null, bestD = CONFIG.tagRange;
    for (const s of this.spots) {
      if (s.tagged) continue;
      const dx = pl.pos.x - s.pos.x, dz = pl.pos.z - s.pos.z;
      const front = dx * s.normal.x + dz * s.normal.z;
      if (front < -0.2) continue;
      const lateral = Math.hypot(dx - s.normal.x * front, dz - s.normal.z * front);
      const d = Math.max(front, lateral - s.w / 2);
      const dy = Math.abs(pl.pos.y + 1 - s.pos.y);
      if (dy > s.h / 2 + 3) continue;
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  tryTag() {
    const pl = this.player;
    if (pl.tagging || pl.bigTag || pl.grind || pl.wall) return;
    const s = this.nearestSpot();
    if (!s) return;
    if (!s.big) {
      if (this.cansHeld < CONFIG.smallTagCost) { this.popup('NEED SPRAY CANS', 0.9); this.audio.play('wrong'); return; }
      this.cansHeld -= CONFIG.smallTagCost;
      pl.tagging = { spot: s, t: 0, dur: 0.45 };
      this.audio.play('spray');
    } else {
      if (this.cansHeld < CONFIG.largeTagCost) { this.popup(`BIG TAG NEEDS ${CONFIG.largeTagCost} CANS`, 1.0); this.audio.play('wrong'); return; }
      if (!pl.onGround) return;
      const dirs = ['up', 'down', 'left', 'right'];
      pl.bigTag = { spot: s, seq: Array.from({ length: CONFIG.largeTagSteps }, () => pick(dirs)), idx: 0, timer: CONFIG.largeTagTimeLimit };
      pl.speed = 0; pl.vel.set(0, 0, 0);
      pl.heading = Math.atan2(-s.normal.x, -s.normal.z);
      this.renderSequence();
    }
  }

  updateTagging(dt) {
    const pl = this.player;
    if (pl.tagging) {
      const tg = pl.tagging;
      tg.t += dt;
      this.revealSpot(tg.spot, tg.t / tg.dur);
      this.emitSpray(tg.spot, 2);
      if (tg.t >= tg.dur) { this.completeTag(tg.spot, false); pl.tagging = null; }
    }
    if (!this.headless && this.ui) {
      const s = !pl.bigTag && !pl.tagging ? this.nearestSpot() : null;
      const el = this.ui.prompt;
      if (s) {
        const need = s.big ? CONFIG.largeTagCost : CONFIG.smallTagCost;
        const key = this.touchUI ? 'TAG' : 'E';
        el.textContent = this.cansHeld >= need ? `${key}: ${s.big ? 'BIG TAG' : 'TAG'} (${need} 🥫)` : `NEED ${need} 🥫 FOR THIS ${s.big ? 'BIG ' : ''}TAG`;
        el.classList.add('show');
      } else el.classList.remove('show');
    }
  }

  updateBigTag(dt, inp) {
    const pl = this.player, bt = pl.bigTag;
    bt.timer -= dt;
    const g = this.world.groundHeight(pl.pos.x, pl.pos.z, pl.pos.y, CONFIG.stepHeight);
    pl.pos.y = g;
    if (inp.jump || bt.timer <= 0) {
      pl.bigTag = null; this.revealSpot(bt.spot, 0); this.renderSequence();
      this.popup(inp.jump ? 'TAG CANCELLED' : 'TOO SLOW!', 1.0); this.audio.play('wrong');
      return;
    }
    this.emitSpray(bt.spot, 1);
    if (!inp.dir) return;
    if (inp.dir === bt.seq[bt.idx]) {
      bt.idx++;
      this.audio.play('sprayShort');
      this.revealSpot(bt.spot, bt.idx / bt.seq.length);
      this.emitSpray(bt.spot, 10);
      if (bt.idx >= bt.seq.length) {
        this.cansHeld -= CONFIG.largeTagCost;
        pl.bigTag = null;
        this.completeTag(bt.spot, true);
      }
    } else {
      bt.timer -= 1;
      this.audio.play('wrong');
      if (!this.headless) { const el = this.ui.seq; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }
    }
    this.renderSequence();
  }

  renderSequence() {
    if (this.headless || !this.ui) return;
    const bt = this.player.bigTag, el = this.ui.seq;
    if (!bt) { el.innerHTML = ''; return; }
    const sym = { up: '▲', down: '▼', left: '◀', right: '▶' };
    el.innerHTML = bt.seq.map((d, i) => `<div class="arrow ${i < bt.idx ? 'done' : i === bt.idx ? 'current' : ''}">${sym[d]}</div>`).join('');
  }

  revealSpot(s, p) {
    p = clamp(p, 0, 1);
    s.progress = p;
    s.decal.visible = p > 0;
    const g = s.shown.getContext('2d');
    g.clearRect(0, 0, s.shown.width, s.shown.height);
    if (p > 0) {
      g.save(); g.beginPath(); g.rect(0, 0, s.shown.width * p, s.shown.height); g.clip();
      g.drawImage(s.art, 0, 0); g.restore();
    }
    s.tex.needsUpdate = true;
  }

  completeTag(s, big) {
    s.tagged = true;
    this.revealSpot(s, 1);
    s.marker.visible = false; s.arrow.visible = false;
    this.addAction(big ? 'BIG TAG!' : 'TAG!', big ? 1500 : 500);
    this.audio.play(big ? 'bigtag' : 'tag');
    const left = this.spots.length - this.tagsDone;
    if (left === 0) this.popup('ALL SPOTS PAINTED!', 2);
    else if (left <= 3) setTimeout(() => this.popup(`${left} LEFT!`, 1), 900);
  }

  emitSpray(s, n) {
    const pl = this.player;
    for (let i = 0; i < n; i++) {
      const p = this.particles.find(q => q.life <= 0);
      if (!p) return;
      p.life = 0.35;
      p.mesh.visible = true;
      p.mesh.material.color.set(pick(TAG_PALETTES[this.spots.indexOf(s) % TAG_PALETTES.length]));
      p.mesh.position.set(pl.pos.x, pl.pos.y + 1.4, pl.pos.z);
      const target = s.pos.clone().add(new THREE.Vector3(rand(-s.w / 2, s.w / 2) * Math.abs(s.normal.z), rand(-s.h / 2, s.h / 2), rand(-s.w / 2, s.w / 2) * Math.abs(s.normal.x)));
      p.vel.subVectors(target, p.mesh.position).multiplyScalar(1 / 0.35);
    }
  }
  updateParticles(dt) {
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.material.opacity = clamp(p.life / 0.35, 0, 1);
      if (p.life <= 0) p.mesh.visible = false;
    }
  }

  // ---------------- Cans ----------------
  updateCans(dt) {
    const pl = this.player;
    const center = this.tmp.set(pl.pos.x, pl.pos.y + 1, pl.pos.z);
    for (const c of this.cans) {
      if (!c.active) {
        c.respawn -= dt;
        if (c.respawn <= 0) { c.active = true; c.group.visible = true; }
        continue;
      }
      c.group.rotation.y += dt * 2.5;
      c.group.position.y = c.pos.y + Math.sin(this.clock * 3 + c.phase) * 0.15;
      if (c.group.position.distanceTo(center) < 1.7 && this.cansHeld < CONFIG.maxCans) {
        c.active = false; c.group.visible = false; c.respawn = CONFIG.canRespawnTime;
        this.cansHeld++; this.health = Math.min(CONFIG.maxHealth, this.health + 3);
        this.addPoints(20);
        this.audio.play('can');
      }
    }
  }

  // ---------------- Drones ----------------
  updateDrones(dt) {
    const pl = this.player;
    const wanted = this.tagsDone < CONFIG.firstDroneAfterTags ? 0 :
      Math.min(CONFIG.maxDrones, 1 + Math.floor((this.tagsDone - CONFIG.firstDroneAfterTags) / CONFIG.tagsPerExtraDrone));
    while (this.drones.length < wanted) {
      const d = this.makeDrone();
      const a = Math.atan2(-pl.pos.z, -pl.pos.x) + rand(-0.8, 0.8);
      d.pos.set(Math.cos(a) * 60, 18, Math.sin(a) * 60);
      d.group.position.copy(d.pos);
      this.drones.push(d);
      this.popup(this.drones.length === 1 ? 'CLAMPERS INCOMING!' : 'MORE CLAMPERS!', 1.2);
    }
    const target = new THREE.Vector3(pl.pos.x, pl.pos.y + 1.1, pl.pos.z);
    for (const d of this.drones) {
      d.hitCd = Math.max(0, d.hitCd - dt);
      for (const r of d.rotors) r.rotation.y += dt * 30;
      d.siren.material.color.set(Math.floor(this.clock * 6) % 2 ? 0xff2e2e : 0x2e7bff);
      if (d.stun > 0) {
        d.stun -= dt;
        const floor = this.world.groundHeight(d.pos.x, d.pos.z, d.pos.y, 0.5) + 0.5;
        d.pos.y = Math.max(floor, d.pos.y - 8 * dt);
        d.group.rotation.z = Math.sin(this.clock * 10) * 0.4;
        d.group.position.copy(d.pos);
        continue;
      }
      d.group.rotation.z = 0;
      const want = target.clone();
      // climb over buildings in the way
      for (const s of this.world.solids) if (World.inFoot(s, d.pos.x, d.pos.z, 1) && s.maxY + 1.5 > want.y) want.y = s.maxY + 1.5;
      const desired = want.sub(d.pos);
      const dist = desired.length();
      desired.normalize().multiplyScalar(CONFIG.droneSpeed * (dist > 25 ? 1.3 : 1));
      d.vel.lerp(desired, clamp(dt * 2, 0, 1));
      for (const o of this.drones) if (o !== d) { const away = d.pos.clone().sub(o.pos); const l = away.length(); if (l < 3 && l > 0.01) d.vel.addScaledVector(away, (3 - l) * 2 * dt / l); }
      d.pos.addScaledVector(d.vel, dt);
      d.group.position.copy(d.pos);
      d.group.rotation.y = Math.atan2(d.vel.x, d.vel.z);
      // contact with player
      const pc = new THREE.Vector3(pl.pos.x, pl.pos.y + 1, pl.pos.z);
      const sep = d.pos.distanceTo(pc);
      if (sep < 1.7) {
        const above = pl.pos.y > d.pos.y - 0.5;
        if (!pl.onGround && !pl.grind && pl.vel.y < 0 && above) {
          d.stun = CONFIG.droneStunTime; pl.vel.y = CONFIG.jumpVelocity * 0.85; pl.trick = null;
          this.stats.stomps++; this.addAction('STOMP!', 300); this.audio.play('stomp');
        } else if (pl.hitCd <= 0 && d.hitCd <= 0) {
          this.health -= CONFIG.droneDamage; pl.hitCd = 1.5; d.hitCd = 1.5; this.stats.hits++;
          const push = pc.clone().sub(d.pos).setY(0).normalize();
          if (pl.grind) { pl.grind.r.cooldown = 0.5; pl.grind = null; this.audio.setGrind(false); }
          if (pl.bigTag) { this.revealSpot(pl.bigTag.spot, 0); pl.bigTag = null; this.renderSequence(); }
          pl.wall = null; pl.onGround = false; pl.vel.set(push.x * 10, 7, push.z * 10); pl.speed = 0;
          this.loseCombo('CLAMPED!'); this.audio.play('hit');
        }
      }
    }
  }

  updateCombo(dt) {
    const c = this.combo, pl = this.player;
    if (!c.active) return;
    const busy = pl.grind || pl.wall || !pl.onGround || pl.tagging || pl.bigTag;
    if (!busy) c.timer -= dt;
    if (c.timer <= 0) this.bankCombo();
  }

  // ---------------- Animation & camera ----------------
  animate(dt) {
    const pl = this.player, rig = this.rig;
    this.playerObj.position.copy(pl.pos);
    this.playerObj.rotation.set(0, pl.heading, 0);
    const m = rig.model;
    m.rotation.set(0, 0, 0); m.position.set(0, 0, 0);
    const speed = pl.grind ? pl.grind.speed : Math.hypot(pl.vel.x, pl.vel.z);
    pl.animPhase += dt * (2 + speed * 0.35);
    const stride = pl.onGround && !pl.bigTag ? clamp(speed / CONFIG.maxSpeed, 0, 1) : 0;
    const sw = Math.sin(pl.animPhase) * 0.7 * stride;
    rig.legs[0].rotation.set(sw, 0, 0.12 * stride); rig.legs[1].rotation.set(-sw, 0, -0.12 * stride);
    rig.arms[0].rotation.set(-sw * 0.8, 0, -0.2); rig.arms[1].rotation.set(sw * 0.8, 0, 0.2);
    m.rotation.x = 0.25 * stride; // lean forward when skating
    if (pl.grind) {
      // side-on grind stance
      m.rotation.y = Math.PI / 2 * (pl.grindTrick > 0 ? -1 : 1);
      m.position.y = -0.15;
      rig.legs[0].rotation.set(0.4, 0, 0.35); rig.legs[1].rotation.set(-0.3, 0, -0.35);
      rig.arms[0].rotation.set(0, 0, -1.3); rig.arms[1].rotation.set(0, 0, 1.3);
      if (pl.grindTrick > 0) m.rotation.z = Math.sin(pl.grindTrick * 12) * 0.3;
    } else if (pl.wall) {
      m.rotation.z = (pl.wall.normal.x * Math.cos(pl.heading) - pl.wall.normal.z * Math.sin(pl.heading)) * -0.6;
      rig.arms[0].rotation.set(-1.2, 0, -0.5); rig.arms[1].rotation.set(-1.2, 0, 0.5);
    } else if (!pl.onGround) {
      rig.legs[0].rotation.set(0.7, 0, 0.1); rig.legs[1].rotation.set(0.3, 0, -0.1);
      rig.arms[0].rotation.set(-0.4, 0, -1.0); rig.arms[1].rotation.set(-0.4, 0, 1.0);
      if (pl.trick) {
        const k = pl.trick.t / pl.trick.dur * Math.PI * 2;
        if (pl.trick.kind === 'spin') m.rotation.y = k;
        if (pl.trick.kind === 'flip') { m.position.y = 1; m.rotation.x = -k; m.position.y = 1 - Math.cos(k); }
        if (pl.trick.kind === 'cork') { m.rotation.y = k; m.rotation.z = Math.sin(k) * 0.8; }
      }
    }
    if (pl.tagging || pl.bigTag) { rig.arms[1].rotation.set(-1.5 + Math.sin(this.clock * 20) * 0.1, 0, 0.1); }
    this.playerObj.visible = !(pl.hitCd > 0 && Math.floor(this.clock * 12) % 2);
    // spot markers bob
    for (const s of this.spots) if (!s.tagged) {
      s.arrow.position.y = s.baseArrowY + Math.sin(this.clock * 4) * 0.3;
      s.arrow.rotation.y += dt * 2;
      s.marker.material.opacity = 0.65 + Math.sin(this.clock * 5) * 0.3;
    }
    // shadow blob
    const g = this.world.groundHeight(pl.pos.x, pl.pos.z, pl.pos.y + 0.1, 0.05);
    this.blob.position.set(pl.pos.x, g + 0.03, pl.pos.z);
    this.blob.visible = !pl.onGround;
  }

  idleAnimate(dt) {
    // slow orbit on the title / end screens
    this.camYaw += dt * 0.15;
    this.animate(dt);
  }

  updateCamera(dt) {
    const pl = this.player;
    const hs = pl.grind ? pl.grind.speed : Math.hypot(pl.vel.x, pl.vel.z);
    if (this.state === 'playing') {
      let targetYaw = this.camYaw;
      if (pl.bigTag) targetYaw = Math.atan2(-pl.bigTag.spot.normal.x, -pl.bigTag.spot.normal.z);
      else if (hs > 2.5) targetYaw = pl.heading;
      if (this.input && this.camResetReq) { this.camYaw = pl.heading; this.camResetReq = false; }
      this.camYaw = wrapAngle(this.camYaw + wrapAngle(targetYaw - this.camYaw) * clamp(dt * CONFIG.cameraLag * (pl.wall ? 0.5 : 1), 0, 1));
    }
    const dist = CONFIG.cameraDistance + clamp(hs / CONFIG.maxSpeed, 0, 1.5) * 1.5;
    const target = new THREE.Vector3(pl.pos.x, pl.pos.y + 1.6, pl.pos.z);
    const back = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    let want = target.clone().addScaledVector(back, dist); want.y += CONFIG.cameraHeight;
    // keep the camera out of walls
    if (this.cameraBlockers && !this.headless) {
      const dir = want.clone().sub(target); const len = dir.length(); dir.normalize();
      this.ray = this.ray || new THREE.Raycaster();
      this.ray.set(target, dir); this.ray.far = len;
      const hits = this.ray.intersectObjects(this.cameraBlockers, false);
      if (hits.length) want = target.clone().addScaledVector(dir, Math.max(1.2, hits[0].distance - 0.4));
    }
    this.camPos.lerp(want, clamp(dt * 8, 0, 1));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(target);
    const fov = CONFIG.fov + (this.boosting ? CONFIG.boostFovKick : 0) + clamp(hs / CONFIG.maxSpeed, 0, 1.5) * 4;
    this.camera.fov = lerp(this.camera.fov, fov, clamp(dt * 4, 0, 1));
    this.camera.updateProjectionMatrix();
    this.sky.position.copy(this.camera.position);
    this.sun.position.set(pl.pos.x + 40, 80, pl.pos.z + 30);
    this.sun.target.position.copy(pl.pos);
  }

  // ---------------- HUD ----------------
  updateHUD() {
    if (this.headless || !this.ui || this.state !== 'playing') return;
    const u = this.ui;
    u.score.textContent = this.score.toLocaleString();
    const c = this.combo;
    u.combo.textContent = c.active && c.count > 0 ? `${Math.round(c.points).toLocaleString()} × ${c.mult}` : '';
    u.health.style.width = (this.health / CONFIG.maxHealth * 100) + '%';
    u.boost.style.width = this.boost + '%';
    u.cans.textContent = `🥫 ${this.cansHeld}`;
    const t = Math.ceil(this.timeLeft), mm = Math.floor(t / 60), ss = String(t % 60).padStart(2, '0');
    u.timer.textContent = `${mm}:${ss}`;
    u.timer.classList.toggle('low', this.timeLeft < 30);
    u.tags.textContent = `TAGS ${this.tagsDone}/${this.spots.length}`;
    if (this.popupTimer > 0) { this.popupTimer -= 1 / 60; if (this.popupTimer <= 0) u.popup.classList.remove('show'); }
    this.drawMinimap();
  }

  drawMinimap() {
    const g = this.ui.mapCtx, S = 150, k = S / 140, px = v => (v + 70) * k;
    g.clearRect(0, 0, S, S);
    g.fillStyle = 'rgba(80,60,130,0.9)';
    for (const b of this.data.boxes) {
      if (b.perimeter) continue;
      g.fillRect(px(b.minX), px(b.minZ), (b.maxX - b.minX) * k, (b.maxZ - b.minZ) * k);
    }
    g.fillStyle = 'rgba(255,111,181,0.6)';
    for (const r of this.data.ramps) g.fillRect(px(r.minX), px(r.minZ), (r.maxX - r.minX) * k, (r.maxZ - r.minZ) * k);
    g.strokeStyle = '#fff200'; g.lineWidth = 1.5;
    for (const r of this.world.rails) { if (r.ledge) continue; g.beginPath(); g.moveTo(px(r.a.x), px(r.a.z)); g.lineTo(px(r.b.x), px(r.b.z)); g.stroke(); }
    const blink = Math.floor(this.clock * 3) % 2;
    for (const s of this.spots) {
      g.fillStyle = s.tagged ? '#ff6fe0' : (blink ? '#fff200' : '#ffffff');
      g.strokeStyle = '#000'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(px(s.pos.x), px(s.pos.z), s.big ? 5 : 3.5, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    g.fillStyle = '#ff2e2e';
    for (const d of this.drones) { g.beginPath(); g.arc(px(d.pos.x), px(d.pos.z), 3.5, 0, Math.PI * 2); g.fill(); }
    const pl = this.player;
    g.save(); g.translate(px(pl.pos.x), px(pl.pos.z)); g.rotate(-pl.heading + Math.PI);
    g.fillStyle = '#4dfff3'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, -7); g.lineTo(5, 5); g.lineTo(-5, 5); g.closePath(); g.fill(); g.stroke();
    g.restore();
  }

  render(dt) {
    this.updateCamera(dt);
    this.updateHUD();
    if (this.renderer) this.renderer.render(this.scene, this.camera);
  }

  // One full frame: input → simulation → camera/HUD → draw.
  frame(dt) {
    const inp = this.input.read();
    if (inp.camReset) this.camResetReq = true;
    this.update(dt, inp);
    this.render(dt);
  }
}

// ---------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------
export async function boot(opts = {}) {
  const game = new Game(opts);
  window.__sprayRush = game;
  if (opts.headless) return game;
  let last = performance.now();
  const loop = now => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    game.frame(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return game;
}
