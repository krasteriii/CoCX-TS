@echo off
rem Plays the game: play.ps1 serves this folder at http://localhost:8420/ and opens it in the default browser.
rem Bypass applies to this one run of play.ps1, which is unsigned; it changes no setting.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0play.ps1"
if errorlevel 1 pause
