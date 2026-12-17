# OpenCam for Windows

The Windows version of OpenCam. The Mac app is the submodule `opencam/`: read its `AGENTS.md` too. Its hard rules hold here: record at the camera's own size, never scale; never overwrite a recording, and never delete one unless the person does (then to the Recycle Bin); cut marks are metadata only; mute writes silence; no em dashes in UI text.

Takes are saved in the Mac app's format, `opencam/docs/FORMAT.md`, so a project opens on either. Never write a key the Mac app would misread, and keep every key this app does not know as it was.

`lib/core/` ports the Mac's Swift logic: `session.js` is `opencam/Sources/Capture/TakeSession.swift`, `timeline.js` is `opencam/Sources/Document/Timeline.swift`, `Edit.swift` and `opencam/Sources/Editing` (Pauses, Fillers, Repeats). When the Swift changes, change these the same way.

Tests and builds never make sound: nothing is played through the speakers, and test sound is only rendered to a file.

Check: `npm test`, then `npm run selftest` (no camera needed). Build: `npm run dist`.
