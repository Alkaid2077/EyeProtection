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

## 语音链路的免费方案（2026-10 修订）

硅基流动账号一旦欠费（余额为负），连免费模型也会返回 HTTP 402，服务端 ASR/LLM/TTS 会同时失效。当前配置按“能不花钱就不花钱”的原则拆分：

- 听报告（TTS）：`TTS_PROVIDER=edge_tts`，用微软 Edge 神经语音，**免费、无需任何密钥**，`TTS_VOICE=zh-CN-XiaoxiaoNeural`。`synthesize_with_fallback` 仍会在 edge-tts 失败时尝试 `openai_compatible`，因此账号恢复后自动多一层兜底。edge-tts 需要容器能访问公网（“公网出口”开关保持开启）。
- 语音输入（ASR）：小程序端只用内置 `wx.getRecorderManager()` 录音并上传 `/ai/voice/parse-base64`，服务端用硅基流动 `FunAudioLLM/SenseVoiceSmall`（免费模型）识别。**该链路依赖硅基流动账号可用**；账号欠费时语音输入会失败。
- 文本解析：`/ai/voice/parse-text` 走服务端规则解析 `parse_outdoor_text`，不依赖 LLM；`REPORT_AI_ENABLED=false` 时报告解读用模板生成，同样不依赖 LLM。

### 为什么不用“微信同声传译”插件

微信同声传译插件（AppID `wx069ba97219f66d99`）能提供免费的客户端录音识别与语音合成，但**仅对“企业主体”小程序开放**；本小程序为“个人升级版小程序”，在「插件管理 → 添加插件」中搜不到该插件（个人主体搜任何关键词都为空）。因此 `app.json` 不能声明该插件，否则微信开发者工具会以“插件未授权”拒绝上传。语音输入要恢复免费客户端识别，只有两条路：把主体升级为企业后添加该插件，或让服务端 ASR 账号恢复可用。

### 让语音输入免费恢复的最省事做法

注册一个**全新的硅基流动账号**（新账号对免费模型有额度、余额为 0 也能调用免费模型），把服务设置里的 `AI_API_KEY` 换成新密钥即可，`ASR_MODEL=FunAudioLLM/SenseVoiceSmall`、`AI_BASE_URL=https://api.siliconflow.cn/v1` 保持不变。旧账号欠费属于账号层面的外部问题，代码侧无法绕过。


云托管默认公网域名仍可用于浏览器、Postman 等开发排障，但它不是小程序体验版的依赖。只有需要网页/H5 或第三方直接调用 API 时，才需要再绑定已备案的自定义 HTTPS 域名。
