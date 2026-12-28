# Firework Engineer

<p align="center">
  <img src="docs/screenshots/launch.gif" width="640" height="360" alt="A star-shaped firework drawn on the bench, launched, and bursting into a red and gold star">
</p>

Draw a firework in cross-section, light the fuse and see what it does. Nothing flies unless your design makes thrust, and nothing opens at the right moment unless your fuse says so. Working out why is the game.

It runs in the browser with plain JavaScript modules and WebGL2. There is nothing to install or build.

## Run it

```bash
python3 server.py
```

Then open http://localhost:8080. Any static file server works, but opening `index.html` straight from disk does not, because browsers block modules there.

## Screenshots

![Three rockets bursting over the skyline and the lake](docs/screenshots/hero.png)

| ![Editor with the overlay on, showing chambers, nozzle and balance points](docs/screenshots/editor.png)<br>The overlay shows chambers, nozzle and balance | ![The Designs panel with ready-made fireworks](docs/screenshots/designs.png)<br>Ready-made designs to take apart |
|:---:|:---:|
| ![A rocket leaving the pad](docs/screenshots/liftoff.png)<br>Liftoff | ![A burst in the shape of a red and gold star](docs/screenshots/star-burst.png)<br>Star Burst: stars open in the shape you painted |
| ![Purple, blue and silver rings](docs/screenshots/peony.png)<br>Peony | ![Golden trails drooping from a wide burst](docs/screenshots/willow.png)<br>Willow |
| ![Small shells popping inside a larger gold burst](docs/screenshots/pod-shell.png)<br>Pod Shell | ![A gold ring with three triangular pods going off](docs/screenshots/triforce.png)<br>The Triforce |
| ![Stars pouring upward from a tube beside the lake](docs/screenshots/fountain.png)<br>Fountain | ![A climbing rocket leaving a tail of golden stars](docs/screenshots/comet.png)<br>Comet |

## How to play

1. **Draw.** Pick a part on the left and paint it on the bench. Or open **Designs**, load a ready-made firework and take it apart.
2. **Check.** The Blueprint panel shows weight, thrust, balance and each chamber. Press `O` to see chambers, nozzles and balance points on the drawing.
3. **Launch.** The lowest fuse tip is lit. From then on it is up to physics.
4. **Read the report,** change one thing, and go again. The ladder on the left marks how high the last flight went.

| Keys on the bench | |
|---|---|
| `B` `I` `E` `C` `S` `F` | Brush, line, eraser, circle, square, fill |
| `1` to `9` | First nine parts |
| `[` `]` | Brush size or wall thickness |
| `M` | Mirror, for a straight flyer |
| `O` | Overlay |
| `+` `-` `0` | Zoom in, zoom out, fit (middle-drag or Alt-drag pans) |
| Right-click or Shift | Erase with any tool |
| `Ctrl+Z` `Ctrl+Y` `Ctrl+S` | Undo, redo, save to a file |
| `Space` | Launch |

| Keys in flight | |
|---|---|
| `P` `,` `.` | Pause, slower, faster |
| `L` | Launch again |
| `R` | Back to the bench |

The bench is saved in your browser as you draw.

## Parts

| Part | What it is for |
|---|---|
| Cardboard | Light casing and fins |
| Clay | Heavy, strong, fireproof: nozzles, plugs, nose weight |
| Filler | Light packing that keeps a star pattern in place |
| Black Powder | Fast charge: a hard kick, a quick burst |
| Rocket Candy | Slow fuel: a long, steady push |
| Flash Powder | Nearly instant: hard, wide breaks |
| Fuse, Delay Fuse | Carry fire, quickly or slowly |
| Igniter | Already burning at launch |
| Stars | Six colours, plus crackle, willow and strobe |

## Hints

- Gas pushes towards the way out. Leave one way out and you have a motor. Leave none and you have a bomb.
- A hollow core burns on more surface at once than a solid pack.
- A narrow throat builds pressure. Pressure is thrust, until the walls give up.
- A wide tube needs thicker walls than a narrow one.
- Weight near the nose and fins near the tail keep it pointing the right way.
- Stars open in the shape you painted them.
- Put a wall between motor and shell, and take a fuse through it. The fuse is your clock.
- Heavy things climb slowly and stop early. A different payload needs a different fuse.
- Small shells with fuses of their own can ride inside a bigger one.

## Code

```
index.html, css/     Page and styles
js/main.js           Game loop, phases, keyboard
js/constants.js      Units, material ids, particle kinds
js/materials.js      Every part and its numbers
js/prebuilts.js      The ready-made designs
js/grid.js           The drawing
js/tools.js          Brush, shapes, fill, mirror
js/designIO.js       Save files and autosave
js/particles.js      Stars, trails, smoke, debris
js/camera.js         Editor view and flight camera
js/physics/          World, bodies, burning, bursts, design analysis, tuning
js/render/           WebGL2 renderer and shaders
js/ui/               Editor, panels, overlay, flight display, report
js/tests/            Test files, run by js/tests.js
tools/build_font.py  Builds the pixel font in assets/
docs/screenshots/    Pictures of the game
server.py            Development server
```

## Tests

```bash
node js/tests.js
```

That needs Node 22.7 or later. Or open http://localhost:8080/tests.html, which shows the result on the page.

## Licence

See [LICENSE](LICENSE).
