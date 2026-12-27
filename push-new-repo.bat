@echo off
title Push Latest Project to NEW GitHub Repo
cd /d "%~dp0"

echo =====================================================
echo  Push Latest Project (localhost:5173) to a NEW Repo
echo =====================================================
echo.
echo First create an EMPTY public repo on GitHub (no README/.gitignore):
echo   https://github.com/new
echo.
set /p NEW_REPO_URL="Paste the new repo HTTPS URL (e.g. https://github.com/Mehar456/vanishing-directions-3d.git): "

if "%NEW_REPO_URL%"=="" (
    echo No URL entered. Exiting.
    pause
    exit /b 1
)

echo.
echo [1/4] Staging ALL latest project files...
git add -A

echo.
echo [2/4] Committing latest version...
git commit -m "Initial release: Vanishing Directions 3D Cricket Ball Tracking (latest)"

echo.
echo [3/4] Setting new remote 'newrepo' -> %NEW_REPO_URL%
git remote remove newrepo >nul 2>&1
git remote add newrepo "%NEW_REPO_URL%"

echo.
echo [4/4] Pushing main branch to your NEW GitHub repo...
git push -u newrepo main

echo.
echo =====================================================
echo  DONE! Now enable GitHub Pages on your NEW repo:
echo    Repo -> Settings -> Pages -> Source: GitHub Actions
echo  Your live URL will be:
echo    https://mehar456.github.io/<YOUR-NEW-REPO-NAME>/
echo =====================================================
pause
