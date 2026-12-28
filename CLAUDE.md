# Firework Engineer: notes for working on the code

## Run and test

```bash
python3 server.py      # http://localhost:8080
node js/tests.js       # whole suite, a few seconds, exit code 1 on failure
node js/tests/flight.js   # one file on its own
```

`tests.html` runs the same files in the browser and shows the result on the page. No build step, no dependencies, no network assets. Needs Node 22.7 or later, which runs these modules without a `package.json`.

After a physics or design change, also fly it in a real browser. The tests know if a burst is on time, not if it looks good. `window.__game.startLaunch({ seed: 3, wind: 0 })` in the console gives a repeatable flight.

## Module caching gotcha

`index.html` loads `js/main.js?v=N`, but the modules it imports are plain URLs without a version. Bumping `N` only refetches `main.js` itself. A stale `js/physics/world.js` stays stale, and so does everything else it imports.

- `server.py` sends `Cache-Control: no-cache, no-store, must-revalidate` (plus `Pragma` and `Expires`) with every response, so with it a normal reload fetches every module again.
- With any other server, a browser may keep old nested modules. Open dev tools and tick "Disable cache", or clear the site's cache.
- Still bump `?v=` in `index.html` (JS and CSS) and `tests.html` when you change files, so the entry points are fresh everywhere.

## Units

1 cell = 1 world unit = 10 cm. 1 tick = 1/60 s. World y points down, the ground is y = 0, altitude is `-y`. Angles are radians, clockwise on screen. The world has no size limit.

## Architecture

Data flows one way: `Grid` (drawing) -> `World.fromDesign` -> `world.tick()` -> camera, renderer and HUD read the world. The physics never imports the UI, the renderer or the camera.

| File | Job |
|---|---|
| `js/main.js` | Phases, fixed-step loop (60 Hz, at most 8 ticks a frame), time warp, keyboard, passes events on |
| `js/materials.js` | Every part and its burn numbers, plus lookup tables by id for hot loops |
| `js/prebuilts.js` | Ready-made designs: `{ name, desc, fn(grid) }` |
| `js/physics/world.js` | Placement on the pad, tick order, stats, events, exhaust and star particles |
| `js/physics/body.js` | One rigid body: pose, mass, air forces, rail, ground contact |
| `js/physics/combustion.js` | Fire spread, fuses, gas, pressure, thrust, poured stars |
| `js/physics/burst.js` | Breaking a chamber open, throwing stars, freeing pods and stages |
| `js/physics/analysis.js` | Chambers, nozzles, mass, drag centre, splitting a drawing into bodies. Used by the engine and by the Blueprint panel |
| `js/physics/tuning.js` | `T`, all flight model numbers |
| `js/particles.js` | Dense typed arrays, dead entries swapped with the last |
| `js/camera.js` | Editor view and flight framing |
| `js/render/` | WebGL2: sky, bodies as textures, particles, bloom |
| `js/ui/` | Editor, panels, overlay, HUD. `report.js` holds the wording and has no DOM |

### How a flight works

- A drawing splits into **bodies**. Fuse and igniter do not glue bodies together. A fuse that touches several bodies stays on the pad as a static body.
- Each body has its own small grid that never rotates. Only its pose changes, so cells are never resampled.
- A **chamber** is a connected space inside walls. With a way out it is a motor, without one it is a bomb.
- Gas comes from burning cells, leaves through the throats, and `pressure = gas / free volume`. Pressure raises the burn rate. Above the wall limit the chamber bursts.
- A fuse only catches fire from burning grain at its tips. That keeps a fuse running through fuel on time.
- A fuse through a wall leaves gas-tight ash if it leads into a loaded space, and is blown clear if it leads outside or into a nozzle.
- On a burst, stars leave with speed proportional to their distance from the middle, so painted shapes survive. Walls within `BLAST_REACH` cells turn to debris. What still holds together flies on as new bodies.
- A break that throws no stars but frees a loaded stage is **staging** (`ev.staging`). It is not counted as a burst.
- Bodies broken off with nothing left inside are `scrap`. They never affect peak, speed, apogee or the camera.

## Invariants

- Material ids are stored in save files. Append only, never renumber. Save format stays v1.
- Same design, seed and wind give the same flight. Use `world.rng`, never `Math.random`, in physics. Prebuilts use no randomness at all.
- Body cells sit in a grid with an empty border (`MARGIN`), so neighbour lookups need no bounds checks.
- Bump `body.version` whenever `mat` or `glow` changes, or the renderer shows an old texture.
- When mass burns away the centre of mass moves. `refreshMass` shifts `x, y` with it so cells do not jump.
- `stats.burst*` describe the first real burst, `peakAltitude` the flight that carried something.
- Regions are flood-filled with 4 neighbours for gas and 8 for walls. Fire must not slip through the seam between two diagonal wall cells.
- Player-facing text is short, friendly and hints at causes. It does not give numbers or solutions away.

## Tuning

Change geometry before constants, and constants one at a time. They interact.

| Number | Where | Effect |
|---|---|---|
| `gas`, `burn`, `spread` | `materials.js` | Total push, burn time and flame speed of each part |
| `THRUST` | `tuning.js` | Force for a given pressure and throat. Scales every peak |
| `VENT` | `tuning.js` | How fast gas escapes. Higher means less pressure |
| `BURN_B`, `BURN_N` | `tuning.js` | How strongly pressure feeds the fire. Higher makes motors touchier |
| `SIGMA`, `LIMIT_CAP` | `tuning.js` | Wall strength, and the most any casing holds |
| `BELL_BONUS` | `tuning.js` | Extra thrust from a flared nozzle |
| `FIN_GAIN`, `UNSTABLE_SCALE` | `tuning.js` | How much fins steady, how hard a bad balance is punished |
| `LEVER_SOFT` | `tuning.js` | Forgiveness for a nozzle that is a cell off centre |
| `SPIN_DAMP`, `JET_WANDER`, `GUST` | `tuning.js` | Wobble and how fast it dies down |
| `BURST_V`, `BURST_MIN`, `BURST_MAX` | `tuning.js` | Size of a break |
| `POUR` | `tuning.js` | How fast lit stars leave an open chamber |
| `GRAVITY` | `constants.js` | Everything, including fuse timing. Leave it alone if you can |

Targets: Star Burst lights in under 1.5 s and bursts within a second of the top, 4 to 8 s after launch. Good rockets show a thrust to weight between 1 and 20. A tube drawn by an unsteady hand still flies. Bomb goes off on the pad.

## Tests

`js/tests/harness.js` has `suite`, `test`, `ok`, `eq` and `between`. Each file runs alone or through `js/tests.js`.

- `editor.js`: grid, tools, undo, save files, report wording
- `camera.js`: editor view, flight framing, bad input
- `physics.js`: motors, steering, shells, fuses, pods, analysis, speed
- `flight.js`: what each prebuilt promises over several seeds and winds, and beginner drawings
- `physicsDesigns.js`: small designs built in code, shared by the last two

Use ranges, not exact numbers. When you add or change a prebuilt, add its promise to `flight.js`.
