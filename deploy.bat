@echo off
title Deploy Latest Project to GitHub Pages
cd /d "%~dp0"

echo =====================================================
echo  Deploying Latest Project (from localhost:5173)
echo  to GitHub + GitHub Pages
echo =====================================================
echo.

echo [1/4] Checking changed files...
git status -s
echo.

echo [2/4] Staging ALL latest files...
git add -A
echo.

echo [3/4] Committing changes...
git commit -m "Deploy latest project: players, umpire signals, FOUR/SIX audio, pitch & weather, local math fallback"
echo.

echo [4/4] Pushing to GitHub (origin main)...
git push origin main
echo.

echo =====================================================
echo  If push succeeded above, GitHub Actions is now
echo  building and deploying to:
echo    https://mehar456.github.io/BALL-TRACKING-PROJECT/
echo  (Takes about 1 minute. Hard-refresh with Ctrl+Shift+R)
echo =====================================================
start "" "https://github.com/Mehar456/BALL-TRACKING-PROJECT/actions"
echo.
pause
