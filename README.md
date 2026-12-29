# Rep365 · Laptop prototype

Turn Android videos into a muted portrait Reel locally. This is a Windows prototype for reviewing prerecorded sets.

## Start

Install Python 3.13 with the py launcher and an FFmpeg build with ffprobe, libx264 and drawtext on PATH. Double-click [Start-Rep365.cmd](Start-Rep365.cmd), then open http://127.0.0.1:5368. Keep the console open while working. Ctrl+C stops it.

First launch installs the Python dependencies and Google's MediaPipe Pose Landmarker Lite model under %LOCALAPPDATA%\Rep365. After setup the app can work offline. Keep it on localhost.

## Make a Reel

1. Copy recordings from the phone. Choose the workout date and check the challenge day. The suggested start is 31 December 2026. Earlier dates default to Day 1 for practice.
2. Drop in one video per set. Wait while each file is copied, converted and analyzed. The selected date applies to the entire batch. Check the order using the arrows, especially if the recording time is missing.
3. Replay detected completions, compare with your independent tally, edit the number and **confirm each set**. Check even confident suggestions. A zero or a short count can mean a tracking failure.
4. Choose highlights for the end of each set or timelapse for full footage. Generate the Reel, preview it and download the MP4. Posting is manual.

The output targets about 30 seconds, with extra time for set transitions and the final hold. The counter follows detected completions. If the total differs from the detected count, the Reel labels the timing as estimated. It interpolates between detections or spreads the count across the clip when fewer than two markers exist. Recount refreshes markers and keeps already confirmed totals. Regenerate the Reel after edits.

## Storage and limits

Originals, silent review copies, dated JSON records and exports stay in %USERPROFILE%\Rep365Private by default. Removing a set only unlinks it. Keep independent backups and monitor disk space. The app does not upload recordings. Use one tab at a time.

The app scans small grayscale frames from the original video for rapid repeated motion. It normally samples pose at 12 fps and automatically switches to 30 or 60 fps for fast clips. Recount uses the saved original too. Marker times follow the original timeline. Rapid reps replay at quarter speed. The scan adds decoding time and cannot restore movements that an edit has removed. It uses elbow extension and shoulder height above the wrists to identify the direction of repeated image motion. When that signal correlates with pose and produces at least three cycles it takes priority. Otherwise it uses elbow cycles, falling back to shoulder motion. Camera motion, pauses, partial framing and other people can cause misses or false positives. Review the first and last reps. Exact duplicate files are blocked within a day. Edited copies and overlapping clips need manual review. Live Android capture, automatic splitting of several sets in a file and phone-side rendering are future work.

### Head tracking

The median vertical position of visible nose, eye and ear landmarks provides a second timeline. A downward excursion followed by a rebound proposes one rep. Longer tracking gaps reset the cycle. When enough head movements line up with the whole-frame detector, the app uses head motion to fill missing repetitions between visual detections. This reduces false counts from walking into frame. It can still miss the first or last rep, so review the boundaries. For existing clips, click Recount. A confirmed manual total stays unchanged until you edit it.

## Tests

After setup, run the following in PowerShell from this folder.

    & "$env:LOCALAPPDATA\Rep365\venv\Scripts\python.exe" -m unittest -v

The tests exercise synthetic movement traces and a local video workflow. See [plan.md](plan.md) and [list.md](list.md) for scope and progress.
