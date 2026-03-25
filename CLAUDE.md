# Firework Engineer — CLAUDE.md

## Running the Project

```bash
python3 server.py        # Starts dev server on http://localhost:8080
```

Open `http://localhost:8080` in a browser. Tests at `http://localhost:8080/tests.html` (check browser console for results).

No build step — pure ES modules loaded directly by the browser.

## ES Module Cache Busting

Browsers aggressively cache ES modules. When you change any JS file, **you must bump the version query parameter** in `index.html`:

```html
<script type="module" src="js/main.js?v=7"></script>
```

Increment the number after each change. `location.reload(true)` and hard refresh do NOT bust ES module caches. This is the single most common gotcha in this project.

## Architecture Quick Reference

- **Two-grid system**: Design on 250x250, launch copies shell into 250x25000 tall world
- **Design phase**: Fully static — no physics, no gravity, purely a drawing tool
- **Launch phase**: All physics activate — fire spread, combustion, gas pressure, rigid body movement, particle ejection
- **Rigid bodies** (`rigidBody.js`): Connected cardboard cells detected via flood-fill each tick, move as a unit (translation only, no rotation). Interior contents move with the shell.
- **Pressure** (`pressure.js`): Region-based, not fluid sim. Enclosed regions split into independent sub-chambers via BFS. Pressure = gas density. Open-bottom nozzle provides thrust.
- **Free particles** (`particles.js`): Post-explosion sparkles leave the grid and become floating-point particles with continuous gravity, drag, and additive-blend glow.
- **Camera** (`camera.js`): Tracks the firework upward during launch with smooth lerp.

## Two-Phase Firework (Star Burst)

The Star Burst design demonstrates a realistic two-phase firework:

1. **Launch**: External fuse burns through ground (unsealing nozzle), tube powder ignites, gas pressure builds, thrust lifts shell
2. **Burst**: Heat from tube burns through cardboard barrier into bulb, bulb fuse reaches burst charge, sparkles explode outward

Critical implementation detail: A `hasRuptured` flag in `simulation.js` prevents the burst charge's gas from creating secondary thrust in shell fragments. When any cardboard breaks (from pressure rupture OR sparkle chain-reaction), `hasRuptured` is set and all gas is cleared immediately.

## Key Gotchas

- **Sparkle chain-reaction vs pressure rupture**: Shells can break from either mechanism. Both paths must set `hasRuptured = true` — the flag in `explodeSparkle()` was a hard-won fix.
- **Particles inherit shell velocity**: When sparkles eject, they get the shell's `velX`/`velY` added to their ejection velocity. Without this, sparkles trail behind a still-moving shell.
- **Active region tracking**: The simulation tracks `activeMinY`/`activeMaxY` for performance. If the firework moves outside the scan region, gas counts read as zero. Always track the actual group position.
- **Sub-region pressure**: Enclosed cells are split into connected sub-regions so tube and bulb get independent pressure. Don't assume one pressure value per group.
- **Damping**: Rigid body velocity damping is very light (0.999). Heavy damping (0.99) kills momentum and prevents proper flight.

## Physics Tuning

All constants in `js/constants.js`. The current values are carefully tuned so that the Star Burst's burst fires near peak altitude:

| Constant | Purpose |
|----------|---------|
| `RIGID_BODY_GRAVITY` | Gravity on shells — lower = higher flight, later peak |
| `FUSE_PROPAGATION_DELAY` | Ticks per fuse cell — higher = slower fuse, later burst |
| `PRESSURE_FORCE_MULT` | Scales gas pressure into wall/nozzle force |
| `CARDBOARD_STRENGTH` | Pressure threshold for shell rupture |
| `SPARKLE_EJECT_SPEED` | Outward velocity when sparkles burst |

These interact with each other. Changing one usually requires re-tuning others. Test the Star Burst end-to-end after any physics constant change.

## Testing Approach

Prefer testing in the actual browser window over the automated test suite. Launch the Star Burst and visually verify: thrust lifts the shell, camera follows it upward, burst fires near peak altitude, sparkles explode outward without secondary thrust, particles fade naturally.

The test suite (`tests.html`) covers basic mechanics but the visual end-to-end test is the real validation.
