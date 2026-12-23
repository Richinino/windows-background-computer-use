@echo off
rem Starts the service without a console window. Nothing is added to autostart.
cd /d "%~dp0..\.."
start "" "node_modules\electron\dist\electron.exe" "src\service\electron\main.ts"
