# Rep365 | Tasks and activity log

[Project plan and architecture](plan.md) · All times are IST (UTC+05:30).

Checked items represent completed work. Dates on future tasks are proposed milestones. Record actual events below as they happen. The laptop prototype has been tested on five clips. Broader validation is pending.

## Planning

- [x] P01 Define the personal challenge, Android capture and laptop workflow.
- [x] P02 Specify multi-file import, adaptive counting, owner review and automatic highlights.
- [x] P03 Document the architecture, release checks and private media boundary.
- [x] P04 Establish a dated task and decision log.

## Before the challenge | 30 December 2026

- [ ] A01 Confirm the start date and create private recording and backup folders outside Git.
- [ ] A02 Test the Android camera from the front and both sides. Check framing, lighting, sound and transfer to the laptop.
- [ ] A03 Rehearse a day with several short files. Note each count, shuffle the files, restore the order and check the total manually.

## Day 1 | 31 December 2026, tentative

- [ ] A04 Save the first recording and independent tally. Keep a backup of the original.
- [ ] A05 At the end of the day, verify the total and post the first clip manually if needed.

## Build queue | In dependency order

### 1. Import and daily records

- [ ] B01 Define the portable day record, revisions, import states and private storage exclusions.
- [ ] B02 Import several phone files on the laptop. Handle rotation, variable frame timing, missing dates and manual ordering.
- [ ] B03 Detect duplicate and overlapping files, show failed imports and support retry.
- [ ] B04 Save set boundaries and manual counts. Verify day and lifetime totals after reopening.

### 2. Counting and review

- [ ] C01 Label real clips by hand, including single reps and slow or obscured final reps. Reserve unseen clips for testing.
- [ ] C02 Compare front and side motion signals and implement adaptive cycle detection.
- [ ] C03 Recheck clip boundaries and uncertain spans. Flag zero-count clips and tracking loss.
- [ ] C04 Add replay, marker editing, independent tally comparison and daily confirmation.
- [ ] C05 Measure missed and extra reps separately. Test that corrections survive reanalysis.

### 3. Automated evening edit

- [x] D01 Generate a chronological edit from multiple files using measured rep durations.
- [x] D02 Build daily highlights and continuous timelapse templates with dynamic pacing.
- [ ] D03 Map counts through cuts and speed changes. Verify the 12 + 8 + 5 example ends at 25.
- [x] D04 Render a vertical draft, verify the end card and export a shareable MP4.
- [ ] D05 Reopen a completed day, add a late recording and regenerate without double counting.

### 4. Android and laptop processing

- [ ] E01 Add Android Gallery sharing, multiple file selection and persistent import jobs.
- [ ] E02 Run analysis and export offline on the phone. Measure heat, runtime and storage use.
- [ ] E03 Add laptop handoff and return. Test interrupted transfers and conflicting revisions.
- [ ] E04 Add direct camera recording with optional framing hints and recoverable saves.
- [ ] E05 Compare both devices on the same day and test Android sharing.

### 5. Release

- [ ] F01 Run all release checks in the plan, including interruptions and missing footage.
- [ ] F02 Document setup, limitations, recovery and the daily workflow.
- [ ] F03 Audit files and Git history for private data before publishing the project on GitHub.

## Activity log

Append one row per meaningful event using the actual local date and time, task ID, action and result. Keep prior entries when a decision changes. Log development work here and keep personal workout records private.

| Date | Time IST | Task | Event and result |
| --- | --- | --- | --- |
| 2026-12-29 | 15:28:53 | P01 | Checked the workspace and found existing portfolio planning files. |
| 2026-12-29 | 15:28:58 | P01 | Confirmed both files belong to the container house project. Chose a separate Rep365 folder. |
| 2026-12-29 | 15:30:11 | P02, P03 | Saved the architecture, counting safeguards, two-device workflow and Reel editing rules in plan.md. |
| 2026-12-29 | 15:30:41 | P04 | Created the task checklist and timestamped activity log in list.md. |
| 2026-12-29 | 16:16:48 | B01 | Cloned the Rep365 repository into the dedicated workspace. |
| 2026-12-29 | 16:19:58 | B02, C02 | Implemented video import, daily JSON records and pose analysis. |
| 2026-12-29 | 16:21:41 | C04, D01, D02 | Added replay, manual totals, chronological editing and two templates. Individual marker edits remain open. |
| 2026-12-29 | 16:23:03 | D04 | Verified a portrait export frame, three passing synthetic tests and the local service. |
| 2026-12-29 | 16:23:16 | C01 | Real workout accuracy remains unmeasured. Test front and side recordings with known counts next. |
| 2026-12-29 | 17:50:12 | C02, D03 | Added repeated-motion detection, recount and estimated timing for corrected totals. Both local test clips returned 20 cycles. Verified ten counter samples in the 40-rep review Reel. Four tests passed. |
| 2026-12-29 | 21:21:34 | C02, C05 | Added head tracking to recover missing cycles within a visually detected set. Full reanalysis matched owner tallies of 20, 20 and 24. Six tests passed. These are calibration clips, not independent validation. |
| 2026-12-29 | 23:45:03 | C05 | Compared aryanvij02/PushUpCounter at c1ecf4e with Rep365 on three calibrated clips. Its original pose module (MediaPipe 0.10.21) and counting function on full-rate videos returned 0, 1.5 and 13.5 (0, 1 and 13 complete). Rep365 matched 20, 20 and 24. Kept the existing detector. No external code or media added. |
| 2026-12-29 | 23:49:53 | C05 | Day 105 accelerated WebM benchmark (50 visible cycles). Standard Rep365 import counted 6, external counter 5. A separate 5x slower copy yielded 50 with Rep365. Original-frame motion analysis independently found 50. No detector change or workout import. |
| 2026-12-29 | 23:56:47 | C05 | Unseen 48-second recording. Rep365, head motion and full-rate motion each suggested 23. External counter returned 7.5 on both original and upright preview. Awaiting independent tally. |
| 2026-12-30 | 00:00:21 | C02, C05, D03 | Owner confirmed the previous 23. Added adaptive 12/30/60 fps analysis and slower marker replay. Verified 20, 20, 24, 23 (saved preview) and 50. The accelerated WebM produced identical markers on import and recount and exported successfully. Eight automated tests passed. |
| 2026-12-30 | 00:02:23 | F03 | Reviewed staged files for private media and local data. All eight tests passed before the v0.4 push. |
| 2026-12-31 | 19:28:11 | B02, D02, D04 | Turned the challenge app into a general push-up counter and reel maker: one reel at a time, filming-time order with drag, a prompt for clips from another day, ten counter designs, Full HD vertical and landscape export from the originals, 30 to 60 second lengths and optional sound. Added a Linux start script and removed the FFmpeg option that broke export on version 9. Rep detection unchanged. All 17 automated tests passed on Linux. Windows not yet run. |
| 2026-12-31 | 20:04:41 | D04 | Repacked the interface so each step fits one screen: one-line sets, icon tools for the look, compact reel settings and the finished reel in place of the preview. Chosen from three prototypes on the prototype-compact-ui branch (layout A). |
