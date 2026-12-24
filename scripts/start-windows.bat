@echo off
setlocal EnableExtensions
chcp 65001 >nul
pushd "%~dp0.." || exit /b 1
call "start.cmd" %*
set "result=%errorlevel%"
popd
exit /b %result%
