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
    echo [错误] 未检测到 Python，请先安装 Python 或 Anaconda。
    pause
    exit /b 1
)

"%PY_EXE%" "%~dp0register_windows_assoc.py"
echo.
echo 使用方法：
echo 1. 右键任意视频文件 -^> 打开方式 -^> 选择「VideoBox 视频收纳箱」即可播放；
echo 2. 若需设为默认播放器：打开方式 -^> 选择其他应用 -^> 勾选「始终」，或在 Windows「设置 -^> 应用 -^> 默认应用」中搜索 VideoBox 设为默认。
echo.
pause
