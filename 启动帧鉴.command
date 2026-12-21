#!/bin/zsh
set -eu
cd "$(dirname "$0")"
umask 077
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export FG_WEB_PORT="${FG_WEB_PORT:-5176}"
export FG_API_PORT="${FG_API_PORT:-8879}"
if [[ ! -x .venv/bin/python ]]; then
  python3 -m venv .venv
fi
if ! cmp -s requirements.txt .venv/fg-installed.txt || ! .venv/bin/python -c 'import fastapi, httpx, numpy, imageio_ffmpeg, multipart, uvicorn' 2>/dev/null; then
  .venv/bin/python -m pip install -r requirements.txt
  cp requirements.txt .venv/fg-installed.txt
fi
exec .venv/bin/python start.py "$@"
