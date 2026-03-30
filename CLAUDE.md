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
<script type="module" src="js/main.js?v=23"></script>
```

Increment the number after each change. `location.reload(true)` and hard refresh do NOT bust ES module caches. This is the single most common gotcha in this project.

## Architecture Quick Reference

- **Two-grid system**: Design on 250x250, launch copies shell into a right-sized tall world (height determined by pre-simulation)
- **Design phase**: Fully static — no physics, no gravity, purely a drawing tool with multiple tools (brush, circle, square, fill) and undo/redo
- **Launch phase**: All physics activate — fire spread, combustion, gas pressure, rigid body movement, particle ejection
- **Rigid bodies** (`rigidBody.js`): Connected cardboard cells detected via flood-fill each tick, move as a unit (translation only, no rotation). Interior contents move with the shell.
- **Pressure** (`pressure.js`): Region-based, not fluid sim. Enclosed regions split into independent sub-chambers via BFS. Pressure = gas density. Open-bottom nozzle provides thrust.
- **Free particles** (`particles.js`): Post-explosion sparkles leave the grid and become floating-point particles with continuous gravity, drag, and additive-blend glow.
- **Camera** (`camera.js`): Fixed launch view showing ground to peak (determined by pre-sim). Design view adjusts viewport for square cells based on canvas aspect ratio.
- **Pre-simulation** (`main.js:preSimulate`): Runs headless on a 6000-tall grid (~4s) to measure peak velocity, then extrapolates full trajectory height analytically. Sizes the real launch grid and sets fixed camera bounds.
- **Tools** (`tools.js`): Shape computation (circle/square outlines) and flood fill algorithm, separated from UI for testability.
- **Prebuilts** (`prebuilts.js`): Pre-made firework designs as pure functions that take a grid parameter.

## Drawing Tools

The design phase has four tools, selectable from the toolbar:

| Tool | Behavior |
|------|----------|
| **Brush** | Freehand paint. Bresenham interpolation for smooth strokes. Circular brush (cells are square via viewport fix). |
| **Circle** | Click-drag corner-to-corner. Circle inscribed in the bounding box. Wall thickness = brush size. |
| **Square** | Click-drag corner-to-corner. Rectangle border with thickness = brush size. |
| **Fill** | Flood-fill enclosed regions. Rejects fills that would reach the grid edge (prevents filling the whole world). |

- Brush size is greyed out for the Fill tool.
- Esc cancels an in-progress shape drag.
- Shape preview renders as semi-transparent overlay without modifying the grid.
- Each tool has a custom SVG cursor (circle outline, square outline, paint bucket).
- Undo/Redo: up to 10 snapshots, Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y).

## Two-Phase Firework (Star Burst)

The Star Burst design demonstrates a realistic two-phase firework:

1. **Launch**: External fuse burns through ground (unsealing nozzle), tube powder ignites, gas pressure builds, thrust lifts shell
2. **Burst**: Heat from tube burns through cardboard barrier into bulb, bulb fuse reaches burst charge, sparkles explode outward radially

Critical implementation detail: A `hasRuptured` flag in `simulation.js` prevents the burst charge's gas from creating secondary thrust in shell fragments. When any cardboard breaks (from pressure rupture OR sparkle chain-reaction), `hasRuptured` is set and all gas is cleared immediately.

## Key Gotchas

- **Sparkle chain-reaction vs pressure rupture**: Shells can break from either mechanism. Both paths must set `hasRuptured = true` — the flag in `explodeSparkle()` was a hard-won fix.
- **Enclosed cell groupId tagging**: Sparkle cells don't get `groupId` from the rigid body system (only cardboard does). The simulation tags enclosed cells with their group's ID during tick step 2 so that `explodeSparkle()` can find the shell center for radial ejection direction. Without this, all sparkles eject at angle 0 (rightward).
- **Particles inherit shell velocity**: When sparkles eject, they get the shell's `velX`/`velY` added to their ejection velocity. Without this, sparkles trail behind a still-moving shell.
- **Active region tracking**: The simulation tracks `activeMinY`/`activeMaxY` for performance. If the firework moves outside the scan region, gas counts read as zero. Always track the actual group position.
- **Sub-region pressure**: Enclosed cells are split into connected sub-regions so tube and bulb get independent pressure. Don't assume one pressure value per group.
- **Damping**: Rigid body velocity damping is very light (0.999). Heavy damping (0.99) kills momentum and prevents proper flight.
- **Square cells**: Camera viewport is adjusted to match canvas aspect ratio so grid cells are always square. Without this, brushes paint ovals and circles render as ellipses.
- **Pre-sim grid size**: The pre-sim uses a 6000-tall grid (`PRESIM_GRID_HEIGHT`). The shell may exit the top before bursting, so the pre-sim extrapolates from peak velocity: `totalFlight = peakVel² / (2 * RIGID_BODY_GRAVITY)`. The real launch grid is then sized to `totalHeight * 1.3 + 200` to ensure the full trajectory fits.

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

Prefer testing in the actual browser window over the automated test suite. Launch the Star Burst and visually verify: thrust lifts the shell, camera follows it upward, burst fires near peak altitude, sparkles explode outward radially without secondary thrust, particles fade naturally.

The test suite (`tests.html`) covers grid mechanics, rigid bodies, pressure, particles, simulation integration, drawing tools (brush, circle, square, fill), undo/redo, and the Star Burst E2E test including radial sparkle ejection verification.
