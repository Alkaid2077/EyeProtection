# 户眼侠 M10 上线检查单

本清单把代码内已完成项与必须由运营主体/微信后台完成的事项分开。任何带“人工”的项目都不能由代码仓库替代。

## 代码基线

- [x] P0 主路径、计时、天气降级、报告、多档案与视力记录具备自动化测试。
- [x] ASR、LLM、天气和 TTS 失败均有非阻塞降级。
- [x] 全国榜默认关闭，只公开公开昵称、打卡天数和排名。
- [x] 未审核眼保健操与医学知识内容保持 `ready=false`，不能跟练或记完成日志。
- [x] 开发身份在非 development 环境下由服务端拒绝。
- [x] trial/release 构建固定使用 CloudBase 环境 ID 与服务名，不回退到本机、公网测试域名或开发身份。
- [x] API 默认返回 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff` 和 `Referrer-Policy: no-referrer`。
- [x] 天气坐标通过 POST 请求体传输，并在客户端降至约 0.001 度精度（约百米级）；服务端不持久化坐标。
- [x] `/health/live` 与 `/health/ready` 可用于部署探针。
- [x] `wx.login` → `/auth/wechat` → `jscode2session` → 签名会话的正式登录代码已实现，并有自动化测试。
- [x] Edge TTS 使用服务端 `edge-tts`、默认 `zh-CN-XiaoxiaoNeural`，不要求 `TTS_MODEL`，并有最小音频测试。
- [x] 未完成的眼保健操、护眼知识、儿童语音入口和报告 AI 解读已从当前 UI 隐藏，代码保留。

## 发布配置（人工）

- [ ] 确认小程序名称“户眼侠”、主体、服务类目和个人主体适用范围。
- [ ] 审核 Logo、简介和商店截图，不使用未授权素材或医疗效果承诺。
- [ ] 在微信公众平台确认 AppID，并在“设置 → 服务内容声明 → 用户隐私保护指引”中声明麦克风、粗略位置信息及实际第三方处理者；体验版也配置体验版指引。
- [x] 体验版/正式版通过 `wx.cloud.callContainer` 访问同一微信云托管环境，不依赖公网测试域名、request 合法域名或自购域名。
- [ ] 在小程序后台取得 AppSecret，配置 `WECHAT_APP_ID`、`WECHAT_APP_SECRET`、`AUTH_TOKEN_SECRET`，并用体验版真机审核正式登录；生产环境保持 `APP_ENV=production`、`DEV_AUTH_ENABLED=false`。
- [ ] 确认生产 `DATABASE_URL` 指向微信云托管 MySQL 的 `huyanxia` 数据库，检查 `alembic_version` 和业务表，并配置备份与恢复演练。
- [ ] 配置 ASR/LLM/TTS/天气供应商密钥，仅放服务端秘密管理系统，不写入仓库或小程序。
- [ ] 仅在未来增加网页/H5 客户端时配置其实际 HTTPS 来源与自定义域名；当前小程序私有链路可将 `CORS_ORIGINS` 留空。
- [ ] 确认限流、日志脱敏与保留周期、监控告警接收人和云资源续费/欠费提醒。
- [ ] 由运营主体/法务审阅 `PRIVACY_POLICY_DRAFT.md` 与 `USER_AGREEMENT_DRAFT.md`，替换全部待填写字段。
- [ ] 由医学内容负责人提供并签字确认固定课程文字、示意图、音频和版本号；未完成前不得改为 `ready=true`。

## 权限与真机（人工）

- [ ] 首次使用录音时，微信权限提示与产品内说明一致；拒绝后仍可手动记录。
- [ ] 首次使用定位时用途说明准确；拒绝后仍返回不依赖定位的天气降级或提示。
- [ ] 上传前确认“代码质量 → 组件”通过；项目已启用 `lazyCodeLoading: requiredComponents`，若仍未通过，展开失败项并按具体规则处理。
- [ ] iOS/Android 真机覆盖弱网、超时、切后台、锁屏、来电打断、音频焦点抢占和重新进入页面。
- [ ] 多儿童档案切换后不串播音频、不串数据、不复用上一档案草稿。
- [ ] 使用体验版真机验证 `wx.cloud.callContainer`，确认未依赖“不校验合法域名”本地选项，再完成提交审核和审核意见修正。

## 比赛前命令

```powershell
cd backend
python -m pytest -q
python -m ruff check .
python -m mypy app
python -m alembic upgrade head
cd ..
pnpm typecheck
pnpm test:timer
pnpm test:exercise
pnpm test:child-voice
pnpm test:runtime
pnpm test:share-card
git diff --check
```
