"""Windows/macOS/Linux 本地双服务启动器。"""

import os
import subprocess
import sys
import time
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
URL = "http://127.0.0.1:5173"
os.chdir(ROOT)


def load_settings():
    config = ROOT / "data" / "key.dpapi"
    if not config.exists():
        config = Path(os.getenv("FG_KEY_FILE", str(config)))
    if (
        config.exists()
        and not os.environ.get("DEEPSEEK_API_KEY")
        and sys.platform == "win32"
    ):
        try:
            import win32crypt

            token = win32crypt.CryptUnprotectData(
                bytes.fromhex(config.read_text()), None, None, None, 0
            )[1]
            os.environ["DEEPSEEK_API_KEY"] = token.decode("utf-16le")
        except Exception:
            print("本机密钥不可用，请重新配置密钥后启动初筛。")


class Frontend(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kw):
        super().__init__(*args, directory=str(ROOT / "frontend"), **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: http://127.0.0.1:8877 http://localhost:8877; "
            "media-src blob: http://127.0.0.1:8877 http://localhost:8877; connect-src http://127.0.0.1:8877 http://localhost:8877; "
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
            "http://127.0.0.1:8877/api/status", timeout=1
        ) as res:
            return b"configured" in res.read()
    except OSError:
        return False


def serve():
    load_settings()
    if available():
        if "--quiet" not in sys.argv:
            webbrowser.open(URL)
        print("服务已在运行", URL)
        return
    with ThreadingHTTPServer(("127.0.0.1", 5173), Frontend) as web:
        p = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "backend.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                "8877",
                "--no-access-log",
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
