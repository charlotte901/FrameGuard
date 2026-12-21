@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set "PY=python"
if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"
"%PY%" -c "import fastapi,pydantic,multipart,httpx,uvicorn,imageio_ffmpeg,numpy,win32crypt" >nul 2>&1
if errorlevel 1 (
  echo 正在创建独立 Python 环境并安装依赖，首次运行需要网络...
  python -m venv .venv
  if errorlevel 1 goto fail
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto fail
  set "PY=.venv\Scripts\python.exe"
)
"%PY%" start.py
if errorlevel 1 goto fail
exit /b
:fail
echo 启动失败。请确认已安装 Python 3.11 并加入 PATH，端口 5173 和 8877 未被占用。
pause
