# PLASMA BREAKOUT

A neon Breakout arcade game for the make.fun competition
**best-arcade-game-20261201-2000** ("Make the best arcade game", $100).

## Play

Open `game/index.html` in a browser (or run `node serve.ts` and visit
http://localhost:8080). No build step, no network, no libraries.

- **Move:** mouse, touch drag, or ◀ ▶ / A D
- **Launch ball / fire laser:** Space or click
- **Pause:** P or Esc · **Mute:** M · **Restart:** R

## The game

Bounce the plasma ball off your paddle and smash the brick grid. Chain
brick hits without touching the paddle to raise the combo multiplier (up
to ×8). Every wave brings a denser formation — armored bricks, sliding
mover bricks, new patterns — and every 5th wave is a mini-boss: the
PLASMA CORE, a big drifting brick with its own HP bar.

Falling power-ups: **M** multi-ball, **L** laser paddle, **W** wide paddle,
**S** slow-mo, **♥** extra life. Three lives, escalating ball speed,
particles, screen shake, synthesized sound effects, and a persistent
best score.

## Files

- `game/index.html` — page shell
- `game/src/game.js` — the whole game (canvas, input, physics, rendering)
- `main.ts` — builds `dossier.json` for the make.fun grader
- `serve.ts` — tiny static dev server
- `vendor/makefun-game.ts` — vendored kit library (from the make.fun kit)
- `screenshots/` — staged screenshots (title, action, boss, game over)
