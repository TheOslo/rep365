@echo off
cd /d "%~dp0"
set "HOME365=%LOCALAPPDATA%\Rep365"
set "PY365=%HOME365%\venv\Scripts\python.exe"
where ffmpeg >nul && where ffprobe >nul || goto fail
if not exist "%PY365%" (
  py -3.13 -m venv "%HOME365%\venv" || goto fail
)
"%PY365%" -c "import flask,mediapipe,numpy,skia" 2>nul || "%PY365%" -m pip install -r requirements.txt || goto fail
if not exist "%HOME365%\pose.task" (
  curl.exe -fLsS https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task -o "%HOME365%\pose.download" || goto fail
  "%PY365%" -c "import hashlib,sys,pathlib;p=pathlib.Path(sys.argv[1]);assert hashlib.sha256(p.read_bytes()).hexdigest()=='59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'.lower();p.replace(p.with_suffix('.task'))" "%HOME365%\pose.download" || goto fail
)
echo Open http://127.0.0.1:5368 when ready. Press Ctrl+C to stop.
"%PY365%" app.py
exit /b
:fail
echo Setup failed. Check Python 3.13, FFmpeg, FFprobe and your connection.
pause
exit /b 1
