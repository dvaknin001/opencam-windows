# OpenCam for Windows • iPhone recording

## First recording

1. Connect the laptop and iPhone to the same private Wi-Fi. Use the desktop shortcut **OpenCam iPhone** or the iPhone room in the capture edition. Keep the QR private. Pair again after each restart.
2. Scan the QR on the PC. Check the address against the PC before accepting its local certificate in Safari. Allow camera and microphone access and tap **Start camera**. Leave Safari open and the phone awake. If the code fails, select the laptop’s Wi-Fi address in the address list. If Windows prompts, allow the FaceCam Python process on private networks only.
3. Set the phone horizontally for YouTube. Check **Front**, **Wide**, **Full** and the actual picture before rolling. Verify the selected PC microphone moves the meter. The phone mic helps synchronize the video. The chosen PC mic is the voice track.
4. Open your own plain text or Markdown file with **Ctrl+O**. Follow Voice uses the PC mic and a local English model. Check **Script on phone**, then read a few words and verify the highlight moves under the lens. **V** toggles tracking. Up and Down move by line. The phone display stays out of the video. Photos alone cannot drive word tracking.
5. Press **R** to record. Speak any edit notes into the take. If you repeat a line, move back with **Up**, **B** or a click. Leave the mic live. The capture window creates no automatic cuts for mistakes. **Ctrl+.** stops and saves. Keep both devices open until the saved confirmation.
6. Use **Open folder** to find the take. Check video, speech sync, eye line and the saved quality before the full shoot. The first hardware check should be a short disposable test with a repeat and an edit note. If the phone cannot deliver full quality, FaceCam can save a lower-quality stream copy. Check the warning and take metadata.

## Handoff

Each take lives under the OpenCam recordings root in iPhone, normally %USERPROFILE%\Videos\OpenCam\iPhone. The folder contains the synced MP4, separate WAV and .take.json sidecar. For full-quality takes, extras includes the Wi-Fi stream backup and preview when available. Keep these originals together. This is a FaceCam capture package outside the .ftc editor project list.

For post-production, transcribe the original WAV with timecodes. Listen to requests for a cut, false starts and the following retake in context. Keep the intended read, remove the spoken instruction from the edit and retain the raw take. Mark ambiguous choices for review.

## Build and test

Keep the private FaceCam checkout outside this repo. The tested revision is 53250ba1aa914eae824f8d68f1df61fb083b25ed. Use Python with Tk, FFmpeg and ffprobe on PATH. Run scripts/setup-iphone.ps1 -FaceCam with the checkout directory. Setup installs the isolated Python environment, fetches the US English Vosk model and stores the path to the private checkout in %LOCALAPPDATA%\OpenCam\FaceCamRuntime. Keep that checkout on disk.

- npm run iphone launches the direct capture window from source.
- npm run build:iphone creates dist/iphone/win-unpacked. Run OpenCam.exe --iphone for direct capture. Opening that executable normally includes an iPhone room.
- npm run test:iphone uses synthetic audio and video, loopback only, muted, in temporary folders. Set OC_TEST_ASAR to the absolute app.asar path to test a packaged controller.
- The PC UI is sandboxed at 127.0.0.1 port 18780. Phone pairing uses authenticated HTTPS on port 18743. Each session has a fresh QR secret. The separate host owns pending saves and blocks normal close while a recording or upload is active.

## Decision

Use FaceCam for the iPhone camera and voice tracker. Preserve spoken editing notes for post. Keep the public Windows repository free of private FaceCam sources. Physical iPhone Safari, real microphone, local Wi-Fi reachability and long continuous recordings require a hardware check.
