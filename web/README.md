# Rep365 in the browser

All of Rep365 on a phone: it reads the videos, counts the reps and writes a Full HD reel inside the browser. There is no server and nothing is uploaded. The reel, its videos and the finished files are kept in the browser's own storage until you start a new reel.

## Run it

    npm ci
    npm start

You need Node 26. Then open http://localhost:5370. The first build downloads Google's pose model and checks it. Phones need an https address, because browsers only offer their video tools on secure pages. `localhost` counts as secure.

Add `?cpu` to the address to run the pose model on the processor instead of the graphics chip.

## Host it on Vercel

Follow [HANDOFF.md](HANDOFF.md). In short: create a project with `web` as its root folder. `vercel.json` has the build settings. It also sends a security header that stops the page from contacting any other site. That matters here: the pose library tries to report usage to Google, and the header blocks it.

## Files

| File | Job |
| --- | --- |
| `src/main.js`, `src/index.html` | The page, based on the desktop app's `index.html` |
| `src/reel.js` | The sets, their order and every choice, ported from `app.py` |
| `src/store.js` | Keeps the reel in this browser (IndexedDB) |
| `src/preview.js`, `src/picture.js` | The live preview, and fitting video into the frame |
| `src/engine.js` | Runs the worker and restarts it after a graphics crash |
| `src/worker.js` | Reading, counting and exporting, off the main thread |
| `src/motion.js` | Rep detection, ported from `motion.py` |
| `src/plan.js`, `src/sound.js` | Edit planning, rep sounds and original audio, ported from `reel.py` |
| `src/counter.js` | The ten counters, ported from `counter.py` |

A change to detection, planning or a counter belongs in both the Python file and its port here.

If the graphics chip fails at reading video or at the pose model, the page starts its worker again without it. The pose model always needs WebGL. If the browser has switched that off after a crash, the page asks for a reload and carries on from there.

Tests: `npm test`.

Libraries: [Mediabunny](https://mediabunny.dev) and its AAC encoder (MPL 2.0, the encoder contains FFmpeg code), [MediaPipe Tasks](https://github.com/google-ai-edge/mediapipe) (Apache 2.0). Fonts are under the SIL Open Font License.
