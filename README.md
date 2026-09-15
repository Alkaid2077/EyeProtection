# 户眼侠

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
4. 本地开发使用 `127.0.0.1:8000` 和开发身份。trial/release 构建默认拒绝开发身份；正式部署前须在 `miniprogram/config/runtime.ts` 配置已备案 HTTPS API 域名，并完成微信登录服务端实现。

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
