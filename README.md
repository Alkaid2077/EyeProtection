# 户眼侠

Milestone 1 打通了开发身份、儿童档案、手动户外记录、持久化和首页今日累计。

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
4. 真机/生产部署时，将 `miniprogram/services/api.ts` 的 API 地址改为已备案 HTTPS 域名，启用域名校验，并以微信登录实现替换开发身份实现。

首次进入会创建本地开发家长身份并引导创建儿童昵称档案。保存手动记录后返回首页，今日累计会重新请求服务端指标。

## 验证

```powershell
cd backend
python -m pytest -q
python -m ruff check .
python -m mypy app
cd ..
npm run typecheck
```
