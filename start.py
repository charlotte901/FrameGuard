"""Windows/macOS/Linux 本地双服务启动器。密钥由后端启动时自行读取。"""

import io
import os
import subprocess
import sys
import time
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# 前端端口可用 FG_WEB_PORT 修改，避免与本机其他开发服务冲突；后端端口可由 FG_API_PORT 调整。
WEB_PORT = int(os.getenv("FG_WEB_PORT", "5173"))
API_PORT = int(os.getenv("FG_API_PORT", "8877"))
URL = f"http://127.0.0.1:{WEB_PORT}"
os.chdir(ROOT)


class Frontend(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kw):
        super().__init__(*args, directory=str(ROOT / "frontend"), **kw)

    def send_head(self):
        if self.path.split("?")[0] in ("/", "/index.html"):
            body = (ROOT / "frontend/index.html").read_text(encoding="utf-8")
            body = body.replace(
                "<head>", f'<head><meta name="fg-api-port" content="{API_PORT}">'
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return io.BytesIO(body)
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            f"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: http://127.0.0.1:{API_PORT} http://localhost:{API_PORT}; "
            f"media-src blob: http://127.0.0.1:{API_PORT} http://localhost:{API_PORT}; connect-src http://127.0.0.1:{API_PORT} http://localhost:{API_PORT}; "
            "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        )
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)

    def log_message(self, *args):
        pass


def available():
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{API_PORT}/api/status", timeout=1
        ) as res:
            return b"configured" in res.read()
    except OSError:
        return False


def serve():
    if available():
        if "--quiet" not in sys.argv:
            webbrowser.open(URL)
        print("服务已在运行", URL)
        return
    with ThreadingHTTPServer(("127.0.0.1", WEB_PORT), Frontend) as web:
        p = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "backend.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(API_PORT),
                "--no-access-log",
                # SSE 长连接不会自行结束，限定优雅退出等待时间，避免关闭时卡住。
                "--timeout-graceful-shutdown",
                "2",
            ]
        )
        try:
            for _ in range(100):
                if p.poll() is not None:
                    raise SystemExit("后端未启动，请检查依赖和端口。")
                if available():
                    break
                time.sleep(0.2)
            else:
                raise SystemExit("等待后端超时。")
            print("帧鉴已启动", URL, "按 Ctrl+C 退出。", flush=True)
            if "--quiet" not in sys.argv:
                webbrowser.open(URL)
            web.timeout = 0.5
            while p.poll() is None:
                web.handle_request()
        except KeyboardInterrupt:
            pass
        finally:
            if p.poll() is None:
                p.terminate()
                p.wait()


if __name__ == "__main__":
    serve()
