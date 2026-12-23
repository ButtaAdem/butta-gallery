# Butta BA · Gallery

A walkable 3D art gallery for my projects: a marble hall with a coffered vault,
damask-hung bays and gilt-framed paintings, ending in a grand room where you can
sit on a velvet bench in front of the final piece.

## Running it
It's WebGL, so the browser has to load it from a web server (opening
`index.html` straight from disk blocks the textures). From this folder:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Any static host works for the real site
(GitHub Pages, Netlify, Vercel...): upload the folder as is. No build step.

## Adding a project
Edit **`js/projects.js`** only. Add an entry, put its image in `art/`, reload.
The hall grows a bay per project, alternating left and right walls.

## The catalogue (`work.html`)
The same projects on one plain, fast page: for people in a hurry, phones, and browsers without WebGL.
It reads `js/projects.js` too, so there is nothing extra to maintain.

## About you
`window.GALLERY_PROFILE` in `js/projects.js` holds your name and links. Fill in `email`, `linkedin` or
`resume` and a button appears in the final room and in the catalogue; leave one empty and it stays hidden.

## The final piece
`window.GALLERY_FINALE` at the bottom of `js/projects.js` is the large painting
above the bench at the end. Swap `cover` for your own artwork (any landscape
image, ideally 2000px+ wide) and write the panel text.

## How it moves
| Input | Does |
|---|---|
| Scroll / two-finger swipe up-down | Walk forward and back |
| Two-finger swipe sideways, drag, A/D, ←/→ | Look around |
| Slow down in a piece's bay | Your head turns to it; stop and you stroll over to it |
| Click / tap a painting (or Enter) | Step up to it and open its panel |
| Scroll back, Esc, or click the hall | Step back |
| Click the bench (or Enter / "Take a seat") | Sit and take in the final piece |
| Space / Shift+Space | Next / previous piece |
| Dots on the right | Walk to that piece |
| M | Music on/off |
| `#planu`, `#about` in the URL | Link straight to a piece |

## Skylights and the time of day
The skylights follow the real sun where the visitor is. Their browser's time zone
(e.g. `America/New_York`) gives the city, `js/scene.js` works out the sun's actual
height and direction for that date and minute, and the glass, sunbeams and room
light follow it. Sunsets shift with the seasons. No location permission is asked.
- Preview a time: `?time=16:30` (today, on your own clock)
- Preview a place: `?tz=Europe/London` (any IANA zone; combine with `?time=`)
- The light per sun height lives in `SUN_KEYS` in `js/scene.js`

## Tuning
- Feel (speeds, stopping, head turns): `TUNE` at the top of `js/gallery.js`.
- Architecture and lighting: `A` and `buildLights` in `js/scene.js`.
- Quality: phones and small screens automatically drop the floor reflections.
  Force it with `?q=low` or `?q=high`. `?debug` shows position and attention state.

## Files
- `js/projects.js`: your projects and the final piece (the content)
- `js/gallery.js`: movement, looking, stopping, panel, sitting
- `js/scene.js`: the 3D building, materials, lights, post-processing
- `js/hall.js`: loads the Blender hall and mixes its light
- `js/audio.js`: the music
- `tex/`: generated textures (marble, damask, coffers, gilt) and the placeholder final painting
- `models/`: the statues (see Statues)
- `tools/make_textures.py`: regenerates everything in `tex/` (`python3 tools/make_textures.py`)
- `tools/make_marble.py`: the stone (Calacatta, Crema Marfil, Portoro and the cut-slab floor)
- `js/liveart.js` + `art/alpine/`: the living painting "Alpine Year" in PlanU's frame. One day and night per
  season, 34 seconds each. The landscape is modelled and ray-traced ahead of time (terrain with simulated
  erosion, forests, a cabin), stored as colour and light separately, and relit live by the sun and moon in the
  shader, with clouds, water, weather and aurora on top. To rebuild it (needs Blender's `bpy`, `numba`, `opencv`):
  `python tools/alpine/terrain.py OUT`, `tools/alpine/run.sh`, then `python tools/alpine/pack.py`.
- `tools/make_dove.py`: packs the Matrix dove's 24 frames into `art/dove-frames.webp`; `tools/covers/`: source of drawn covers
- `art/share.jpg`: the picture shown when the link is shared; `favicon.svg`, `art/icon-180.png`: icons
- Nameplates under paintings use the project's `title`; add `plate: '...'` to a project for a second line
- `vendor/`: three.js r128 (MIT, see `THREE-LICENSE.txt`)

## The hall itself (Blender)
The architecture is modelled and lit in Blender, then loaded by `js/hall.js` from `models/hall/`: the entry, one bay (repeated
for every project, mirrored to alternate sides, so adding a project still needs no Blender) and the grand room. Cycles works out
three separate lights (daylight through the glass, every lamp, and the sunshine that bounces off the floor) and the
site mixes them by the visitor's real time of day. `?procedural` shows the plain hall drawn by `js/scene.js` alone, which is also
what appears if the files can't be loaded.

To change a moulding or a lamp and rebuild (Blender as a Python module: `pip install bpy pillow scipy oidn tbb`):

1. `python3 -m http.server 8765` and `node tools/blender/export.js OUT`: the blueprint, out of `js/scene.js`
2. `python tools/blender/build.py OUT OUT/hall.blend`: carves it (open `hall.blend` in Blender to look around)
3. `bash tools/blender/bake_all.sh python OUT/hall.blend OUT/light`: the light, about 45 minutes on four cores
4. `python tools/blender/pack.py OUT/hall.blend OUT/light models/hall`: squeezes it all for the web

`tools/blender/preview.py` renders any corner of it with any of the lights on.

## Wallpaper and lamps
- The paper under each hall painting is cut from a photo of real vintage wallpaper: `python3 tools/make_wallpaper.py <photo> tex/wallpaper.jpg`
  crops the clean strip, flattens the lighting, and mirrors it into a seamless repeat (needs `opencv-contrib-python-headless`).
  Which panels use it, and the size of one repeat, is the `WALL` table in `js/scene.js` (the grand room stays crimson damask).
- Wall lamps (`buildSconce` in `js/scene.js`): cast-brass backplate, etched frosted-glass tulip shade, warm glow.

## Statues
Real 3D scans from Statens Museum for Kunst (SMK), Copenhagen, released under the
Public Domain Mark 1.0: Minerva Giustiniani (KAS255), Hebe (KAS2918), Apollo Belvedere
(KAS353) and Crouching Venus (KAS618). `tools/make_statues.py` reduces each scan to 90k
triangles and stores it in `models/` (about 1.1 MB each as base64 JSON), repairs folded slivers and bakes occlusion into the folds. To add another, pick any SMK
scan with a 3D file, run the script on its STL, and add it to `STATUES` in `js/scene.js`.

## Music
Public-domain recordings from the Musopen collection (archive.org, Public Domain Mark):
- Beethoven, String Quartet No. 6 in B-flat, Op. 18 No. 6, II. Adagio ma non troppo
- J.S. Bach, Goldberg Variations BWV 988, Aria
