@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    echo Виртуальное окружение .venv не найдено!
    pause
    exit /b 1
)
echo Запуск Gift Zona Bot & Mini App...
echo Локальный WebApp: http://127.0.0.1:8000
".venv\Scripts\python.exe" main.py
pause
