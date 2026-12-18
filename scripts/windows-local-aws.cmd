@echo off
rem Double-click to run Fog Crash Shield on a local AWS emulator (Moto): the real Lambdas, no AWS account.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows-setup.ps1" -LocalAws
pause