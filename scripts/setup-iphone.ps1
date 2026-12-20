# Run from the private workstation with the owner's FaceCam repo already checked out.
param([string]$FaceCam=(Join-Path $PSScriptRoot '..\..\facecam'))
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $FaceCam).Path
foreach ($file in @('server.py','voice_follow.py','prompter_relay.py','fullq.py','static\pc.html','requirements.txt')) {
    if (-not (Test-Path -LiteralPath (Join-Path $source $file))) { throw "Missing FaceCam component $file" }
}
foreach ($tool in @('python','ffmpeg','ffprobe')) { Get-Command $tool -ErrorAction Stop | Out-Null }
$runtime = Join-Path $env:LOCALAPPDATA 'OpenCam\FaceCamRuntime'
$py = Join-Path $runtime 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $py)) {
    python -m venv $runtime
    if ($LASTEXITCODE) { throw 'Python environment creation failed.' }
}
& $py -m pip install --disable-pip-version-check -r (Join-Path $source 'requirements.txt')
if ($LASTEXITCODE) { throw 'FaceCam package setup failed.' }
Push-Location -LiteralPath $source
try {
    & $py -B -c "import fullq, voice_follow; voice_follow.get_model(); print('Follow Voice ready')"
    if ($LASTEXITCODE) { throw 'Voice model setup failed.' }
} finally { Pop-Location }
[IO.File]::WriteAllText((Join-Path $runtime 'source.txt'),$source)
Write-Output 'Ready. Open the iPhone room or launch OpenCam.exe --iphone.'
