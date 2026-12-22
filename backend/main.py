"""多用户审片 API。任务、规则快照和操作记录由 SQLite 持久化。"""

import asyncio
import collections
import hashlib
import json
import logging
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from fastapi import FastAPI, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import engine, evaluation

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.getenv("FG_DATA", ROOT / "data")).resolve()
SITE = os.getenv("FG_ORIGIN", "").rstrip("/")
API_PORT = int(os.getenv("FG_API_PORT", "8877"))
WEB_PORT = os.getenv("FG_WEB_PORT", "5173")
ORIGINS = (
    [SITE]
    if SITE
    else [f"http://127.0.0.1:{WEB_PORT}", f"http://localhost:{WEB_PORT}"]
)
SESSIONS = {}
ATTEMPTS = {}
ADMIN = "审核管理员"
# Cookie 不区分端口。名字带上端口，同一台电脑开多个实例时才不会互相挤掉登录。
COOKIE = f"fg_session_{API_PORT}"
WAITING = 50  # 待通过申请的上限，防止被人反复注册塞满

log = logging.getLogger("frameguard")
lock = threading.RLock()
workers = ThreadPoolExecutor(1)
TOKEN = secrets.token_urlsafe(24)
LIMIT = 500 * 1024**2
MODE = Literal["cloud", "local"]

# 任务变更事件流：保存任务时追加一条，/api/events 以 SSE 推送给所有在线页面。
FEED = collections.deque(maxlen=500)
feed_lock = threading.Lock()
SEQ = 0
STREAM_SECONDS = 300  # 单条连接最长保持时间，到期后浏览器按 retry 自动重连
BEAT_SECONDS = 15  # 心跳间隔，同时核对登录是否仍有效


def publish(payload):
    global SEQ
    with feed_lock:
        SEQ += 1
        FEED.append((SEQ, payload))


def since(seq):
    with feed_lock:
        return SEQ, [x for x in FEED if x[0] > seq]


@contextmanager
def db():
    with lock:
        con = sqlite3.connect(DATA / "reviews.sqlite", timeout=15)
        try:
            with con:
                yield con
        finally:
            con.close()


def clock(sec):
    return f"{int(sec // 60):02d}:{int(sec % 60):02d}"


def now():
    return datetime.now().isoformat(timespec="seconds")


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False)


def read(con, tid):
    row = con.execute("SELECT body FROM tasks WHERE id=?", (tid,)).fetchone()
    if not row:
        raise HTTPException(404, "未找到该任务")
    return json.loads(row[0])


def save(con, t, action="", actor="系统"):
    if action:
        t["events"].append(dict(time=now(), actor=actor, action=action))
    t["version"] += 1
    con.execute("INSERT OR REPLACE INTO tasks VALUES(?,?)", (t["id"], dump(t)))
    # 在数据库锁内发布：客户端收到事件后再读取，会等到本次写入提交。
    publish(
        dict(
            id=t["id"],
            version=t["version"],
            status=t["status"],
            percent=t["percent"],
            stage=t["stage"],
            actor=actor if action else "",
            action=action,
        )
    )


def current_rules(con):
    return json.loads(
        con.execute('SELECT val FROM settings WHERE name="rules"').fetchone()[0]
    )


def base(tid, title, kind, mode, active):
    return dict(
        id=tid,
        title=title,
        kind=kind,
        mode=mode,
        created=now(),
        status="排队中",
        stage="正在排队",
        percent=0,
        events=[],
        info={},
        risks=[],
        texts=[],
        warnings=[],
        version=0,
        rules=active,
    )


def process(tid):
    """后台初筛一部片子。原因能说清的写进任务，说不清的把堆栈留在日志里。"""

    def progress(percent, stage):
        with db() as con:
            t = read(con, tid)
            t.update(status="初筛中", percent=percent, stage=stage)
            save(con, t)

    try:
        started = time.monotonic()
        with db() as con:
            t = read(con, tid)
        result = engine.analyze(DATA / tid, t, progress)
        result["info"]["processingSeconds"] = round(time.monotonic()-started, 3)
        with db() as con:
            t = read(con, tid)
            t.update(**result, status="待复核", percent=100, stage="初筛完成")
            save(con, t, f"完成初筛，发现 {len(t['risks'])} 处疑点")
        return
    except engine.Problem as e:
        msg = str(e)
    except subprocess.TimeoutExpired:
        log.warning("初筛超时 %s", tid)
        msg = "处理超时，请缩短或压缩视频后重新送审。"
    except Exception:
        log.exception("初筛出错 %s", tid)
        msg = "处理出错，请检查视频是否完整、磁盘空间是否充足。"
    with db() as con:
        t = read(con, tid)
        t.update(status="失败", stage=msg)
        save(con, t, "初筛失败：" + msg)


def migrate_rules(con):
    """为旧数据库补上新增的内置规则，并补齐内置规则的检测方式字段。"""
    rows = current_rules(con)
    have = {r["id"] for r in rows if r.get("builtin")}
    changed = False
    for r in rows:
        if r.get("builtin") and not r.get("check"):
            r["check"] = engine.check_of(r)
            changed = True
    for r in engine.rules():
        if r["id"] not in have:
            rows.append(r)
            changed = True
    if changed:
        store_rules(con, rows)


def initialize():
    DATA.mkdir(parents=True, exist_ok=True)
    engine.load_key(KEY_FILE)
    with db() as con:
        con.executescript(
            "CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,body TEXT);"
            "CREATE TABLE IF NOT EXISTS settings(name TEXT PRIMARY KEY,val TEXT);"
        )
        con.execute(
            'INSERT OR IGNORE INTO settings VALUES("rules",?)', (dump(engine.rules()),)
        )
        migrate_rules(con)
        # 待通过的申请单独存放，登录和权限判断只看 members，不会误放行。
        for table in ("members", "applicants"):
            con.execute(
                f"CREATE TABLE IF NOT EXISTS {table}(name TEXT PRIMARY KEY,role TEXT, salt TEXT, password TEXT)"
            )
        if not con.execute("SELECT 1 FROM members").fetchone() and os.getenv(
            "FG_ADMIN_PASSWORD"
        ):
            register(con, ADMIN, "管理员", os.environ["FG_ADMIN_PASSWORD"])
        if SITE and not con.execute("SELECT 1 FROM members").fetchone():
            raise RuntimeError("团队部署需设置 FG_ADMIN_PASSWORD 初始化管理员。")
        for row in con.execute("SELECT body FROM tasks").fetchall():
            t = json.loads(row[0])
            if t["status"] in ("初筛中", "排队中"):
                t.update(status="失败", stage="上次运行已中断，请重新初筛。")
                save(con, t, t["stage"])


@asynccontextmanager
async def lifespan(app):
    initialize()
    yield


app = FastAPI(title="帧鉴 · 审核 API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=["localhost", "127.0.0.1", "testserver"]
    + ([urlparse(SITE).hostname] if SITE else []),
)


@app.middleware("http")
async def local_only(request: Request, call_next):
    origin = request.headers.get("origin")
    if (
        origin
        and origin not in ORIGINS
        and origin not in (f"http://127.0.0.1:{API_PORT}", f"http://localhost:{API_PORT}")
    ):
        return JSONResponse({"detail": "来源受限"}, 403)
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        if origin not in ORIGINS or not secrets.compare_digest(
            request.headers.get("x-fg-token", ""), TOKEN
        ):
            # 平台重启后令牌会换新，前端据 code 取新令牌重发
            return JSONResponse({"detail": "页面已过期，请刷新", "code": "stale"}, 403)
        if int(request.headers.get("content-length", "0")) > LIMIT + 2 * 1024**2:
            return JSONResponse({"detail": "文件超过大小限制"}, 413)
    profile = identity(request)
    path = request.url.path
    request.state.profile = profile
    public = ("/api/status", "/api/login", "/api/register")
    if path not in public and path.startswith("/api/"):
        if not profile:
            return JSONResponse({"detail": "登录已失效，请重新登录"}, 401)
        admin = profile["role"] == "管理员"
        if not admin and (
            path.startswith("/api/members")
            or path.startswith("/api/settings")
            or request.method == "DELETE"
            or (path.startswith("/api/rules") and request.method != "GET")
        ):
            return JSONResponse({"detail": "需要管理员权限"}, 403)
        if profile["role"] == "编辑" and request.method == "PATCH":
            return JSONResponse({"detail": "请由审核员提交复核决定"}, 403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers.setdefault("Cache-Control", "private, no-store")
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "X-FG-Token", "Range"],
)


@app.get("/api/status")
def status(request: Request):
    profile = request.state.profile
    with db() as con:
        first = not con.execute("SELECT 1 FROM members").fetchone()
        waiting = con.execute("SELECT count(*) FROM applicants").fetchone()[0]
    return dict(
        configured=bool(engine.key()),
        model=engine.MODEL,
        token=TOKEN,
        user=profile,
        kinds=list(engine.GUIDES),
        guides=engine.GUIDES,
        dimensions=engine.ed.DIMENSIONS,
        first=first,
        applicants=waiting if profile and profile["role"] == "管理员" else 0,
    )


def identity(req):
    value = SESSIONS.get(req.cookies.get(COOKIE))
    if value and value[1] > time.time():
        with db() as con:
            row = con.execute(
                "SELECT role FROM members WHERE name=?", (value[0],)
            ).fetchone()
            if row:
                return {"name": value[0], "role": row[0]}


def secret(password, salt):
    return hashlib.scrypt(
        password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1
    ).hex()


def register(con, name, role, password, table="members"):
    name = name.strip()
    # “系统”是自动操作在记录里的署名；不可见字符和路径字符会让姓名难以辨认或无法管理
    if not name.strip(".") or not name.isprintable() or set(name) & set("/\\"):
        raise HTTPException(400, "请填写有效姓名")
    if name == "系统" or con.execute(
        "SELECT 1 FROM members WHERE name=? UNION SELECT 1 FROM applicants WHERE name=?",
        (name, name),
    ).fetchone():
        raise HTTPException(409, "这个姓名已被使用")
    if len(password) < 10:
        raise HTTPException(400, "密码至少需要 10 位")
    salt = secrets.token_hex(20)
    con.execute(
        f"INSERT INTO {table} VALUES(?,?,?,?)",
        (name, role, salt, secret(password, salt)),
    )
    return name


class Credentials(BaseModel):
    name: str = Field(min_length=1, max_length=24)
    password: str = Field(min_length=1, max_length=128)
    role: Literal["审核员", "编辑"] = "审核员"


def session(response, name):
    token = secrets.token_urlsafe(32)
    SESSIONS[token] = (name, time.time() + 8 * 3600)
    response.set_cookie(
        COOKIE,
        token,
        httponly=True,
        secure=SITE.startswith("https:"),
        samesite="strict",
        max_age=28800,
        path="/api",
    )


def throttle(key):
    # 按「来源地址 + 成员名」计数。反向代理未转发真实地址时，
    # 一个人输错密码只会暂时锁住该账号，不会挡住其他成员。
    cutoff = time.time() - 60
    for k in [k for k, v in ATTEMPTS.items() if not v or v[-1] <= cutoff]:
        ATTEMPTS.pop(k, None)
    recent = [t for t in ATTEMPTS.get(key, []) if t > cutoff]
    if len(recent) > 10:
        raise HTTPException(429, "尝试次数过多，请一分钟后再试")
    ATTEMPTS[key] = recent + [time.time()]


def verify(con, name, password, table="members"):
    row = con.execute(
        f"SELECT salt,password FROM {table} WHERE name=?", (name,)
    ).fetchone()
    return bool(row) and secrets.compare_digest(row[1], secret(password, row[0]))


def set_password(con, name, password):
    if len(password) < 10:
        raise HTTPException(400, "密码至少需要 10 位")
    salt = secrets.token_hex(20)
    cur = con.execute(
        "UPDATE members SET salt=?, password=? WHERE name=?",
        (salt, secret(password, salt), name),
    )
    if not cur.rowcount:
        raise HTTPException(404, "未找到该成员")


def drop_sessions(name, keep=None):
    for k, v in list(SESSIONS.items()):
        if v[0] == name and k != keep:
            SESSIONS.pop(k, None)


class Signup(BaseModel):
    name: str = Field(min_length=1, max_length=24)
    password: str = Field(min_length=1, max_length=128)
    role: Literal["审核员", "编辑"] = "编辑"


@app.post("/api/register")
def sign_up(s: Signup, response: Response, request: Request):
    """第一个注册的人是管理员，之后注册的人要等管理员通过。

    设置了 FG_ORIGIN 的部署在启动时已有管理员，外人不会抢到第一个。
    """
    throttle((request.client.host if request.client else "", "", "注册"))
    with db() as con:
        first = not con.execute("SELECT 1 FROM members").fetchone()
        if first:
            name = register(con, s.name, "管理员", s.password)
        else:
            if con.execute("SELECT count(*) FROM applicants").fetchone()[0] >= WAITING:
                raise HTTPException(429, "待通过的申请太多，请联系管理员")
            register(con, s.name, s.role, s.password, "applicants")
    if first:
        session(response, name)
    return {"pending": not first}


@app.post("/api/login")
def login(c: Credentials, response: Response, request: Request):
    name = c.name.strip()
    key = (request.client.host if request.client else "", name)
    throttle(key)
    with db() as con:
        ok = verify(con, name, c.password)
        waiting = not ok and verify(con, name, c.password, "applicants")
    if waiting:
        raise HTTPException(403, "申请还没有通过，请联系管理员")
    if not ok:
        raise HTTPException(401, "姓名或密码有误")
    session(response, name)
    ATTEMPTS.pop(key, None)
    return {"ok": True}


# 新密码的长度由 set_password 校验，以便返回中文提示。
class PasswordChange(BaseModel):
    current: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=128)


@app.post("/api/password")
def change_password(p: PasswordChange, request: Request):
    """成员修改自己的密码，并让其他设备上的登录失效。"""
    name = request.state.profile["name"]
    throttle((request.client.host if request.client else "", name))
    with db() as con:
        if not verify(con, name, p.current):
            raise HTTPException(400, "当前密码有误")
        set_password(con, name, p.password)
    drop_sessions(name, keep=request.cookies.get(COOKIE))
    return {"ok": True}


class PasswordReset(BaseModel):
    password: str = Field(min_length=1, max_length=128)


@app.post("/api/members/{name}/password")
def reset_password(name: str, p: PasswordReset):
    """管理员为成员重置密码。中间件已限定仅管理员可访问 /api/members。"""
    with db() as con:
        set_password(con, name, p.password)
    drop_sessions(name)
    return {"ok": True}


@app.post("/api/logout")
def logout(request: Request, response: Response):
    SESSIONS.pop(request.cookies.get(COOKIE), None)
    response.delete_cookie(COOKIE, path="/api")
    return {"ok": True}


@app.get("/api/members")
def members():
    with db() as con:
        return [
            dict(name=n, role=r, pending=bool(p))
            for n, r, p in con.execute(
                "SELECT name,role,1 FROM applicants UNION ALL SELECT name,role,0 FROM members"
            )
        ]


@app.post("/api/members")
def create_member(c: Credentials):
    with db() as con:
        register(con, c.name, c.role, c.password)
    return members()


class Approval(BaseModel):
    role: Literal["审核员", "编辑"]


@app.post("/api/members/{name}/approve")
def approve_member(name: str, a: Approval):
    """通过注册申请。角色由管理员最后决定，申请人填的只是意向。"""
    with db() as con:
        cur = con.execute(
            "INSERT INTO members SELECT name,?,salt,password FROM applicants WHERE name=?",
            (a.role, name),
        )
        if not cur.rowcount:
            raise HTTPException(404, "未找到这份申请")
        con.execute("DELETE FROM applicants WHERE name=?", (name,))
    return members()


@app.patch("/api/members/{name}")
def change_role(name: str, a: Approval):
    """调整成员角色，立即生效，不必移除后重新添加。"""
    with db() as con:
        cur = con.execute(
            "UPDATE members SET role=? WHERE name=? AND role!=?", (a.role, name, "管理员")
        )
        if not cur.rowcount:
            raise HTTPException(404, "未找到该成员")
    return members()


@app.delete("/api/members/{name}")
def remove_member(name: str):
    with db() as con:
        con.execute("DELETE FROM applicants WHERE name=?", (name,))
        con.execute("DELETE FROM members WHERE name=? AND role!=?", (name, "管理员"))
    drop_sessions(name)
    return members()


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=400)


@app.post("/api/tasks/{tid}/ask")
def ask(tid: str, q: Question):
    t = detail(tid)
    if not t["info"]:
        raise HTTPException(400, "初筛还没有完成")
    if not engine.key():
        raise HTTPException(503, "还没有配置 DeepSeek 密钥。")
    why = "请稍后重试"
    try:
        answer = engine.consult(t, q.question)
        if answer:
            return {"answer": answer}
    except RuntimeError as e:
        why = str(e)  # 固定文案：密钥无效、余额不足、请求过于频繁等，不含请求内容
    except (KeyError, ValueError, IndexError, AttributeError, TypeError):
        log.exception("提问的响应格式异常")
    raise HTTPException(502, f"没有得到回答：{why}。")


@app.get("/api/tasks")
def listing():
    with db() as con:
        tasks = [
            json.loads(x[0])
            for x in con.execute("SELECT body FROM tasks ORDER BY rowid DESC")
        ]
    return [
        dict(
            {
                k: t[k]
                for k in [
                    "id",
                    "title",
                    "created",
                    "kind",
                    "status",
                    "stage",
                    "mode",
                    "percent",
                ]
            },
            duration=t["info"].get("duration", 0),
            content=sum(r.get("dimension") != "技术质检" for r in t["risks"]),
            advisory=sum(bool(r.get("advisory")) for r in t["risks"]),
            total=len(t["risks"]),
            report=t.get("report"),
            high=sum(r["level"] == "高" for r in t["risks"]),
            mid=sum(r["level"] == "中" for r in t["risks"]),
            low=sum(r["level"] == "低" for r in t["risks"]),
            confirmed=sum(r["decision"] == "确认风险" for r in t["risks"]),
            escalated=t.get("escalated", False),
            done=sum(r["decision"] != "待复核" for r in t["risks"]),
            aigc=(t["info"].get("aigc") or {}).get("status"),
            loudnessOk=(t["info"].get("qc") or {}).get("loudnessOk"),
            frames=t["info"].get("frames", 0),
            # 片单按真实位置画出每个疑点：[开始, 结束, 等级, 是否已处置, 是否技术项]
            marks=[
                [
                    p["start"],
                    p["end"],
                    r["level"],
                    r["decision"] != "待复核",
                    r.get("dimension") == "技术质检",
                ]
                for r in t["risks"]
                for p in r.get("segments") or [r]  # 合并的疑点按每一段画
            ],
        )
        for t in sorted(tasks, key=lambda t: t["created"], reverse=True)
    ]


@app.get("/api/tasks/{tid}")
def detail(tid: str):
    with db() as con:
        return read(con, tid)


@app.get("/api/media/{tid}/{name}")
def media(tid: str, name: str, request: Request):
    if not re.fullmatch("[0-9a-f]{32}", tid) or not re.fullmatch(
        r"video\.mp4|[fm]\d\d\.jpg", name
    ):
        raise HTTPException(404, "媒体路径无效")
    path = DATA / tid / name
    if not path.is_file():
        raise HTTPException(404, "未找到媒体")
    if name.endswith(".mp4"):
        return FileResponse(path)
    # 抽帧不会再变。每次仍来核对登录，但没变就不重传，片单和时间线不用反复下载。
    st = path.stat()
    head = {"ETag": f'"{st.st_mtime_ns:x}-{st.st_size:x}"', "Cache-Control": "private, no-cache"}
    if request.headers.get("if-none-match") == head["ETag"]:
        return Response(status_code=304, headers=head)
    return FileResponse(path, headers=head)


def queue(tid, title, kind, mode, subs, actor, parent=None):
    with db() as con:
        t = base(tid, title.strip() or "未命名素材", kind, mode, current_rules(con))
        t.update(subtitles=subs, parent=parent)
        save(con, t, "重新初筛" if parent else "送审", actor)
    workers.submit(process, tid)
    return t


@app.post("/api/tasks", status_code=202)
def create(
    request: Request,
    file: UploadFile,
    title: str = Form(max_length=100),
    kind: str = Form(max_length=24),
    mode: MODE = Form("cloud"),
    subtitles: str = Form("", max_length=120000),
):
    if mode == "cloud" and not engine.key():
        raise HTTPException(503, "还没有配置 DeepSeek 密钥，请先配置，或改用本机初筛。")
    if kind not in engine.GUIDES:
        raise HTTPException(400, "未知节目类型")
    if not file.size or file.size > LIMIT:
        raise HTTPException(400, "请选择 500 MB 以内的视频。")
    tid = uuid.uuid4().hex
    folder = DATA / tid
    folder.mkdir()
    try:
        with (folder / "source").open("wb") as out:
            shutil.copyfileobj(file.file, out, 1024**2)
        info, _ = engine.probe(folder / "source")
        engine.subtitles(subtitles, info["duration"])
    except Exception as e:
        shutil.rmtree(folder)
        raise HTTPException(
            400, str(e) if isinstance(e, engine.Problem) else "视频读取失败。"
        ) from None
    return queue(tid, title, kind, mode, subtitles, request.state.profile["name"])


@app.post("/api/tasks/{tid}/retry")
def retry(tid: str, request: Request):
    uid = uuid.uuid4().hex
    with db() as con:
        parent = read(con, tid)
        mode = parent.get("mode", "cloud")
        if mode == "cloud" and not engine.key():
            raise HTTPException(503, "还没有配置 DeepSeek 密钥。")
        source = DATA / tid / "source"
        (DATA / uid).mkdir()
        try:
            os.link(source, DATA / uid / "source")
        except OSError:
            shutil.copyfile(source, DATA / uid / "source")
        return queue(
            uid,
            parent["title"],
            parent["kind"],
            mode,
            parent["subtitles"],
            request.state.profile["name"],
            tid,
        )


class Action(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, allow_inf_nan=False)
    version: int
    actor: str = ""
    action: Literal["mark", "resolve", "submit"]
    risk: str = ""
    decision: str = ""
    note: str = Field(default="", max_length=600)
    title: str = Field(default="", max_length=32)
    level: Literal["高", "中", "低"] = "中"
    start: float = 0
    end: float = 0


@app.patch("/api/tasks/{tid}")
def change(tid: str, a: Action, request: Request):
    a.actor = request.state.profile["name"]
    with db() as con:
        t = read(con, tid)
        if t["version"] != a.version:
            raise HTTPException(409, "其他人刚更新过这部片子，请刷新后重试。")
        if t["status"] != "待复核":
            raise HTTPException(409, "这部片子已归档，不能再改。")
        if a.action == "mark":
            if (
                not 0 <= a.start < a.end <= t["info"]["duration"]
                or not a.title
                or not a.note
            ):
                raise HTTPException(400, "请填写疑点和描述，并检查起止时间。")
            r = engine.item(
                a.start,
                a.end,
                "人工",
                a.title,
                a.level,
                a.note,
                "",
                a.actor,
            )
            r["id"] = uuid.uuid4().hex
            t["risks"].append(r)
            t["risks"].sort(key=lambda x: x["start"])
            event = f"标注「{a.title}」{clock(a.start)}"
        elif a.action == "resolve":
            r = next((r for r in t["risks"] if r["id"] == a.risk), None)
            if not r or a.decision not in ("确认风险", "排除风险", "待复核"):
                raise HTTPException(400, "无效的复核结果。")
            r.update(decision=a.decision, reviewer=a.actor, note=a.note, reviewed=now())
            verb = {"确认风险": "确认", "排除风险": "排除", "待复核": "撤销处置"}[a.decision]
            event = f"{verb}「{r['title']}」{clock(r['start'])}" + (f"，{a.note}" if a.note else "")
        elif a.action == "submit":
            if any(r["decision"] == "待复核" for r in t["risks"]):
                raise HTTPException(409, "还有疑点没有处置。")
            if a.decision not in ("复核通过", "退回修改", "提请复审") or not a.note:
                raise HTTPException(400, "请选择审核结论并填写意见。")
            if (
                a.decision != "提请复审"
                and t.get("escalated")
                and t.get("escalator") == a.actor
                and request.state.profile["role"] != "管理员"
            ):
                raise HTTPException(409, "这部片子由你提请复审，请其他审核员给出结论。")
            if a.decision == "复核通过" and t["info"].get("incomplete"):
                raise HTTPException(409, "云端分析不完整，不能直接通过，请提请复审或重新初筛。")
            if a.decision == "复核通过" and any(
                r["decision"] == "确认风险" for r in t["risks"]
            ):
                raise HTTPException(409, "有已确认的疑点，请退回修改或提请复审。")
            if a.decision == "提请复审":
                t["escalated"] = True
                t["escalator"] = a.actor
                save(con, t, "提请复审，" + a.note, a.actor)
                return t
            t.update(
                report=dict(
                    actor=a.actor, time=now(), decision=a.decision, note=a.note
                ),
                status="已归档",
            )
            event = f"提交结论：{a.decision}，{a.note}"
        save(con, t, event, a.actor)
        return t


@app.delete("/api/tasks/{tid}")
def delete(tid: str):
    with db() as con:
        t = read(con, tid)
        if t["status"] in ("初筛中", "排队中"):
            raise HTTPException(409, "初筛还在进行，完成后才能删除。")
        try:
            shutil.rmtree(DATA / tid)
        except FileNotFoundError:
            pass  # 文件夹已被手动删掉时，仍要能删除这条记录
        except OSError:
            raise HTTPException(409, "请关闭正在播放该素材的窗口后重试。") from None
        con.execute("DELETE FROM tasks WHERE id=?", (tid,))
    publish(dict(id=tid, deleted=True))
    return {"ok": True}


KEY_FILE = ROOT / "data" / "key.dpapi"


class KeyInput(BaseModel):
    key: str = Field(min_length=8, max_length=200)
    remember: bool = False


def key_state():
    token = engine.key()
    return dict(
        configured=bool(token),
        tail=token[-4:] if len(token) > 8 else "",
        model=engine.MODEL,
        canSave=os.name == "nt",
        saved=os.name == "nt" and engine.key_file(KEY_FILE).is_file(),
    )


@app.get("/api/settings/key")
def get_key():
    """密钥状态，只返回末 4 位，不回传密钥本身。仅管理员可访问。"""
    return key_state()


@app.post("/api/settings/key")
def set_key(k: KeyInput):
    """在页面中配置 DeepSeek 密钥：先查询余额校验有效性，再写入运行中的后端。"""
    token = k.key.strip()
    if any(c.isspace() for c in token) or not token.isascii():
        raise HTTPException(400, "密钥格式不正确，请完整粘贴 DeepSeek API Key。")
    try:
        available, text = engine.balance(token)
    except ValueError:
        raise HTTPException(400, "DeepSeek 拒绝了这个密钥，请检查后重试。") from None
    except RuntimeError as e:
        raise HTTPException(502, str(e)) from None
    os.environ["DEEPSEEK_API_KEY"] = token
    saved = None
    if k.remember and os.name == "nt":
        try:
            engine.save_key(token, KEY_FILE)
            saved = True
        except Exception:
            saved = False
    return dict(key_state(), available=available, balance=text, savedNow=saved)


@app.delete("/api/settings/key")
def clear_key():
    """清除运行中的密钥；Windows 下一并删除本机加密保存的密钥文件。"""
    os.environ.pop("DEEPSEEK_API_KEY", None)
    path = engine.key_file(KEY_FILE)
    if os.name == "nt" and path.is_file():
        path.unlink()
    return key_state()


class Demo(BaseModel):
    mode: MODE = "local"


@app.post("/api/demo", status_code=202)
def load_demo(d: Demo, request: Request):
    """现场合成演示样片并创建初筛任务，答辩或断网时也能完整演示流程。"""
    if d.mode == "cloud" and not engine.key():
        raise HTTPException(503, "还没有配置 DeepSeek 密钥，请先配置，或改用本机初筛。")
    tid = uuid.uuid4().hex
    folder = DATA / tid
    folder.mkdir()
    try:
        subs = engine.demo(folder)
    except Exception:
        shutil.rmtree(folder, ignore_errors=True)
        raise HTTPException(500, "演示样片生成失败，请检查 FFmpeg 是否可用。") from None
    return queue(
        tid,
        engine.DEMO_TITLE,
        engine.DEMO_KIND,
        d.mode,
        subs,
        request.state.profile["name"],
    )


@app.get("/api/events")
async def events(request: Request):
    """Server-Sent Events：推送任务进度与复核变更，替代前端定时轮询。"""
    last = request.headers.get("last-event-id", "")
    current = since(0)[0]
    seq = int(last) if last.isdigit() and int(last) <= current else current

    async def stream():
        nonlocal seq
        yield "retry: 3000\n\n"
        start = beat = time.monotonic()
        while time.monotonic() - start < STREAM_SECONDS:
            if await request.is_disconnected():
                break
            latest, items = since(seq)
            for n, payload in items:
                yield f"id: {n}\nevent: task\ndata: {dump(payload)}\n\n"
            seq = latest
            if time.monotonic() - beat >= BEAT_SECONDS:
                if not identity(request):  # 已退出或被移除的成员不再收到推送
                    break
                yield ": ping\n\n"
                beat = time.monotonic()
            await asyncio.sleep(0.5)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no"},
    )


def seconds(a, b):
    try:
        return (datetime.fromisoformat(b) - datetime.fromisoformat(a)).total_seconds()
    except (TypeError, ValueError):
        return None


@app.get("/api/field")
def field_comparisons():
    with db() as con:
        tasks = [json.loads(x[0]) for x in con.execute("SELECT body FROM tasks")]
    return engine.field.comparisons(DATA, tasks)


@app.get("/api/stats")
def stats():
    """工作台统计：AI 初筛被人工确认的比例、风险分布、处理耗时、质检与标识结果。"""
    with db() as con:
        tasks = [json.loads(x[0]) for x in con.execute("SELECT body FROM tasks")]
    status = collections.Counter(
        "待复审" if t["status"] == "待复核" and t.get("escalated") else t["status"]
        for t in tasks
    )
    dimensions = collections.Counter()
    levels = collections.Counter()
    titles = collections.Counter()
    engines = {}
    analysis, review, ratio = [], [], []
    loud = collections.Counter()
    labels = collections.Counter()
    for t in tasks:
        info = t.get("info") or {}
        for r in t["risks"]:
            levels[r["level"]] += 1
            titles[r["title"]] += 1
            manual = r["source"] == "人工"
            dimensions[r.get("dimension") or ("人工标注" if manual else "未分类")] += 1
            # 人工标注的 by 是标注人姓名，统一归为「人工标注」来源。
            names = ["人工标注"] if manual else r["by"].split(" + ")
            for name in names:
                e = engines.setdefault(name, dict(total=0, confirmed=0, excluded=0))
                e["total"] += 1
                if r["decision"] == "确认风险":
                    e["confirmed"] += 1
                elif r["decision"] == "排除风险":
                    e["excluded"] += 1
        done = next((e["time"] for e in t["events"] if e["action"].startswith("完成初筛")), None)
        cost = info.get("processingSeconds", seconds(t["created"], done) if done else None)
        if cost is not None:
            analysis.append(cost)
            if info.get("duration"):
                ratio.append(cost / info["duration"])
        if done and t.get("report"):
            spent = seconds(done, t["report"]["time"])
            if spent is not None:
                review.append(spent)
        qc = info.get("qc") or {}
        if qc.get("loudnessOk") is not None:
            loud["达标" if qc["loudnessOk"] else "超标"] += 1
        if info.get("aigc"):
            labels[info["aigc"]["status"]] += 1
    for e in engines.values():
        decided = e["confirmed"] + e["excluded"]
        e["precision"] = round(e["confirmed"] / decided, 3) if decided else None
        e["decided"] = decided

    def mean(xs):
        return round(sum(xs) / len(xs), 1) if xs else None

    return dict(
        tasks=len(tasks),
        evaluation=evaluation.snapshot(DATA, tasks),
        status=dict(status),
        modes=dict(collections.Counter(t.get("mode", "cloud") for t in tasks)),
        levels={k: levels.get(k, 0) for k in engine.LEVELS},
        titles=titles.most_common(8),
        dimensions=dict(dimensions),
        engines=engines,
        analysisSeconds=mean(analysis),
        realtimeFactor=mean(ratio),
        reviewSeconds=mean(review),
        loudness=dict(loud),
        aigc=dict(labels),
    )


class Rule(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=24)
    keywords: str = Field(min_length=1, max_length=180)
    level: Literal["高", "中", "低"]
    tip: str = Field(min_length=1, max_length=180)


@app.get("/api/rules")
def rule_list():
    with db() as con:
        return current_rules(con)


def store_rules(con, rows):
    con.execute('UPDATE settings SET val=? WHERE name="rules"', (dump(rows),))
    return rows


@app.post("/api/rules")
def add_rule(rule: Rule):
    with db() as con:
        rows = current_rules(con)
        keys = [s.strip() for s in re.split(r"[|｜、，,;；\n]", rule.keywords) if s.strip()]
        if not keys:
            raise HTTPException(400, "请填写至少一个关键词。")
        if any(r["name"] == rule.name for r in rows):
            raise HTTPException(400, f"已有名为“{rule.name}”的规则。")
        if len(rows) >= 60:
            raise HTTPException(400, "规则最多 60 条，请先删除不用的。")
        data = rule.model_dump()
        data.update(
            id=uuid.uuid4().hex,
            enabled=True,
            builtin=False,
            check="keyword",
            keywords="|".join(keys),
        )
        return store_rules(con, rows + [data])


@app.patch("/api/rules/{rid}")
def toggle(rid: str, enabled: bool):
    with db() as con:
        rows = current_rules(con)
        for r in rows:
            if r["id"] == rid:
                r["enabled"] = enabled
        return store_rules(con, rows)


@app.delete("/api/rules/{rid}")
def remove_rule(rid: str):
    with db() as con:
        return store_rules(
            con, [r for r in current_rules(con) if r["builtin"] or r["id"] != rid]
        )


def cli(argv=None):
    """命令行工具：python -m backend.main reset-password <成员名>

    用于管理员忘记密码等无法登录的情况。需在停止后端或确认无人使用时运行，
    完成后重启后端，使该成员已登录的会话失效。
    """
    import argparse
    import getpass

    parser = argparse.ArgumentParser(prog="python -m backend.main")
    sub = parser.add_subparsers(dest="cmd", required=True)
    reset = sub.add_parser("reset-password", help="重置成员密码")
    reset.add_argument("name", nargs="?", help="成员名，不填则为管理员")
    args = parser.parse_args(argv)
    if not (DATA / "reviews.sqlite").exists():
        raise SystemExit(f"未找到数据库：{DATA / 'reviews.sqlite'}")
    with db() as con:
        row = con.execute("SELECT name FROM members WHERE role=?", ("管理员",)).fetchone()
    name = args.name or (row[0] if row else ADMIN)
    first = getpass.getpass(f"「{name}」的新密码（至少 10 位）：")
    if first != getpass.getpass("再次输入新密码："):
        raise SystemExit("两次输入不一致，未修改。")
    try:
        with db() as con:
            set_password(con, name, first)
    except HTTPException as e:
        raise SystemExit(e.detail) from None
    print(f"已重置「{name}」的密码。请重启后端使旧会话失效。")


if __name__ == "__main__":
    cli()
