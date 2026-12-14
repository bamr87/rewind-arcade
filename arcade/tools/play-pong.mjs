// Headless checks for Pong: drives the real game class through its rules with
// a mock canvas — the title and serve, wall and paddle bounces, no paddle
// tunnelling at top speed under the engine's 50 ms dt cap, which keys move which
// paddle in each mode, and whole matches won and lost with their scores. Run
// with `npm run play:pong`; exits non-zero on any failure.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DT = 1 / 60;
const DT_CAP = 0.05; // useGameEngine clamps every frame's dt to this

function mock2d() {
  const noop = () => mock2d;
  return new Proxy(
    { canvas: { width: 840, height: 480 } },
    {
      get: (target, prop) => (prop in target ? target[prop] : noop),
      set: (target, prop, value) => {
        target[prop] = value;
        return true;
      },
    },
  );
}

function host(config) {
  let best = 0;
  const h = {
    ctx: mock2d(),
    config,
    audio: { muted: true, ensure() {}, tone() {}, arp() {} },
    now: () => 0,
    hud: null,
    overlay: null,
    submitted: [],
    setHud: (m) => {
      h.hud = m;
    },
    setOverlay: (m) => {
      h.overlay = m;
    },
    submitScore: (n) => {
      const record = n > best;
      if (record) best = n;
      h.submitted.push({ score: n, record });
      return record;
    },
    getBest: () => best,
  };
  return h;
}

function start(Pong, config) {
  const h = host(config);
  const game = new Pong(h);
  game.onAction('start');
  return { game, h };
}

/** Put the ball at (x, y) moving at (vx, vy), past the serve pause. */
function place(game, x, y, vx, vy) {
  Object.assign(game.ball, { x, y, vx, vy });
  game.serveT = 0;
}

/** Run up to `seconds` of frames, letting `bot` act before each one; stops when the match ends. */
function run(game, seconds, dt, bot) {
  const frames = Math.ceil(seconds / dt);
  for (let i = 0; i < frames && game.snapshot().phase === 'playing'; i++) {
    if (bot) bot(game);
    game.update(dt);
    if (i % 6 === 0) game.render();
  }
}

/** Left-paddle bot: keep the paddle centred on the ball through the pointer hook. */
const tracker = (game) => game.onPointerMove({ x: 0, y: game.snapshot().ball.y, button: 0 });

async function main() {
  const vite = await createServer({
    root,
    configFile: false,
    cacheDir: path.join(os.tmpdir(), 'vite-play-pong'),
    server: { middlewareMode: true },
    appType: 'custom',
  });
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail });
  try {
    const { Pong } = await vite.ssrLoadModule('/src/games/pong/game.ts');
    const W = 840;
    const H = 480;

    /* ------------------------------ title ------------------------------ */
    {
      const h = host({});
      const game = new Pong(h);
      game.render();
      const s = game.snapshot();
      check('title', h.overlay?.variant === 'menu' && s.phase === 'menu' && s.winScore === 7 && s.mode === 'ai', `overlay=${h.overlay?.variant} phase=${s.phase} winScore=${s.winScore} mode=${s.mode}`);
    }

    /* ------------------------------ serve ------------------------------ */
    {
      const { game, h } = start(Pong, {});
      const s = game.snapshot();
      const speed = Math.hypot(s.ball.vx, s.ball.vy);
      const held = { ...s.ball };
      game.update(0.3); // inside the 0.55 s serve pause: the ball must not move
      const still = game.snapshot().ball.x === held.x && game.snapshot().ball.y === held.y;
      check('serve', s.phase === 'playing' && h.overlay === null && Math.abs(speed - 340) < 1e-6 && s.ball.x === W / 2 && still && h.hud?.badge === 'VS CPU', `phase=${s.phase} speed=${speed.toFixed(1)} heldDuringPause=${still} badge=${h.hud?.badge}`);
    }

    /* --------------------------- wall bounce --------------------------- */
    {
      const { game } = start(Pong, { mode: 'two' });
      place(game, W / 2, 30, 0, -300);
      run(game, 0.2, DT);
      const top = game.snapshot().ball;
      place(game, W / 2, H - 30, 0, 300);
      run(game, 0.2, DT);
      const bottom = game.snapshot().ball;
      check('wall-bounce', top.vy > 0 && top.y - top.r >= 8 && bottom.vy < 0 && bottom.y + bottom.r <= H - 8, `top vy=${top.vy} bottom vy=${bottom.vy}`);
    }

    /* --------------------------- paddle bounce -------------------------- */
    {
      const { game } = start(Pong, { mode: 'two' });
      const s0 = game.snapshot();
      const mid = s0.leftY + s0.paddleH / 2;
      place(game, 200, mid, -340, 0);
      run(game, 1, DT);
      const s = game.snapshot();
      check('paddle-bounce', s.ball.vx > 340 && s.rightScore === 0 && s.leftScore === 0, `vx=${s.ball.vx.toFixed(1)} (speeds up off the paddle) score=${s.leftScore}-${s.rightScore}`);
    }

    /* ------------------------- no tunnelling ---------------------------- */
    // The fastest ball (560 px/s) at the 50 ms dt cap travels 28 px a frame,
    // more than the 26 px (paddle width + ball diameter) in which it overlaps a
    // paddle. Try every starting phase against both paddles.
    {
      let misses = 0;
      const tried = [];
      for (const side of [-1, 1]) {
        for (let off = 0; off < 28; off++) {
          const { game } = start(Pong, { mode: 'two' });
          const s0 = game.snapshot();
          const paddleY = (side < 0 ? s0.leftY : s0.rightY) + s0.paddleH / 2;
          place(game, side < 0 ? 300 + off : W - 300 - off, paddleY, side * 560, 0);
          run(game, 1, DT_CAP);
          const s = game.snapshot();
          if (s.leftScore + s.rightScore > 0 || Math.sign(s.ball.vx) === side) {
            misses++;
            tried.push(`${side < 0 ? 'L' : 'R'}${off}`);
          }
        }
      }
      check('no-tunnelling', misses === 0, `top-speed ball through a paddle at dt=${DT_CAP}: ${misses}/56${tried.length ? ` (${tried.slice(0, 8).join(' ')})` : ''}`);
    }

    /* ----------------------------- controls ----------------------------- */
    {
      const ai = start(Pong, { mode: 'ai' }).game;
      const y0 = ai.snapshot().leftY;
      ai.onKey('ArrowUp', true);
      ai.update(0.1);
      const aiMoved = ai.snapshot().leftY < y0;

      const two = start(Pong, { mode: 'two' }).game;
      const l0 = two.snapshot().leftY;
      const r0 = two.snapshot().rightY;
      two.onKey('ArrowUp', true);
      two.update(0.1);
      const arrowsRight = two.snapshot().leftY === l0 && two.snapshot().rightY < r0;
      two.onKey('ArrowUp', false);
      two.onKey('KeyS', true);
      two.update(0.1);
      const wsLeft = two.snapshot().leftY > l0;
      check('controls', aiMoved && arrowsRight && wsLeft, `solo arrows move P1=${aiMoved} two-player arrows move only P2=${arrowsRight} W/S move P1=${wsLeft}`);
    }

    /* ------------------------------ matches ----------------------------- */
    {
      // Won: the left paddle tracks the ball; P2 parks at the top and never moves.
      const { game, h } = start(Pong, { mode: 'two', winScore: 3 });
      game.onKey('ArrowUp', true);
      run(game, 600, DT_CAP, tracker);
      const s = game.snapshot();
      const sub = h.submitted.at(-1);
      check('match-won', s.phase === 'win' && s.leftScore === 3 && h.overlay?.variant === 'win' && sub?.score === 350 && sub.record, `phase=${s.phase} ${s.leftScore}-${s.rightScore} submitted=${JSON.stringify(h.submitted)}`);

      // Rematch from the result panel resets the table.
      game.onAction('start');
      const r = game.snapshot();
      check('rematch', r.phase === 'playing' && r.leftScore === 0 && r.rightScore === 0 && h.overlay === null, `phase=${r.phase} ${r.leftScore}-${r.rightScore}`);
    }
    {
      // Lost: the left paddle hides in the top corner against the CPU.
      const { game, h } = start(Pong, { mode: 'ai', winScore: 3, ai: 100 });
      run(game, 600, DT, (g) => g.onPointerMove({ x: 0, y: 0, button: 0 }));
      const s = game.snapshot();
      const sub = h.submitted.at(-1);
      check('match-lost', s.phase === 'lose' && s.rightScore === 3 && h.overlay?.variant === 'lose' && sub?.score === s.leftScore * 100, `phase=${s.phase} ${s.leftScore}-${s.rightScore} submitted=${JSON.stringify(h.submitted)}`);
      game.onAction('menu');
      check('title-return', game.snapshot().phase === 'menu' && h.overlay?.variant === 'menu', `phase=${game.snapshot().phase}`);
    }
  } finally {
    await vite.close();
  }

  let failed = 0;
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  ${r.detail}`);
    if (!r.ok) failed++;
  }
  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exitCode = 1;
  } else {
    console.log('\nPong checks ok');
  }
}

await main();
