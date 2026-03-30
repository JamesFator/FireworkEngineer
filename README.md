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

### Drawing Tools

| Tool | How to Use |
|------|-----------|
| **Brush** | Freehand painting. Click and drag to draw. |
| **Circle** | Click and drag from one corner to the opposite corner. A circle is inscribed in the bounding box. |
| **Square** | Click and drag from one corner to the opposite corner. Draws a rectangle border. |
| **Fill** | Click inside an enclosed area to flood-fill it with the selected material. Won't fill areas that aren't fully enclosed. |

The brush size controls wall thickness for Circle and Square tools. It's disabled for the Fill tool. Press **Esc** to cancel an in-progress shape.

**Undo/Redo** — Click the toolbar buttons or use **Ctrl+Z** / **Ctrl+Shift+Z** (up to 10 steps).

### Pre-built Designs

Click **Pre-builts** for ready-made fireworks:

- **Simple Rocket** — Basic tube with powder and a fuse.
- **Star Burst** — Two-phase firework: a powder-filled tube launches the shell upward, then a burst charge in the bulb detonates the sparkles at peak altitude.
- **Bomb** — A sealed thin-walled box of powder. Demonstrates what happens when you don't build thick enough walls — it ruptures on the pad instead of flying.
- **Test Rocket** — Minimal design used by the test suite.

### Launch Phase

Click **Launch!** to simulate. The game:

1. Runs a fast headless pre-simulation (~4s) to predict the trajectory height
2. Places your shell in a launch tube sized to fit the full flight
3. Sets a fixed camera showing ground to peak altitude
4. Auto-ignites the lowest fuse cell and runs the physics simulation
5. Fuse burns, powder ignites, gas builds pressure, the shell lifts off
6. If pressure exceeds shell strength or sparkles chain-react, the shell detonates — cardboard becomes burning debris and sparkles fly outward radially

**Tip:** Thin-walled shells will rupture from pressure before generating enough thrust to fly. Build thicker walls (2-3 cells) for the tube portion, or your rocket becomes a bomb!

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
    ├── ui.js           # Toolbar, drawing tools, undo/redo, cursor overlays
    ├── tools.js        # Shape computation (circle/square) and flood fill
    ├── prebuilts.js    # Pre-made firework designs
    └── tests.js        # Automated test suite (112 tests)
```

### Key Systems

**Two-Grid System** — Design happens on a 250x250 grid. On launch, a pre-simulation determines trajectory height, then the shell is copied into a right-sized launch world with a launch tube and ground.

**Rigid Bodies** — Connected cardboard cells are detected via flood-fill each tick and move as a unit (translation only). Interior contents (powder, sparkles, gas) move with the shell.

**Pressure** — Gas produced by burning powder fills enclosed regions. Pressure = gas density. Force is applied to enclosing walls. An open-bottom nozzle provides thrust (gas vents downward, shell pushes upward). Enclosed regions are split into independent sub-chambers so a tube and bulb get separate pressure. Overpressure triggers detonation.

**Detonation** — When sparkles ignite inside a shell or pressure exceeds the shell's strength, the entire shell detonates: all cardboard becomes burning debris particles and all enclosed sparkles eject radially. Both debris and sparkles inherit the shell's momentum. This is a single coordinated event, not a gradual breakage.

**Free Particles** — Sparkles and cardboard debris become floating-point particles with continuous gravity, drag, and additive-blend glow rendering. Sparkles last ~120 ticks; debris burns up in ~20 ticks.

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
