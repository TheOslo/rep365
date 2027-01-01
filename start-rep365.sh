#!/usr/bin/env bash
# Linux start script. Start-Rep365.cmd does the same on Windows.
set -euo pipefail
cd "$(dirname "$0")"
model="$HOME/Rep365/pose.task"
sum=59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null || { echo "Install FFmpeg first."; exit 1; }
if [ ! -x .venv/bin/python ]; then
  if command -v uv >/dev/null; then uv venv --python 3.13 .venv; else python3.13 -m venv .venv; fi
fi
if ! .venv/bin/python -c "import flask,mediapipe,numpy,skia" 2>/dev/null; then
  if command -v uv >/dev/null; then uv pip install --python .venv/bin/python -r requirements.txt
  else .venv/bin/python -m pip install -r requirements.txt; fi
fi
if [ ! -f "$model" ]; then
  mkdir -p "$(dirname "$model")"
  curl -fLsS https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task -o "$model.download"
  echo "$sum  $model.download" | sha256sum -c --quiet
  mv "$model.download" "$model"
fi
echo "Open http://127.0.0.1:5368 when ready. Press Ctrl+C to stop."
exec .venv/bin/python app.py
