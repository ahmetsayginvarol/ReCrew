@echo off
setlocal EnableDelayedExpansion
rem Opens ReCrewScheduler.html in its own app window (Microsoft Edge, no tabs or address bar).
rem Falls back to the default browser if Edge is not installed.
set "HTML=%~dp0ReCrewScheduler.html"
if not exist "%HTML%" (echo ReCrewScheduler.html must be in the same folder as this file.& pause & exit /b 1)
set "URL=file:///!HTML:\=/!"
set "URL=!URL: =%%20!"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "!EDGE!" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "!EDGE!" (start "" "%HTML%" & exit /b 0)
start "" "!EDGE!" --app="!URL!" --window-size=1400,850
