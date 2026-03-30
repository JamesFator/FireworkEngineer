# Firework Engineer — CLAUDE.md

## Running the Project

```bash
python3 server.py        # Starts dev server on http://localhost:8080
```

Open `http://localhost:8080` in a browser. Tests at `http://localhost:8080/tests.html` (check browser console for results).

No build step — pure ES modules loaded directly by the browser.

## ES Module Cache Busting

Browsers aggressively cache ES modules. When you change any JS file, **you must bump the version query parameter** in `index.html` for both JS and CSS:

```html
<link rel="stylesheet" href="css/style.css?v=2">
<script type="module" src="js/main.js?v=33"></script>
```

Increment the number after each change. `location.reload(true)` and hard refresh do NOT bust ES module caches. This is the single most common gotcha in this project.

## Architecture Quick Reference

- **Two-grid system**: Design on 250x250, launch copies shell into a right-sized tall world (height determined by pre-simulation)
- **Design phase**: Fully static — no physics, no gravity, purely a drawing tool with multiple tools (brush, circle, square, fill) and undo/redo
- **Launch phase**: All physics activate — fire spread, combustion, gas pressure, rigid body movement, detonation, particle ejection
- **Rigid bodies** (`rigidBody.js`): Connected cardboard cells detected via flood-fill each tick, move as a unit (translation only, no rotation). Interior contents move with the shell.
- **Pressure** (`pressure.js`): Region-based, not fluid sim. Enclosed regions split into independent sub-chambers via BFS. Pressure = gas density. Open-bottom nozzle provides thrust. Overpressure flags the group for detonation.
- **Detonation** (`simulation.js:detonateGroups`): When a group is flagged (by sparkle ignition or pressure rupture), ALL cardboard is destroyed into debris particles and ALL enclosed sparkles are ejected radially. Debris and sparkles inherit the shell's velocity.
- **Free particles** (`particles.js`): Post-explosion sparkles and cardboard debris become floating-point particles with continuous gravity, drag, and additive-blend glow.
- **Camera** (`camera.js`): Fixed launch view showing ground to peak (determined by pre-sim). Design view adjusts viewport for square cells based on canvas aspect ratio.
- **Pre-simulation** (`main.js:preSimulate`): Runs headless on a 6000-tall grid to measure peak velocity or detect burst, then extrapolates full trajectory height analytically. Sizes the real launch grid and sets fixed camera bounds.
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

## Detonation System

Two paths trigger detonation (full shell destruction):

1. **Sparkle ignition** (`explodeSparkle`): When a sparkle ignites inside a shell, it marks the enclosing group for detonation. The sparkle heats adjacent cardboard and sparkles but does NOT break cardboard directly.
2. **Pressure rupture** (`checkRupture`): When internal pressure exceeds `CARDBOARD_STRENGTH / group.mass`, the group is flagged for detonation.

Both paths set `group.pendingDetonation = true`. The `detonateGroups()` method then:
- Converts all group cardboard to debris particles (orange embers, short lifetime)
- Ejects all enclosed sparkles as radial free particles
- Both debris and sparkles inherit the shell's velocity + radial outward spread
- Sets `hasRuptured = true` to disable further pressure thrust

**Tick ordering matters**: `detonateGroups()` runs AFTER `pressure.update()` so that pressure-triggered detonations are processed in the same tick. Groups are rebuilt each tick, so flags set in one step must be consumed before the next `updateRegion` call.

## Gameplay Balance: Bombs vs Rockets

`CARDBOARD_STRENGTH = 40` means thin shells (1-2 cells thick) rupture easily from internal pressure. Players must build thick-walled tubes for the thrust phase, or their rocket becomes a bomb. The Bomb prebuilt demonstrates this: a sealed 1-cell-thick box of powder detonates on the pad.

| Shell thickness | Behavior |
|----------------|----------|
| 1 cell | Ruptures almost immediately — bomb |
| 2 cells | Can hold briefly, may get some thrust before rupturing |
| 3+ cells | Strong enough for sustained thrust — rocket |

## Key Gotchas

- **Enclosed cell groupId tagging**: Sparkle cells don't get `groupId` from the rigid body system (only cardboard does). The simulation tags enclosed cells with their group's ID during tick step 2 so that `explodeSparkle()` can find the shell center for radial ejection direction.
- **Particles inherit shell velocity**: When sparkles/debris eject, they get the shell's `velX`/`velY` added to their ejection velocity.
- **Active region tracking**: The simulation tracks `activeMinY`/`activeMaxY` for performance. If the firework moves outside the scan region, gas counts read as zero.
- **Sub-region pressure**: Enclosed cells are split into connected sub-regions so tube and bulb get independent pressure.
- **Square cells**: Camera viewport is adjusted to match canvas aspect ratio so grid cells are always square.
- **Pre-sim grid size**: The pre-sim uses a 6000-tall grid (`PRESIM_GRID_HEIGHT`). If burst is detected, actual tracked heights are used. Otherwise, extrapolation from peak velocity: `totalFlight = peakVel² / (2 * RIGID_BODY_GRAVITY)`.

## Physics Tuning

All constants in `js/constants.js`:

| Constant | Value | Purpose |
|----------|-------|---------|
| `RIGID_BODY_GRAVITY` | 0.05 | Gravity on shells |
| `FUSE_PROPAGATION_DELAY` | 6 | Ticks per fuse cell |
| `PRESSURE_FORCE_MULT` | 200 | Scales gas pressure into thrust force |
| `CARDBOARD_STRENGTH` | 40 | Pressure threshold for rupture (per unit mass) |
| `SPARKLE_EJECT_SPEED` | 4.0 | Velocity when sparkles ignite individually |
| `RUPTURE_EJECT_SPEED` | 4.0 | Velocity of debris/sparkles during detonation |

These interact with each other. Changing one usually requires re-tuning others. Test both the Star Burst (should fly then burst) and the Bomb (should rupture on pad) after any physics change.

## Testing Approach

Prefer testing in the actual browser window over the automated test suite. Test both prebuilts:
- **Star Burst**: Thrust lifts shell, camera shows full trajectory, burst fires near peak, sparkles + debris eject radially
- **Bomb**: Sealed box ruptures on the pad from pressure, debris sprays outward at ground level

The test suite (`tests.html`) covers 112 tests: grid mechanics, rigid bodies, pressure, particles, simulation integration, drawing tools, undo/redo, shell destruction verification, and radial sparkle ejection.
