@echo off
cd /d "%~dp0"
echo === DIAGNOSTIC FREECUT ===
echo.
echo Dossier courant :
cd
echo.
echo Contenu du dossier :
dir /b
echo.
echo Test node.exe :
if exist "C:\Program Files\nodejs\node.exe" (
    echo  TROUVE : C:\Program Files\nodejs\node.exe
) else (
    echo  INTROUVABLE : C:\Program Files\nodejs\node.exe
)
echo.
echo Test npm.cmd :
if exist "C:\Program Files\nodejs\npm.cmd" (
    echo  TROUVE : C:\Program Files\nodejs\npm.cmd
) else (
    echo  INTROUVABLE : C:\Program Files\nodejs\npm.cmd
)
echo.
echo Test node via PATH :
where node 2>&1
echo.
echo Test npm via PATH :
where npm 2>&1
echo.
echo Test execution directe :
"C:\Program Files\nodejs\node.exe" --version 2>&1
echo.
pause
