# Firework Engineer

A browser-based falling-sand-style game where you design firework cross-sections and simulate their launch and explosion. Paint materials onto a grid to build a firework shell, then hit Launch to watch the physics engine simulate ignition, thrust, flight, and burst.

## How to Run

**No build step required** — just a local HTTP server for ES modules.

```bash
# Start the dev server (Python 3)
python3 server.py
```

Then open **http://localhost:8080** in your browser.

To run the test suite, open **http://localhost:8080/tests.html** and check the browser console.

## How to Play

### Design Phase

Paint materials onto the 250x250 grid to build a firework shell:

| Material | Purpose |
|----------|---------|
| **Cardboard** | Structural shell walls. Forms rigid bodies that move as a unit. |
| **Black Powder** | Propellant. Burns fast, produces gas that builds pressure. |
| **Fuse** | Timing control. Burns slowly cell-by-cell to delay ignition. |
| **Fire** | Ignition source. Instantly hot — lights adjacent fuse/powder. |
| **Red/Green/Blue/Gold Sparkle** | Payload. Converts to glowing free particles when the shell bursts. |
| **Eraser** | Removes cells. |

Use the brush size buttons (1, 3, 5, 9) to paint faster. Right-click or Shift+click to erase.

### Pre-built Designs

Click **Pre-builts** for ready-made fireworks:

- **Simple Rocket** — Basic tube with powder and a fuse.
- **Star Burst** — Two-phase firework: a powder-filled tube launches the shell upward, then a burst charge in the bulb detonates the sparkles at peak altitude.
- **Test Rocket** — Minimal design used by the test suite.

### Launch Phase

Click **Launch!** to simulate. The game:

1. Places your shell in a launch tube near the bottom of a tall world
2. Auto-ignites the lowest fuse cell
3. Runs the physics simulation — fuse burns, powder ignites, gas builds pressure, the shell lifts off
4. Camera tracks the firework upward
5. If pressure exceeds shell strength or sparkles chain-react, the shell bursts and sparkles fly outward

Click **Reset** to return to the design grid.

## Architecture

Pure JavaScript ES modules, no dependencies, no build step. HTML5 Canvas rendering.

```
FireworkEngineer/
├── index.html          # Entry point
├── tests.html          # Test suite runner
├── server.py           # Dev server with no-cache headers
├── css/
│   └── style.css       # Toolbar and canvas styling
└── js/
    ├── main.js         # Game loop, Design/Launch state machine
    ├── constants.js    # Grid sizes, material IDs, physics tuning knobs
    ├── materials.js    # Material property table (density, ignition, color)
    ├── grid.js         # Grid class — parallel typed arrays for performance
    ├── simulation.js   # Core tick: fire spread, combustion, gravity, gas
    ├── rigidBody.js    # Connected-component detection, group movement
    ├── pressure.js     # Enclosed-region detection, pressure/thrust, rupture
    ├── particles.js    # Free-flying sparkle particle system
    ├── renderer.js     # Canvas rendering — ImageData for grid, additive blend for particles
    ├── camera.js       # Viewport management and firework tracking
    ├── ui.js           # Toolbar, brush, mouse handlers, pre-built designs
    └── tests.js        # Automated test suite
```

### Key Systems

**Two-Grid System** — Design happens on a 250x250 grid. On launch, the shell is copied into a 250x25000 tall world with a launch tube and ground.

**Rigid Bodies** — Connected cardboard cells are detected via flood-fill each tick and move as a unit (translation only). Interior contents (powder, sparkles, gas) move with the shell.

**Pressure** — Gas produced by burning powder fills enclosed regions. Pressure = gas density. Force is applied to enclosing walls. An open-bottom nozzle provides thrust (gas vents downward, shell pushes upward). Enclosed regions are split into independent sub-chambers so a tube and bulb get separate pressure.

**Free Particles** — When sparkles ignite (from heat or chain reaction), they leave the grid and become floating-point particles with continuous gravity, drag, and additive-blend glow rendering. Particles inherit the shell's velocity at the moment of ejection.

### Two-Phase Firework Design (Star Burst)

The Star Burst demonstrates a realistic two-phase firework:

1. **Launch phase** — External fuse burns through the ground (unsealing the nozzle), tube powder ignites, gas pressure builds, and thrust lifts the shell skyward.
2. **Burst phase** — A cardboard barrier separates the tube from the bulb. Heat from the tube fuse slowly burns through the barrier, igniting the bulb fuse, which reaches the burst charge. The burst charge detonates the sparkles outward. Timing is tuned so the burst fires near peak altitude.

A rupture flag prevents the burst charge's gas from creating unwanted secondary thrust in shell fragments.

## Physics Tuning

Key constants in `js/constants.js`:

| Constant | Purpose |
|----------|---------|
| `RIGID_BODY_GRAVITY` | Gravity on rigid body shells |
| `PARTICLE_GRAVITY` | Gravity on free sparkle particles |
| `PRESSURE_FORCE_MULT` | Scales gas pressure into force on walls/nozzle |
| `FUSE_PROPAGATION_DELAY` | Ticks per fuse cell — controls burn speed |
| `CARDBOARD_STRENGTH` | Pressure threshold for shell rupture |
| `SPARKLE_EJECT_SPEED` | Outward velocity when sparkles burst |
| `SPARKLE_LIFETIME` | Ticks before free particles fade |

## License

MIT
