# Gets what OpenCam for Windows needs, and says what it does first. Run from the windows folder:
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
# It never removes anything.

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSScriptRoot

function Have($name) { return [bool](Get-Command $name -ErrorAction SilentlyContinue) }

Write-Host "OpenCam for Windows setup" -ForegroundColor Cyan

# ffmpeg: saves takes, makes thumbnails and exports.
if (Have 'ffmpeg') { Write-Host "ffmpeg: found" }
elseif (Have 'winget') {
  Write-Host "ffmpeg: getting it with winget (Gyan.FFmpeg)"
  winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
  Write-Host "Open a new terminal afterwards, so ffmpeg is on the PATH."
} else { Write-Host "ffmpeg: missing. Get it from https://www.gyan.dev/ffmpeg/builds/ and put its bin folder on the PATH." -ForegroundColor Yellow }

# Python and faster-whisper: the transcript, made on this PC.
$py = if (Have 'python') { 'python' } elseif (Have 'py') { 'py' } else { $null }
if (-not $py -and (Have 'winget')) {
  Write-Host "Python: getting it with winget (Python.Python.3.13)"
  winget install --id Python.Python.3.13 -e --accept-source-agreements --accept-package-agreements
  $py = 'python'
}
if ($py) {
  Write-Host "faster-whisper: installing with pip"
  & $py -m pip install --upgrade faster-whisper numpy
} else { Write-Host "Python: missing. Transcripts need it: https://www.python.org/downloads/" -ForegroundColor Yellow }

# Node, only to run or build from source.
if (Have 'npm') {
  Push-Location $here
  npm install
  if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { node node_modules\electron\install.js }
  Pop-Location
  Write-Host "Done. Start it with: npm start    Build the installer with: npm run dist" -ForegroundColor Green
} else {
  Write-Host "Done. Node.js is only needed to run from source; the installer in dist\ runs without it." -ForegroundColor Green
}
