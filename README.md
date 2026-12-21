# 帧鉴 FrameGuard

面向广电编辑与审核人员的 Web 审片平台。编辑提交视频及可选字幕，系统完成内容风险初筛、广电技术质检和 AIGC 标识核验，审核员回到片段核验证据。系统保留修改建议、人工处置、规则版本和提交记录，支持 JSON 导出和打印为 PDF。

主要能力：

- **两种初筛模式**：云端模式由 DeepSeek 分析抽样画面、语音转写和文字；本地模式不联网，只用字幕规则、技术质检和标识核验，适合断网演示或敏感素材。
- **广电技术质检**：按 GY/T 282-2014 测量综合响度（目标 −24 LKFS ±2 LU）和真峰值（≤ −2 dBTP），检测黑场、冻结帧和长时静音。
- **AIGC 标识核验**：读取原片元数据中的 GB 45438-2025 隐式标识（AIGC 字段），在字幕、语音和画面中查找“AI 生成/合成”显式提示，有隐式无显式时报高风险。
- **云端安全拦截转证据**：开启 DeepSeek 内容安全后，被拦截的画面直接列为高风险项，其余画面去掉拦截图后重试。
- **实时协同**：Server-Sent Events 推送初筛进度和他人的复核操作，断线自动回退为定时刷新。
- **数据看板**：按来源统计 AI 提示被人工确认的比例、风险分布、初筛与复核耗时。
- **一键演示样片**：后端用 FFmpeg 现场合成含 9 类风险点的 24 秒样片，无需素材和网络。

## 快速启动

建议使用 64 位 Python 3.11、Chrome 或 Edge。无需 Node、GPU 或独立安装 FFmpeg。

Windows 首次使用时，双击「配置密钥.cmd」，在隐藏输入窗口输入自己的 DeepSeek API Key。再双击「启动帧鉴.cmd」。启动器会检查依赖，缺少时自动创建 .venv 并安装。首次安装需要网络。浏览器打开 http://127.0.0.1:5173 ，关闭启动窗口前请先等待分析任务结束。没有密钥也能启动，此时请选择「本地快速初筛」或点击「载入演示样片」。5173 端口被占用时，设置环境变量 FG_WEB_PORT 改用其他端口。

其他系统或开发环境可在仓库根目录执行以下命令。请先用运行环境的密钥管理功能提供 DEEPSEEK_API_KEY，避免在终端历史中保留明文。

```sh
python -m venv .venv
# macOS / Linux
source .venv/bin/activate
# Windows PowerShell 可改为 .\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python start.py
```

前后端可以独立启动。静态资源仅位于 frontend，API 服务仅依赖 backend 和 Python 依赖。独立启动时请在后端进程设置环境变量。

```sh
# 终端一（SSE 长连接需要限定优雅退出时间，否则 Ctrl+C 后会等待连接超时）
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8877 --timeout-graceful-shutdown 2
# 终端二
python -m http.server 5173 --bind 127.0.0.1 --directory frontend
```

## 使用流程

1. 在审核工作台拖入用户有权送审的视频，按需附加对应的 UTF-8 SRT 或 VTT 字幕。支持 MP4、MOV、MKV 和 WebM，单次 0.5 秒至 15 分钟，最大 500 MiB，源画面像素数上限为 4096 × 2160。也可以点「载入演示样片」直接体验。
2. 选择节目类型和初筛模式。云端模式需确认素材可交由云端处理；本地模式素材不离开本机。任务在后端排队，进度实时推送，页面可离开。
3. 从「人工复核」进入详情，按等级筛选，点风险项跳到证据区间。左栏「技术质检」「AIGC 标识」面板给出测量值和判定。可补充人工标注，或通过 AI 助手查询修改建议（仅云端）。助手使用最多 60 条风险与前 80 条转写或字幕，不会重新读取整部影片。复核时可用快捷键：J / K 切换风险项，Y 确认，N 排除，U 撤销，空格播放，M 人工标注，Ctrl + Enter 提交意见。
4. 完整审看片段及上下文，逐项确认或排除。提请复审会继续保留在复核队列，其他结论归档后锁定。存在确认风险或云端处理不完整时不能通过。二次初筛创建新任务并保留父任务编号。
5. 在审核报告中查看结果，下载 JSON，或通过浏览器打印另存为 PDF。规则库的增删和启停只影响后续任务，独立于模型判断。
6. 「数据看板」汇总各来源提示的确认率（确认 ÷（确认 + 排除））、风险分布和耗时，可作为评估数据；确认率只反映精确程度，漏检需另行抽查。

## 技术实现

| 目录 | 内容 |
| --- | --- |
| frontend/ | 原生 HTML、CSS、JavaScript ES Modules，Fetch、XHR、EventSource、HTML5 视频、音频波形与风险时间轴、原生 SVG 统计图 |
| backend/main.py | FastAPI 路由、会话、角色、队列、规则与复核状态机、SQLite 持久化、SSE 事件流、统计接口 |
| backend/engine.py | FFmpeg 转码与分段、技术质检（ebur128、blackdetect、freezedetect、silencedetect）、AIGC 元数据读取、字幕解析、DeepSeek 语音识别、图像理解与结构化输出、安全拦截处理、风险去重、演示样片合成 |
| tests/ | 临时数据库与离线回归测试 |
| start.py | 开发用双服务启动器，只绑定回环地址 |

浏览器读取 /api/status 获取会话信息和请求令牌，并通过 EventSource 订阅 /api/events。任务每次保存都会追加一条带序号的事件，断线重连时浏览器携带 Last-Event-ID 补收遗漏事件；单条连接 5 分钟后由服务端结束，浏览器按 retry 自动重连。写操作校验 Origin 及 X-FG-Token，任务 PATCH 带 version 以防多人同时覆盖。人工操作的署名取自后端会话。HTTP Range 支持视频跳转，数据目录不作为静态站点公开。接口模型见 http://127.0.0.1:8877/docs 。

## 分析边界与数据保护

- 从原片生成最高 1920 × 1080 的回看副本。全片均匀抽样，约每 1.8 秒一帧，最多 48 帧。长视频的采样间隔会变大。例如 15 分钟素材平均约 18.75 秒一帧。语音每 15 秒一段。时间指向抽样区间，不代表逐帧起止时间。画面中的硬字幕跟随抽样，推荐额外提供时间轴字幕。
- 云端模式下，后端将抽样图片、音频片段、外挂字幕和任务相关助手问题发送至 DeepSeek，可能产生计费；本地模式不发送任何数据。云端请求默认开启 DeepSeek 内容安全（safety_check: high）。DeepSeek 不允许它与 JSON 模式同时使用，因此开启时改用文本输出，由提示词约束 JSON 并容错解析；接口拒绝或输出不稳定时自动关闭内容安全、改用 JSON 模式，并在任务告警中写明原因。可设置 FG_SAFETY_CHECK=low 直接关闭，安全审核产生的 token 按输出计费。管理员可在侧栏「DeepSeek」弹窗中输入密钥，后端先查询余额校验，再立即生效；Windows 可勾选加密保存，其他系统仅保存在进程内存中。上传前应确认许可。模型可误判或漏检，不能凭提示认定违法、版权归属或真实性。空结果仍需人工通看。完全失败会标记失败，部分失败需核查告警。
- 原片、回看副本、采样图及数据库保存在 FG_DATA 指向的目录，默认 data/。管理员删除任务会一并删除该任务的本机记录和媒体，不控制外部服务的数据保留。请勿分享数据目录或密钥。Windows 配置脚本使用当前用户的 DPAPI 保护密钥，后端启动时自行解密，因此 start.py 和直接运行 uvicorn 都能读取。读取顺序为 DEEPSEEK_API_KEY 环境变量、FG_KEY_FILE 指定的受保护密钥文件、data/key.dpapi。密钥文件仅限 Windows，其他系统请使用环境变量。可使用 DEEPSEEK_MODEL 切换支持图像与 JSON 的兼容模型，默认 deepseek-flash。
- 本机初始为单人管理员模式。可在成员管理中设置「审核管理员」密码并创建编辑、审核员。成员共享素材。仅管理员可以删除任务、管理规则及成员。成员可在个人中心修改自己的密码，管理员可在成员管理中为成员重置密码，修改或重置后该成员的其他登录会失效。管理员忘记密码时，先停止后端，在仓库根目录运行 `python -m backend.main reset-password` 重新设置，再启动后端。服务重启需重新登录，未结束的初筛任务会标记中断，可手动重新送审。
- 团队部署应将 frontend/ 放到 HTTPS 站点根路径，反向代理同源 /api/ 至内网 8877，保持原 Host，允许大文件及 Range，禁用代理缓存。Uvicorn 默认只信任本机代理的 X-Forwarded-For；代理在其他主机时，加上 `--proxy-headers --forwarded-allow-ips <代理地址>`，否则登录限流和日志只能看到代理地址。登录失败次数按「来源地址 + 成员名」统计，同一成员一分钟内输错 11 次会暂时锁定。设置 FG_ORIGIN 为站点源地址、FG_ADMIN_PASSWORD 为初始管理员密码（至少 10 位），再启动后端。上线前还应验证域名、TLS、备份、日志、媒体隔离、配额及数据授权。本版本适合课程演示与小组试用，使用单进程队列、内存会话和 SQLite，请仅启用一个 Uvicorn worker。
- 页面图标来自 Lucide，许可证见 frontend/lucide-LICENSE.txt。横幅为生成式插图。使用 imageio-ffmpeg 分发的 FFmpeg 二进制文件时请留意其许可证。

## 验证

```sh
python -m unittest discover -s tests -v
```

测试共 29 项，覆盖规则、质检解析、AIGC 标识、演示样片全流程、云端流程（接口用桩替代）、安全拦截、SSE、统计、权限和复核状态机，不访问云服务。可另选经授权的短视频进行联调，核对语音、画面、时间范围、人工记录及导出文件。建议在人工标注的数据集上分别统计精确率、召回率、定位误差、漏检和人工复核耗时。未在真实台站节目库上完成精度评估。

## 设计参考

- [广播电视管理条例](https://www.nrta.gov.cn/art/2022/2/11/art_2060_59538.html)
- [DeepSeek 图像理解](https://api-docs.deepseek.com/zh-cn/guides/vision/)、[语音识别](https://api-docs.deepseek.com/zh-cn/guides/asr/)、[JSON 输出](https://api-docs.deepseek.com/zh-cn/guides/json_mode/)
- [DeepSeek 模型内容安全](https://api-docs.deepseek.com/zh-cn/guides/safety/)
- GY/T 282-2014《数字电视节目平均响度和真峰值音频电平技术要求》、[ITU-R BS.1770-5](https://www.itu.int/dms_pubrec/itu-r/rec/bs/R-REC-BS.1770-5-202311-I!!PDF-C.pdf)
- 《人工智能生成合成内容标识办法》与 GB 45438-2025《网络安全技术 人工智能生成合成内容标识方法》
- [VideoModerator，IEEE TVCG 2022](https://pubmed.ncbi.nlm.nih.gov/34587029/)
- [SafeWatch，ICLR 2025](https://proceedings.iclr.cc/paper_files/paper/2025/file/beac6bfb7eac3d651307c16ac747df01-Paper-Conference.pdf)
