# 户眼侠 · 项目全景指南（PROJECT_GUIDE）

> 本文面向**第一次接触本仓库的新开发者 / 新助手**：只凭本文件 + 本地代码仓库，即可理解产品、跑起环境、定位模块并安全改代码。
> 所有事实以仓库实际代码为准；文档与代码不一致时以代码为准（本文已在不确定处显式标注）。
> 项目根目录：`C:\EyeProtection\EYE3\EyeProtection-main`。本机为 Windows PowerShell 5.1，Node.js v22、Python 3.13 可用，**系统无 git.exe**（推送走脚本，见第 9 章）。

---

## 1. 项目概述

### 1.1 产品定位

**户眼侠**是一个参加 2026 微信小程序开发大赛的**儿童护眼行为管理微信小程序**：家长是主要操作者，通过低负担的方式记录、规划、复盘孩子的户外时间、视力检查数据和日常护眼行为；儿童不需要自己的微信账号或手机，只在短时语音、眼保健操等场景短暂参与。

- 主要用户：6–12 岁儿童的家长（近视防控意识较强、愿意长期记录户外时间的家庭）。
- 被管理对象：儿童（以「档案」形式存在于家长账号下，不是独立注册用户）。
- 核心行为先聚焦三件事：**户外活动、眼保健操（内容待审核）、视力趋势记录**。
- 产品闭环：计划 → 执行 → 记录 → 反馈 → 复盘。

### 1.2 核心 UX 原则

> **少看、少点、少填；多说、多听、多出去。**

配套原则（来自 `doc/PRD.md` 与 `AGENTS.md`）：

- Voice First：能说就不打字；Audio First：能听就不看；Minimal UI：首页不堆卡片、不放图表、不放排行榜。
- Parent-managed：家长管理、儿童参与；Human Confirmation：语音解析出的结构化数据，保存前必须由家长确认。
- 确定性指标（时长、达标天数、连续打卡、统计、排行榜）全部由代码计算；自然语言理解、缺信息澄清、报告表达才交给服务端大模型。
- 视觉主题：**暖阳自然系极简**（暖白背景、太阳黄主色、叶绿达标色、浅蓝天气色）；不做紫蓝渐变、玻璃拟态、高饱和荧光、复杂动效。

### 1.3 户外目标的正确口径（铁律，勿写错）

每日户外目标默认 **120 分钟**（`daily_outdoor_goal_minutes`，可在档案里调整）。对外引用的健康依据只使用国家卫健委两份文件，**不得写成任何国际组织建议**：

- 国家卫生健康委员会《近视防治指南（2024年版）》：**儿童青少年每天户外活动至少 2 小时**。
- 《防控儿童青少年近视核心知识十条》：**每天日间户外活动不少于 2 小时，或者每周累计达到 14 小时**。

代码里首页/今日页的展示文案为「我国《近视防治指南》建议：儿童每天户外活动至少2小时；户外活动是防控近视有效、经济的方法」（`miniprogram/pages/sunshine/index.wxml`），未出现任何国际组织归属。

### 1.4 当前里程碑状态（以代码与 README 为准）

- README 口径：已完成 Roadmap **M1–M10 代码基线**（儿童档案、手动/计时/语音户外记录、天气时段建议、周月报告、视力趋势、眼保健操安全占位与计划、月度打卡榜、儿童语音交接、报告语音接口、上线前稳定性与隐私保护），**M11** 完成首个分享卡片增强（周报/月度打卡卡片，不含儿童昵称、地点、视力信息）。
- 2026-10-26 批次新增代码（已入库、已在部分页面可见）：开屏引导 onboarding、家庭绑定 family、固定户外时段 outdoor-plans、今日护眼轨迹 eye-care-logs、定位外出模式 outdoor-session、冷启动 warmup 修复。
- **刻意隐藏但代码保留**：眼保健操跟练（exercise 页）、护眼知识卡片音频（knowledge 页）、儿童语音模式（child-voice 页）、独立视力趋势页（vision-trend）、大模型报告解读（`REPORT_AI_ENABLED=false` 时用模板）。这些内容未通过权威人工审核前不得开放跟练/记录。

---

## 2. 技术栈

### 2.1 前端：原生微信小程序 + TypeScript

- 无前端框架，使用微信原生 WXML/WXSS/JS，页面逻辑用 TypeScript 编写，由微信开发者工具的 TypeScript 编译插件编译（`project.config.json` 中 `useCompilerPlugins: ["typescript"]`）。
- 视觉令牌（`doc/UI_DESIGN_SPEC.md`）：太阳黄 `--sun-500 #F4B942` / `--sun-400 #F6C85F`、叶绿 `--leaf-500 #8FBF9F` / `--leaf-300 #A8CFAF`、浅蓝 `--sky-400 #A9CBE8`、背景 `--bg-primary #FFFDF8` / `--bg-secondary #FAF9F5`、主文字 `#252522`、次文字 `#6F6F68`。
- 全局入口 `miniprogram/app.ts`：`onLaunch` 完成云环境初始化（`wx.cloud.init`）、鉴权 `ensureAuth()`、冷启动探活 `warmup()`、开屏分流、版本更新检查；`onShow` 触发每日一次的固定时段自动补记 `autoFillPlansOnce()` 与外出会话低频补记 `restoreOutdoorSession()`。
- 页面层 `miniprogram/pages/*/index.ts`（profile 含 `index.ts` 与 `create.ts`），每页一个 Page 对象。
- 请求层 `miniprogram/services/api.ts`：唯一的网络出口，封装鉴权、冷启动重试、云私有链路 `wx.cloud.callContainer` / 本地 `wx.request`/`wx.uploadFile`/`wx.downloadFile`、语音 base64 上传、报告音频落盘。
- 业务逻辑 `miniprogram/utils/*`（纯函数/状态机，全部可被 node 单测直接测试）。
- 类型定义 `miniprogram/types/models.ts` + `miniprogram/types/global.d.ts`。
- 运行环境配置 `miniprogram/config/runtime.ts`：按 `develop / trial / release` 切换 `local` / `cloud` 传输。

### 2.2 后端：FastAPI + SQLAlchemy + Alembic + SQLite（开发）

- Web 框架 FastAPI；ORM SQLAlchemy 2.0（DeclarativeBase）；迁移 Alembic；开发库 SQLite（`backend/huyanxia_dev.db`），生产必须换成 MySQL/PostgreSQL（启动校验会拒绝生产环境用 SQLite）。
- 分层（`backend/app/`）：
  - `api/`：`routes.py`（全部 HTTP 端点）、`deps.py`（依赖注入：`CurrentUser` 鉴权、`Db` 会话）。
  - `core/`：`config.py`（pydantic-settings 环境变量）、`constants.py`（昵称长度上限）、`timeutil.py`（北京时间工具，云端可能 UTC，所有「今天」判断必须用 `shanghai_today()`）。
  - `db/`：`base.py`（DeclarativeBase）、`session.py`（引擎与会话工厂，SQLite 开 busy timeout，MySQL/PG 开 `pool_pre_ping`）。
  - `models/entities.py`：全部 ORM 表；`models/__init__.py` 统一导出。
  - `repositories/outdoor.py`：数据访问辅助（`owned_profile`、`family_visible_profile`、`daily_total`）。
  - `schemas/`：`api.py`（业务请求/响应模型）、`voice.py`（语音解析与配额模型）。
  - `services/`：`auth.py`（开发身份/微信 jscode2session/云网关注入身份/签名令牌）、`voice_parser.py`（中文规则解析器）、`ai_providers.py`（ASR/大模型/TTS 提供商工厂与实现）、`asr_service.py` / `llm_service.py`（再导出边界）、`metrics.py`（日/周期指标）、`reports.py`（日报/周报/月报，模板解读，可选大模型解读）、`weather.py`（假/高德天气提供方、共享缓存、日配额）、`recommendation.py`（适宜时段筛选）、`leaderboard.py`（月度榜与徽章）、`exercise_content.py` / `knowledge_content.py`（固定审核内容清单）、`vision.py`（视力记录与趋势）、`quota.py`（语音日配额原子扣减）、`http_transport.py`（出站 SSL 上下文）。
- 健康探针在 `main.py`：`/health/live`、`/health/ready`（查库并确认核心表存在）、`/health/db`（轻量连通性）。

### 2.3 云托管部署（微信云托管）

- 仓库根 `Dockerfile`：`python:3.12-slim`，安装 `backend/requirements.txt`，拷贝 `backend/app`、`backend/migrations`、`alembic.ini`、`docker-entrypoint.sh`，`EXPOSE 80`。
- `backend/docker-entrypoint.sh`：先 `alembic upgrade head`，再 `uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-80}`。
- trial/release 走 `wx.cloud.callContainer` 私有链路（`X-WX-SERVICE: eye-protection-api`，环境 `prod-d8gjvi3go3d38f398`），不依赖公网域名；develop 走本机 `http://127.0.0.1:8000`。

### 2.4 GitHub 推送机制（无 git.exe）

本机没有 git 命令行，推送由父目录 `C:\EyeProtection\EYE3\` 下的 PowerShell 脚本（如 `push_fix3.ps1`）经 **GitHub Contents API** 完成：逐文件读本地字节 → base64 → 先 `GET /repos/{owner}/{repo}/contents/{path}?ref=main` 取 sha → `PUT` 覆盖。提交信息必须**纯英文**，脚本本身以 UTF-8 BOM 保存，仓库为 `Alkaid2077/EyeProtection` 的 `main` 分支。详见第 9 章。

---

## 3. 目录结构总览

### 3.1 顶层

```
EyeProtection-main/
├─ app.json / app.ts / app.wxss          # 小程序全局（页面注册、tabBar、全局逻辑）
├─ project.config.json / project.private.config.json
├─ tsconfig.json                        # strict, noEmit, typeRoots=miniprogram/types
├─ package.json                         # 前端 typecheck 与 8 个单测套件脚本
├─ Dockerfile                           # 云托管镜像
├─ .env.example                         # 本地环境变量样例（勿提交真实密钥）
├─ README.md / AGENTS.md
├─ miniprogram/                         # 前端（见 3.2）
├─ backend/                             # FastAPI 后端（见 3.3）
├─ scripts/                             # check-wxml.cjs、start-backend.ps1
└─ doc/                                 # PRD / TECHNICAL_DESIGN / UI_DESIGN_SPEC / IMPLEMENTATION_PLAN /
                                        # CLOUDBASE_DEPLOY / M10_RELEASE_CHECKLIST / 两份法律草案等
```

### 3.2 `miniprogram/pages` 逐页职责（app.json 共注册 19 个页面）

tabBar 5 个：记录 record / 今日 sunshine / 视力 vision / 报告 reports / 我的 profile。页面注册顺序以 `miniprogram/app.json` 的 `pages` 数组为准（下表按功能分组排列）。

| # | 页面路径 | 职责（一句话） | 入口 / 跳转关系 |
|---|---|---|---|
| 1 | `pages/record/index`（tab：记录，默认首页） | 今日目标进度 + 天气条 + 按住说话语音记录主 CTA，附手动记录/户外计时两个次要入口；展示今日语音剩余额度；解析结果进确认卡，家长确认/修改/取消后才保存 | 首页；跳 `manual-log`、`timer`；切档案返回本页 |
| 2 | `pages/sunshine/index`（tab：今日） | 今日户外进度、天气推荐时段、5 项护眼轨迹勾选与得分、今日记录列表、定位外出模式（开启/结束/取消） | 首页 tab；跳 `knowledge`、`leaderboard`、`outdoor-history`、`share-card`；`switchTab` 回 record；点今日记录项带 `edit={id}` 进 outdoor-history |
| 3 | `pages/vision/index`（tab：视力） | 录入/编辑/删除视力记录（双眼裸眼视力必填，球镜/柱镜/轴位/眼轴/备注可选），列表展开详情，页内简易趋势 | tab；跳档案切换器（profile/index） |
| 4 | `pages/vision-trend/index` | 独立 canvas 视力折线趋势页（最近 12 次），**当前 UI 无入口，代码保留** | 无入口；仅 `getVisionTrend` 接口在用 |
| 5 | `pages/reports/index`（tab：报告） | 本周/本月切换：指标解读、月度热力图、周趋势、时段分布；可播放/暂停报告语音；跳分享卡片 | tab；跳 `share-card`；档案切换返回 |
| 6 | `pages/leaderboard/index` | 账户档案榜 friend / 全国匿名榜 national 切换，月度有效打卡天数排名、并列同名次、4 档徽章；全国榜 opt-in 开关与公开昵称填写 | 由 sunshine 进入；档案切换返回 |
| 7 | `pages/privacy/index` | 静态「隐私与数据说明」页（档案/录音/定位/公开展示/删除五段说明），无逻辑 | 由 profile 进入 |
| 8 | `pages/share-card/index` | 本周回顾 / 本月打卡两种 canvas 卡片，取周报与档案榜数据生成不含敏感信息的图片，导出/预览保存 | 由 sunshine、reports 进入 |
| 9 | `pages/profile/index`（tab：我的） | 家长本人头像昵称编辑、儿童档案列表（选中/新建/删除）、入口：小家庭、固定户外时段、隐私说明 | tab；跳 `family`、`outdoor-plan`、`privacy`、`profile/create` |
| 10 | `pages/profile/create`（`pages/profile/create.ts`） | 新建/编辑儿童档案：昵称（≤12 字）、公历出生日期（优先）或出生年份、每日目标分钟数、年龄预览 | 由 profile 进入；无档案时被各页重定向 `?first=1` |
| 11 | `pages/manual-log/index` | 手动补录：日期、可选起止时间（可「只记录总时长」）、时长必填、可选地点，保存为 `source='manual'` | 由 record 进入；保存后 `switchTab` 回 record |
| 12 | `pages/timer/index` | 户外计时：开始/暂停/结束，状态持久化到本地存储防丢失，12 小时超长提醒，确认页可改时间/地点，保存为 `source='timer'` | 由 record 进入；保存后回 record |
| 13 | `pages/child-voice/index` | 儿童语音三阶段（child 说 → handoff 交家长 → parent 确认 → done），**当前 UI 无入口，代码保留** | 无入口 |
| 14 | `pages/outdoor-history/index` | 全部户外记录按日期分组、日期筛选、展开/收起、编辑弹窗、删除；支持 `?edit={id}` 定位某条 | 由 sunshine 进入 |
| 15 | `pages/knowledge/index` | 3 张固定护眼知识卡，`ready=false` 时播放按钮禁用（审核音频未配置） | 由 sunshine 进入 |
| 16 | `pages/exercise/index` | 眼保健操「先学一节 / 开始跟练」双模式 + 计划 + 完成记录；内容 `ready=false` 时跟练禁用，**当前 UI 无入口，代码保留** | 无入口 |
| 17 | `pages/onboarding/index` | 首次开屏：后台完成 `ensureAuth`+`warmup`，展示品牌与档案摘要，「开始使用」写 `onboardingDone` 后 `switchTab` 进 record | app.onLaunch 无 `onboardingDone` 时 `reLaunch` 到此 |
| 18 | `pages/family/index` | 家长模式（已绑定孩子列表、展开看今日记录与达标、输入 6 位码绑定）/ 孩子模式（生成 24h 有效 6 位绑定码） | 由 profile 进入 |
| 19 | `pages/outdoor-plan/index` | 工作日/周末分组的固定户外时段增删改、启用开关；供自动补记使用 | 由 profile 进入 |

### 3.3 `miniprogram/services`、`utils`、`types`、`config`

**`services/api.ts`**：唯一请求层。`ensureAuth()`（本地开发走 `/auth/dev`，云端走 `wx.login`→`/auth/wechat`，并发单例去重，401 自动换 token 重试一次）、`warmup()`（模块级单例探活 `/health/db`，冷启动策略重试，失败不阻断）、`request()`（cloud 走 `callContainer`，local 走 `wx.request`，429/5xx 走 `COLD_START_RETRY_POLICY` 重试）、`parseVoiceAudio()`（cloud 用 `/ai/voice/parse-base64` 的 JSON+base64，local 用 `wx.uploadFile` multipart `/ai/voice/parse`）、`downloadReportAudio()`（cloud 解码 base64 写本地文件，local 用 `wx.downloadFile`）。

**`miniprogram/utils/` 逐个说明：**

| 文件 | 职责 |
|---|---|
| `outdoor-session.ts` | 定位外出模式本地会话：`OutdoorSessionState`、300m 半径、返回 3 分钟沉降、6 分钟陈旧采样、12 小时会话上限、haversine 距离、`applySessionSample`、`restoreOutdoorSession` 低频补记 |
| `outdoor-plan-auto-fill.ts` | `autoFillPlansOnce()`：每日每档案一次，按周一~五/周末分组补记 `source='auto_plan'`，本地按日/按计划打标幂等 |
| `timer.ts` | 户外计时状态机与本地持久化：`buildTimerState/readTimerState/saveTimerState/clearTimerState`、`formatElapsed`、本地日期/时间取法、12 小时提醒常量 |
| `location.ts` | 天气用粗略定位：6 小时本地缓存、读/取坐标，坐标不落库 |
| `date.ts` | `localDate()` 取本地时区 `YYYY-MM-DD` |
| `retry.ts` | `COLD_START_RETRY_POLICY`（3 次尝试、1200ms 起退避、封顶 4s）、`sleepMs`、`backoffMs`、`withRetry` |
| `speech-plugin.ts` | `wx.getRecorderManager()` 包装：start/stop/onStart/onStop/onError；客户端不做识别，transcript 恒为空，识别全部在服务端 |
| `weather-recommendation-cache.ts` | 天气推荐 30 分钟本地缓存（按档案+日期），保存记录后主动清缓存 |
| `share-card.ts` | `weeklyShareCard/monthlyShareCard` 纯函数生成卡片文案（eyebrow/headline/detail/badge/footer） |
| `exercise.ts` | 眼保健操运行状态机：`canStartExercise`（全 ready + 同版本校验）、总时长、按秒定位节次、暂停/恢复/音频不可用/推进 |
| `profile.ts` | `PROFILE_NICKNAME_MAX_LENGTH = 12` 常量 |
| `profile-navigation.ts` | 档案切换器返回路径：5 分钟有效期、tab 页/详情白名单、`openProfileSwitcher`、`returnAfterProfileSelection` |
| `child-voice.ts` | `childVoiceOutcome()`：把语音响应映射为儿童阶段/家长确认阶段的文案与 draft |
| `age.ts` | `calendarAgeLabel`（周岁/月龄/X岁X个月）、`approximateAgeLabel`（仅出生年份的「约X岁」） |

**`types/models.ts`**：前端全部接口类型（Profile、OutdoorLog、DailyMetrics、PeriodReport、WeatherRecommendation、VisionRecord/Trend、Exercise*、MonthlyLeaderboard、Family*、OutdoorPlan、EyeCareLog、VoiceParseResponse、AIQuota、KnowledgeCard 等）。**`config/runtime.ts`**：环境判定、传输切换、分路径超时（普通 20000ms、语音 100000ms、鉴权 30000ms）、`CLOUD_ENV_ID` / `CLOUD_SERVICE_NAME`、网络错误文案。

### 3.4 `backend/app` 分层职责（补 2.2）

- `api/routes.py`：全部端点（第 6 章清单）；`api/deps.py`：`CurrentUser`（dev: 前缀令牌在非 development 环境拒绝）、`Db`。
- `core/config.py`：pydantic-settings，`app_env/database_url/asr_provider/llm_provider/report_ai_enabled/tts_provider/weather_provider/wechat_*/auth_token_secret` 等；`validate_startup_settings` 拒绝 production + SQLite。
- `core/timeutil.py`：`SHANGHAI_TZ` 固定 UTC+8，`shanghai_now()/shanghai_today()`。
- `db/base.py` / `db/session.py`：DeclarativeBase、引擎（SQLite busy timeout 30s；其他 `pool_pre_ping=True, pool_recycle=1800`）、`get_db` 生成器。
- `models/entities.py`：11 张表（第 4 章）。
- `repositories/outdoor.py`：`owned_profile`（属主校验）、`family_visible_profile`（属主或已绑定家长只读）、`daily_total`（当日分钟合计）。
- `schemas/api.py`、`schemas/voice.py`：请求/响应模型与校验。
- `services/`：见 2.2；`ai_providers.py` 提供 `fake / openai_compatible / tencent(ASR) / edge_tts` 等工厂实现，`synthesize_with_fallback` 在 edge-tts 失败时回退 openai_compatible。

### 3.5 `scripts/`、`migrations/`、`backend/tests/`

- `scripts/check-wxml.cjs`：静态检查全部 `.wxml` 引号成对、`wx:if/wx:elif` 必须写成 `wx:if="{{...}}"` 形式。
- `scripts/start-backend.ps1`：找可用 Python（优先 `backend/.venv`），先 `alembic upgrade head`，已在运行则直接提示不重复占 8000 端口，再 `uvicorn --reload`。
- `backend/migrations/versions/`：0001→0012 线性链（0001 基础、0002、0003 vision_records、0004 exercises、0005 leaderboards、0006 birth_date、0007 avatar、0008 清理开发昵称、0009 weather_cache、0010 family_bindings、0011 outdoor_plans、0012 eye_care_logs）。
- `backend/tests/`：pytest，18 个文件（`test_milestone_one..eleven`、`test_production_database`、`test_profile_birth_date`、`test_report_ai_flag`、`test_review_fixes`、`test_supplement_voice_parser_edge`、`test_weather_amap`、`test_wechat_auth`）；`conftest.py` 用内存 SQLite + 全部 provider 强制 fake。

---

## 4. 数据模型（以 `backend/app/models/entities.py` 为准）

开发库为 SQLite：`backend/huyanxia_dev.db`（生产禁用）。所有表带 `created_at/updated_at`（WeatherCache 除外）。

| 表 | 关键字段 | 用途 |
|---|---|---|
| `users` | `id` PK；`dev_subject`(唯一,可空)；`wechat_openid`(唯一,可空)；`nickname`；`avatar_url`(Text, base64 dataURL) | 家长账号。开发身份用 `dev_subject`，正式登录用 `wechat_openid` |
| `profiles` | `id`；`user_id` FK→users；`profile_type`(默认 `child`)；`nickname`(≤12)；`birth_year`；`birth_date`(可空,优先)；`daily_outdoor_goal_minutes`(默认120)；`leaderboard_enabled`(默认 false)；`leaderboard_display_nickname`(可空) | 儿童档案，挂在家长账号下；公开昵称仅全国榜用 |
| `outdoor_logs` | `id`；`profile_id` FK；`date`(索引)；`start_time`/`end_time`(可空 Time)；`duration_minutes`；`location_text`(≤100,可空)；`activity_type`(≤50,可空)；`source` ∈ `manual/timer/voice/location/auto_plan` | 户外记录主表；当日多行分钟数直接累加 |
| `vision_records` | `id`；`profile_id`；`exam_date`(索引)；`left/right_visual_acuity`(0–6)；`left/right_sphere`、`left/right_cylinder`、`left/right_axis`、`left/right_axial_length`(均可空)；`notes`(≤500) | 视力检查记录 |
| `ai_usage` | `id`；`user_id`；`date`；`voice_parse_count`；唯一约束 `(user_id, date)` | 语音日配额计数（每日 5 次，原子条件更新） |
| `exercise_plans` | `id`；`profile_id`；`weekday`(0=周一…6=周日)；`planned_time`；`enabled` | 眼保健操固定计划（内容未审核，页面隐藏） |
| `exercise_logs` | `id`；`profile_id`；`date`；`planned_time`(可空)；`completed_at`；`content_version`(默认 review-required-v1) | 眼保健操完成记录；内容未 ready 时服务端拒绝写入 |
| `weather_cache` | `cache_key` PK；`payload`(Text)；`expires_at`(索引)；`created_at` | 高德预报/逆地理缓存 + 日配额计数器共用表（键见 5.7） |
| `family_bindings` | `id`；`profile_id`(唯一)；`parent_user_id`(可空 FK→users, SET NULL)；`bind_code`(唯一,可空)；`code_expires_at` | 一档案一行；家长兑换前 parent_user_id 为空 |
| `outdoor_plans` | `id`；`profile_id`；`weekday_group` ∈ `weekday/weekend`；`start_time`；`end_time`；`enabled` | 固定户外时段，供自动补记 |
| `eye_care_logs` | `id`；`profile_id`；`date`(索引)；`task_key`(≤30)；`completed_at`；唯一约束 `(profile_id, date, task_key)` | 今日护眼轨迹勾选态；后端只存勾选，评分在前端算 |

---

## 5. 核心业务逻辑

### 5.1 语音记录链路（child-voice / record 页 → `/ai/voice/*`）

1. 前端 `createSpeechRecorder()` 用 `wx.getRecorderManager()` 按住说话（mp3、16kHz、单声道、48kbps；服务端代码默认上限 60s，可由环境变量 `VOICE_MAX_DURATION_SECONDS` 覆盖，`.env.example` 示例为 120）；**客户端不做识别**。
2. 本地开发：`wx.uploadFile` multipart 到 `POST /ai/voice/parse`（字段 `profile_id/duration_seconds/audio`）；云私有链路：读本地文件 base64，POST `/ai/voice/parse-base64`（JSON：`profile_id/duration_seconds/audio_base64/content_type/filename`）。纯文本补录走 `POST /ai/voice/parse-text`。
3. 服务端 `_parse_voice_audio_bytes`：先 `ensure_available` 查日配额 → 校验时长≤60s、类型 audio/*、体积≤5MB、3s 频控 → ASR 转写（`get_asr_provider`，失败抛 502 且**不扣次数**）→ 交 `_voice_response_async`。
4. `_voice_response_async`：先过**确定性规则解析器 `parse_outdoor_text`**（中文数字、X 小时 X 分钟、半小时、多个互相矛盾时长直接判澄清、非业务词如论文/作文/股票判 unsupported）；只有 unsupported 或需澄清、且 `llm_provider≠fake`、且不是「显式矛盾时长」时才走大模型兜底；`location/activity` 字段在服务端被剥离；**显式矛盾时长绝不由模型修补**。
5. 配额：仅 `parsed`（完整成功）才 `consume` 原子扣减（`UPDATE ... WHERE voice_parse_count < limit`，rowcount=1 才算成功）；clarification/unsupported 只返回剩余额度不扣分；超限返回 429 友好提示「今日智能语音次数已用完，仍可使用手动记录或户外计时」。
6. 返回 `VoiceParseResponse{status: parsed|clarification|unsupported, transcript, result, remaining_quota}`；前端展示确认卡，家长确认后 `POST /outdoor-logs`（`source='voice'`）。

### 5.2 日/周/月统计与报告（`metrics.py` / `reports.py`）

- 日指标 `GET /metrics/daily`：当日 `duration_minutes` 合计、`remaining_minutes=max(goal-total,0)`、`goal_met`。
- 周期指标 `GET /metrics/weekly|monthly`：周界周一~周日，月界自然月；当前周期截断到今天；输出总分钟、日均、`goal_days`（达到每日目标天数）、`checkin_days`（当日累计≥30 分钟记 1 个有效打卡日）、`longest_streak`（连续打卡最长天数）、工作日/周末日均、环比 `period_over_period_change`（上周期为 0 时返回 null）。
- 报告 `GET /reports/daily|weekly|monthly`：模板解读默认开启（`interpretation_source='template'`）；仅 `REPORT_AI_ENABLED=true` 才尝试大模型 `generate_report`，失败回退模板；指标永不靠模型计算。
- 报告语音：`GET /reports/{weekly|monthly}/audio`（二进制）与 `/audio-base64`（云链路），每次实时合成，edge-tts 失败回退 openai_compatible，再失败 503。

### 5.3 定位外出模式 outdoor-session（sunshine 页）

- 「开启外出」以当前定位为起点存本地会话（坐标只存本地，不上传后端）；页面内每 5 分钟采样一次，距起点 >300m 累计分钟，回到 300m 内持续 3 分钟切 `returning` 且不再累计。
- `app.ts onShow` 的 `restoreOutdoorSession()` 做低频补记：距上次采样 >6 分钟才取一次定位；定位不可按时按经过时间保守累计；会话超 12 小时或跨天直接丢弃。
- 「结束并记录」只上报**累计分钟数**（不带起止时间，避免后端「起止差=时长」422），`POST /outdoor-logs` 时 `source='location'`；「取消」不落库。与手动/计时/语音记录在服务端按分钟累加，不做自动去重合并（用户可在历史页删改）。

### 5.4 固定时段 outdoor-plans 自动补记（`outdoor-plan-auto-fill.ts`）

- `app.ts onShow` 触发 `autoFillPlansOnce()`，每日每档案只跑一次（本地 `autoPlanRun:{profile}:{date}` 标记）。
- 按周一~五=weekday、周末=weekend 分组；仅处理 `enabled` 且当前时间已过 `end_time` 的计划；当天存在无起止时间的记录（无法判断重叠）则跳过；当天该时段 `start±60min` 内已有记录则跳过；每计划再打 `autoPlanFilled:{profile}:{date}:{planId}` 标记。
- 补记 `source='auto_plan'`，`duration_minutes=end-start`；后端 `POST /outdoor-logs` 对同 profile/date/start/end/source=auto_plan 幂等，重复请求返回已有行。用户可在今日页/历史页删改。

### 5.5 家庭绑定 family_bindings（家长只读）

- 孩子模式：`POST /family/bind-code{profile_id}` 生成 6 位数字码（24h 有效，每次换新码），`family_bindings.parent_user_id` 暂为空。
- 家长模式：`POST /family/bind{code}` 兑换（码存在、未绑定、未过期、非自己档案），写入 `parent_user_id`。
- 家长视角 `GET /family/members`（孩子档案+今日分钟）、`GET /family/profiles/{id}/outdoor-logs`、`GET /family/profiles/{id}/metrics/daily`，均走 `family_visible_profile`：**只能读，不能改/删**（写接口只认属主）。

### 5.6 护眼轨迹 eye-care-logs（评分在前端）

- sunshine 页固定 5 个 task_key：`outdoor_checkin`（户外打卡 30 分钟）、`look_far`（远眺休息）、`eye_exercise`（眼保健操）、`reading_posture`（读写姿势）、`early_sleep`（早睡）。
- 后端只存勾选态：`POST /eye-care-logs` 幂等（同 profile+date+task_key 返回原行，唯一约束兜底），`DELETE /eye-care-logs/{id}` 取消勾选。
- 评分 `eyeCareScore = 已勾选数/5*100` 在前端计算，后端不算分。

### 5.7 天气缓存 weather_cache 与推荐时段（`weather.py` / `recommendation.py`）

- 提供方 `fake`（开发固定晴天）/ `amap`（高德天气+逆地理）；坐标经 POST 请求体传输，客户端降到约 0.001 度（百米级），服务端不持久化坐标。
- 共享缓存表 `weather_cache`：`forecast:{adcode}`（整包今日+3 天预报，TTL 43200s=12h）、`loc:{网格lat:网格lng}`（逆地理 adcode+城市名，网格 0.02 度，TTL 2592000s=30 天）、`count:{date}`（日请求配额，上限 150，TTL 2 天自然滚动）；过期行顺手清理。
- 推荐槽位条件：10℃≤温度<35℃、降水≤0.2mm、降水概率<60、UV≤8；取连续适宜小时，最多 3 个槽位，时长不超过剩余目标分钟；天气服务任何失败都非阻塞降级为提示文案，记录功能不受影响。

---

## 6. 前后端 API 契约清单

除 `/auth/dev`、`/auth/wechat`、`/health/*` 外，全部需要 `Authorization: Bearer <token>`。响应 JSON 字段以 `backend/app/schemas/api.py`、`schemas/voice.py` 为准。

### 6.1 健康与鉴权

| 方法 | 路径 | 请求 | 响应 / 说明 |
|---|---|---|---|
| GET | `/health/live` | 无 | `{status:"ok"}`，存活探针 |
| GET | `/health/ready` | 无 | 查库并确认 users/profiles/outdoor_logs 存在，否则 503 |
| GET | `/health/db` | 无 | `{ok:true, database:<scheme>}`，轻量连通性 |
| POST | `/auth/dev` | `{dev_subject}`（仅 development） | `{access_token, token_type:"bearer"}`；非开发环境 404 |
| POST | `/auth/wechat` | `{code}`；或云网关注入 `X-WX-OPENID/X-WX-APPID/X-WX-ENV` 头 | `{access_token, token_type}`；换 code 失败 503，不回显微信错误 |

### 6.2 账号与档案

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/me` | — | `{id, nickname, avatar_url, has_wechat}` |
| PATCH | `/me` | `{nickname?, avatar_url?}`（avatar 必须 `data:image/` 前缀） | MeRead |
| GET | `/profiles` | — | ProfileRead[]（仅本人档案） |
| POST | `/profiles` | `{nickname, birth_year?, birth_date?, daily_outdoor_goal_minutes=120, leaderboard_enabled=false, leaderboard_display_nickname?}`（昵称≤12；birth_date 与 birth_year 至少一个；开榜必须填公开昵称） | ProfileRead，201 |
| PATCH | `/profiles/{id}` | 同上字段（显式 null 拒绝） | ProfileRead；非属主 404 |
| DELETE | `/profiles/{id}` | — | 204；级联删该档案记录 |

### 6.3 户外记录

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/outdoor-logs` | `{profile_id, date, start_time?, end_time?, duration_minutes(1–1440), location_text?, activity_type?, source?}`（起止必须同时给/同时空；给了起止则时长必须等于起止差） | OutdoorLogRead，201；auto_plan 同键幂等 |
| GET | `/outdoor-logs?profile_id=&date?=` | query | OutdoorLogRead[]（日期倒序） |
| PATCH | `/outdoor-logs/{id}` | 部分字段，合并后重新校验起止/时长 | OutdoorLogRead |
| DELETE | `/outdoor-logs/{id}` | — | 204 |

### 6.4 视力

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/vision-records` | `{profile_id, exam_date, left/right_visual_acuity(0–6), left/right_sphere?, left/right_cylinder?, left/right_axis?(0–180), left/right_axial_length?(10–40), ...notes?}` | VisionRecordRead，201 |
| GET | `/vision-records?profile_id=` | — | 记录列表（exam_date 倒序） |
| GET | `/vision-trend?profile_id=` | — | `{profile_id, points:[{exam_date,left_visual_acuity,right_visual_acuity}]}` |
| PATCH | `/vision-records/{id}` | 部分字段（合并后全量校验） | VisionRecordRead |
| DELETE | `/vision-records/{id}` | — | 204 |

### 6.5 指标与报告

| 方法 | 路径 | 响应 |
|---|---|---|
| GET | `/metrics/daily?profile_id=&date=` | DailyMetrics：`outdoor_minutes/daily_goal_minutes/remaining_minutes/goal_met` |
| GET | `/metrics/weekly|monthly?profile_id=&date?=` | PeriodMetrics（见 5.2） |
| GET | `/reports/daily?profile_id=&date?=` | DailyReport：`outdoor_minutes/daily_goal_minutes/goal_met/checkin_earned/suggestion` |
| GET | `/reports/weekly|monthly?profile_id=&date?=` | PeriodReport（指标 + `interpretation/interpretation_source: template|llm` + `change_vs_last_week|month`） |
| GET | `/reports/{weekly|monthly}/audio?profile_id=&date?=` | 二进制音频（Cache-Control: private, no-store） |
| GET | `/reports/{weekly|monthly}/audio-base64?profile_id=&date?=` | `{audio_base64, content_type}` |
| GET | `/debug/tts-test` | 各 TTS 提供商探测结果（排障用） |

### 6.6 天气

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/weather/recommendation?profile_id=&latitude=&longitude=&current_time=` | query（经纬度必须同时给/空） | WeatherRecommendation（见下） |
| POST | `/weather/recommendation` | `{profile_id, latitude?, longitude?, current_time?}` | 同上；坐标走 body 不进访问日志 |

WeatherRecommendation：`profile_id/date/current_time/outdoor_minutes/daily_goal_minutes/remaining_minutes/checkin_earned/location_available/weather_available/location_label?/daily_low_temperature_c?/daily_high_temperature_c?/current_weather?/recommended_slots[]/message`；slot：`start/end/duration_minutes/weather{time,temperature_c,precipitation_mm,precipitation_probability,uv_index,condition}`。

### 6.7 语音配额与解析

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/ai/quota` | — | `{used, limit, remaining, date}`（limit=5） |
| POST | `/ai/voice/parse-text` | `{profile_id, text(1–1000字)}` | VoiceParseResponse |
| POST | `/ai/voice/parse` | multipart：`profile_id, duration_seconds(1–120), audio` | VoiceParseResponse（本地开发） |
| POST | `/ai/voice/parse-base64` | `{profile_id, duration_seconds, audio_base64, content_type?, filename?}` | VoiceParseResponse（云链路） |

VoiceParseResponse：`status: parsed|clarification|unsupported, transcript?, result{valid,intent:outdoor_log|unsupported,date?,start_time?,end_time?,duration_minutes?,location?,activity?,needs_clarification,clarification_question?}, remaining_quota`。

### 6.8 眼保健操（内容未审核，隐藏）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/exercise-content` | 固定 8 节占位，全部 `ready=false` |
| GET/POST | `/exercise-plans`（POST）；PATCH/DELETE `/exercise-plans/{id}` | `{profile_id, weekday(0=周一..6), planned_time, enabled}` |
| GET | `/exercise-logs?profile_id=&date?=` | 完成记录 |
| POST | `/exercise-logs` | `{profile_id, date, planned_time?, completed:true, content_version}`；内容未 ready 返回 409 |

### 6.9 家庭

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/family/bind-code` | `{profile_id}` | `{code, expires_at}`（24h） |
| POST | `/family/bind` | `{code}`（4–12 位） | ProfileRead |
| GET | `/family/members` | — | `[{profile: ProfileRead, today_minutes}]` |
| GET | `/family/profiles/{id}/outdoor-logs?date?=` | — | OutdoorLogRead[]（只读） |
| GET | `/family/profiles/{id}/metrics/daily?date=` | — | DailyMetrics（只读） |

### 6.10 固定时段与护眼轨迹

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET/POST | `/outdoor-plans`（POST）；PATCH/DELETE `/outdoor-plans/{id}` | `{profile_id, weekday_group:weekday|weekend, start_time, end_time, enabled}`（end>start） | OutdoorPlanRead |
| GET | `/eye-care-logs?profile_id=&date?=` | — | EyeCareLogRead[] |
| POST | `/eye-care-logs` | `{profile_id, date, task_key}` | EyeCareLogRead（幂等） |
| DELETE | `/eye-care-logs/{id}` | — | 204 |

### 6.11 知识卡与排行榜

| 方法 | 路径 | 响应 |
|---|---|---|
| GET | `/knowledge-cards` | `[{card_id,title,duration_seconds,summary,audio_url?,audio_status,content_version,ready}]`（全部 ready=false） |
| GET | `/leaderboards/monthly?profile_id=&board_type=friend\|national&date=` | MonthlyLeaderboard：`month/board_type/scope_note/opted_in/entries[{display_nickname,checkin_days,rank}]/current_checkin_days/current_rank?/badges[{code,title,days_required,earned}]`；徽章 5/10/20/28 天 |

---

## 7. 构建 / 验证命令

> 前端在仓库根目录执行；后端命令先 `cd backend`。PowerShell 5.1。

### 7.1 前端

```powershell
# 类型检查（tsc --noEmit，strict）
npm run typecheck

# WXML 静态检查（引号成对、wx:if 格式）
npm run test:wxml

# 8 个纯逻辑单测套件（先 tsc 编译到 .timer-test-build 再 node 跑 .test.cjs）
npm run test:timer
npm run test:exercise
npm run test:child-voice
npm run test:runtime
npm run test:retry
npm run test:share-card
npm run test:age
npm run test:profile-navigation
```

### 7.2 后端（先建虚拟环境并安装依赖）

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
Copy-Item ..\.env.example .env
python -m alembic upgrade head
python -m pytest -q
python -m ruff check .
python -m mypy app
python -m uvicorn app.main:app --reload
```

依赖说明：`requirements.txt`（fastapi、uvicorn、sqlalchemy、alembic、pydantic-settings、psycopg、PyMySQL、python-multipart、httpx、certifi、edge-tts）；`requirements-dev.txt` 追加 pytest 8.4.2、httpx 0.28.1、ruff 0.12.12、mypy 1.17.1。

### 7.3 一键启动后端（根目录）

```powershell
npm run dev:backend
# 等价于 powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-backend.ps1
```

脚本自动找可用 Python、先跑迁移、已在运行则不重复占 8000 端口，再 `uvicorn --reload`。API 文档：`http://127.0.0.1:8000/docs`。

---

## 8. 已知约束与铁律

1. **可见文案禁词**：不出现独立的「AI」字样（代码标识符如 `/ai/quota`、`ai_usage`、`getAIQuota` 保留原样）；禁用极限词、医疗功效承诺、诊断/治愈/治疗类表述；不做医疗诊断。
2. **个人主体**：本小程序为个人升级版，无企业背书；微信同声传译插件仅企业主体可用，故不接入，识别走服务端。
3. **健康内容固定审核**：眼保健操动作/讲解/示意图/音频、护眼知识卡音频必须使用权威来源人工审核后的固定内容，未审核前 `ready=false`，不得跟练、不得记完成、不得临场生成。
4. **隐私规则**：儿童不独立注册、不要真实姓名；排行榜默认关闭；全国榜只展示公开昵称 + 当月有效打卡天数 + 排名；禁止展示学校、精确位置、视力数据、家庭地址、真实姓名；服务端日志不记原始语音、不记视力敏感数据、不记精确位置；坐标只作天气瞬时输入不落库。
5. **SQLite 仅开发库**：production 启动校验拒绝 SQLite；生产用 CloudBase MySQL（`mysql+pymysql://...`）或 PostgreSQL（`postgresql+psycopg://...`），容器文件系统不持久化。
6. **密钥只在服务端**：任何 ASR/大模型/TTS/微信/高德密钥不得进小程序、不得提交仓库；全部走云托管环境变量。
7. **确定性归代码、表达归模型**：时长/达标/连续/统计/排行榜由代码算；模型只做自然语言解析、澄清、报告表达，缺信息必须澄清、不自行补数字、不做通用聊天。
8. **文档优先级（AGENTS.md）**：用户最新明确指令 > PRD > TECHNICAL_DESIGN > UI_DESIGN_SPEC > IMPLEMENTATION_PLAN > 外部 Skill；冲突时按此顺序。
9. 开发身份 `dev:` 令牌在非 development 环境由服务端拒绝；trial/release 固定走云私有链路，不回退本机或公网域名。
10. 户外 2 小时口径只引国家卫健委文件（见 1.3），不得写成国际组织建议。
11. 响应统一加安全头：`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`（`main.py` 中间件）；云私有链路不走 CORS，仅未来 H5 才填具体 HTTPS 来源，生产不用 `*`。

---

## 9. 部署与发版流程

### 9.1 推送 GitHub（无 git.exe，Contents API 脚本）

1. 父目录 `C:\EyeProtection\EYE3\` 下维护 PowerShell 推送脚本（如 `push_fix3.ps1`），仓库 `Alkaid2077/EyeProtection`、分支 `main`。
2. 流程：逐文件读本地字节 → base64 → `GET https://api.github.com/repos/Alkaid2077/EyeProtection/contents/{path}?ref=main` 取现有 `sha`（404 视为新文件不需要 sha）→ `PUT` 同路径带 `message/content/branch/sha`。
3. 规则：commit message **纯英文**；脚本文件以 **UTF-8 BOM** 保存；`?ref=main` 显式传参避免默认分支歧义；每个文件间隔 300ms；最后汇总 ok/failed，有失败 exit 1。
4. 真实 token 写在脚本里，勿提交进仓库；改脚本时注意不要把 token 带进推送内容。

### 9.2 微信开发者工具上传

1. 工具导入仓库根目录（`project.config.json` 已配 appid `wx1c1267ca4dc9950e`，`miniprogramRoot=miniprogram/`，构建时忽略 backend 目录）。
2. 本地调试开「不校验合法域名」、后端跑在 127.0.0.1:8000；体验版/正式版不需要合法域名配置。
3. 上传前跑第 7 章全部检查；确认「代码质量 → 组件」通过（已启用 `lazyCodeLoading: requiredComponents`）。

### 9.3 云托管构建

- 目标目录仓库根，Dockerfile=`Dockerfile`，监听端口 80（或平台注入的 `PORT`）；存活 `/health/live`、就绪 `/health/ready`。
- `docker-entrypoint.sh` 先 `alembic upgrade head` 再启动 uvicorn；启动日志应先出现 `Applying database migrations...`。
- 控制台逐项配置环境变量（`APP_ENV=production`、`DEV_AUTH_ENABLED=false`、`DATABASE_URL`、`ASR_PROVIDER/LLM_PROVIDER/REPORT_AI_ENABLED=false/TTS_PROVIDER=edge_tts`、`AI_BASE_URL/AI_API_KEY/ASR_MODEL/LLM_MODEL/TTS_VOICE`、`WEATHER_PROVIDER=amap/WEATHER_API_KEY`、`WECHAT_APP_ID/WECHAT_APP_SECRET`、`CLOUDBASE_ENV_ID`、`AUTH_TOKEN_SECRET`），不写镜像、不提交仓库。
- 私有链路：小程序已关联环境 `prod-d8gjvi3go3d38f398`，服务名 `eye-protection-api`（注意 `eye-protection-api-002` 是历史版本名，不能写进 `X-WX-SERVICE`）；验证通过后可关公网访问，但出站公网（微信/高德/语音服务/TTS）必须保持开启。
- 完整参数见 `doc/CLOUDBASE_DEPLOY.md`；上线人工项见 `doc/M10_RELEASE_CHECKLIST.md`（主体类目、隐私指引声明、AppSecret、数据库备份、真机弱网/切后台测试、法律草案审阅、医学内容签字等）。

---

## 10. 给新来者的上手路径

### 10.1 先读什么（按顺序）

1. `README.md` → 全局认识本地启动与验证。
2. 本文档 PROJECT_GUIDE.md（第 1、4、6 章优先）。
3. `doc/PRD.md`（产品原则与页面诉求）→ `doc/TECHNICAL_DESIGN.md`（架构约束）→ `doc/IMPLEMENTATION_PLAN.md`（里程碑脉络）→ `doc/M10_RELEASE_CHECKLIST.md`（未完成的人工项）。
4. 代码主线：`miniprogram/app.ts` → `miniprogram/config/runtime.ts` → `miniprogram/services/api.ts` → 目标页面 → `backend/app/main.py` → `backend/app/api/routes.py` → 对应 `services/*.py`。

### 10.2 怎么跑后端

```powershell
cd C:\EyeProtection\EYE3\EyeProtection-main\backend
python -m venv .venv; .\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
Copy-Item ..\.env.example .env
python -m alembic upgrade head
python -m uvicorn app.main:app --reload
# 浏览器开 http://127.0.0.1:8000/docs 逐个点端点
```

### 10.3 怎么跑前端校验

```powershell
cd C:\EyeProtection\EYE3\EyeProtection-main
npm install
npm run typecheck
npm run test:wxml
# 改动哪个 utils 就跑对应套件，例如改 timer：npm run test:timer
```

微信开发者工具导入根目录，开「不校验合法域名」，确认后端在跑；首次进入先走 onboarding 开屏，无儿童档案时由各页重定向到 `profile/create` 引导建档。

### 10.4 改代码检查清单

- [ ] 改了业务逻辑：跑相关前端单测套件 + `npm run typecheck`；后端改了跑 `pytest -q`、`ruff check .`、`mypy app`。
- [ ] 新增/改字段：同步 `entities.py`、`schemas/api.py`、`routes.py`、`types/models.ts`、`services/api.ts`，并补一条 Alembic 迁移（线性接在 0012 之后）。
- [ ] 新增端点：鉴权用 `CurrentUser`；属主校验走 `owned_profile`，家庭只读走 `family_visible_profile`；日期判断用 `shanghai_today()`。
- [ ] 文案自查：无独立「AI」字样、无极限词、无医疗功效承诺、2 小时口径不写错归属。
- [ ] 不把任何密钥写进前端或仓库；provider 失败保持非阻塞降级。
- [ ] 页面改动跑 `npm run test:wxml`；隐藏功能（exercise/knowledge/child-voice/vision-trend）不要私自加入 tabBar 或首页入口。
- [ ] 提交信息纯英文（推送脚本要求）；推送前确认脚本文件为 UTF-8 BOM。

---

### 附：关键常量速查

- 语音日配额 `VOICE_DAILY_LIMIT=5`；客户端录音固定 60000ms（mp3/16kHz/单声道/48kbps），服务端 `VOICE_MAX_DURATION_SECONDS` 默认 60、`VOICE_MAX_AUDIO_BYTES=5MB`、`VOICE_RATE_LIMIT_SECONDS=3`、`VOICE_MAX_TEXT_LENGTH=1000`；上述均可被同名环境变量覆盖。
- 有效打卡 `CHECKIN_MINUTES=30`；默认日目标 120 分钟；昵称上限 12 字。
- 外出模式半径 300m、返回沉降 3min、陈旧采样 6min、会话上限 12h。
- 天气：预报 TTL 12h、adcode 缓存 30 天、日配额 150；适宜槽位 10≤温<35、降水≤0.2mm、概率<60、UV≤8、最多 3 槽。
- 超时：普通 20000ms、语音 100000ms、鉴权 30000ms；冷启动重试 3 次、1200ms 起、封顶 4s。
