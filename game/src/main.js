// Lantern Kart — Harbor Glow Grand Prix.
// An original top-down kart racer: one lantern-lit harbour circuit, eight karts on the
// grid, three laps, item crates, coins, boost pads, drift boosts and seven AI rivals.
// Static files only, no network: open game/index.html in a desktop browser and race.
//
// Controls: W/Up accelerate, S/Down brake/reverse, A D or Left/Right steer,
// Shift drift, Space/E use item, P pause, R restart, M mute. Mouse: click menus,
// hold and move to steer toward the pointer, right-click uses an item.

import { KartAudio } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 720;
let viewScale = 1, viewOX = 0, viewOY = 0;

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  viewScale = Math.min(canvas.width / W, canvas.height / H);
  viewOX = (canvas.width - W * viewScale) / 2;
  viewOY = (canvas.height - H * viewScale) / 2;
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- seeded random
const params = new URLSearchParams(location.search);
const shot = params.get('shot');
let seed = (parseInt(params.get('seed') || '7', 10) || 7) >>> 0;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function rr(a, b) { return a + rnd() * (b - a); }
function pick(list) { return list[Math.floor(rnd() * list.length) % list.length]; }

// ---------------------------------------------------------------- the circuit
// A closed Catmull-Rom spline through harbour-town control points, sampled densely.
// Every kart's race progress is its arc length along this centreline.
const CONTROL = [
  [900, 1750], [700, 1150], [950, 620], [1600, 420], [2250, 560], [2620, 330],
  [3250, 480], [3560, 980], [3220, 1420], [3520, 1900], [2980, 2280], [2320, 2080],
  [1850, 2380], [1280, 2220],
];
const ROAD_HALF = 148;
const SAMPLES = [];
(function buildTrack() {
  const n = CONTROL.length;
  const per = 90;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i + n - 1) % n], p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n], p3 = CONTROL[(i + 2) % n];
    for (let j = 0; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      SAMPLES.push({ x, y, s: 0, tx: 0, ty: 1, nx: 1, ny: 0 });
    }
  }
  let total = 0;
  for (let i = 0; i < SAMPLES.length; i++) {
    const a = SAMPLES[i], b = SAMPLES[(i + 1) % SAMPLES.length];
    a.s = total;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  for (let i = 0; i < SAMPLES.length; i++) {
    const a = SAMPLES[(i + SAMPLES.length - 2) % SAMPLES.length];
    const b = SAMPLES[(i + 2) % SAMPLES.length];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    SAMPLES[i].tx = (b.x - a.x) / d;
    SAMPLES[i].ty = (b.y - a.y) / d;
    SAMPLES[i].nx = -SAMPLES[i].ty;
    SAMPLES[i].ny = SAMPLES[i].tx;
  }
  SAMPLES.total = total;
})();
const TRACK_LEN = SAMPLES.total;
const START_S = 0; // control point 0 area is the start/finish straight

function sampleAt(s) {
  let wrapped = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  let lo = 0, hi = SAMPLES.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (SAMPLES[mid].s <= wrapped) lo = mid; else hi = mid - 1;
  }
  const a = SAMPLES[lo], b = SAMPLES[(lo + 1) % SAMPLES.length];
  const segLen = ((b.s - a.s + TRACK_LEN) % TRACK_LEN) || 1;
  const f = Math.min(1, (wrapped - a.s) / segLen);
  return {
    x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f,
    tx: a.tx, ty: a.ty, nx: a.nx, ny: a.ny, idx: lo,
  };
}

// Nearest centreline sample near a hint index (karts move continuously, so a local
// window search is exact and cheap). Returns arc length, lateral offset and index.
function nearestOnTrack(x, y, hintIdx) {
  let best = null, bestD = Infinity;
  const n = SAMPLES.length;
  for (let k = -70; k <= 70; k++) {
    const idx = ((hintIdx + k) % n + n) % n;
    const p = SAMPLES[idx];
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) { bestD = d; best = { p, idx }; }
  }
  const dx = x - best.p.x, dy = y - best.p.y;
  return {
    s: best.p.s + dx * best.p.tx + dy * best.p.ty,
    lateral: dx * best.p.nx + dy * best.p.ny,
    idx: best.idx, point: best.p,
  };
}
function nearestGlobal(x, y) {
  let bestIdx = 0, bestD = Infinity;
  for (let i = 0; i < SAMPLES.length; i += 4) {
    const p = SAMPLES[i];
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) { bestD = d; bestIdx = i; }
  }
  return nearestOnTrack(x, y, bestIdx);
}

// ---------------------------------------------------------------- scenery
// Precomputed once (seeded): trees, houses, lanterns, flowers, boats, crowd.
const decor = { trees: [], houses: [], lanterns: [], flowers: [], rocks: [], tents: [], boats: [], grass: [] };
(function buildDecor() {
  const farFromRoad = (x, y, margin) => {
    const near = nearestGlobal(x, y);
    return Math.abs(near.lateral) > ROAD_HALF + margin;
  };
  let guard = 0;
  while (decor.trees.length < 240 && guard++ < 4000) {
    const x = rr(80, 4200), y = rr(60, 2650);
    if (farFromRoad(x, y, 46)) decor.trees.push({ x, y, r: rr(26, 54), hue: rr(-14, 18), pine: rnd() < 0.4 });
  }
  guard = 0;
  while (decor.houses.length < 26 && guard++ < 3000) {
    const x = rr(160, 4050), y = rr(140, 2520);
    if (farFromRoad(x, y, 130)) decor.houses.push({ x, y, w: rr(90, 150), h: rr(70, 110), rot: rr(-0.4, 0.4), roof: pick(['#b5523c', '#8c5a8e', '#3e7d8c', '#c98a3d', '#5d7a4a']), wall: pick(['#f2e3c6', '#e8d5b5', '#dfe6ea', '#f6ead2']) });
  }
  guard = 0;
  while (decor.tents.length < 18 && guard++ < 2000) {
    const x = rr(160, 4050), y = rr(140, 2520);
    if (farFromRoad(x, y, 80)) decor.tents.push({ x, y, rot: rr(0, 6.28), c: pick(['#e4572e', '#2a9d8f', '#e9c46a', '#7b5ea7', '#ef6f9c']) });
  }
  guard = 0;
  while (decor.rocks.length < 70 && guard++ < 2000) {
    const x = rr(60, 4220), y = rr(50, 2670);
    if (farFromRoad(x, y, 30)) decor.rocks.push({ x, y, r: rr(10, 30), rot: rr(0, 6.28) });
  }
  for (let i = 0; i < 900; i++) {
    const x = rr(40, 4240), y = rr(30, 2690);
    if (farFromRoad(x, y, 8)) decor.flowers.push({ x, y, c: pick(['#ffd166', '#ef6f9c', '#ffffff', '#c39bd3', '#f4a261']), r: rr(2.4, 4.6) });
  }
  for (let i = 0; i < 260; i++) decor.grass.push({ x: rr(0, 4280), y: rr(0, 2720), r: rr(60, 190), a: rr(0.04, 0.11) });
  // Lantern posts line both edges of the circuit.
  for (let s = 60; s < TRACK_LEN; s += 210) {
    for (const side of [-1, 1]) {
      const p = sampleAt(s + (side > 0 ? 105 : 0));
      decor.lanterns.push({
        x: p.x + p.nx * side * (ROAD_HALF + 34), y: p.y + p.ny * side * (ROAD_HALF + 34),
        c: pick(['#ffb703', '#ff8fa3', '#8ecae6', '#ffd166']), phase: rr(0, 6.28),
      });
    }
  }
  // Boats bob in the harbour water along the south edge.
  for (let i = 0; i < 9; i++) decor.boats.push({ x: 350 + i * 460 + rr(-90, 90), y: rr(2820, 3020), rot: rr(-0.5, 0.5), c: pick(['#e4572e', '#2a9d8f', '#e9c46a', '#4361ee']), phase: rr(0, 6.28) });
})();

// Item crates, coins and boost pads sit at fixed arc-length stations.
const ITEM_STATIONS = [0.10, 0.30, 0.52, 0.74, 0.90].map(f => f * TRACK_LEN);
const BOOST_STATIONS = [0.20, 0.63, 0.97].map(f => f * TRACK_LEN);

// ---------------------------------------------------------------- racers
const RIVAL_DEFS = [
  { name: 'Miso', color: '#e4572e', skill: 0.985 },
  { name: 'Pico', color: '#2a9d8f', skill: 0.965 },
  { name: 'Wren', color: '#7b5ea7', skill: 0.975 },
  { name: 'Juno', color: '#ef6f9c', skill: 0.955 },
  { name: 'Basil', color: '#5d9c59', skill: 0.945 },
  { name: 'Tova', color: '#4361ee', skill: 0.935 },
  { name: 'Kiko', color: '#f4a261', skill: 0.925 },
];
const PLAYER_COLORS = ['#ffd166', '#e63946', '#2a9d8f', '#4361ee', '#ef6f9c', '#90e0a8'];
const ITEMS = [
  { id: 'turbo', label: 'Turbo Lantern', icon: '»', color: '#ffb703' },
  { id: 'shield', label: 'Bubble Shield', icon: '◎', color: '#8ecae6' },
  { id: 'peel', label: 'Peel Trap', icon: '◐', color: '#ffe45e' },
  { id: 'spark', label: 'Spark Seeker', icon: '✦', color: '#ff8fa3' },
];
const LAPS = 3;

const audio = new KartAudio();
const game = {
  state: 'title', // title | countdown | race | paused | finish
  time: 0, raceTime: 0, countdown: 0, countdownShown: 4,
  playerColor: PLAYER_COLORS[0], difficulty: 1, // 0 gentle, 1 festival, 2 grand prix
  racers: [], crates: [], coins: [], pads: [], traps: [], sparks: [], particles: [],
  banner: '', bannerUntil: 0, message: '', shake: 0, camX: 0, camY: 0, camZoom: 1,
  finishOrder: [], playerPlace: 0, bestLap: null, lapStart: 0, frozen: false,
};

function makeRacer(def, isPlayer, gridSlot) {
  return {
    name: def.name, color: def.color, isPlayer, skill: def.skill || 1,
    x: 0, y: 0, angle: 0, vx: 0, vy: 0, speed: 0, steerVis: 0,
    progress: 0, lap: 1, idx: 0, lateral: 0, gridSlot,
    item: null, roulette: 0, boost: 0, shield: 0, spin: 0, offroad: false,
    coins: 0, finished: false, finishTime: 0, place: gridSlot + 1,
    aiOffset: rr(-70, 70), aiPhase: rr(0, 6.28), aiItemTimer: rr(4, 10),
    drift: 0, driftCharge: 0, wrongWay: false, lastProgress: 0,
  };
}

function resetRace() {
  game.racers = [];
  const player = makeRacer({ name: 'You', color: game.playerColor, skill: 1 }, true, 7);
  game.racers.push(player);
  RIVAL_DEFS.forEach((def, i) => game.racers.push(makeRacer(def, false, i)));
  // Starting grid: two columns behind the line, player at the back for a proper chase.
  for (const r of game.racers) {
    const row = Math.floor(r.gridSlot / 2), col = r.gridSlot % 2;
    const s = START_S - 90 - row * 86 - (col === 1 ? 14 : 0); // staggered grid, no ties
    const p = sampleAt(s);
    const lat = col === 0 ? -62 : 62;
    r.x = p.x + p.nx * lat; r.y = p.y + p.ny * lat;
    r.angle = Math.atan2(p.ty, p.tx);
    r.progress = s; r.lastProgress = s; r.idx = p.idx; r.lateral = lat;
  }
  game.crates = [];
  for (const s of ITEM_STATIONS) for (const lat of [-78, 0, 78]) {
    const p = sampleAt(s);
    game.crates.push({ x: p.x + p.nx * lat, y: p.y + p.ny * lat, s, lat, taken: 0, phase: rr(0, 6.28) });
  }
  game.coins = [];
  for (const f of [0.05, 0.16, 0.38, 0.47, 0.58, 0.69, 0.81, 0.95]) {
    for (let i = 0; i < 5; i++) {
      const p = sampleAt(f * TRACK_LEN + i * 46);
      const lat = Math.sin(i * 1.1) * 56;
      game.coins.push({ x: p.x + p.nx * lat, y: p.y + p.ny * lat, taken: false, phase: rr(0, 6.28) });
    }
  }
  game.pads = BOOST_STATIONS.map(s => {
    const p = sampleAt(s);
    return { x: p.x, y: p.y, angle: Math.atan2(p.ty, p.tx), s };
  });
  game.traps = []; game.sparks = []; game.particles = [];
  game.raceTime = 0; game.finishOrder = []; game.bestLap = null; game.lapStart = 0;
  game.banner = ''; game.shake = 0;
  const p0 = game.racers[0];
  game.camX = p0.x; game.camY = p0.y; game.camZoom = 0.92;
  updatePlaces();
}
const player = () => game.racers[0];

function banner(text, seconds = 2.2) {
  game.banner = text;
  game.bannerUntil = game.time + seconds;
  statusEl.textContent = text;
}

// ---------------------------------------------------------------- input
const keys = {};
const pointer = { x: W / 2, y: H / 2, down: false };
window.addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  if (e.repeat) return;
  keys[e.key.toLowerCase()] = true;
  audio.unlock();
  handleKey(e.key.toLowerCase());
});
window.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
function toLogical(e) {
  return { x: (e.clientX - viewOX) / viewScale, y: (e.clientY - viewOY) / viewScale };
}
canvas.addEventListener('pointermove', e => { const p = toLogical(e); pointer.x = p.x; pointer.y = p.y; });
canvas.addEventListener('pointerdown', e => {
  const p = toLogical(e); pointer.x = p.x; pointer.y = p.y; pointer.down = true;
  audio.unlock();
  if (e.button === 2) { useItem(player()); return; }
  handleClick(p.x, p.y);
});
window.addEventListener('pointerup', () => { pointer.down = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());

const down = (...names) => names.some(n => keys[n]);

function handleKey(k) {
  if (k === 'm') { const m = audio.toggleMute(); banner(m ? 'Sound off' : 'Sound on', 1.2); }
  if (game.state === 'title' && (k === 'enter' || k === ' ')) startCountdown();
  else if (game.state === 'race' && (k === 'p' || k === 'escape')) game.state = 'paused';
  else if (game.state === 'paused' && (k === 'p' || k === 'escape' || k === 'enter')) game.state = 'race';
  else if ((game.state === 'finish' || game.state === 'paused') && k === 'r') { resetRace(); startCountdown(); }
  else if (game.state === 'race' && (k === ' ' || k === 'e')) useItem(player());
}

function startCountdown() {
  resetRace();
  game.state = 'countdown';
  game.countdown = 3.6;
  game.countdownShown = 4;
  banner('On your marks…', 1.4);
}

// ---------------------------------------------------------------- items
function giveItem(r) {
  if (r.item || r.roulette > 0) return;
  r.roulette = 0.85;
}
function rollItem(r) {
  // Racers further back draw stronger help, like any good kart game.
  const place = r.place;
  const weights = place <= 2 ? [3, 4, 3, 1] : place <= 5 ? [4, 3, 2, 3] : [5, 2, 1, 4];
  let sum = weights.reduce((a, b) => a + b, 0), roll = rnd() * sum;
  for (let i = 0; i < ITEMS.length; i++) { roll -= weights[i]; if (roll <= 0) return ITEMS[i]; }
  return ITEMS[0];
}
function useItem(r) {
  if (game.state !== 'race' || !r.item || r.spin > 0 || r.finished) return;
  const item = r.item;
  r.item = null;
  if (item.id === 'turbo') {
    r.boost = Math.max(r.boost, 1.7);
    if (r.isPlayer) audio.boost();
    burst(r.x, r.y, '#ffb703', 16, 190);
  } else if (item.id === 'shield') {
    r.shield = 9;
    if (r.isPlayer) audio.shieldUp();
  } else if (item.id === 'peel') {
    game.traps.push({
      x: r.x - Math.cos(r.angle) * 46, y: r.y - Math.sin(r.angle) * 46,
      owner: r, age: 0, life: 26,
    });
  } else if (item.id === 'spark') {
    const ahead = game.racers.filter(o => o !== r && !o.finished && o.progress > r.progress)
      .sort((a, b) => a.progress - b.progress)[0];
    game.sparks.push({ x: r.x, y: r.y, vx: Math.cos(r.angle) * 420, vy: Math.sin(r.angle) * 420, target: ahead || null, owner: r, life: 6 });
    if (r.isPlayer) audio.tone(1400, 0.3, { type: 'sawtooth', vol: 0.07, slide: 900 });
  }
}
function hitRacer(r, cause) {
  if (r.finished || r.spin > 0) return;
  if (r.shield > 0) {
    r.shield = 0;
    burst(r.x, r.y, '#8ecae6', 18, 220);
    if (r.isPlayer) { audio.shieldPop(); banner('Shield saved you!', 1.4); }
    return;
  }
  r.spin = 1.25;
  r.boost = 0;
  burst(r.x, r.y, '#ffffff', 14, 200);
  if (r.isPlayer) { audio.spin(); game.shake = 0.45; banner(cause === 'peel' ? 'You slipped on a peel!' : 'Spark hit!', 1.5); }
}

// ---------------------------------------------------------------- particles
function burst(x, y, color, count, speed) {
  for (let i = 0; i < count; i++) {
    const a = rr(0, Math.PI * 2), v = rr(speed * 0.25, speed);
    game.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rr(0.35, 0.9), age: 0, color, r: rr(2.5, 6), drag: 2.4, grav: 0 });
  }
}
function confetti(x, y, count) {
  const colors = ['#ffd166', '#ef6f9c', '#2a9d8f', '#4361ee', '#ff8fa3', '#ffffff'];
  for (let i = 0; i < count; i++) {
    game.particles.push({
      x: x + rr(-260, 260), y: y + rr(-160, 40), vx: rr(-60, 60), vy: rr(40, 170),
      life: rr(1.6, 3.2), age: 0, color: pick(colors), r: rr(3, 6.5), drag: 0.4, grav: 55, rect: true, rot: rr(0, 6.28),
    });
  }
}

// ---------------------------------------------------------------- race logic
function updatePlaces() {
  const sorted = [...game.racers].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
  sorted.forEach((r, i) => { r.place = i + 1; });
  return sorted;
}

function trackProgress(r) {
  const near = nearestOnTrack(r.x, r.y, r.idx);
  r.idx = near.idx;
  r.lateral = near.lateral;
  // Unwrap arc length so progress keeps growing across the start line each lap.
  let delta = near.s - ((r.progress % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  if (delta > TRACK_LEN / 2) delta -= TRACK_LEN;
  if (delta < -TRACK_LEN / 2) delta += TRACK_LEN;
  r.progress += delta;
  r.offroad = Math.abs(near.lateral) > ROAD_HALF - 6;
  const newLap = Math.floor(Math.max(0, r.progress) / TRACK_LEN) + 1;
  if (newLap > r.lap && !r.finished) {
    r.lap = newLap;
    if (r.lap > LAPS) finishRacer(r);
    else if (r.isPlayer) {
      const lapTime = game.raceTime - game.lapStart;
      game.lapStart = game.raceTime;
      if (!game.bestLap || lapTime < game.bestLap) game.bestLap = lapTime;
      banner(r.lap === LAPS ? 'FINAL LAP!' : `Lap ${r.lap} of ${LAPS}`, 2.4);
      audio.lap(r.lap === LAPS);
    }
  }
  r.wrongWay = r.isPlayer && delta < -2 && Math.abs(r.speed) > 60;
}

function finishRacer(r) {
  r.finished = true;
  r.finishTime = game.raceTime;
  game.finishOrder.push(r);
  if (r.isPlayer) {
    game.playerPlace = game.finishOrder.length;
    const lapTime = game.raceTime - game.lapStart;
    if (!game.bestLap || lapTime < game.bestLap) game.bestLap = lapTime;
    game.state = 'finish';
    audio.fanfare();
    confetti(r.x, r.y, 170);
    statusEl.textContent = `Finished in place ${game.playerPlace} of 8`;
  }
}

function stepPlayer(dt) {
  const r = player();
  if (r.finished) return;
  const throttle = down('w', 'arrowup') ? 1 : down('s', 'arrowdown') ? -1 : 0;
  let steer = (down('a', 'arrowleft') ? -1 : 0) + (down('d', 'arrowright') ? 1 : 0);
  if (pointer.down && game.state === 'race') {
    // Mouse steering: lean toward where the pointer sits relative to screen centre.
    steer = Math.max(-1, Math.min(1, (pointer.x - W / 2) / 260));
  }
  driveKart(r, dt, throttle, steer, down('shift'));
}

function driveKart(r, dt, throttle, steer, wantDrift) {
  const fx = Math.cos(r.angle), fy = Math.sin(r.angle);
  const forwardSpeed = r.vx * fx + r.vy * fy;
  r.speed = forwardSpeed;
  if (r.spin > 0) {
    r.spin -= dt;
    r.angle += dt * 11;
    r.vx *= Math.pow(0.12, dt); r.vy *= Math.pow(0.12, dt);
  } else {
    const boosting = r.boost > 0;
    if (r.boost > 0) r.boost -= dt;
    const maxSpeed = (boosting ? 640 : 452) * (r.offroad && !boosting ? 0.52 : 1);
    const accel = boosting ? 560 : 380;
    if (throttle > 0 && forwardSpeed < maxSpeed) { r.vx += fx * accel * dt; r.vy += fy * accel * dt; }
    if (throttle < 0) {
      if (forwardSpeed > 30) { r.vx -= fx * 620 * dt; r.vy -= fy * 620 * dt; }
      else if (forwardSpeed > -150) { r.vx -= fx * 240 * dt; r.vy -= fy * 240 * dt; }
    }
    // Steering bites harder at speed; drifting trades grip for a sharper turn + charge.
    const speedFactor = Math.min(1, Math.abs(forwardSpeed) / 240);
    const drifting = wantDrift && Math.abs(steer) > 0.1 && forwardSpeed > 230;
    r.drift = drifting ? steer : 0;
    if (drifting) {
      r.driftCharge = Math.min(1.6, r.driftCharge + dt);
      if (rnd() < 0.75) game.particles.push({
        x: r.x - fx * 24 + rr(-12, 12), y: r.y - fy * 24 + rr(-12, 12),
        vx: -r.vx * 0.12 + rr(-25, 25), vy: -r.vy * 0.12 + rr(-25, 25),
        life: rr(0.4, 0.85), age: 0, color: r.driftCharge > 0.9 ? '#ffb703' : '#e8e8e8', r: rr(5, 11), drag: 1.6, grav: 0,
      });
    } else {
      if (r.driftCharge > 0.85) { r.boost = Math.max(r.boost, 0.85); if (r.isPlayer) audio.boost(); }
      r.driftCharge = 0;
    }
    const turnRate = (drifting ? 3.15 : 2.25) * speedFactor * (forwardSpeed < 0 ? -1 : 1);
    r.angle += steer * turnRate * dt;
    r.steerVis += ((steer * 0.55) - r.steerVis) * Math.min(1, dt * 12);
    // Grip: kill lateral velocity, less while drifting so the kart slides.
    const latX = -fy, latY = fx;
    const latSpeed = r.vx * latX + r.vy * latY;
    const grip = drifting ? 2.1 : 7.5;
    r.vx -= latX * latSpeed * Math.min(1, grip * dt);
    r.vy -= latY * latSpeed * Math.min(1, grip * dt);
    const drag = throttle === 0 ? 0.55 : 0.16;
    r.vx *= Math.pow(1 - drag, dt * 2.2);
    r.vy *= Math.pow(1 - drag, dt * 2.2);
    if (boosting && rnd() < 0.9) game.particles.push({
      x: r.x - fx * 34, y: r.y - fy * 34, vx: -fx * 260 + rr(-40, 40), vy: -fy * 260 + rr(-40, 40),
      life: rr(0.18, 0.4), age: 0, color: pick(['#ffb703', '#fb8500', '#ffe45e']), r: rr(5, 10), drag: 1, grav: 0,
    });
  }
  r.x += r.vx * dt;
  r.y += r.vy * dt;
  trackProgress(r);
  // Soft barrier at the runoff edge: bounce back onto the grass, lose some speed.
  const limit = ROAD_HALF + 118;
  if (Math.abs(r.lateral) > limit) {
    const near = nearestOnTrack(r.x, r.y, r.idx);
    const push = Math.abs(r.lateral) - limit;
    const sign = Math.sign(r.lateral);
    r.x -= near.point.nx * sign * push;
    r.y -= near.point.ny * sign * push;
    const vn = r.vx * near.point.nx * sign + r.vy * near.point.ny * sign;
    if (vn > 0) { r.vx -= near.point.nx * sign * vn * 1.5; r.vy -= near.point.ny * sign * vn * 1.5; }
    r.vx *= 0.72; r.vy *= 0.72;
    if (r.isPlayer && Math.abs(r.speed) > 180) { audio.bump(); game.shake = Math.max(game.shake, 0.3); }
    trackProgress(r);
  }
}

function stepAI(r, dt) {
  if (r.finished) { // victory cruise after the line
    r.progress += 260 * dt;
    placeOnTrack(r);
    return;
  }
  const diffScale = [0.90, 0.965, 1.015][game.difficulty];
  // Gentle rubber-banding keeps the pack honest without feeling scripted.
  const gap = player().progress - r.progress;
  const rubber = Math.max(-0.045, Math.min(0.055, gap / 26000));
  let target = 452 * r.skill * diffScale * (1 + rubber);
  // Slow for curvature ahead.
  const here = sampleAt(r.progress), ahead = sampleAt(r.progress + 330);
  const bend = Math.abs(Math.atan2(ahead.ty, ahead.tx) - Math.atan2(here.ty, here.tx));
  const bendNorm = Math.min(bend, Math.PI * 2 - bend);
  target *= Math.max(0.58, 1 - bendNorm * 0.55);
  if (r.boost > 0) { r.boost -= dt; target = 630; }
  if (r.spin > 0) { r.spin -= dt; target = 40; r.angle += dt * 11; }
  const accel = target > r.speed ? 300 : 520;
  r.speed += Math.max(-accel * dt, Math.min(accel * dt, target - r.speed));
  r.progress += r.speed * dt;
  // Racing line: drift toward the inside of the coming bend, plus personal wander.
  r.aiPhase += dt * 0.35;
  const inside = Math.max(-82, Math.min(82, -bendNorm * 130 * Math.sign(Math.sin(Math.atan2(ahead.ty, ahead.tx) - Math.atan2(here.ty, here.tx)) || 1)));
  const wanted = inside + Math.sin(r.aiPhase) * 34 + r.aiOffset * 0.35;
  r.lateral += (wanted - r.lateral) * Math.min(1, dt * 1.5);
  placeOnTrack(r);
  if (r.spin <= 0) {
    const p = sampleAt(r.progress + 60);
    const wantAngle = Math.atan2(p.y + p.ny * r.lateral - r.y, p.x + p.nx * r.lateral - r.x);
    let diff = wantAngle - r.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    r.angle += diff * Math.min(1, dt * 7);
    r.steerVis = Math.max(-0.5, Math.min(0.5, diff * 1.6));
  }
  r.vx = Math.cos(r.angle) * r.speed;
  r.vy = Math.sin(r.angle) * r.speed;
  const newLap = Math.floor(Math.max(0, r.progress) / TRACK_LEN) + 1;
  if (newLap > r.lap) { r.lap = newLap; if (r.lap > LAPS) finishRacer(r); }
  // AI item use: hold a beat, then fire it when it makes sense.
  if (r.item) {
    r.aiItemTimer -= dt;
    if (r.aiItemTimer <= 0) { useItem(r); r.aiItemTimer = rr(3.5, 8); }
  }
  if (r.boost > 0 && rnd() < 0.8) game.particles.push({
    x: r.x - Math.cos(r.angle) * 34, y: r.y - Math.sin(r.angle) * 34,
    vx: -Math.cos(r.angle) * 240, vy: -Math.sin(r.angle) * 240,
    life: 0.3, age: 0, color: '#fb8500', r: rr(5, 9), drag: 1, grav: 0,
  });
}
function placeOnTrack(r) {
  const p = sampleAt(r.progress);
  r.x = p.x + p.nx * r.lateral;
  r.y = p.y + p.ny * r.lateral;
  r.idx = p.idx;
  r.offroad = false;
}

function stepPickups(dt) {
  for (const crate of game.crates) {
    if (crate.taken > 0) { crate.taken -= dt; continue; }
    for (const r of game.racers) {
      if (r.finished || r.item || r.roulette > 0) continue;
      if (Math.hypot(r.x - crate.x, r.y - crate.y) < 52) {
        crate.taken = 6;
        giveItem(r);
        burst(crate.x, crate.y, '#ffd166', 12, 170);
        if (r.isPlayer) audio.pickup();
        break;
      }
    }
  }
  for (const coin of game.coins) {
    if (coin.taken) continue;
    for (const r of game.racers) {
      if (Math.hypot(r.x - coin.x, r.y - coin.y) < 44) {
        coin.taken = true;
        r.coins++;
        if (r.isPlayer) { audio.coin(); burst(coin.x, coin.y, '#ffe45e', 7, 130); }
        break;
      }
    }
  }
  for (const pad of game.pads) {
    const r = player();
    if (!r.finished && Math.hypot(r.x - pad.x, r.y - pad.y) < 78) {
      if (r.boost < 0.4) audio.boost();
      r.boost = Math.max(r.boost, 1.15);
    }
    for (const ai of game.racers) {
      if (!ai.isPlayer && !ai.finished && Math.hypot(ai.x - pad.x, ai.y - pad.y) < 78) ai.boost = Math.max(ai.boost, 1.0);
    }
  }
  for (const trap of game.traps) {
    trap.age += dt;
    if (trap.age < 0.8) continue;
    for (const r of game.racers) {
      if (r === trap.owner && trap.age < 3) continue;
      if (!r.finished && Math.hypot(r.x - trap.x, r.y - trap.y) < 40) {
        trap.life = 0;
        hitRacer(r, 'peel');
        break;
      }
    }
  }
  game.traps = game.traps.filter(t => (t.life -= dt) > 0);
  for (const spark of game.sparks) {
    spark.life -= dt;
    if (spark.target && !spark.target.finished) {
      const dx = spark.target.x - spark.x, dy = spark.target.y - spark.y;
      const d = Math.hypot(dx, dy) || 1;
      spark.vx += (dx / d) * 1500 * dt;
      spark.vy += (dy / d) * 1500 * dt;
      const sp = Math.hypot(spark.vx, spark.vy), cap = 620;
      if (sp > cap) { spark.vx *= cap / sp; spark.vy *= cap / sp; }
      if (d < 46) { spark.life = 0; hitRacer(spark.target, 'spark'); }
    }
    spark.x += spark.vx * dt;
    spark.y += spark.vy * dt;
    if (rnd() < 0.85) game.particles.push({
      x: spark.x, y: spark.y, vx: rr(-30, 30), vy: rr(-30, 30),
      life: 0.32, age: 0, color: '#ff8fa3', r: rr(3, 6), drag: 1, grav: 0,
    });
  }
  game.sparks = game.sparks.filter(s => s.life > 0);
  for (const r of game.racers) {
    if (r.roulette > 0) {
      r.roulette -= dt;
      if (r.roulette <= 0) {
        r.item = rollItem(r);
        if (r.isPlayer) banner(r.item.label + ' — Space to use', 1.6);
      }
    }
    if (r.shield > 0) r.shield -= dt;
  }
  // Kart-to-kart bumps: soft separation, heavier kart keeps its line.
  for (let i = 0; i < game.racers.length; i++) {
    for (let j = i + 1; j < game.racers.length; j++) {
      const a = game.racers[i], b = game.racers[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0 && d < 62) {
        const push = (62 - d) / 2, ux = dx / d, uy = dy / d;
        a.x -= ux * push; a.y -= uy * push;
        b.x += ux * push; b.y += uy * push;
        if ((a.isPlayer || b.isPlayer) && Math.abs(player().speed) > 200) {
          audio.bump(); game.shake = Math.max(game.shake, 0.22);
        }
      }
    }
  }
}

function update(dt) {
  game.time += dt;
  for (const p of game.particles) {
    p.age += dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vy += (p.grav || 0) * dt;
    const dragF = Math.pow(1 - Math.min(0.9, p.drag * 0.22), dt * 4);
    p.vx *= dragF; p.vy *= dragF;
    if (p.rect) p.rot += dt * 5;
  }
  game.particles = game.particles.filter(p => p.age < p.life);
  if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 1.6);

  if (game.state === 'countdown') {
    game.countdown -= dt;
    const shown = Math.ceil(game.countdown - 0.6);
    if (shown !== game.countdownShown && shown >= 0 && shown <= 3) {
      game.countdownShown = shown;
      audio.beep(shown === 0);
      if (shown === 0) {
        game.state = 'race';
        game.raceTime = 0;
        game.lapStart = 0;
        banner('GO!', 1.1);
      }
    }
    // Revving on the grid: holding throttle shakes the kart, ready for a fast start.
    const r = player();
    if (down('w', 'arrowup')) r.boost = Math.min(0.55, r.boost + dt * 0.4);
  } else if (game.state === 'race') {
    game.raceTime += dt;
    stepPlayer(dt);
    for (const r of game.racers) if (!r.isPlayer) stepAI(r, dt);
    stepPickups(dt);
    updatePlaces();
  } else if (game.state === 'finish') {
    for (const r of game.racers) if (!r.isPlayer) stepAI(r, dt);
    const r = player();
    r.vx *= Math.pow(0.4, dt); r.vy *= Math.pow(0.4, dt);
    r.x += r.vx * dt; r.y += r.vy * dt;
    if (rnd() < 0.25) confetti(r.x, r.y - 120, 3);
    updatePlaces();
  }
  // Camera follows the player with a little look-ahead; title screen pans the harbour.
  if (game.state === 'title') {
    const t = game.time * 0.045;
    const p = sampleAt((t % 1) * TRACK_LEN);
    game.camX += (p.x - game.camX) * Math.min(1, dt * 1.4);
    game.camY += (p.y - game.camY) * Math.min(1, dt * 1.4);
    game.camZoom += (0.52 - game.camZoom) * Math.min(1, dt * 1.4);
  } else {
    const r = player();
    const lookX = r.x + Math.cos(r.angle) * 120, lookY = r.y + Math.sin(r.angle) * 120;
    game.camX += (lookX - game.camX) * Math.min(1, dt * 4.2);
    game.camY += (lookY - game.camY) * Math.min(1, dt * 4.2);
    const targetZoom = game.state === 'countdown' ? 0.98 : 0.86;
    game.camZoom += (targetZoom - game.camZoom) * Math.min(1, dt * 2);
  }
  const r = player();
  audio.setEngine(Math.min(1, Math.abs(r ? r.speed : 0) / 560), game.state === 'race' || game.state === 'countdown');
  audio.updateMusic(dt, game.state !== 'paused');
}

// ---------------------------------------------------------------- drawing
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, color, align = 'center', weight = 800) {
  ctx.font = `${weight} ${size}px "Trebuchet MS", "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function outlinedText(str, x, y, size, color, align = 'center') {
  ctx.font = `900 ${size}px "Trebuchet MS", "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(4, size / 7);
  ctx.strokeStyle = 'rgba(16,20,44,0.85)';
  ctx.strokeText(str, x, y);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function drawWorld() {
  const shakeX = game.shake ? rr(-9, 9) * game.shake : 0;
  const shakeY = game.shake ? rr(-9, 9) * game.shake : 0;
  ctx.save();
  ctx.translate(W / 2 + shakeX, H / 2 + shakeY);
  ctx.scale(game.camZoom, game.camZoom);
  ctx.translate(-game.camX, -game.camY);
  const view = {
    x0: game.camX - W / game.camZoom / 2 - 220, x1: game.camX + W / game.camZoom / 2 + 220,
    y0: game.camY - H / game.camZoom / 2 - 220, y1: game.camY + H / game.camZoom / 2 + 220,
  };
  const visible = (x, y, m = 90) => x > view.x0 - m && x < view.x1 + m && y > view.y0 - m && y < view.y1 + m;

  // Dusk meadow + harbour water to the south.
  const grad = ctx.createLinearGradient(0, -200, 0, 3200);
  grad.addColorStop(0, '#3f7d4e');
  grad.addColorStop(0.72, '#356b46');
  grad.addColorStop(1, '#2c5f43');
  ctx.fillStyle = grad;
  ctx.fillRect(view.x0, view.y0, view.x1 - view.x0, view.y1 - view.y0);
  for (const g of decor.grass) {
    if (!visible(g.x, g.y, g.r)) continue;
    ctx.fillStyle = `rgba(255,240,180,${g.a})`;
    ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.fill();
  }
  const waterY = 2720;
  if (view.y1 > waterY) {
    const wg = ctx.createLinearGradient(0, waterY, 0, waterY + 560);
    wg.addColorStop(0, '#2b6f8e');
    wg.addColorStop(1, '#173f63');
    ctx.fillStyle = wg;
    ctx.fillRect(view.x0, waterY, view.x1 - view.x0, 900);
    ctx.fillStyle = '#e8d9ae';
    ctx.fillRect(view.x0, waterY - 16, view.x1 - view.x0, 20);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 26; i++) {
      const wx = ((i * 173 + Math.sin(game.time * 0.7 + i) * 26) % 4400);
      const wy = waterY + 60 + (i % 6) * 78;
      if (!visible(wx, wy)) continue;
      ctx.beginPath(); ctx.arc(wx, wy, 30, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    }
    for (const boat of decor.boats) {
      if (!visible(boat.x, boat.y, 140)) continue;
      ctx.save();
      ctx.translate(boat.x, boat.y + Math.sin(game.time * 1.3 + boat.phase) * 6);
      ctx.rotate(boat.rot + Math.sin(game.time + boat.phase) * 0.05);
      ctx.fillStyle = boat.c;
      ctx.beginPath();
      ctx.moveTo(-58, 0); ctx.lineTo(58, 0); ctx.lineTo(38, 26); ctx.lineTo(-38, 26); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff8e7';
      ctx.beginPath(); ctx.moveTo(0, -64); ctx.lineTo(0, -4); ctx.lineTo(40, -4); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffd166';
      ctx.beginPath(); ctx.arc(0, -70, 7, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  for (const f of decor.flowers) {
    if (!visible(f.x, f.y, 10)) continue;
    ctx.fillStyle = f.c;
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
  }
  for (const rock of decor.rocks) {
    if (!visible(rock.x, rock.y, 50)) continue;
    ctx.save(); ctx.translate(rock.x, rock.y); ctx.rotate(rock.rot);
    ctx.fillStyle = '#8d99ae';
    ctx.beginPath();
    ctx.moveTo(-rock.r, rock.r * 0.6); ctx.lineTo(-rock.r * 0.4, -rock.r * 0.7);
    ctx.lineTo(rock.r * 0.7, -rock.r * 0.5); ctx.lineTo(rock.r, rock.r * 0.6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath(); ctx.moveTo(-rock.r * 0.4, -rock.r * 0.7); ctx.lineTo(rock.r * 0.7, -rock.r * 0.5); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  drawRoad(view);
  drawTrackFurniture(view, visible);

  for (const house of decor.houses) if (visible(house.x, house.y, 170)) drawHouse(house);
  for (const tent of decor.tents) if (visible(tent.x, tent.y, 90)) drawTent(tent);
  for (const tree of decor.trees) if (visible(tree.x, tree.y, 90)) drawTree(tree);
  for (const lantern of decor.lanterns) if (visible(lantern.x, lantern.y, 110)) drawLantern(lantern);

  for (const pad of game.pads) if (visible(pad.x, pad.y, 130)) drawBoostPad(pad);
  for (const coin of game.coins) if (!coin.taken && visible(coin.x, coin.y, 40)) drawCoin(coin);
  for (const crate of game.crates) if (crate.taken <= 0 && visible(crate.x, crate.y, 70)) drawCrate(crate);
  for (const trap of game.traps) if (visible(trap.x, trap.y, 50)) drawPeel(trap);
  for (const spark of game.sparks) drawSpark(spark);

  const sorted = [...game.racers].sort((a, b) => a.y - b.y);
  for (const r of sorted) drawKart(r);

  for (const p of game.particles) {
    const a = 1 - p.age / p.life;
    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = p.color;
    if (p.rect) {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillRect(-p.r, -p.r * 0.55, p.r * 2, p.r * 1.1);
      ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.6 + 0.4 * a), 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // Warm dusk vignette over the whole frame.
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(20,16,60,0)');
  vg.addColorStop(1, 'rgba(16,14,52,0.34)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
}

function roadPath() {
  ctx.beginPath();
  SAMPLES.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
  ctx.closePath();
}
function drawRoad(view) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Runoff apron, curbs, asphalt.
  roadPath();
  ctx.strokeStyle = '#cbb98a';
  ctx.lineWidth = ROAD_HALF * 2 + 92;
  ctx.stroke();
  roadPath();
  ctx.strokeStyle = '#f4f1e6';
  ctx.lineWidth = ROAD_HALF * 2 + 30;
  ctx.stroke();
  roadPath();
  ctx.strokeStyle = '#d64545';
  ctx.lineWidth = ROAD_HALF * 2 + 30;
  ctx.setLineDash([54, 54]);
  ctx.lineDashOffset = 27;
  ctx.stroke();
  ctx.setLineDash([]);
  roadPath();
  const asphalt = ctx.createLinearGradient(0, 0, 4200, 2700);
  asphalt.addColorStop(0, '#4a4e69');
  asphalt.addColorStop(0.5, '#3d405b');
  asphalt.addColorStop(1, '#464a66');
  ctx.strokeStyle = asphalt;
  ctx.lineWidth = ROAD_HALF * 2;
  ctx.stroke();
  // Worn racing line + centre dashes.
  roadPath();
  ctx.strokeStyle = 'rgba(255,255,255,0.055)';
  ctx.lineWidth = ROAD_HALF * 1.25;
  ctx.stroke();
  roadPath();
  ctx.strokeStyle = 'rgba(255,241,196,0.75)';
  ctx.lineWidth = 7;
  ctx.setLineDash([42, 58]);
  ctx.stroke();
  ctx.setLineDash([]);
  // Direction chevrons.
  for (let s = 500; s < TRACK_LEN; s += 780) {
    const p = sampleAt(s);
    if (p.x < view.x0 || p.x > view.x1 || p.y < view.y0 || p.y > view.y1) continue;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(p.ty, p.tx));
    ctx.fillStyle = 'rgba(255,209,102,0.5)';
    ctx.beginPath();
    ctx.moveTo(34, 0); ctx.lineTo(-16, -30); ctx.lineTo(-4, 0); ctx.lineTo(-16, 30); ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // Checkered start/finish line.
  const start = sampleAt(START_S);
  ctx.save();
  ctx.translate(start.x, start.y);
  ctx.rotate(Math.atan2(start.ty, start.tx));
  const cell = 24, rows = Math.floor((ROAD_HALF * 2) / cell);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < 3; col++) {
      ctx.fillStyle = (row + col) % 2 ? '#14182e' : '#ffffff';
      ctx.fillRect(-cell * 1.5 + col * cell, -ROAD_HALF + row * cell, cell, cell);
    }
  }
  ctx.restore();
}

function drawTrackFurniture(view, visible) {
  // Start gantry with festival banner + bunting across the line.
  const start = sampleAt(START_S);
  if (visible(start.x, start.y, 420)) {
    ctx.save();
    ctx.translate(start.x, start.y);
    ctx.rotate(Math.atan2(start.ty, start.tx));
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#5b3a29';
      ctx.fillRect(-14, side * (ROAD_HALF + 58) - 14, 28, 28);
      ctx.fillStyle = '#ffd166';
      ctx.beginPath(); ctx.arc(0, side * (ROAD_HALF + 58), 17, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ff8fa3';
      ctx.beginPath(); ctx.arc(0, side * (ROAD_HALF + 58), 10, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(20,24,46,0.92)';
    roundRect(-34, -ROAD_HALF - 44, 68, ROAD_HALF * 2 + 88, 16);
    ctx.fill();
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 4;
    roundRect(-34, -ROAD_HALF - 44, 68, ROAD_HALF * 2 + 88, 16);
    ctx.stroke();
    ctx.save();
    ctx.rotate(Math.PI / 2);
    text('🏮 LANTERN KART 🏮', 0, 2, 37, '#ffd166');
    ctx.restore();
    ctx.restore();
  }
  // Crowd + grandstand dots near the start straight.
  for (let i = 0; i < 90; i++) {
    const s = -260 + (i % 30) * 22;
    const p = sampleAt(s);
    const side = i < 45 ? -1 : 1;
    const lat = side * (ROAD_HALF + 96 + Math.floor(i / 30) * 30);
    const x = p.x + p.nx * lat, y = p.y + p.ny * lat + Math.sin(game.time * 5 + i * 1.7) * 3;
    if (!visible(x, y, 30)) continue;
    ctx.fillStyle = ['#ffd166', '#ef6f9c', '#8ecae6', '#ffffff', '#90e0a8'][i % 5];
    ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f2c79b';
    ctx.beginPath(); ctx.arc(x, y - 8, 5.5, 0, Math.PI * 2); ctx.fill();
  }
}

function drawHouse(house) {
  ctx.save();
  ctx.translate(house.x, house.y);
  ctx.rotate(house.rot);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  roundRect(-house.w / 2 + 8, -house.h / 2 + 12, house.w, house.h, 8); ctx.fill();
  ctx.fillStyle = house.wall;
  roundRect(-house.w / 2, -house.h / 2, house.w, house.h, 8); ctx.fill();
  ctx.fillStyle = house.roof;
  roundRect(-house.w / 2 - 8, -house.h / 2 - 8, house.w + 16, house.h * 0.62, 10); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  roundRect(-house.w / 2 - 8, -house.h / 2 - 8, house.w + 16, 16, 8); ctx.fill();
  ctx.fillStyle = '#ffe9a8';
  for (const wx of [-house.w * 0.28, house.w * 0.16]) ctx.fillRect(wx, house.h * 0.12, 18, 20);
  ctx.fillStyle = '#6b4226';
  ctx.fillRect(-9, house.h * 0.16, 18, house.h * 0.34);
  ctx.restore();
}
function drawTent(tent) {
  ctx.save();
  ctx.translate(tent.x, tent.y);
  ctx.rotate(tent.rot);
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.beginPath(); ctx.arc(6, 8, 44, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = tent.c;
  ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 6; i += 2) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 44, i * Math.PI / 3, (i + 1) * Math.PI / 3);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawTree(tree) {
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.ellipse(tree.x + 8, tree.y + 12, tree.r, tree.r * 0.62, 0, 0, Math.PI * 2); ctx.fill();
  if (tree.pine) {
    ctx.fillStyle = `hsl(${138 + tree.hue}, 42%, 26%)`;
    for (let i = 0; i < 3; i++) {
      const r = tree.r * (1 - i * 0.24), y = tree.y - i * tree.r * 0.42;
      ctx.beginPath();
      ctx.moveTo(tree.x - r, y + r * 0.5);
      ctx.lineTo(tree.x, y - r * 0.95);
      ctx.lineTo(tree.x + r, y + r * 0.5);
      ctx.closePath(); ctx.fill();
    }
  } else {
    for (const [ox, oy, scale, light] of [[0, 0, 1, 30], [-0.42, 0.18, 0.68, 36], [0.44, 0.14, 0.72, 34], [0.05, -0.38, 0.66, 42]]) {
      ctx.fillStyle = `hsl(${112 + tree.hue}, 46%, ${light}%)`;
      ctx.beginPath(); ctx.arc(tree.x + ox * tree.r, tree.y + oy * tree.r, tree.r * scale, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,214,120,0.5)';
    ctx.beginPath(); ctx.arc(tree.x - tree.r * 0.3, tree.y - tree.r * 0.42, tree.r * 0.16, 0, Math.PI * 2); ctx.fill();
  }
}
function drawLantern(lantern) {
  const flicker = 0.82 + Math.sin(game.time * 4 + lantern.phase) * 0.18;
  const glow = ctx.createRadialGradient(lantern.x, lantern.y, 2, lantern.x, lantern.y, 74);
  glow.addColorStop(0, lantern.c + 'cc');
  glow.addColorStop(1, lantern.c + '00');
  ctx.globalAlpha = 0.5 * flicker;
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(lantern.x, lantern.y, 74, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#4a3220';
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(lantern.x, lantern.y + 20); ctx.lineTo(lantern.x, lantern.y - 4); ctx.stroke();
  ctx.fillStyle = lantern.c;
  ctx.beginPath(); ctx.ellipse(lantern.x, lantern.y - 12, 13, 16, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(90,40,10,0.55)';
  ctx.lineWidth = 2;
  for (const off of [-7, 0, 7]) {
    ctx.beginPath(); ctx.ellipse(lantern.x + off * 0.4, lantern.y - 12, Math.max(2, 13 - Math.abs(off)), 16, 0, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath(); ctx.arc(lantern.x, lantern.y - 12, 5, 0, Math.PI * 2); ctx.fill();
}

function drawBoostPad(pad) {
  const pulse = 0.75 + Math.sin(game.time * 6) * 0.25;
  ctx.save();
  ctx.translate(pad.x, pad.y);
  ctx.rotate(pad.angle);
  ctx.fillStyle = `rgba(251,133,0,${0.32 * pulse})`;
  roundRect(-64, -104, 128, 208, 22); ctx.fill();
  ctx.strokeStyle = '#ffb703';
  ctx.lineWidth = 5;
  roundRect(-64, -104, 128, 208, 22); ctx.stroke();
  ctx.fillStyle = `rgba(255,225,94,${pulse})`;
  for (const off of [-58, 0, 58]) {
    ctx.beginPath();
    ctx.moveTo(34, off); ctx.lineTo(-24, off - 34); ctx.lineTo(-8, off); ctx.lineTo(-24, off + 34);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
function drawCoin(coin) {
  const squash = Math.abs(Math.sin(game.time * 3.4 + coin.phase)) * 0.75 + 0.25;
  ctx.save();
  ctx.translate(coin.x, coin.y + Math.sin(game.time * 2.6 + coin.phase) * 4);
  ctx.scale(squash, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.beginPath(); ctx.arc(2, 16, 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffd60a';
  ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#e09f00';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(0, 0, 13.5, 0, Math.PI * 2); ctx.stroke();
  text('★', 0, 1, 17, '#e09f00');
  ctx.restore();
}
function drawCrate(crate) {
  const bob = Math.sin(game.time * 3 + crate.phase) * 6;
  const glow = ctx.createRadialGradient(crate.x, crate.y + bob, 4, crate.x, crate.y + bob, 66);
  glow.addColorStop(0, 'rgba(255,209,102,0.65)');
  glow.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(crate.x, crate.y + bob, 66, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.translate(crate.x, crate.y + bob);
  ctx.rotate(Math.sin(game.time * 1.8 + crate.phase) * 0.16);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  roundRect(-25, -16 + 22, 50, 50, 10); ctx.fill();
  const g = ctx.createLinearGradient(-26, -26, 26, 26);
  g.addColorStop(0, '#ffe45e');
  g.addColorStop(0.55, '#ffb703');
  g.addColorStop(1, '#fb8500');
  ctx.fillStyle = g;
  roundRect(-26, -26, 52, 52, 11); ctx.fill();
  ctx.strokeStyle = '#fff3c4';
  ctx.lineWidth = 4;
  roundRect(-26, -26, 52, 52, 11); ctx.stroke();
  ctx.strokeStyle = 'rgba(146,64,0,0.6)';
  ctx.lineWidth = 3;
  roundRect(-17, -17, 34, 34, 8); ctx.stroke();
  text('?', 0, 2, 38, '#7c3f00');
  ctx.restore();
}
function drawPeel(trap) {
  ctx.save();
  ctx.translate(trap.x, trap.y);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.ellipse(3, 8, 22, 9, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ffe45e';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  for (const a of [-0.9, 0, 0.9]) {
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.quadraticCurveTo(Math.sin(a) * 20, -14, Math.sin(a) * 27, -4 + Math.abs(a) * 10);
    ctx.stroke();
  }
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawSpark(spark) {
  const glow = ctx.createRadialGradient(spark.x, spark.y, 2, spark.x, spark.y, 52);
  glow.addColorStop(0, 'rgba(255,143,163,0.9)');
  glow.addColorStop(1, 'rgba(255,143,163,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(spark.x, spark.y, 52, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.translate(spark.x, spark.y);
  ctx.rotate(game.time * 9);
  ctx.fillStyle = '#fff0f3';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 8 : 21, a = i * Math.PI / 4;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawKart(r, hidePlate = false) {
  ctx.save();
  ctx.translate(r.x, r.y);
  // Shadow + player marker ring.
  ctx.fillStyle = 'rgba(8,10,30,0.32)';
  ctx.beginPath(); ctx.ellipse(5, 12, 42, 27, r.angle, 0, Math.PI * 2); ctx.fill();
  if (r.isPlayer && game.state !== 'title') {
    ctx.strokeStyle = `rgba(255,209,102,${0.65 + Math.sin(game.time * 5) * 0.3})`;
    ctx.lineWidth = 4;
    ctx.setLineDash([12, 9]);
    ctx.lineDashOffset = -game.time * 40;
    ctx.beginPath(); ctx.arc(0, 0, 54, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.rotate(r.angle);
  if (r.boost > 0) {
    const flame = 34 + Math.sin(game.time * 42) * 12;
    const fg = ctx.createLinearGradient(-36, 0, -36 - flame, 0);
    fg.addColorStop(0, '#fff3c4');
    fg.addColorStop(0.45, '#ffb703');
    fg.addColorStop(1, 'rgba(251,133,0,0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(-34, -13); ctx.lineTo(-36 - flame, 0); ctx.lineTo(-34, 13);
    ctx.closePath(); ctx.fill();
  }
  // Wheels (front pair steers).
  const wheel = (x, y, steerAngle) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(steerAngle);
    ctx.fillStyle = '#191c2b';
    roundRect(-13, -8, 26, 16, 6); ctx.fill();
    ctx.fillStyle = '#454a63';
    roundRect(-8, -4.5, 16, 9, 4); ctx.fill();
    ctx.restore();
  };
  wheel(27, -29, r.steerVis);
  wheel(27, 29, r.steerVis);
  wheel(-27, -30, 0);
  wheel(-27, 30, 0);
  // Body: nose, side pods, seat, spoiler.
  ctx.fillStyle = r.color;
  ctx.beginPath();
  ctx.moveTo(46, 0);
  ctx.quadraticCurveTo(40, -21, 14, -23);
  ctx.lineTo(-24, -25);
  ctx.quadraticCurveTo(-40, -24, -40, -10);
  ctx.lineTo(-40, 10);
  ctx.quadraticCurveTo(-40, 24, -24, 25);
  ctx.lineTo(14, 23);
  ctx.quadraticCurveTo(40, 21, 46, 0);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.38)';
  ctx.beginPath();
  ctx.moveTo(44, 0);
  ctx.quadraticCurveTo(36, -15, 12, -17);
  ctx.lineTo(-8, -17);
  ctx.quadraticCurveTo(20, -6, 44, 0);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(16,20,44,0.85)';
  roundRect(-46, -27, 13, 54, 5); ctx.fill(); // spoiler
  ctx.fillStyle = r.color;
  roundRect(-46, -27, 13, 12, 5); ctx.fill();
  roundRect(-46, 15, 13, 12, 5); ctx.fill();
  ctx.fillStyle = '#23263d';
  roundRect(-24, -16, 30, 32, 9); ctx.fill(); // seat
  // Driver: suit, arms to the wheel, helmet with stripe and visor.
  ctx.strokeStyle = r.color;
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-6, -12); ctx.lineTo(12, -8); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-6, 12); ctx.lineTo(12, 8); ctx.stroke();
  ctx.strokeStyle = '#14182e';
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(15, 0, 10, -1.2, 1.2); ctx.stroke();
  ctx.fillStyle = r.color;
  ctx.beginPath(); ctx.arc(-9, 0, 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(-9, 0, 15, -0.55, 0.55); ctx.lineTo(-9, 0); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#1b2a4a';
  ctx.beginPath(); ctx.ellipse(1, 0, 7, 11, 0, -Math.PI / 2, Math.PI / 2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath(); ctx.arc(-15, -7, 4, 0, Math.PI * 2); ctx.fill();
  // Headlight glow at dusk.
  const hg = ctx.createRadialGradient(48, 0, 2, 48, 0, 66);
  hg.addColorStop(0, 'rgba(255,243,196,0.5)');
  hg.addColorStop(1, 'rgba(255,243,196,0)');
  ctx.fillStyle = hg;
  ctx.beginPath(); ctx.arc(48, 0, 66, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  if (r.shield > 0) {
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.fillStyle = 'rgba(142,202,230,0.20)';
    ctx.strokeStyle = 'rgba(190,233,255,0.9)';
    ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(0, 0, 56 + Math.sin(game.time * 6) * 3, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath(); ctx.arc(-22, -26, 7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  if (r.spin > 0) {
    for (let i = 0; i < 3; i++) {
      const a = game.time * 7 + i * Math.PI * 2 / 3;
      text('★', r.x + Math.cos(a) * 34, r.y - 34 + Math.sin(a) * 9, 24, '#ffe45e');
    }
  }
  // Name plate.
  if (hidePlate) return;
  const label = r.isPlayer ? 'YOU' : r.name.toUpperCase();
  ctx.font = '800 17px "Trebuchet MS", system-ui, sans-serif';
  const w = ctx.measureText(label).width + 22;
  ctx.fillStyle = r.isPlayer ? 'rgba(255,183,3,0.94)' : 'rgba(16,20,44,0.72)';
  roundRect(r.x - w / 2, r.y - 76, w, 26, 13); ctx.fill();
  text(label, r.x, r.y - 62, 17, r.isPlayer ? '#3a2400' : '#ffffff');
}

function fmtTime(t) {
  if (t == null || !isFinite(t)) return '--:--.-';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

function drawMinimap(x, y, w, h) {
  ctx.fillStyle = 'rgba(13,17,40,0.68)';
  roundRect(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.5)';
  ctx.lineWidth = 2;
  roundRect(x, y, w, h, 16); ctx.stroke();
  const sx = v => x + 16 + (v / 4280) * (w - 32);
  const sy = v => y + 14 + (v / 2720) * (h - 28);
  ctx.beginPath();
  SAMPLES.forEach((p, i) => { if (i === 0) ctx.moveTo(sx(p.x), sy(p.y)); else ctx.lineTo(sx(p.x), sy(p.y)); });
  ctx.closePath();
  ctx.strokeStyle = '#e8ecf7';
  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = '#3d405b';
  ctx.lineWidth = 4;
  ctx.stroke();
  const start = sampleAt(START_S);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(sx(start.x) - 4, sy(start.y) - 4, 8, 8);
  for (const r of game.racers) {
    ctx.fillStyle = r.color;
    ctx.strokeStyle = r.isPlayer ? '#ffffff' : 'rgba(0,0,0,0.5)';
    ctx.lineWidth = r.isPlayer ? 3 : 1.5;
    ctx.beginPath(); ctx.arc(sx(r.x), sy(r.y), r.isPlayer ? 8 : 6, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  }
}

function drawHUD() {
  const r = player();
  if (!r) return;
  // Position + lap, top left.
  ctx.fillStyle = 'rgba(13,17,40,0.68)';
  roundRect(24, 22, 252, 104, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.55)';
  ctx.lineWidth = 2;
  roundRect(24, 22, 252, 104, 18); ctx.stroke();
  outlinedText(ORDINALS[r.place - 1], 92, 66, 58, r.place === 1 ? '#ffd166' : '#ffffff');
  text(`LAP ${Math.min(r.lap, LAPS)}/${LAPS}`, 204, 48, 27, '#ffd166');
  text(fmtTime(game.raceTime), 204, 84, 24, '#dbe7ff');
  text(`★ ${r.coins}`, 204, 110, 20, '#ffe45e');
  // Standings, top right.
  const sorted = updatePlaces();
  ctx.fillStyle = 'rgba(13,17,40,0.62)';
  roundRect(W - 226, 22, 202, 252, 16); ctx.fill();
  text('STANDINGS', W - 125, 44, 19, '#ffd166');
  sorted.forEach((o, i) => {
    const y = 76 + i * 25;
    ctx.fillStyle = o.color;
    roundRect(W - 212, y - 9, 16, 16, 4); ctx.fill();
    text(`${i + 1}  ${o.name}`, W - 188, y, 19, o.isPlayer ? '#ffd166' : '#e8ecf7', 'left');
    text(o.finished ? '🏁' : `L${Math.min(o.lap, LAPS)}`, W - 42, y, 17, '#aebadd', 'right');
  });
  drawMinimap(W - 252, H - 196, 228, 172);
  // Speedometer, bottom left.
  const kmh = Math.round(Math.abs(r.speed) * 0.36);
  ctx.fillStyle = 'rgba(13,17,40,0.68)';
  roundRect(24, H - 122, 196, 98, 18); ctx.fill();
  outlinedText(String(kmh), 104, H - 82, 54, r.boost > 0 ? '#ffb703' : '#ffffff');
  text('km/h', 182, H - 66, 20, '#aebadd');
  if (r.driftCharge > 0.05) {
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    roundRect(42, H - 42, 160, 10, 5); ctx.fill();
    ctx.fillStyle = r.driftCharge > 0.85 ? '#ffb703' : '#8ecae6';
    roundRect(42, H - 42, 160 * Math.min(1, r.driftCharge / 0.9), 10, 5); ctx.fill();
  }
  // Item slot, bottom centre.
  const ix = W / 2 - 52, iy = H - 132;
  ctx.fillStyle = 'rgba(13,17,40,0.72)';
  roundRect(ix, iy, 104, 104, 20); ctx.fill();
  ctx.strokeStyle = r.item ? r.item.color : 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 4;
  roundRect(ix, iy, 104, 104, 20); ctx.stroke();
  if (r.roulette > 0) {
    const spinning = ITEMS[Math.floor(game.time * 14) % ITEMS.length];
    text(spinning.icon, W / 2, iy + 46, 54, spinning.color);
    text('…', W / 2, iy + 86, 20, '#dbe7ff');
  } else if (r.item) {
    text(r.item.icon, W / 2, iy + 42, 54, r.item.color);
    text(r.item.label, W / 2, iy + 84, 16.5, '#ffffff');
  } else {
    text('?', W / 2, iy + 44, 48, 'rgba(255,255,255,0.4)');
    text('grab a crate', W / 2, iy + 84, 16.5, '#aebadd');
  }
  text('SPACE / right-click: item · SHIFT: drift · P: pause', W / 2, H - 14, 16, 'rgba(255,255,255,0.75)');
  if (r.wrongWay && game.state === 'race') {
    outlinedText('⚠ WRONG WAY ⚠', W / 2, 128, 44, '#ff5964');
  }
  if (game.banner && game.time < game.bannerUntil && game.state !== 'title') {
    const fade = Math.min(1, (game.bannerUntil - game.time) / 0.4);
    ctx.globalAlpha = fade;
    outlinedText(game.banner, W / 2, 176, 52, '#ffd166');
    ctx.globalAlpha = 1;
  }
}

function drawCountdown() {
  const shown = game.countdownShown;
  // Start lights.
  const lit = shown >= 3 ? 1 : shown === 2 ? 2 : 3;
  ctx.fillStyle = 'rgba(13,17,40,0.85)';
  roundRect(W / 2 - 118, 92, 236, 76, 20); ctx.fill();
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i < lit ? (shown === 0 ? '#2ee66b' : '#ff5964') : '#333a5e';
    ctx.beginPath(); ctx.arc(W / 2 - 68 + i * 68, 130, 27, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.arc(W / 2 - 78 + i * 68, 120, 8, 0, Math.PI * 2); ctx.fill();
  }
  if (shown >= 1 && shown <= 3) outlinedText(String(shown), W / 2, 300, 150, '#ffffff');
  text('Hold W to rev — a full rev bar means a rocket start!', W / 2, H - 216, 24, '#ffffff');
  const rev = Math.min(1, player().boost / 0.55);
  ctx.fillStyle = 'rgba(13,17,40,0.7)';
  roundRect(W / 2 - 170, H - 192, 340, 24, 12); ctx.fill();
  ctx.fillStyle = rev > 0.92 ? '#2ee66b' : '#ffb703';
  if (rev > 0) { roundRect(W / 2 - 166, H - 188, 332 * rev, 16, 8); ctx.fill(); }
}

// ---------------------------------------------------------------- screens
const buttons = [];
function button(id, x, y, w, h, label, opts = {}) {
  buttons.push({ id, x, y, w, h });
  const hover = pointer.x >= x && pointer.x <= x + w && pointer.y >= y && pointer.y <= y + h;
  ctx.fillStyle = opts.primary ? (hover ? '#ffc93d' : '#ffb703') : hover ? 'rgba(70,80,130,0.92)' : 'rgba(20,26,56,0.88)';
  roundRect(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = opts.selected ? '#ffffff' : 'rgba(255,209,102,0.65)';
  ctx.lineWidth = opts.selected ? 4 : 2;
  roundRect(x, y, w, h, 16); ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 25, opts.primary ? '#3a2400' : '#ffffff');
}

function drawTitle() {
  buttons.length = 0;
  ctx.fillStyle = 'rgba(10,14,36,0.42)';
  ctx.fillRect(0, 0, W, H);
  // Lantern string across the top.
  for (let i = 0; i < 13; i++) {
    const x = 70 + i * 95, y = 54 + Math.sin(i * 1.1) * 16;
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - 48, y - 22); ctx.quadraticCurveTo(x, y - 4, x + 48, y - 22); ctx.stroke();
    const c = ['#ffb703', '#ff8fa3', '#8ecae6', '#ffd166'][i % 4];
    const glow = ctx.createRadialGradient(x, y + 16, 2, x, y + 16, 44);
    glow.addColorStop(0, c + 'dd'); glow.addColorStop(1, c + '00');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(x, y + 16, 44, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(x, y + 16, 15, 19, 0, 0, Math.PI * 2); ctx.fill();
  }
  outlinedText('🏮 LANTERN KART 🏮', W / 2, 150, 84, '#ffd166');
  outlinedText('Harbor Glow Grand Prix', W / 2, 214, 40, '#ffffff');
  text('8 karts · 3 laps · item crates, coins, boost pads and drift boosts', W / 2, 258, 24, '#dbe7ff');
  // Kart colour picker.
  text('YOUR KART', W / 2, 312, 20, '#ffd166');
  PLAYER_COLORS.forEach((c, i) => {
    const x = W / 2 - 195 + i * 78, y = 356;
    buttons.push({ id: 'color' + i, x: x - 30, y: y - 30, w: 60, h: 60 });
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(x, y, 27, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = game.playerColor === c ? '#ffffff' : 'rgba(0,0,0,0.45)';
    ctx.lineWidth = game.playerColor === c ? 6 : 3;
    ctx.beginPath(); ctx.arc(x, y, 27, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.beginPath(); ctx.arc(x - 9, y - 10, 7, 0, Math.PI * 2); ctx.fill();
  });
  const diffs = ['Gentle', 'Festival', 'Grand Prix'];
  diffs.forEach((label, i) => {
    button('diff' + i, W / 2 - 258 + i * 178, 404, 162, 52, label, { selected: game.difficulty === i, size: 23 });
  });
  button('start', W / 2 - 190, 482, 380, 76, '🏁  START RACE', { primary: true, size: 34 });
  ctx.fillStyle = 'rgba(13,17,40,0.72)';
  roundRect(W / 2 - 430, 584, 860, 104, 18); ctx.fill();
  text('W A S D / arrows — drive      SHIFT — drift (charge, release for boost)      SPACE — use item', W / 2, 614, 22, '#ffffff');
  text('Mouse — menus, hold to steer, right-click for item      P pause · R restart · M mute', W / 2, 650, 22, '#dbe7ff');
}

function drawFinish() {
  buttons.length = 0;
  const sorted = updatePlaces();
  ctx.fillStyle = 'rgba(10,14,36,0.5)';
  ctx.fillRect(0, 0, W, H);
  const place = game.playerPlace;
  outlinedText(place === 1 ? '🏆 YOU WIN THE GRAND PRIX!' : `🏁 FINISHED ${ORDINALS[place - 1].toUpperCase()}`, W / 2, 104, 58, place === 1 ? '#ffd166' : '#ffffff');
  text(`Your time ${fmtTime(player().finishTime)} · best lap ${fmtTime(game.bestLap)} · ★ ${player().coins} coins`, W / 2, 152, 26, '#dbe7ff');
  // Podium for the top three.
  const podiumHeights = [118, 82, 58];
  const podiumX = [W / 2 - 96, W / 2 - 288, W / 2 + 96];
  for (let i = 0; i < 3; i++) {
    const r = sorted[i];
    if (!r) continue;
    const x = podiumX[i], base = 452, h = podiumHeights[i];
    ctx.fillStyle = ['#e9c46a', '#cfd8dc', '#d99a63'][i];
    roundRect(x, base - h, 192, h, 10); ctx.fill();
    outlinedText(String(i + 1), x + 96, base - h / 2, 52, '#ffffff');
    // Mini kart on the step.
    const keepX = r.x, keepY = r.y, keepAngle = r.angle;
    r.x = x + 96; r.y = base - h - 44; r.angle = -0.12;
    drawKart(r, true);
    r.x = keepX; r.y = keepY; r.angle = keepAngle;
    text(r.name, x + 96, base - h - 104, 25, r.isPlayer ? '#ffd166' : '#ffffff');
  }
  // Full results table.
  ctx.fillStyle = 'rgba(13,17,40,0.78)';
  roundRect(W / 2 - 300, 472, 600, 132, 16); ctx.fill();
  sorted.forEach((r, i) => {
    const col = i < 4 ? 0 : 1, row = i % 4;
    const x = W / 2 - 272 + col * 308, y = 500 + row * 28;
    ctx.fillStyle = r.color;
    roundRect(x, y - 9, 16, 16, 4); ctx.fill();
    text(`${i + 1}. ${r.name}`, x + 26, y, 21, r.isPlayer ? '#ffd166' : '#e8ecf7', 'left');
    text(r.finished ? fmtTime(r.finishTime) : `lap ${Math.min(r.lap, LAPS)}`, x + 268, y, 19, '#aebadd', 'right');
  });
  button('again', W / 2 - 330, 624, 310, 62, '↻ RACE AGAIN (R)', { primary: true, size: 26 });
  button('menu', W / 2 + 20, 624, 310, 62, 'TITLE SCREEN', { size: 26 });
}

function drawPaused() {
  buttons.length = 0;
  ctx.fillStyle = 'rgba(10,14,36,0.62)';
  ctx.fillRect(0, 0, W, H);
  outlinedText('⏸ PAUSED', W / 2, 240, 72, '#ffffff');
  button('resume', W / 2 - 180, 320, 360, 64, 'RESUME (P)', { primary: true });
  button('restart', W / 2 - 180, 402, 360, 64, 'RESTART (R)');
  button('quit', W / 2 - 180, 484, 360, 64, 'TITLE SCREEN');
}

function handleClick(x, y) {
  for (const b of buttons) {
    if (x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h) continue;
    if (b.id === 'start') startCountdown();
    else if (b.id.startsWith('color')) { game.playerColor = PLAYER_COLORS[Number(b.id.slice(5))]; resetRace(); }
    else if (b.id.startsWith('diff')) game.difficulty = Number(b.id.slice(4));
    else if (b.id === 'again' || b.id === 'restart') { resetRace(); startCountdown(); }
    else if (b.id === 'resume') game.state = 'race';
    else if (b.id === 'menu' || b.id === 'quit') { resetRace(); game.state = 'title'; }
    return;
  }
}

// ---------------------------------------------------------------- screenshot scenes
// ?shot=start|play|items|end poses a real moment of the game (same renderer, same
// simulation state) so screenshots are honest renders. Simulation freezes in shot mode.
function poseShot(name) {
  resetRace();
  game.frozen = true;
  const me = player();
  if (name === 'start') {
    game.state = 'countdown';
    game.countdownShown = 2;
    game.camX = me.x + 240; game.camY = me.y - 60; game.camZoom = 0.8;
  } else if (name === 'play' || name === 'items') {
    game.state = 'race';
    game.raceTime = name === 'items' ? 141.2 : 74.6;
    // Mid-pack action on a bend: rivals strung ahead, player boosting with an item ready.
    // The items pose sits just before a crate row so the pickups are in frame.
    const base = TRACK_LEN * (name === 'items' ? 2.665 : 1.42);
    const order = [game.racers[1], game.racers[3], game.racers[2], me, game.racers[4], game.racers[5], game.racers[6], game.racers[7]];
    order.forEach((r, i) => {
      r.progress = base + (3 - i) * 150 + rr(-24, 24);
      r.lap = name === 'items' ? 3 : 2;
      r.lateral = [-64, 38, -18, 52, -86, 74, -30, 20][i];
      r.speed = 430;
      placeOnTrack(r);
      const p = sampleAt(r.progress + 80);
      r.angle = Math.atan2(p.y + p.ny * r.lateral - r.y, p.x + p.nx * r.lateral - r.x);
      r.steerVis = rr(-0.35, 0.35);
    });
    me.boost = 1.2;
    me.speed = 548;
    me.vx = Math.cos(me.angle) * me.speed;
    me.vy = Math.sin(me.angle) * me.speed;
    me.item = ITEMS[name === 'items' ? 3 : 0];
    me.coins = 7;
    game.racers[2].shield = 5;
    game.racers[5].spin = 0.9;
    // A peel trap and a homing spark in flight sell the item chaos.
    const trapAt = sampleAt(base - 330);
    game.traps.push({ x: trapAt.x + trapAt.nx * -40, y: trapAt.y + trapAt.ny * -40, owner: game.racers[4], age: 2, life: 20 });
    const sparkAt = sampleAt(base + 520);
    game.sparks.push({ x: sparkAt.x, y: sparkAt.y, vx: 300, vy: 0, target: game.racers[1], owner: me, life: 4 });
    for (let i = 0; i < 46; i++) {
      game.particles.push({
        x: me.x - Math.cos(me.angle) * rr(30, 150) + rr(-26, 26),
        y: me.y - Math.sin(me.angle) * rr(30, 150) + rr(-26, 26),
        vx: 0, vy: 0, life: 2, age: rr(0, 1.2),
        color: pick(['#ffb703', '#fb8500', '#ffe45e', '#ffffff']), r: rr(4, 10), drag: 0, grav: 0,
      });
    }
    banner(name === 'items' ? 'FINAL LAP — Spark Seeker away!' : 'Lap 2 of 3', 99);
    game.camX = me.x + Math.cos(me.angle) * 170;
    game.camY = me.y + Math.sin(me.angle) * 170;
    game.camZoom = name === 'items' ? 0.8 : 0.88;
    updatePlaces();
  } else if (name === 'end') {
    game.state = 'finish';
    game.raceTime = 183.4;
    const order = [me, game.racers[1], game.racers[3], game.racers[2], game.racers[4], game.racers[5], game.racers[6], game.racers[7]];
    order.forEach((r, i) => {
      r.progress = TRACK_LEN * LAPS + 420 - i * 260;
      r.lap = LAPS + 1;
      r.lateral = [-30, 44, -58, 66, -12, 30, -70, 52][i];
      placeOnTrack(r);
      const p = sampleAt(r.progress + 80);
      r.angle = Math.atan2(p.y - r.y, p.x - r.x);
      if (i < 3) { r.finished = true; r.finishTime = 183.4 + i * 2.7; game.finishOrder.push(r); }
    });
    me.coins = 12;
    game.playerPlace = 1;
    game.bestLap = 58.2;
    me.finishTime = 183.4;
    game.camX = me.x; game.camY = me.y; game.camZoom = 0.8;
    confetti(me.x, me.y - 60, 150);
    updatePlaces();
  } else if (name === 'title') {
    game.state = 'title';
    const p = sampleAt(TRACK_LEN * 0.02);
    game.camX = p.x; game.camY = p.y; game.camZoom = 0.55;
  }
  game.time = 12.5;
}

// ---------------------------------------------------------------- main loop
resetRace();
if (shot) poseShot(shot);
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!game.frozen) update(dt);
  else game.time += dt * 0.25; // gentle lantern flicker even in frozen shot scenes
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#10182e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(viewScale, 0, 0, viewScale, viewOX, viewOY);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  drawWorld();
  if (game.state === 'title') drawTitle();
  else if (game.state === 'finish') { drawFinish(); }
  else if (game.state === 'paused') { drawHUD(); drawPaused(); }
  else { drawHUD(); if (game.state === 'countdown') drawCountdown(); }
  ctx.restore();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
