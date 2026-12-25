@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "PY_EXE="
where python >nul 2>nul && set "PY_EXE=python"
if "%PY_EXE%"=="" if exist "C:\ProgramData\Anaconda3\python.exe" set "PY_EXE=C:\ProgramData\Anaconda3\python.exe"
if "%PY_EXE%"=="" if exist "%USERPROFILE%\anaconda3\python.exe" set "PY_EXE=%USERPROFILE%\anaconda3\python.exe"
if "%PY_EXE%"=="" if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PY_EXE=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if "%PY_EXE%"=="" if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" set "PY_EXE=%LOCALAPPDATA%\Programs\Python\Python311\python.exe"

if "%PY_EXE%"=="" (
    echo [错误] 未检测到 Python。
    pause
    exit /b 1
)

"%PY_EXE%" "%~dp0register_windows_assoc.py" --unregister
echo.
pause
