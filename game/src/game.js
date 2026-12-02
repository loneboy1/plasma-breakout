// PLASMA BREAKOUT — a neon Breakout arcade game.
// Single-file canvas game. Keyboard (arrows / A,D + Space), mouse and touch.
// No libraries, no network, no assets: all art is drawn, all sound is synth.
// ?shot=start|play|boss|end&seed=N renders a staged frame for screenshots.
'use strict';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 960, H = 640;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const SEED = (parseInt(params.get('seed') || '7', 10) || 7) >>> 0;

// ---- deterministic RNG (mulberry32) -------------------------------------
let rngState = SEED;
function rnd() {
  rngState |= 0; rngState = (rngState + 0x6D2B79F5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function rr(a, b) { return a + rnd() * (b - a); }
function pick(arr) { return arr[Math.floor(rnd() * arr.length) % arr.length]; }

// ---- audio: tiny synth ---------------------------------------------------
let AC = null, muted = false;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function beep(freq, dur, type, vol, slide) {
  if (muted) return;
  const ac = audio(); if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type || 'square'; o.frequency.setValueAtTime(freq, ac.currentTime);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), ac.currentTime + dur);
  g.gain.setValueAtTime(vol || 0.08, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
  o.connect(g); g.connect(ac.destination);
  o.start(); o.stop(ac.currentTime + dur + 0.02);
}
const sfx = {
  paddle() { beep(220, 0.06, 'square', 0.06, 330); },
  brick() { beep(520, 0.05, 'square', 0.07, 780); },
  armored() { beep(180, 0.08, 'sawtooth', 0.08, 120); },
  power() { beep(660, 0.12, 'sine', 0.09, 1320); },
  lose() { beep(320, 0.4, 'sawtooth', 0.09, 60); },
  boss() { beep(90, 0.3, 'sawtooth', 0.12, 45); },
  laser() { beep(980, 0.07, 'square', 0.06, 240); },
  wave() { beep(440, 0.15, 'triangle', 0.09, 880); beep(660, 0.2, 'triangle', 0.07, 990); },
};

// ---- palette --------------------------------------------------------------
const NEON = {
  bg: '#05010f', cyan: '#00f0ff', magenta: '#ff2bd6', yellow: '#ffe600',
  green: '#39ff6a', orange: '#ff7a1a', violet: '#9b5cff', red: '#ff2e4d',
  white: '#f4f6ff', dim: '#8a7fd6',
};
const ROW_COLORS = [NEON.magenta, NEON.orange, NEON.yellow, NEON.green, NEON.cyan, NEON.violet];

// ---- game state -----------------------------------------------------------
const PLAY = { top: 92, bottom: H - 26, left: 14, right: W - 14 };
const state = {
  mode: 'title',           // title | playing | paused | gameover
  score: 0, best: 0, combo: 0, comboMax: 1, wave: 1,
  lives: 3, time: 0, shake: 0, slowUntil: 0, laserUntil: 0,
  banner: '', bannerUntil: 0, flash: 0,
  paddle: { x: W / 2, w: 116, h: 14, y: H - 52, targetX: W / 2, laserCd: 0 },
  balls: [], bricks: [], powers: [], lasers: [], parts: [], floats: [],
  boss: null, keys: {}, pointerX: null, pointerDown: false,
};
try { state.best = parseInt(localStorage.getItem('plasma-breakout-best') || '0', 10) || 0; } catch (e) { /* private mode */ }

function saveBest() {
  if (state.score > state.best) {
    state.best = state.score;
    try { localStorage.setItem('plasma-breakout-best', String(state.best)); } catch (e) { /* ignore */ }
  }
}

// ---- bricks ---------------------------------------------------------------
function brickLayout(wave) {
  // Returns rows of brick specs. Density and nastiness grow with wave.
  const rows = Math.min(4 + Math.floor(wave / 2), 8);
  const cols = 10;
  const bw = (PLAY.right - PLAY.left - (cols - 1) * 8) / cols;
  const bh = 24;
  const out = [];
  const bossWave = wave % 5 === 0;
  const patterns = ['grid', 'checker', 'diamond', 'fortress'];
  const pat = bossWave ? 'ring' : patterns[(wave - 1) % patterns.length];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let hp = 1, kind = 'normal', move = 0;
      if (pat === 'checker' && (r + c) % 2 === 0) continue;
      if (pat === 'diamond') {
        const d = Math.abs(c - 4.5) + Math.abs(r - (rows - 1) / 2);
        if (d > 4.5) continue;
      }
      if (pat === 'fortress' && r === 0 && (c === 0 || c === cols - 1)) continue;
      if (pat === 'ring' && r < 2) continue; // boss wave: room for the core
      if (wave >= 2 && r === 0 && rnd() < 0.35) { hp = 2; kind = 'armored'; }
      if (wave >= 3 && r === rows - 1 && rnd() < 0.3) { kind = 'armored'; hp = 2; }
      if (wave >= 4 && rnd() < 0.18) { move = rr(30, 70) * (rnd() < 0.5 ? -1 : 1); kind = 'mover'; }
      out.push({
        x: PLAY.left + c * (bw + 8), y: PLAY.top + r * (bh + 8), w: bw, h: bh,
        hp, maxHp: hp, kind, move, baseX: PLAY.left + c * (bw + 8),
        color: ROW_COLORS[r % ROW_COLORS.length], phase: rr(0, Math.PI * 2),
      });
    }
  }
  return out;
}

function startWave(wave) {
  state.wave = wave;
  state.bricks = brickLayout(wave);
  state.powers = []; state.lasers = [];
  state.boss = null;
  if (wave % 5 === 0) {
    state.boss = { x: W / 2, y: 190, w: 150, h: 64, hp: 14 + wave, maxHp: 14 + wave, dir: 1, color: NEON.red };
    state.banner = '⚠ MINI-BOSS — SMASH THE PLASMA CORE ⚠';
  } else {
    state.banner = 'WAVE ' + wave;
  }
  state.bannerUntil = state.time + 2.2;
  state.balls = [newBall()];
  sfx.wave();
}

function newBall() {
  const ang = -Math.PI / 2 + rr(-0.5, 0.5);
  const sp = Math.min(300 + state.wave * 14, 520);
  return {
    x: state.paddle.x, y: state.paddle.y - 16, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
    r: 8, trail: [], stuck: state.mode === 'playing',
  };
}

function resetGame() {
  state.score = 0; state.combo = 0; state.comboMax = 1; state.lives = 3;
  state.parts = []; state.floats = []; state.shake = 0; state.flash = 0;
  state.paddle.w = 116; state.paddle.x = W / 2; state.paddle.targetX = W / 2;
  state.slowUntil = 0; state.laserUntil = 0;
  state.mode = 'playing';
  startWave(1);
}

// ---- particles / floats ---------------------------------------------------
function burst(x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, s = rr(speed * 0.3, speed);
    state.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rr(0.3, 0.8), max: 0.8, color, size: rr(2, 5) });
  }
}
function addFloat(x, y, text, color) {
  state.floats.push({ x, y, text, color, life: 0.9 });
}

// ---- power-ups ------------------------------------------------------------
const POWER_TYPES = [
  { k: 'M', name: 'MULTI-BALL', color: NEON.magenta },
  { k: 'L', name: 'LASER PADDLE', color: NEON.red },
  { k: 'W', name: 'WIDE PADDLE', color: NEON.cyan },
  { k: 'S', name: 'SLOW-MO', color: NEON.green },
  { k: '♥', name: '+1 LIFE', color: NEON.yellow },
];
function maybeDrop(x, y) {
  const roll = rnd();
  if (roll > 0.16) return; // ~16% drop rate
  let t;
  if (roll > 0.145) t = POWER_TYPES[4];           // rare life
  else t = pick(POWER_TYPES.slice(0, 4));
  state.powers.push({ x, y, vy: 130, type: t, w: 30, h: 16 });
}
function applyPower(t) {
  sfx.power();
  addFloat(state.paddle.x, state.paddle.y - 30, t.name + '!', t.color);
  if (t.k === 'M') {
    const src = state.balls[0] || newBall();
    for (let i = 0; i < 2; i++) {
      const b = { x: src.x, y: src.y, vx: src.vx * (i ? -1 : 1) * 0.9, vy: -Math.abs(src.vy), r: 8, trail: [], stuck: false };
      state.balls.push(b);
    }
  } else if (t.k === 'L') { state.laserUntil = state.time + 9; }
  else if (t.k === 'W') { state.paddle.w = Math.min(190, state.paddle.w + 44); }
  else if (t.k === 'S') { state.slowUntil = state.time + 6; }
  else if (t.k === '♥') { state.lives = Math.min(5, state.lives + 1); }
}
function fireLaser() {
  if (state.time < state.laserUntil && state.paddle.laserCd <= 0) {
    state.lasers.push({ x: state.paddle.x - state.paddle.w / 2 + 12, y: state.paddle.y - 8, vy: -620 });
    state.lasers.push({ x: state.paddle.x + state.paddle.w / 2 - 12, y: state.paddle.y - 8, vy: -620 });
    state.paddle.laserCd = 0.28;
    sfx.laser();
  }
}

// ---- scoring --------------------------------------------------------------
function hitBrick(b, dmg) {
  b.hp -= dmg;
  if (b.hp <= 0) {
    state.combo += 1;
    state.comboMax = Math.max(state.comboMax, 1 + Math.floor(state.combo / 5));
    const pts = 50 * state.comboMax;
    state.score += pts;
    addFloat(b.x + b.w / 2, b.y, '+' + pts, b.color);
    burst(b.x + b.w / 2, b.y + b.h / 2, b.color, 16, 260);
    maybeDrop(b.x + b.w / 2, b.y + b.h / 2);
    state.bricks.splice(state.bricks.indexOf(b), 1);
    sfx.brick();
  } else {
    burst(b.x + b.w / 2, b.y + b.h / 2, '#ffffff', 6, 140);
    sfx.armored();
  }
  saveBest();
}

function waveClearBonus() {
  const bonus = 250 * state.wave + state.lives * 100;
  state.score += bonus;
  state.banner = 'WAVE ' + state.wave + ' CLEAR  +' + bonus;
  state.bannerUntil = state.time + 2.0;
  saveBest();
}

// ---- update ---------------------------------------------------------------
function update(dt) {
  state.time += dt;
  if (state.mode !== 'playing') return;
  if (state.time < state.slowUntil) dt *= 0.45;
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 30);
  if (state.flash > 0) state.flash = Math.max(0, state.flash - dt * 2.5);
  if (state.paddle.laserCd > 0) state.paddle.laserCd -= dt;

  // paddle: keys beat pointer; pointer follows mouse/touch
  const keySpeed = 620;
  if (state.keys.ArrowLeft || state.keys.KeyA) state.paddle.targetX -= keySpeed * dt;
  if (state.keys.ArrowRight || state.keys.KeyD) state.paddle.targetX += keySpeed * dt;
  if (state.pointerX !== null && !state.keys.ArrowLeft && !state.keys.ArrowRight && !state.keys.KeyA && !state.keys.KeyD) {
    state.paddle.targetX = state.pointerX;
  }
  state.paddle.targetX = Math.max(PLAY.left + state.paddle.w / 2, Math.min(PLAY.right - state.paddle.w / 2, state.paddle.targetX));
  state.paddle.x += (state.paddle.targetX - state.paddle.x) * Math.min(1, dt * 18);

  // movers drift
  for (const b of state.bricks) {
    if (b.move) {
      b.x = b.baseX + Math.sin(state.time * 1.4 + b.phase) * Math.abs(b.move) * 0.5;
    }
  }
  // boss drift
  if (state.boss) {
    state.boss.x += state.boss.dir * (40 + state.wave * 4) * dt;
    if (state.boss.x < 120) { state.boss.x = 120; state.boss.dir = 1; }
    if (state.boss.x > W - 120) { state.boss.x = W - 120; state.boss.dir = -1; }
  }

  // lasers
  for (let i = state.lasers.length - 1; i >= 0; i--) {
    const l = state.lasers[i];
    l.y += l.vy * dt;
    let dead = l.y < PLAY.top - 30;
    if (!dead) {
      for (const b of [...state.bricks]) {
        if (l.x > b.x && l.x < b.x + b.w && l.y > b.y && l.y < b.y + b.h) { hitBrick(b, 1); dead = true; break; }
      }
    }
    if (!dead && state.boss && l.x > state.boss.x - state.boss.w / 2 && l.x < state.boss.x + state.boss.w / 2 &&
        l.y > state.boss.y - state.boss.h / 2 && l.y < state.boss.y + state.boss.h / 2) {
      hitBoss(1); dead = true;
    }
    if (dead) state.lasers.splice(i, 1);
  }

  // power-ups fall
  for (let i = state.powers.length - 1; i >= 0; i--) {
    const p = state.powers[i];
    p.y += p.vy * dt;
    const pd = state.paddle;
    if (p.y + p.h > pd.y - pd.h / 2 && p.y < pd.y + pd.h / 2 && Math.abs(p.x - pd.x) < pd.w / 2 + p.w / 2) {
      applyPower(p.type);
      state.powers.splice(i, 1);
    } else if (p.y > H + 20) state.powers.splice(i, 1);
  }

  // balls
  for (let i = state.balls.length - 1; i >= 0; i--) {
    const b = state.balls[i];
    if (b.stuck) { b.x = state.paddle.x; b.y = state.paddle.y - 16; continue; }
    b.x += b.vx * dt; b.y += b.vy * dt;
    b.trail.push({ x: b.x, y: b.y });
    if (b.trail.length > 12) b.trail.shift();
    if (b.x < PLAY.left + b.r) { b.x = PLAY.left + b.r; b.vx = Math.abs(b.vx); }
    if (b.x > PLAY.right - b.r) { b.x = PLAY.right - b.r; b.vx = -Math.abs(b.vx); }
    if (b.y < PLAY.top + b.r) { b.y = PLAY.top + b.r; b.vy = Math.abs(b.vy); }

    // paddle bounce
    const pd = state.paddle;
    if (b.vy > 0 && b.y + b.r >= pd.y - pd.h / 2 && b.y - b.r <= pd.y + pd.h / 2 &&
        Math.abs(b.x - pd.x) <= pd.w / 2 + b.r) {
      const off = (b.x - pd.x) / (pd.w / 2);
      const sp = Math.min(Math.hypot(b.vx, b.vy) * 1.015, 560);
      const ang = -Math.PI / 2 + off * 1.05;
      b.vx = Math.cos(ang) * sp; b.vy = Math.sin(ang) * sp;
      b.y = pd.y - pd.h / 2 - b.r - 0.5;
      state.combo = 0; state.comboMax = 1;
      sfx.paddle();
    }

    // brick collisions (circle vs rect, reflect on smallest penetration axis)
    for (const br of [...state.bricks]) {
      if (circleRect(b, br)) {
        const prevX = b.x - b.vx * dt, prevY = b.y - b.vy * dt;
        const fromTop = prevY + b.r <= br.y, fromBottom = prevY - b.r >= br.y + br.h;
        const fromLeft = prevX + b.r <= br.x, fromRight = prevX - b.r >= br.x + br.w;
        if (fromTop || fromBottom) b.vy = -b.vy; else if (fromLeft || fromRight) b.vx = -b.vx;
        else b.vy = -b.vy;
        hitBrick(br, 1);
        break;
      }
    }
    // boss collision
    if (state.boss) {
      const bo = state.boss;
      if (b.x > bo.x - bo.w / 2 - b.r && b.x < bo.x + bo.w / 2 + b.r &&
          b.y > bo.y - bo.h / 2 - b.r && b.y < bo.y + bo.h / 2 + b.r) {
        b.vy = Math.abs(b.vy) + 20;
        b.vx += (b.x - bo.x) * 2;
        hitBoss(1);
      }
    }

    // lost ball
    if (b.y - b.r > H + 10) {
      burst(b.x, H - 20, NEON.cyan, 18, 300);
      state.balls.splice(i, 1);
    }
  }

  // particles + floats
  for (let i = state.parts.length - 1; i >= 0; i--) {
    const p = state.parts[i];
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 220 * dt; p.life -= dt;
    if (p.life <= 0) state.parts.splice(i, 1);
  }
  for (let i = state.floats.length - 1; i >= 0; i--) {
    const f = state.floats[i];
    f.y -= 42 * dt; f.life -= dt;
    if (f.life <= 0) state.floats.splice(i, 1);
  }

  // wave clear?
  if (state.balls.length === 0) {
    state.lives -= 1; state.combo = 0; state.comboMax = 1;
    sfx.lose();
    state.flash = 0.6;
    if (state.lives <= 0) {
      state.mode = 'gameover';
      saveBest();
      announce('Game over. Score ' + state.score + '. Best ' + state.best + '. Press R to play again.');
    } else {
      state.balls = [newBall()];
      state.balls[0].stuck = true;
      state.banner = 'BALL LOST — ' + state.lives + (state.lives === 1 ? ' LIFE' : ' LIVES') + ' LEFT';
      state.bannerUntil = state.time + 1.6;
    }
  } else if (state.bricks.length === 0 && (!state.boss || state.boss.hp <= 0)) {
    waveClearBonus();
    startWave(state.wave + 1);
  }
}

function circleRect(b, r) {
  const cx = Math.max(r.x, Math.min(b.x, r.x + r.w));
  const cy = Math.max(r.y, Math.min(b.y, r.y + r.h));
  const dx = b.x - cx, dy = b.y - cy;
  return dx * dx + dy * dy < b.r * b.r;
}

function hitBoss(dmg) {
  const bo = state.boss;
  if (!bo) return;
  bo.hp -= dmg;
  state.shake = 8;
  burst(bo.x + rr(-40, 40), bo.y + rr(-20, 20), NEON.red, 10, 240);
  sfx.boss();
  state.score += 25;
  if (bo.hp <= 0) {
    burst(bo.x, bo.y, NEON.red, 60, 420);
    burst(bo.x, bo.y, NEON.yellow, 40, 320);
    state.score += 1000 * state.wave;
    addFloat(bo.x, bo.y - 50, 'CORE DOWN! +' + (1000 * state.wave), NEON.yellow);
    state.boss = null;
    state.flash = 0.8;
    saveBest();
  }
}

function announce(msg) { statusEl.textContent = msg; }

// ---- input ----------------------------------------------------------------
function toGameX(clientX) {
  const rect = canvas.getBoundingClientRect();
  return (clientX - rect.left) * (W / rect.width);
}
canvas.addEventListener('mousemove', (e) => { state.pointerX = toGameX(e.clientX); });
canvas.addEventListener('mousedown', (e) => {
  audio();
  state.pointerX = toGameX(e.clientX);
  state.pointerDown = true;
  if (state.mode === 'title') resetGame();
  else if (state.mode === 'gameover') resetGame();
  else if (state.mode === 'playing') {
    for (const b of state.balls) if (b.stuck) b.stuck = false;
    fireLaser();
  }
});
canvas.addEventListener('mouseup', () => { state.pointerDown = false; });
canvas.addEventListener('touchstart', (e) => {
  e.preventDefault(); audio();
  state.pointerX = toGameX(e.touches[0].clientX);
  if (state.mode === 'title' || state.mode === 'gameover') resetGame();
  else if (state.mode === 'playing') { for (const b of state.balls) if (b.stuck) b.stuck = false; fireLaser(); }
}, { passive: false });
canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  state.pointerX = toGameX(e.touches[0].clientX);
}, { passive: false });
canvas.addEventListener('touchend', (e) => { e.preventDefault(); }, { passive: false });

window.addEventListener('keydown', (e) => {
  if (['ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  state.keys[e.code] = true;
  audio();
  if (e.code === 'Space') {
    if (state.mode === 'title' || state.mode === 'gameover') resetGame();
    else if (state.mode === 'playing') { for (const b of state.balls) if (b.stuck) b.stuck = false; fireLaser(); }
  }
  if (e.code === 'KeyR' && (state.mode === 'gameover' || state.mode === 'paused')) resetGame();
  if ((e.code === 'KeyP' || e.code === 'Escape') && (state.mode === 'playing' || state.mode === 'paused')) {
    state.mode = state.mode === 'playing' ? 'paused' : 'playing';
  }
  if (e.code === 'KeyM') muted = !muted;
});
window.addEventListener('keyup', (e) => { state.keys[e.code] = false; });

// ---- render ---------------------------------------------------------------
function glow(color, blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
function noGlow() { ctx.shadowBlur = 0; }

function drawBackground() {
  ctx.fillStyle = NEON.bg;
  ctx.fillRect(0, 0, W, H);
  // starfield
  ctx.save();
  for (let i = 0; i < 70; i++) {
    const sx = (i * 137.5 + 31) % W, sy = (i * 89.3 + 17) % H;
    const tw = 0.25 + 0.35 * Math.abs(Math.sin(state.time * 0.7 + i));
    ctx.globalAlpha = tw;
    ctx.fillStyle = i % 5 === 0 ? NEON.cyan : '#cfd6ff';
    ctx.fillRect(sx, sy, 2, 2);
  }
  ctx.restore();
  // grid floor glow
  ctx.save();
  ctx.globalAlpha = 0.10;
  ctx.strokeStyle = NEON.violet;
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.restore();
  // playfield frame
  ctx.save();
  glow(NEON.violet, 18);
  ctx.strokeStyle = NEON.violet;
  ctx.lineWidth = 2;
  ctx.strokeRect(PLAY.left - 6, PLAY.top - 6, PLAY.right - PLAY.left + 12, PLAY.bottom - PLAY.top + 12);
  ctx.restore();
}

function drawHUD() {
  ctx.save();
  ctx.textBaseline = 'top';
  // top bar
  ctx.fillStyle = 'rgba(10,4,32,0.85)';
  ctx.fillRect(0, 0, W, 78);
  ctx.fillStyle = NEON.violet;
  ctx.fillRect(0, 78, W, 2);
  ctx.fillStyle = NEON.white;
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.fillStyle = NEON.dim;
  ctx.fillText('SCORE', 20, 10);
  ctx.fillText('COMBO', 250, 10);
  ctx.fillText('WAVE', 430, 10);
  ctx.fillText('LIVES', 580, 10);
  ctx.fillText('BEST', 780, 10);
  ctx.fillStyle = NEON.white;
  ctx.font = '800 26px system-ui, sans-serif';
  ctx.fillText(String(state.score).padStart(6, '0'), 20, 30);
  ctx.fillStyle = state.comboMax > 1 ? NEON.yellow : NEON.dim;
  ctx.fillText('×' + state.comboMax, 250, 30);
  ctx.fillStyle = NEON.cyan;
  ctx.fillText(String(state.wave), 430, 30);
  ctx.fillStyle = NEON.red;
  let lx = 580;
  for (let i = 0; i < Math.max(state.lives, 0); i++) {
    ctx.beginPath(); ctx.arc(lx + 8, 44, 8, 0, Math.PI * 2); ctx.fill();
    lx += 24;
  }
  ctx.fillStyle = NEON.yellow;
  ctx.fillText(String(state.best).padStart(6, '0'), 780, 30);
  // active power timers
  ctx.font = '700 13px system-ui, sans-serif';
  let ty = 50;
  if (state.time < state.laserUntil) { ctx.fillStyle = NEON.red; ctx.fillText('▸ LASER ' + Math.ceil(state.laserUntil - state.time) + 's', 700, ty); ty += 18; }
  if (state.time < state.slowUntil) { ctx.fillStyle = NEON.green; ctx.fillText('▸ SLOW-MO ' + Math.ceil(state.slowUntil - state.time) + 's', 700, ty); }
  ctx.restore();
}

function drawBricks() {
  for (const b of state.bricks) {
    const x = b.x, y = b.y;
    ctx.save();
    if (b.kind === 'armored') {
      ctx.fillStyle = '#2a2f45';
      ctx.strokeStyle = '#c8d2ff';
      ctx.lineWidth = 2;
      glow('#c8d2ff', 8);
    } else if (b.kind === 'mover') {
      ctx.fillStyle = b.color;
      ctx.globalAlpha = 0.85;
      glow(b.color, 14);
    } else {
      ctx.fillStyle = b.color;
      glow(b.color, 12);
    }
    ctx.beginPath();
    ctx.roundRect(x, y, b.w, b.h, 5);
    ctx.fill();
    if (b.kind === 'armored') ctx.stroke();
    // inner highlight + hp pips
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + 4, y + 3, b.w - 8, 4);
    ctx.restore();
    if (b.maxHp > 1 && b.hp < b.maxHp) {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('✕' + b.hp, x + b.w / 2, y + 8);
      ctx.restore();
    }
  }
}

function drawBoss() {
  const bo = state.boss;
  if (!bo) return;
  const pulse = 1 + 0.04 * Math.sin(state.time * 6);
  ctx.save();
  ctx.translate(bo.x, bo.y);
  ctx.scale(pulse, pulse);
  glow(NEON.red, 30);
  ctx.fillStyle = '#3d0210';
  ctx.strokeStyle = NEON.red;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(-bo.w / 2, -bo.h / 2, bo.w, bo.h, 12);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = NEON.red;
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('PLASMA CORE', 0, -12);
  ctx.font = '800 13px system-ui, sans-serif';
  ctx.fillStyle = NEON.yellow;
  ctx.fillText('HP ' + bo.hp + ' / ' + bo.maxHp, 0, 10);
  ctx.restore();
  // hp bar (bottom of the playfield, clear of the HUD and the bricks)
  ctx.save();
  ctx.fillStyle = '#1a0210';
  ctx.fillRect(W / 2 - 160, H - 22, 320, 10);
  ctx.fillStyle = NEON.red;
  glow(NEON.red, 10);
  ctx.fillRect(W / 2 - 160, H - 22, 320 * Math.max(0, bo.hp / bo.maxHp), 10);
  ctx.restore();
}

function drawPaddle() {
  const pd = state.paddle;
  ctx.save();
  glow(state.time < state.laserUntil ? NEON.red : NEON.cyan, 18);
  const grad = ctx.createLinearGradient(pd.x - pd.w / 2, 0, pd.x + pd.w / 2, 0);
  grad.addColorStop(0, NEON.magenta);
  grad.addColorStop(0.5, NEON.cyan);
  grad.addColorStop(1, NEON.magenta);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(pd.x - pd.w / 2, pd.y - pd.h / 2, pd.w, pd.h, 7);
  ctx.fill();
  ctx.restore();
  if (state.time < state.laserUntil) {
    ctx.save();
    ctx.fillStyle = NEON.red;
    ctx.fillRect(pd.x - pd.w / 2 + 8, pd.y - pd.h / 2 - 10, 8, 10);
    ctx.fillRect(pd.x + pd.w / 2 - 16, pd.y - pd.h / 2 - 10, 8, 10);
    ctx.restore();
  }
}

function drawBalls() {
  for (const b of state.balls) {
    ctx.save();
    // trail
    for (let i = 0; i < b.trail.length; i++) {
      const t = b.trail[i];
      ctx.globalAlpha = (i / b.trail.length) * 0.35;
      ctx.fillStyle = NEON.cyan;
      ctx.beginPath(); ctx.arc(t.x, t.y, b.r * (i / b.trail.length), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    glow(NEON.cyan, 22);
    const g = ctx.createRadialGradient(b.x - 3, b.y - 3, 1, b.x, b.y, b.r + 4);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.4, NEON.cyan);
    g.addColorStop(1, NEON.magenta);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function drawPowers() {
  for (const p of state.powers) {
    ctx.save();
    glow(p.type.color, 14);
    ctx.fillStyle = '#0b0620';
    ctx.strokeStyle = p.type.color;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(p.x - 17, p.y - 10, 34, 20, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = p.type.color;
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.type.k, p.x, p.y + 1);
    ctx.restore();
  }
}

function drawLasers() {
  ctx.save();
  glow(NEON.red, 12);
  ctx.fillStyle = NEON.red;
  for (const l of state.lasers) ctx.fillRect(l.x - 2, l.y - 14, 4, 14);
  ctx.restore();
}

function drawParts() {
  ctx.save();
  for (const p of state.parts) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  ctx.save();
  ctx.textAlign = 'center';
  for (const f of state.floats) {
    ctx.globalAlpha = Math.max(0, f.life / 0.9);
    ctx.fillStyle = f.color;
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.restore();
}

function centerText(text, y, font, color, blur) {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (blur) glow(color, blur);
  ctx.fillStyle = color;
  ctx.fillText(text, W / 2, y);
  ctx.restore();
}

function drawBanner() {
  if (state.time < state.bannerUntil && state.banner) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, (state.bannerUntil - state.time) * 2);
    centerText(state.banner, H / 2 - 40, '800 34px system-ui, sans-serif', NEON.yellow, 20);
    ctx.restore();
  }
}

function drawTitle() {
  ctx.save();
  // big glow title
  centerText('PLASMA', H / 2 - 150, '900 96px system-ui, sans-serif', NEON.cyan, 34);
  centerText('BREAKOUT', H / 2 - 62, '900 96px system-ui, sans-serif', NEON.magenta, 34);
  ctx.save();
  ctx.strokeStyle = NEON.violet; ctx.lineWidth = 2; glow(NEON.violet, 12);
  ctx.beginPath(); ctx.moveTo(W / 2 - 330, H / 2 + 6); ctx.lineTo(W / 2 + 330, H / 2 + 6); ctx.stroke();
  ctx.restore();
  centerText('SMASH THE GRID · CHAIN THE COMBO · BREAK THE CORE', H / 2 + 34, '700 17px system-ui, sans-serif', NEON.white, 0);
  // how to play panel
  ctx.save();
  ctx.fillStyle = 'rgba(12,5,38,0.9)';
  ctx.strokeStyle = NEON.violet; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(W / 2 - 320, H / 2 + 62, 640, 132, 12); ctx.fill(); ctx.stroke();
  ctx.fillStyle = NEON.white;
  ctx.font = '700 16px system-ui, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  const lines = [
    '◀ ▶ / MOUSE / TOUCH — move the paddle',
    'SPACE / CLICK — launch ball · fire laser',
    'P — pause      M — mute      R — restart',
    'Power-ups:  M multi-ball · L laser · W wide · S slow-mo · ♥ life',
  ];
  lines.forEach((l, i) => ctx.fillText(l, W / 2 - 300, H / 2 + 78 + i * 28));
  ctx.restore();
  // blinking start + best
  const blink = Math.sin(state.time * 4) > -0.2;
  if (blink) centerText('▶ CLICK OR PRESS SPACE TO PLAY ◀', H / 2 + 232, '800 22px system-ui, sans-serif', NEON.yellow, 16);
  if (state.best > 0) centerText('BEST  ' + state.best, H / 2 + 268, '700 18px system-ui, sans-serif', NEON.cyan, 0);
  // decorative bricks + ball on the title
  ctx.save();
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = ROW_COLORS[i % ROW_COLORS.length];
    glow(ROW_COLORS[i % ROW_COLORS.length], 10);
    ctx.beginPath(); ctx.roundRect(120 + i * 92, 96, 76, 22, 5); ctx.fill();
  }
  ctx.restore();
}

function drawPaused() {
  ctx.save();
  ctx.fillStyle = 'rgba(5,1,15,0.72)';
  ctx.fillRect(0, 0, W, H);
  centerText('PAUSED', H / 2 - 20, '900 64px system-ui, sans-serif', NEON.cyan, 24);
  centerText('P / ESC to resume · R to restart', H / 2 + 44, '700 18px system-ui, sans-serif', NEON.white, 0);
  ctx.restore();
}

function drawGameOver() {
  ctx.save();
  ctx.fillStyle = 'rgba(5,1,15,0.78)';
  ctx.fillRect(0, 0, W, H);
  centerText('GAME OVER', H / 2 - 130, '900 72px system-ui, sans-serif', NEON.red, 28);
  centerText('WAVE ' + state.wave + ' REACHED', H / 2 - 58, '800 22px system-ui, sans-serif', NEON.cyan, 0);
  centerText('SCORE  ' + state.score, H / 2 - 8, '800 34px system-ui, sans-serif', NEON.white, 12);
  centerText('BEST  ' + state.best, H / 2 + 36, '800 24px system-ui, sans-serif', NEON.yellow, 0);
  const blink = Math.sin(state.time * 4) > -0.2;
  if (blink) centerText('PRESS R OR CLICK FOR INSTANT RESTART', H / 2 + 96, '800 20px system-ui, sans-serif', NEON.green, 12);
  ctx.restore();
}

function render() {
  ctx.save();
  if (state.shake > 0) ctx.translate(rr(-state.shake, state.shake) * 0.5, rr(-state.shake, state.shake) * 0.5);
  drawBackground();
  if (state.mode === 'title') {
    drawHUD();
    drawTitle();
  } else {
    drawHUD();
    drawBricks();
    drawBoss();
    drawPowers();
    drawLasers();
    drawPaddle();
    drawBalls();
    drawParts();
    drawBanner();
    if (state.mode === 'paused') drawPaused();
    if (state.mode === 'gameover') drawGameOver();
  }
  ctx.restore();
  if (state.flash > 0) {
    ctx.save();
    ctx.globalAlpha = state.flash * 0.35;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

// ---- staged shots for screenshots -----------------------------------------
function stageShot() {
  if (SHOT === 'play') {
    resetGame();
    state.banner = ''; state.bannerUntil = 0;
    state.bricks = brickLayout(3);
    state.balls = [newBall(), newBall()];
    state.balls[0].x = W / 2 - 60; state.balls[0].y = 380; state.balls[0].vx = 180; state.balls[0].vy = -260; state.balls[0].stuck = false;
    state.balls[1].x = W / 2 + 90; state.balls[1].y = 430; state.balls[1].vx = -220; state.balls[1].vy = -240; state.balls[1].stuck = false;
    state.score = 4850; state.comboMax = 4; state.combo = 12; state.wave = 3; state.lives = 3;
    state.paddle.w = 160; state.laserUntil = state.time + 6;
    state.powers = [{ x: 300, y: 420, vy: 130, type: POWER_TYPES[0], w: 30, h: 16 }];
    burst(480, 200, NEON.magenta, 20, 260);
    burst(620, 260, NEON.cyan, 14, 220);
  } else if (SHOT === 'boss') {
    resetGame();
    state.wave = 5;
    state.bricks = brickLayout(5);
    state.boss = { x: W / 2 + 60, y: 190, w: 150, h: 64, hp: 9, maxHp: 19, dir: 1, color: NEON.red };
    state.balls = [newBall()];
    state.balls[0].x = W / 2; state.balls[0].y = 300; state.balls[0].vx = 120; state.balls[0].vy = -280; state.balls[0].stuck = false;
    state.score = 12400; state.comboMax = 6; state.wave = 5; state.lives = 2;
    state.banner = '⚠ MINI-BOSS — SMASH THE PLASMA CORE ⚠';
    state.bannerUntil = state.time + 30;
    burst(560, 190, NEON.red, 24, 300);
  } else if (SHOT === 'end') {
    resetGame();
    state.banner = ''; state.bannerUntil = 0;
    state.score = 18250; state.wave = 6; state.lives = 0; state.best = 18250;
    state.mode = 'gameover';
    state.bricks = brickLayout(6);
  } else {
    // start: title screen with a demo grid behind it
    state.bricks = brickLayout(1);
    state.mode = 'title';
  }
  render();
}

// ---- main loop -------------------------------------------------------------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000 || 0.016);
  last = now;
  if (!SHOT) { update(dt); render(); }
  requestAnimationFrame(frame);
}

if (SHOT) {
  stageShot();
} else {
  state.bricks = brickLayout(1);
  state.mode = 'title';
  requestAnimationFrame(frame);
}
