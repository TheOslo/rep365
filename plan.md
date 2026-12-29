# Rep365 | Project plan and architecture

Planning draft · 29 December 2026 · [Tasks and activity log](list.md)

Build a personal Android workflow for a 365-day challenge. Day 1 is tentatively 31 December 2026, two days after planning. Day 365 would be 30 December 2027. Completing exactly the daily targets adds up to 66,795 push-ups.

**The daily promise is that every completed rep counts once, including the last slow rep of the last set.** A short highlight Reel can leave footage out. The day's record must still include every set.

## Day one, even if the app isn't ready

1. Use the Android camera anywhere convenient. Record a separate file for each set. When possible, include the shoulders and torso, hold the starting position briefly and keep recording through the final rise.
2. Note the time and count immediately after each set. Keep the original files together by challenge date in private storage. Keep a second copy before clearing phone space.
3. At night, check the clips against the notes. For the first few days, a manual trim and a text count are enough to post. Keep the originals for testing and later import.

This is the fallback for the two-day lead time. The first software milestone is a complete evening import and export using real phone footage. Live counting can follow.

## Everyday workflow

- **Capture anywhere.** Accept front, left, right and angled recordings, seated-height or floor-level cameras, portrait or landscape. Give optional framing guidance in the in-app camera. Keep recording even if tracking fails.
- **Collect throughout the day.** Share one or many videos from Android Gallery, pick files in the app, record directly, or import a folder on a laptop. Allow several sets in one file and several files per day. Work offline.
- **Prepare automatically.** Assign files by local capture date, sort by capture time, detect duplicates, analyze each clip and prepare a draft with the last selected template. Ask for the day or order when metadata is missing or conflicting. Allow reassignment for late imports and sessions near midnight.
- **Reconcile.** Show each source thumbnail, time, proposed count and any uncertain moments. Accept a spoken or written set tally entered manually, review a slow replay, or correct the count directly. One daily confirmation can accept all matching sets. Keep unverified totals clearly marked.
- **Finish at night.** Show the included files, total and preview. Once confirmed, render automatically and open Android sharing or save an MP4 on the laptop. The owner chooses when to post. A late clip or correction creates a revised draft.

## Architecture

Use a local project folder and a versioned, portable record of the day. Start with a laptop processor and a simple file import. Add Android processing against the same test recordings and data format. Either device should eventually finish a day independently.

| Component | Responsibility | Output |
| --- | --- | --- |
| Android intake | Gallery share, file picker, later direct capture | Durable private copy and capture metadata |
| Laptop intake | Batch import, date and order review | Same source records as Android |
| Media reader | Decode with rotation and actual frame timestamps, check readability and duration | Time-aligned frames and file warnings |
| Motion analyzer | Track one person, estimate pose and find rep cycles | Proposed rep timestamps and uncertain spans |
| Review and storage | Reconcile counts, persist edits and track revisions | Confirmed daily record |
| Edit planner | Apply a template to measured motion and approved counts | Ordered cuts, playback speeds and counter events |
| Renderer | Compose vertical footage, labels, counters and end card | Preview and shareable MP4 |

### Processing on either device

- **Phone mode** runs locally without a network. Save progress after each clip. Pause and resume heavy processing if interrupted or the phone becomes hot.
- **Laptop mode** accepts originals directly or a private transfer bundle containing sources, the day record and any corrections. Return the rendered video and updated record to the phone. Begin with manual file transfer so college Wi-Fi is optional.
- **Automatic mode** prefers a capable local device. If storage, heat or estimated time makes that impractical, offer laptop handoff. Continue from completed clips. Never send recordings to a server automatically.
- **One active editor per day.** Each transfer includes a revision and source identifiers. Reject stale overwrites, preserve both revisions and ask which edits to retain if both devices changed the day.

Candidate implementation choices for later validation are Python, a pose estimator and FFmpeg on the laptop, then Kotlin, CameraX, on-device pose estimation and native media processing on Android. Share the data format, counting rules, template definitions and expected test results. Benchmark on the actual phone before committing to the mobile runtime.

### Records that survive reprocessing

| Record | Essential fields |
| --- | --- |
| Challenge | Start date, challenge time zone, calendar day, target |
| Source | Stable ID, content fingerprint, original capture time, duration, orientation, private location, processing status |
| Set | Source ID, time range, proposed count, owner tally, confirmed count, review status |
| Rep | Set ID, descent start, bottom, return to top, confidence, review decision |
| Day | Date, ordered sources, included sets, confirmed total, revision |
| Export | Day revision, template, cut list, output counter times, render status and file |

Use calendar dates in the chosen challenge time zone, initially India time. Show actual completed counts separately from targets. A missed day stays visible. Never fill missing reps from the target or discard extras. Calculate lifetime totals from saved records.

## Counting and recovery

Camera analysis alone cannot guarantee 100% accuracy. A hidden movement, a missing file or a recording stopped early can leave no visual evidence. **Require confirmation for a verified total.** The owner is trusted. There is no anti-cheat or mandatory form grading.

1. **Check coverage.** Keep every imported file visible, including unreadable files and zero-count clips. Skip exact duplicate content once and show the match. Flag possible overlapping edits for review. Never silently exclude a file.
2. **Adapt to the view.** Use the clearer arm and shoulder-to-torso motion from the side. From the front, combine both shoulders, arm motion and torso movement relative to the body. Estimate the person's range from the available footage. Handle a single rep without requiring a calibration set.
3. **Follow movement, not a clock.** Track top, descent, bottom, ascent and return. Count once on return. Use separate entry and exit thresholds to prevent jitter. A pause at the bottom keeps the cycle open. Never reject a rep solely because it took longer than earlier ones.
4. **Inspect boundaries.** Recheck the start and end of every file, partial cycles, long gaps, tracking loss and disagreement between motion signals. Use a second pass at higher sampling density where needed. Surface unresolved movement for review, including a final rise cut short by the camera.
5. **Make correction easy.** Tap a marker to replay it, add a missed rep, remove a duplicate or enter the known set total. If only the total is known, show the adjustment at a set boundary without inventing a movement timestamp. Preserve manual decisions across retries.
6. **Check before export.** Compare the source list against the day's sets and any independent tallies. Require resolution or explicit acknowledgment of flagged clips. Sum confirmed sets once. The preview, final counter, end card and history must agree. Keep draft previews available while review is pending.

## Automatic Reel editing

Default to a 9:16 vertical highlight Reel with a configurable duration, initially up to 30 seconds. Use a shorter cut on early days. Preserve the body in frame, fitting wide footage over a padded background when cropping would hide the movement. Mute location audio by default for college recordings.

| Template | Editing rule |
| --- | --- |
| Daily highlights | Show real movement from the first and last sets and as many other sets as fit. Use a running total and visible jumps at cuts. |
| Continuous timelapse | Keep all recorded cycles, compress rests and adjust speed to fit. Offer a longer export if motion becomes unreadable. |

Measure each rep from its own timestamps. Reserve room for the opening, final rep and end card. Allocate the remaining time across sets using actual active footage. Remove idle gaps only outside a rep. Keep slow final reps intact when selecting highlights. Never loop footage to imply extra reps.

Map each visible completion through the cut and speed changes to its output time. Increment there. For omitted movement, advance to the correct cumulative count at the cut and label the edit as highlights. Always end on the confirmed total.

**Example:** Three files contain 12, 8 and 5 confirmed reps. The second file starts at 12. If its first six reps are skipped, show 18 before the next visible rep completes, then 19 and 20. The third file finishes at 25. Re-exporting must leave the day's count at 25.

## Release checks

- Build a private, manually annotated test collection with one-rep clips, tired final reps, pauses, front and both side views, poor light, moving cameras, bystanders, partial framing and interrupted recordings.
- Compare individual completion times as well as totals. A missed rep and a false extra can cancel out. Track misses, extras, final-rep misses and review frequency separately.
- Require zero discrepancies in confirmed test totals and rendered end counts. Any known silent miss blocks release of that counting change. Passing the collection does not guarantee accuracy on unseen footage.
- Test duplicate shares, shuffled files, reprocessing after edits, missing metadata, late arrivals, device handoff, interrupted export and low storage. Confirm that failed jobs never erase originals or count a set twice.
- Run the same day on both devices. Verify identical confirmed totals, source order and counter transitions.

## Public repository boundary

Publish source, documentation, templates and synthetic examples only. Keep personal videos, thumbnails, pose traces, daily records, transfer bundles and exports outside the repository. Review bystanders before posting. Never delete originals automatically. Public GitHub publication is a later task.
