# OpenCam for Windows

## iPhone capture edition

[Pair an iPhone and follow your voice](docs/modules/iphone.md). With a separate FaceCam checkout and the local runtime installed, use the iPhone room or run `npm run iphone`. The front camera, wide framing and voice tracker are selected by default. The capture edition keeps spoken edit notes and saves FaceCam takes under the recordings root in iPhone. The existing desktop recorder below has its own controls.

The Windows version of [OpenCam](https://github.com/theopencam/opencam), the free recording studio for your Mac. The same idea: **cut the bad parts while you record, not after.** Plug in your camera and mic, record, press `X` when you flub a line, and the bad ones are already cut when you stop.

It saves takes in the Mac app's own format ([FORMAT.md](https://github.com/theopencam/opencam/blob/main/docs/FORMAT.md)), so a project folder made on Windows opens on a Mac, and a take recorded on a Mac opens here.

## Get it

Run the installer, `dist\OpenCam-Setup-1.0.0.exe`, or the portable `dist\OpenCam-1.0.0-portable.exe`. It also needs:

- **ffmpeg**, to save takes and export. `winget install Gyan.FFmpeg`
- **Python with faster-whisper**, only for transcripts and finding ums and repeats. `pip install faster-whisper`

Or run `scripts\setup.ps1`, which gets all of it and says what it does first.

From source:

```
git clone --recurse-submodules https://github.com/dvaknin001/opencam-windows
cd opencam-windows
npm install
npm start
```

Build the installer: `npm run dist`.

## What it does

- **Record at your camera's own size.** Its biggest picture, never scaled, with the mic in its own 24-bit, 48 kHz WAV.
- **Scrap.** `X` cuts the sentence you just said, found from the pause before it. Again for the one before. `I` and `O` mark a longer part, `K` stars a good moment.
- **Pause, restart, cancel.** `Space` pauses, all in one video. `Ctrl+R` throws the try away and goes again. `Ctrl+Delete` cancels. What is thrown away goes to the Recycle Bin.
- **You don't lose a take.** The picture and sound are on disk while you record. If the app or the PC crashes, the take is saved up to that moment at the next start.
- **Teleprompter.** Beside the picture or over it. `Up` and `Down` move a line, `B` goes back a line and cuts the bad try.
- **Cutting room.** Every take as a card, in project folders. Drag a take onto a project to file it. Right-click to move or delete.
- **Editor.** Play with the cuts skipped. Drag to pick a part and press `Delete`, or `I` and `O`. Split with `S`. Drag a cut's edges. Double-click a cut to put it back. Undo and redo, even after you quit.
- **Transcript.** Made on your PC with Whisper. Select words and press `Delete` to cut them.
- **Clean up.** Finds the long pauses, the ums and the lines you said twice. You see each one before it is cut.
- **Export.** A finished video, or only the voice, into the project's `exports` folder, named and numbered like the Mac app's. Uses the NVIDIA encoder when there is one.

All the keys are in the app, under How to.

## Not here yet

The Mac app does more. These are not in the Windows version yet: screen sharing, a second camera, Insert and Record over, saved versions of a film, color and sound looks, Frame expansion, masking, notes on the picture, layers and overlays, B-roll, the Library and Footage (which is Mac only), Claude and ChatGPT clean up, background jobs and the MCP server, and Follow Voice in the teleprompter.

A take edited on a Mac with any of those keeps them: this version saves only what it changes and leaves every other key as it was. A part recorded into a take on a Mac (an insert or a record over) is skipped here, as a cut.

## Where things are

| | |
|---|---|
| Takes | `%USERPROFILE%\Videos\OpenCam`, or the folder picked in Settings. Projects are `<Name>.ftc` folders, as on a Mac |
| Transcripts, thumbnails, the sound's peaks | Each project's `cache\` folder. Safe to delete |
| Settings | `%APPDATA%\OpenCam\settings.json` |
| The speech model | Downloaded once, the first time, to the Hugging Face cache |

## How it goes with the Mac app

The Mac app is in this repository as a submodule, in `opencam/`, pinned at the version this one follows. It is where the file format, the features and the Swift code that `lib/core` is ported from are. To bring in the Mac app's newest version:

```
git submodule update --remote opencam
```

Then look at what changed in `opencam/Sources/Capture/TakeSession.swift`, `opencam/Sources/Document` and `opencam/Sources/Editing`, and in `opencam/docs/FORMAT.md`, and make the same change in `lib/`.

## How it is built

An Electron app. The window records with the browser's camera and mic: the picture in half-second pieces of H.264 MP4, the mic through an AudioWorklet as 24-bit PCM. Both go to disk as they come. At Stop, ffmpeg copies the picture into a `.mov` without encoding it again.

| File | What it does |
|---|---|
| `lib/core/session.js` | A port of `TakeSession.swift`: pauses, mutes, marks, Scrap, the script's lines |
| `lib/core/timeline.js` | The edit, and Clean up: a port of `Timeline.swift`, `Edit.swift`, `Pauses.swift`, `Fillers.swift` and `Repeats.swift` |
| `lib/store.js` | Projects and take documents, with the Mac's journal and fingerprint |
| `lib/recorder.js` | A take's files while it records, and finishing one that was cut short |
| `lib/media.js` | ffmpeg: the movie, thumbnails, peaks, exports |
| `tools/transcribe.py` | Speech to words with faster-whisper |
| `renderer/` | The window: Record, Cutting room, editor, How to, Settings |

## Check

```
npm test
npm run selftest
```

`npm test` runs the ported logic. `npm run selftest` records a made-up take with no camera (a test picture, and a voice made by Windows' speech synthesizer, written to a file and never played), edits it, makes its transcript, finds what to clean up, exports it, and finishes a take that was cut short.
