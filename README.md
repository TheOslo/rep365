# Rep365

A push-up counter and reel maker that runs on your own computer. Add videos of your sets, check the count, pick a counter design and export a Full HD reel, vertical or landscape.

## Start

You need Python 3.13 and FFmpeg (with ffprobe and libx264) on PATH.

- **Windows:** double-click [Start-Rep365.cmd](Start-Rep365.cmd).
- **Linux:** run `./start-rep365.sh`.

Then open http://127.0.0.1:5368 and keep the console open while you work. Ctrl+C stops the app.

The first launch installs the Python packages and Google's MediaPipe Pose Landmarker Lite model. After that the app works offline. It only answers to this computer. The layout fits phones, but opening it from one is not supported yet.

## On a phone

[web/](web/README.md) is the same app running entirely in the browser, phones included, with no server and no uploads. [web/HANDOFF.md](web/HANDOFF.md) explains how to put it online with Vercel.

## Make a reel

The page has three steps: **Sets**, **Look** and **Reel**. On a wide screen they sit side by side.

1. **Sets.** Add one video per set, in any order. Sets are sorted by the time they were filmed. If a clip was not filmed today, or has no filming time, the app asks before counting it. Drag a card by its handle to change the order. **Sort by time** undoes that.
2. **Check the counts.** Tap a set to watch its reps and correct the number. Tick it when it is right, or confirm them all. An amber mark means the detector was unsure. A zero or a low number can mean the detector lost you. A reel can only be made from confirmed sets.
3. **Look.** Choose one of ten counters, its colour, size and position, an optional title, and whether empty space is blurred or black. The preview is drawn by the same code as the export.
4. **Reel.** Choose a longest length of 30, 40, 50 or 60 seconds, highlights or timelapse, and sound. Pick vertical or landscape, make the reel, then download the MP4.

The counter runs to the reel's total. If you correct a count, the timing of that set is estimated and the app says so.

## Storage

Everything is in `Rep365Private` in your home folder. Set `REP365_HOME` to use another folder. The app holds one reel at a time, in `reel.json`.

**New reel deletes the app's copies of the current videos**, including sets you removed, after asking. Finished MP4s stay. Copies still listed by an older `YYYY-MM-DD.json` day record are kept. The first time this version starts, it opens the latest of those day records as the current reel.

## How counting works

The app scans small grayscale frames of the original for repeated motion and samples pose at 12 fps, or 30 to 60 fps for fast clips. It uses elbow extension and shoulder height to tell the direction of that motion. When the two agree and give at least three cycles, repeated motion wins. Otherwise it uses elbow cycles, then shoulder motion.

The height of the nose, eyes and ears gives a second timeline that can fill reps missed between visual detections. Camera movement, pauses, partial framing and other people can all cause mistakes, so check the first and last rep.

## Files

| File | Job |
| --- | --- |
| `app.py` | Web server, the current reel, uploads |
| `motion.py` | Rep detection |
| `counter.py` | The ten counter designs |
| `reel.py` | Edit planning, rendering and sound |
| `index.html` | The interface |

Fonts in `fonts/` are under the SIL Open Font License. Icons are from [Phosphor](https://phosphoricons.com), MIT License.

## Tests

    .venv/bin/python -m unittest -v

On Windows, from PowerShell:

    & "$env:LOCALAPPDATA\Rep365\venv\Scripts\python.exe" -m unittest -v

[plan.md](plan.md) and [list.md](list.md) hold the original challenge plan and the activity log.
