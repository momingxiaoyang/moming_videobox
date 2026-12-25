@echo off
cd /d "%~dp0"

set "PYW_EXE="
where pythonw >nul 2>nul && set "PYW_EXE=pythonw"
if "%PYW_EXE%"=="" if exist "C:\ProgramData\Anaconda3\pythonw.exe" set "PYW_EXE=C:\ProgramData\Anaconda3\pythonw.exe"
if "%PYW_EXE%"=="" if exist "%USERPROFILE%\anaconda3\pythonw.exe" set "PYW_EXE=%USERPROFILE%\anaconda3\pythonw.exe"
if "%PYW_EXE%"=="" if exist "%LOCALAPPDATA%\Programs\Python\Python312\pythonw.exe" set "PYW_EXE=%LOCALAPPDATA%\Programs\Python\Python312\pythonw.exe"
if "%PYW_EXE%"=="" if exist "%LOCALAPPDATA%\Programs\Python\Python311\pythonw.exe" set "PYW_EXE=%LOCALAPPDATA%\Programs\Python\Python311\pythonw.exe"

if not "%PYW_EXE%"=="" (
    start "" "%PYW_EXE%" "%~dp0app.py"
    exit /b 0
)

where pyw >nul 2>nul && (
    start "" pyw -3 "%~dp0app.py"
    exit /b 0
)

python "%~dp0app.py"
if errorlevel 1 pause
