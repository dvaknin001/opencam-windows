@echo off
setlocal
set "OC=%~dp0dist\iphone\win-unpacked\OpenCam.exe"
if exist "%OC%" (
  start "" "%OC%" --iphone
  exit /b 0
)
echo Run npm run build:iphone in the OpenCam Windows folder first.
pause
exit /b 1
