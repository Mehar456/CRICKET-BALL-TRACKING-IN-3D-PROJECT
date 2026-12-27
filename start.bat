@echo off
title Vanishing Directions Launcher
echo =====================================================
echo  Starting Vanishing Directions (Backend + Frontend)
echo =====================================================

echo [1/2] Starting FastAPI Backend on http://127.0.0.1:8000 ...
pushd "%~dp0backend"
start "Vanishing Directions - Backend (8000)" cmd /k ""C:\Program Files\Python314\python.exe" -m uvicorn main:app --host 127.0.0.1 --port 8000"
popd

timeout /t 2 /nobreak >nul

echo [2/2] Starting Vite Frontend on http://localhost:5173 ...
pushd "%~dp0frontend"
start "Vanishing Directions - Frontend (5173)" cmd /k "npm.cmd run dev -- --port 5173 --host 0.0.0.0"
popd

timeout /t 3 /nobreak >nul

echo Opening http://localhost:5173 in your browser...
start "" "http://localhost:5173"

echo.
echo Keep the TWO server windows open while using the app!
echo If either window shows an error, screenshot or paste it in chat.
echo.
pause
