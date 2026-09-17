# 微信云托管部署参数

## 构建与端口

- 代码仓库目录：仓库根目录
- 目标目录：`.`（仓库根目录）
- Dockerfile：`Dockerfile`
- 服务监听端口：`80`
- 存活检查：`/health/live`
- 就绪检查：`/health/ready`
- 公网访问：开启（当前小程序通过 HTTPS API 请求后端）

容器实际启动命令由 `backend/docker-entrypoint.sh` 提供：先执行 Alembic 数据库迁移，然后监听 `0.0.0.0:${PORT:-80}`。如果在云托管控制台主动设置了 `PORT`，服务端口必须填写同一个数值；不设置时保持 80。

## 必填环境变量

以下值在云托管控制台配置，不写入 Dockerfile，也不提交 Git：

```dotenv
APP_ENV=production
DEV_AUTH_ENABLED=false
DATABASE_URL=mysql+pymysql://用户名:URL编码后的密码@内网主机:3306/数据库名?charset=utf8mb4
CORS_ORIGINS=https://你的正式API域名

ASR_PROVIDER=openai_compatible
LLM_PROVIDER=openai_compatible
REPORT_AI_ENABLED=false
TTS_PROVIDER=edge_tts
AI_BASE_URL=https://api.siliconflow.cn/v1
AI_API_KEY=填写硅基流动密钥
ASR_MODEL=FunAudioLLM/SenseVoiceSmall
LLM_MODEL=Qwen/Qwen3.5-4B
TTS_MODEL=
TTS_VOICE=zh-CN-XiaoxiaoNeural

WEATHER_PROVIDER=amap
WEATHER_API_KEY=填写高德Web服务Key
WEATHER_API_BASE_URL=https://restapi.amap.com/v3/weather/weatherInfo
WEATHER_GEOCODE_BASE_URL=https://restapi.amap.com/v3/geocode/regeo

WECHAT_APP_ID=wx1c1267ca4dc9950e
WECHAT_APP_SECRET=填写微信公众平台AppSecret
AUTH_TOKEN_SECRET=填写至少32字节的随机密钥
```

如果使用 PostgreSQL，`DATABASE_URL` 改为：

```text
postgresql+psycopg://用户名:URL编码后的密码@内网主机:5432/数据库名
```

密码中出现 `@`、`:`、`/`、`#`、`%` 等字符时必须先做 URL 编码。

## 数据持久化

不要在云托管中使用默认的 `sqlite:///./huyanxia_dev.db`。云托管容器会重启、替换和扩缩容，容器内文件不会作为业务数据库持久保存。应使用 CloudBase MySQL 或可由云托管访问的 PostgreSQL，并设置自动备份。

## 首次部署检查

1. 构建日志应出现依赖安装成功。
2. 启动日志应先出现 `Applying database migrations...`，然后出现监听端口信息。
3. 访问 `/health/live` 应返回 `{"status":"ok"}`。
4. 访问 `/health/ready` 应返回 `{"status":"ready"}`；失败通常说明数据库地址、账号、网络或迁移配置错误。
5. 把云托管正式 HTTPS 根地址填入 `miniprogram/config/runtime.ts` 的 `DEPLOYED_API_BASE_URL`，不要带末尾 `/`。
