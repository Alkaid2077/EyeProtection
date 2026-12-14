# 户眼侠 (HuYanXia) — Open-Source Public-Welfare Mini-Program for Children's Eye Protection

> **Mission**: Helping families protect children's vision through accessible, science-backed daily outdoor activity tracking—built as a free, non-commercial, open-source public-welfare tool.

## Why This Project Exists

Childhood myopia has become a severe public health challenge in China, with myopia rates rising rapidly among school-age children. Clinical and epidemiological research consistently shows that **adequate daily outdoor time** is one of the simplest, safest, and most effective ways to prevent and slow the onset of myopia in children.

However, in day-to-day life, parents often lack a lightweight, trustworthy tool to track outdoor time, pick suitable weather windows, and keep children motivated—without exposing their children's privacy or being bombarded by commercial ads.

**HuYanXia (户眼侠)** was created to bridge that gap:
- **Public-Welfare & Free**: Built and maintained as an open-source, non-profit initiative for families, with no ads and no paywalls.
- **Child-Privacy First**: Weekly and monthly progress share cards intentionally strip out children's nicknames, locations, and clinical vision data.
- **Medical Safety Guardrails**: Unverified eye-exercise animations or medical advice are strictly gated (`ready=false`) and never dynamically hallucinated by LLMs.

## Real-World Impact & Production Status

- **Live Deployment**: Actively running in production on WeChat CloudRun.
- **Community Adoption**: Currently serving **73+ cumulative users** (families & children) as of December 13, 2026, with steady organic growth and ongoing active maintenance.

<p align="left">
  <img src="doc/assets/user-stats-2026-12-13.png" alt="WeChat Mini-Program Active Users Overview (73 cumulative users)" width="320" />
</p>

## Key Features

- **Child Profiles & Privacy-Safe Sharing**: Multi-child profiles and anonymized weekly/monthly check-in share cards.
- **Outdoor Activity Tracking**: Manual logging, live timer sessions, and child-friendly voice handoff/logging (ASR + LLM).
- **Weather-Aware Recommendations**: Suggests optimal outdoor time windows based on real-time local weather.
- **Reports & Vision Trends**: Weekly/monthly reports, historical period browsing, monthly check-in leaderboard, and TTS audio report summaries.

## Tech Stack

- **Frontend**: WeChat Mini-Program (TypeScript, WXML/WXSS)
- **Backend**: Python, FastAPI, SQLAlchemy, Alembic
- **Database**: SQLite (local dev) / PostgreSQL or CloudBase MySQL (production)
- **Deployment**: Docker & WeChat CloudRun (`wx.cloud.callContainer`)

## License

This project is open-sourced under the [MIT License](LICENSE).

---

## 中文说明（项目基线与开发指南）

当前已完成 Roadmap M1–M10 的代码基线：儿童档案、手动/计时/语音户外记录、天气时段建议、周月报告、视力趋势、眼保健操安全占位与计划、月度打卡榜、儿童语音交接、报告 TTS 接口，以及上线前的稳定性和隐私保护。

M11 已完成首个 P2 增强：家长可生成不含儿童昵称、地点或视力信息的周报/月度打卡分享卡片。OCR、GPS 建议和家庭协作仍按 P2 保持延期。

眼保健操和医学知识内容目前刻意保持 `ready=false`：仓库不包含未经权威来源与人工审核的医疗动作、示意图或音频，也不会让 LLM 动态生成这些内容。

## 后端（本地 SQLite）

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
Copy-Item ..\.env.example .env
python -m alembic upgrade head
python -m uvicorn app.main:app --reload
```

API 文档位于 `http://127.0.0.1:8000/docs`。生产环境将 `DATABASE_URL` 设置为
`postgresql+psycopg://...` 后运行同一迁移命令。

完成一次依赖安装后，也可以在仓库根目录一键启动：

```powershell
pnpm dev:backend
```

请保持该终端窗口开启。若微信开发者工具显示“暂时无法连接服务器”，先确认该命令仍在运行；
脚本会自动执行迁移，并在后端已启动时直接提示，不会重复占用 8000 端口。

## 小程序

1. 安装 Node.js 后在仓库根目录运行 `npm install` 和 `npm run typecheck`。
2. 微信开发者工具导入仓库根目录（已提供 `project.config.json`）。
3. 本地调试保持“不校验合法域名”开启，并确保后端运行在 `127.0.0.1:8000`。
4. 本地开发使用 `127.0.0.1:8000` 和开发身份。trial/release 构建默认拒绝开发身份，并通过 `wx.cloud.callContainer` 访问已配置的微信云托管环境，不依赖公网测试域名。

首次进入会创建本地开发家长身份并引导创建儿童昵称档案。保存手动记录后返回首页，今日累计会重新请求服务端指标。

## 验证

```powershell
cd backend
python -m pytest -q
python -m ruff check .
python -m mypy app
cd ..
npm run typecheck
npm run test:timer
npm run test:exercise
npm run test:child-voice
npm run test:runtime
npm run test:share-card
```

## 上线准备

上线配置、隐私审核、真机测试和人工内容缺口见 `doc/M10_RELEASE_CHECKLIST.md`。隐私与用户协议文件是待运营主体审核的草案，不能直接视为已生效法律文本。
## 微信云托管

仓库根目录包含 `Dockerfile`，容器默认监听 `0.0.0.0:80`，所以云托管服务端口填写 `80`。若平台注入 `PORT` 环境变量，启动脚本会自动使用该值，云托管页面配置的监听端口必须与它一致。容器启动时会先运行 Alembic 迁移，再启动 FastAPI。

构建目标目录使用仓库根目录，Dockerfile 名称填写 `Dockerfile`。不要把 `backend/.env` 上传或写入镜像；在云托管控制台逐项配置生产环境变量。容器文件系统不会持久保存数据，因此正式环境不能继续使用默认 SQLite，应配置云数据库的 `DATABASE_URL`。支持 PostgreSQL（`postgresql+psycopg://...`）和 CloudBase MySQL（`mysql+pymysql://...`）。

完整控制台参数和环境变量清单见 `doc/CLOUDBASE_DEPLOY.md`。
