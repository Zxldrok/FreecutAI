@echo off
title FreeCut - Demarrage
cd /d "%~dp0"

set "NODEJS=C:\Program Files\nodejs"
set "PATH=%NODEJS%;%PATH%"

echo.
echo  +--------------------------------------+
echo  ^|       FreeCut - Demarrage            ^|
echo  +--------------------------------------+
echo.

:: [1/4] Verification Node.js
echo [1/4] Verification de Node.js...
if not exist "%NODEJS%\node.exe" (
    echo  [ERREUR] Node.js introuvable !
    echo  Telecharge-le sur https://nodejs.org
    pause
    exit /b 1
)
echo  [OK] Node.js detecte

:: [2/4] Verification npm
echo [2/4] Verification de npm...
if not exist "%NODEJS%\npm.cmd" (
    echo  [ERREUR] npm introuvable !
    pause
    exit /b 1
)
echo  [OK] npm detecte

:: [3/4] Verification dependances
echo [3/4] Verification des dependances...
if not exist "node_modules\" (
    echo  [!] node_modules absent - Installation en cours...
    echo.
    call "%NODEJS%\npm.cmd" install
    if %errorlevel% neq 0 (
        echo  [ERREUR] Echec de l'installation !
        pause
        exit /b 1
    )
    echo  [OK] Dependances installees
) else (
    for /f %%i in ('powershell -command "(Get-Item package.json).LastWriteTime -gt (Get-Item node_modules).LastWriteTime"') do set OUTDATED=%%i
    if "%OUTDATED%"=="True" (
        echo  [!] package.json modifie - Mise a jour...
        call "%NODEJS%\npm.cmd" install
        if %errorlevel% neq 0 (
            echo  [ERREUR] Echec de la mise a jour !
            pause
            exit /b 1
        )
        echo  [OK] Dependances mises a jour
    ) else (
        echo  [OK] Dependances a jour
    )
)

:: [4/4] Lancement
echo [4/4] Demarrage du serveur...
echo.
echo  --^> Ouvre Chrome sur : http://localhost:5173
echo  --^> Ctrl+C pour arreter
echo.
call "%NODEJS%\npm.cmd" run dev
