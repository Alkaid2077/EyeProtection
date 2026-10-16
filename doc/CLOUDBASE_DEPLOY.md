# 微信云托管部署参数

## 构建与端口

- 代码仓库目录：仓库根目录
- 目标目录：`.`（仓库根目录）
- Dockerfile：`Dockerfile`
- 服务监听端口：`80`
- 存活检查：`/health/live`
- 就绪检查：`/health/ready`
- 公网访问：迁移验证期间保持开启；体验版私有链路验证通过后可关闭

容器实际启动命令由 `backend/docker-entrypoint.sh` 提供：先执行 Alembic 数据库迁移，然后监听 `0.0.0.0:${PORT:-80}`。如果在云托管控制台主动设置了 `PORT`，服务端口必须填写同一个数值；不设置时保持 80。

## 必填环境变量

以下值在云托管控制台配置，不写入 Dockerfile，也不提交 Git：

```dotenv
APP_ENV=production
DEV_AUTH_ENABLED=false
DATABASE_URL=mysql+pymysql://用户名:URL编码后的密码@内网主机:3306/数据库名?charset=utf8mb4
CORS_ORIGINS=

ASR_PROVIDER=openai_compatible
LLM_PROVIDER=openai_compatible
REPORT_AI_ENABLED=false
TTS_PROVIDER=edge_tts
AI_BASE_URL=https://api.siliconflow.cn/v1
AI_API_KEY=填写硅基流动密钥
ASR_MODEL=FunAudioLLM/SenseVoiceSmall
ASR_TIMEOUT_SECONDS=50
LLM_MODEL=Qwen/Qwen3-8B
TTS_MODEL=
TTS_VOICE=zh-CN-XiaoxiaoNeural

WEATHER_PROVIDER=amap
WEATHER_API_KEY=填写高德Web服务Key
WEATHER_API_BASE_URL=https://restapi.amap.com/v3/weather/weatherInfo
WEATHER_GEOCODE_BASE_URL=https://restapi.amap.com/v3/geocode/regeo

WECHAT_APP_ID=wx1c1267ca4dc9950e
WECHAT_APP_SECRET=填写微信公众平台AppSecret
CLOUDBASE_ENV_ID=prod-d8gjvi3go3d38f398
AUTH_TOKEN_SECRET=填写至少32字节的随机密钥
```

如果使用 PostgreSQL，`DATABASE_URL` 改为：

```text
postgresql+psycopg://用户名:URL编码后的密码@内网主机:5432/数据库名
```

密码中出现 `@`、`:`、`/`、`#`、`%` 等字符时必须先做 URL 编码。

## 数据持久化

不要在云托管中使用默认的 `sqlite:///./huyanxia_dev.db`。云托管容器会重启、替换和扩缩容，容器内文件不会作为业务数据库持久保存。应使用 CloudBase MySQL 或可由云托管访问的 PostgreSQL，并设置自动备份。

CloudBase MySQL 是独立于云托管容器的持久化资源：重新发布、容器重启和弹性扩缩容不会删除数据库内容；数据库自动暂停只会带来首次连接唤醒延迟，不等于删除数据。仍需在 MySQL 的“备份与回档”页面确认自动备份和保留周期，防范误删、实例删除或欠费到期。

云托管应使用 MySQL 的内网地址，不需要为此打开数据库外网访问。`root` 是数据库账号，不是数据库名；连接串末尾的 `/huyanxia` 必须对应在数据库管理中实际创建的数据库。

## 首次部署检查

1. 构建日志应出现依赖安装成功。
2. 启动日志应先出现 `Applying database migrations...`，然后出现监听端口信息。
3. 访问 `/health/live` 应返回 `{"status":"ok"}`。
4. 访问 `/health/ready` 应返回 `{"status":"ready"}`；该检查会同时执行数据库查询并确认 `users`、`profiles`、`outdoor_logs` 核心表存在。失败通常说明数据库地址、账号、网络或迁移配置错误。
5. 确认 `miniprogram/config/runtime.ts` 中的 `CLOUD_ENV_ID` 与 `CLOUD_SERVICE_NAME` 和控制台完全一致。

## 默认域名与正式上线

当前小程序在 `develop` 环境保留 `wx.request`、`wx.uploadFile` 和 `wx.downloadFile`，用于连接本机后端；`trial`/`release` 环境统一使用 `wx.cloud.callContainer` 私有链路，不依赖公网域名，也不需要在微信公众平台配置 request、uploadFile、downloadFile 合法域名。

私有链路的前置条件：

1. 小程序已关联目标 CloudBase 环境（当前配置为 `prod-d8gjvi3go3d38f398`）。
2. 云托管服务名称与 `miniprogram/config/runtime.ts` 中的 `CLOUD_SERVICE_NAME` 一致（当前为 `eye-protection-api`）。注意：`eye-protection-api-002` 是历史版本名称，不是服务名称，不能写入 `X-WX-SERVICE`。
3. `miniprogram/app.ts` 在 `onLaunch` 中调用 `wx.cloud.init`。

私有链路不是浏览器跨域请求，因此不需要 CORS；`CORS_ORIGINS` 可留空。只有未来新增网页/H5 客户端时，才填写该网页自己的 HTTPS 来源，生产环境不要使用 `*`。

体验版和正式版登录优先使用 `callContainer` 由云托管网关注入的 `X-WX-OPENID`、`X-WX-APPID` 和 `X-WX-ENV`。确认体验版登录正常后，应在服务设置关闭“公网访问”，防止公网请求伪造身份头；关闭它不会影响 `callContainer`。用于访问微信、高德、硅基流动和 TTS 的“公网出口”必须保持开启，这两个开关不是一回事。

语音上传在私有链路中使用 JSON/base64 端点 `/ai/voice/parse-base64`，报告音频使用 `/reports/{period}/audio-base64`，前端解码后写入小程序本地文件供播放器使用。原有 multipart 和二进制端点继续保留，供本地开发及兼容测试使用。

## 语音链路的免费兜底（2026-10 修订）

硅基流动账号一旦欠费（余额为负），连免费模型也会返回 HTTP 402，服务端 ASR/LLM/TTS 会同时失效。小程序端已接入微信同声传译插件（AppID `wx069ba97219f66d99`，app.json `plugins.WechatSI`）作为免费兜底：

- 语音输入：插件录音识别得到文本后走 `/ai/voice/parse-text`（服务端规则解析，不依赖 LLM）；插件不可用时回退录音上传。
- 听报告：服务端 TTS 失败时用插件 `textToSpeech` 在客户端合成报告解读文本（`interpretation` 字段）。

使用前必须在微信公众平台「设置 → 第三方设置 → 插件管理」添加“微信同声传译”，否则 `requirePlugin` 失败、自动走旧链路。服务端 `TTS_PROVIDER` 必须保持 `edge_tts`（免费、无需密钥）；只有硅基流动账号恢复正常后，`openai_compatible` 的 ASR/LLM 才会重新可用。

云托管默认公网域名仍可用于浏览器、Postman 等开发排障，但它不是小程序体验版的依赖。只有需要网页/H5 或第三方直接调用 API 时，才需要再绑定已备案的自定义 HTTPS 域名。
