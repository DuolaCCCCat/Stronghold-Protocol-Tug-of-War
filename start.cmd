@echo off
setlocal EnableExtensions
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
where node >nul 2>nul || goto :nonode
node -e "process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)" || goto :nonode
rem Run npm ci only after checking node_modules for junctions.
node tools\bootstrap.mjs %* || goto :fail
node scripts\launch.mjs %* || goto :fail
popd
exit /b 0

:nonode
echo 需要 Node.js 22 或更高版本 https://nodejs.org/
:fail
echo 启动失败。请运行 node tools\doctor.mjs
popd
pause
exit /b 1
