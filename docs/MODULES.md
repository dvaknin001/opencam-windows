# Modules

Every feature past the core is a module: its own files, plugged into three places. A module never edits another module's files, and never edits the core files listed at the end, so features can be built side by side.

The Mac app is in `opencam/`. Its `docs/FORMAT.md` is what is on disk, `docs/features/` is how each feature must feel, and `Sources/` is the code to port. Read the feature's page before porting it, and port its behavior and words, not its look: the look here comes from `renderer/styles.css` (`.glass`, `.plate`, `.pill`, `.round`, `.kit-field`, `.label`, `.quiet`).

Hard rules, as on the Mac: record at the camera's own size, never scale a recording; never overwrite a recording, and never delete one unless the person does (then to the Recycle Bin, `ctx.trash`); edits are data in the take's document; keep every key this app does not know as it was; no em dashes in UI text; tests never play sound.

## 1. In the app's process: `lib/ipc/<name>.js`

```js
export function register(ctx) {
  ctx.handle('color:luts', async () => { ... });   // the window calls api.call('color:luts')
}
```

`ctx` has: `settings` (read and change, then `ctx.saveSettings()`), `win`, `here` (the app folder), `app` (Electron's), `store` (`lib/store.js`), `media` (`lib/media.js`), `compose` (`lib/render/compose.js`), `recorder`, `shell`, `dialog`, `handle(name, fn)` (fn's return value or thrown error goes back to the window), `on(name, fn)` (one-way messages), `send(channel, ...args)` to the window (channels must be allowed in `preload.cjs`: use `progress` with `{ what, id, p }`, or `module` with `{ name, ...data }`), `trash(file)`, `resolveLibrary` (a module may set it: clip id to file path), `afterTake` (push `(dir, id, doc) => {}` to run after each take is saved), `onQuit`.

Names of handlers start with the module's name and a colon. Files the app writes for a module go in the module's own folder in `app.getPath('userData')` (the Mac's `~/Library/Application Support/Free the Cam/` is `%APPDATA%\OpenCam\` here), or where FORMAT.md says.

## 2. In the window: `renderer/modules/<name>.js`

```js
export function install(app) {
  app.hooks.editorPanels.push({ id: 'color', title: 'Color', mount(el, ed) { ... }, refresh(ed) { ... } });
}
```

Modules are loaded in file-name order before the rooms are made. Import helpers from `../kit.js` (`h`, `api`, `toast`, `fail`, `ask`, `prompt`, `menu`, `clock`, `icon`) and the core from `../../lib/core/*.js`. CSS goes in `renderer/modules/<name>.css`, added with `document.head.append(h('link', { rel: 'stylesheet', href: 'modules/<name>.css' }))`.

`app` has `settings`, `show(room)`, `openEditor(dir, id)`, `refreshLibrary()`, `project()`, `renderSettings()`, `ed` (below), `rec` (below), `modules` (other modules by name), and `hooks`:

| Hook | What it is |
|---|---|
| `editorPanels` | `{ id, title, mount(el, ed), refresh?(ed) }`: a tab beside Transcript and Clean up. `refresh` after every change and when a take opens |
| `editorMenu` | `(ed) => [{ label, run }]`: items in the editor's More menu |
| `exportKinds` | `{ label, kind }` (a kind `take:export` knows) or `{ label, run(ed) }` |
| `overlays` | `{ mount(playerEl, ed), frame?(t, ed) }`: things over the picture in the editor. `frame` runs every frame with the playhead in recording seconds. Never tint the camera's picture |
| `timelineRows` | `{ draw(g, view, ed, box) }`: draws on the timeline canvas after the cuts. `view.xOf(t)`, `view.tOf(x)`; `box` has `top`, `bottom`, `W`, `H` |
| `editorKeys` | `(e, ed) => true` when the module used the key |
| `onTakeOpen`, `onChange` | `(ed)`, `(ed, stepName)` |
| `recordToolbar` | `({ bar, transport, stage }, rec)`: add controls to the Record room |
| `recordKeys` | `(e, rec) => true` when used |
| `recordStart`, `recordStop` | `(rec, info)`. `recordStop` runs twice: with `{ stopping: true }` before the take is saved, and with `{ saved: true, dir, id }` after; with `{ cancelled: true }` on Cancel |
| `recordFrame` | `(rec, t)` every frame while the Record room is open |
| `settings` | `{ title, mount(el) }`: a section in Settings |
| `rooms` | `{ id, title, icon, mount(el), shown?(), key?(e) }`: a room in the sidebar |

`ed`, the editor: `take` (`{ dir, id, doc, edit, words, movie, wav, length }`), `timeline`, `length`, `words`, `video`, `player`, `selection` (`{ start, end }` in recording seconds, settable), `picked` (a cut's id), `time()`, `seek(t)`, `play()`, `pause()`, `playing()`, `change(name, timeline => {...})` (an undoable step, saved), `saveEdit(patch)` (keys of the edit outside the timeline, not undoable), `save()`, `refresh()`, `draw()`, `view()`, `reopen()`, `setSource(file)`, `showTab(id)`.

`rec`, the recorder: `recording`, `paused`, `id`, `session` (the `TakeSession`), `files` (`{ dir, movie, wav }`), `camera` and `mic` (MediaStreams), `cameraLabel`, `cameras`, `stage`, `preview`, `level`, `script`, `line`, `now()` (recording seconds), `flash(text)`, `remember()` (before changing marks, for undo), `start()`, `stop()`, `togglePause()`, `reopenCamera()`, `setScript({ title, text, path })` (into the teleprompter), `moveTo(line)`.

Playing parts from other files in the editor (inserts, record over, moved parts) is the core's job: modules that make such parts only change the timeline.

## 3. In the export: `lib/render/stages/<NN>-<name>.js`

```js
export default {
  order: 30,
  async prepare(ctx) { },          // once, before the graph is built
  run(ctx, run, v) { },            // a stretch of one file, its picture, in that file's own time `t`
  runAudio(ctx, run, a) { },       // the same, its sound
  video(ctx, v) { },               // the joined picture, in edited time `t`
  audio(ctx, a) { },               // the joined sound, in edited time
  async after(ctx, out) { },       // once the file is written
};
```

Each of `run`, `runAudio`, `video`, `audio` gets the label of the stream so far and returns a new label (or nothing to leave it). It adds filters with `ctx.graph.push('[in]filter[out]')` and new labels from `ctx.label('v')`. Inputs: `ctx.input(file, preArgs)` returns its index.

`ctx` has `dir`, `id`, `doc`, `edit`, `t` (the timeline), `recs` (the take's recordings end to end: `{ file, offset, length }`), `plan` (`{ pieces, segments, length }` from `lib/core/pieces.js`), `camera` and `out` (`{ width, height }`; a stage may change `out` in `prepare`, before any picture is built), `fps`, `kind` (`edit`, `best` or `voice`), `settings`, `toEdited(rec)` and `toRecording(edited)`, `mediaPath(ctx, file)` and `voicePath(ctx, file)` exported from compose. A `run` has `file`, `path`, `kind` (`take`, `part`, `library`, `made`), `here` (this take's own recording) and `segs` (`{ from, to, at, rec }`).

Order: 10 voice, 20 flip (core). Then: 30 pictures and angles, 40 color, 45 shapes, 50 masking, 60 frame and room, 70 zoom, 80 layers, 85 captions, 90 transitions, 95 layer sounds. Sound (the voice's tone) is 15.

## Tests

Each module adds `test/<name>.test.js` (`node --test`) for its logic, without a camera and without sound. Anything rendered goes to a temporary folder that the test removes.

## Core files: not a module's to change

`main.js`, `preload.cjs`, `lib/store.js`, `lib/media.js`, `lib/recorder.js`, `lib/core/*`, `lib/render/compose.js`, `renderer/app.js`, `renderer/editor.js`, `renderer/record.js`, `renderer/cutting.js`, `renderer/kit.js`, `renderer/index.html`, `renderer/styles.css`, `package.json`. A module that needs a change there writes what it needs, and why, in `docs/modules/<name>.md` under **Needs from the core**, and works around it meanwhile.
