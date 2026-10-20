# 天气、微信登录与上线边界

## 高德天气

后端使用高德 Web 服务 API：

1. 小程序仅申请定位（不上传精确坐标到业务数据库）。
2. 服务端把经纬度短暂交给高德逆地理编码，读取 regeocode.addressComponent.adcode。
3. 服务端以 GET /v3/weather/weatherInfo?key=...&city=<adcode>&extensions=all&output=JSON 取得预报。

高德天气的 key 与 city（adcode）是必填参数，extensions 可选，base 为实况、all 为预报。天气预报是按日 casts，不是小时级数据；当前 provider 将日间/夜间温度和天气现象扩展到推荐引擎所需的小时槽，UV 与降水概率因高德响应未提供而保持保守值。上线前不要把这两个字段包装成精确测量值。

官方文档：

- https://lbs.amap.com/api/webservice/guide/api/weatherinfo
- https://lbs.amap.com/api/webservice/guide/api/georegeo
- https://lbs.amap.com/api/webservice/download

客户端先把定位降至约 0.001 度精度（约百米级），并缓存 6 小时；坐标不写入业务数据库。服务端缓存与每日配额计数均落库（weather_cache 表，alembic 0009 建表），多实例与重启后共享同一份状态，无需 Redis：

- 天气整包按 adcode 缓存（key=`forecast:{adcode}`，存高德 extensions=all 返回的当天+3 天 JSON），TTL 默认 12 小时、可由 `weather_cache_ttl_seconds` 配置；
- 逆地理编码把 adcode 与城市显示名合并为一次 regeo 调用（`get_location_label` 与 `get_hourly_weather` 复用同一缓存条目，冷缓存一次请求只发一次 regeo），按坐标网格缓存（key=`loc:{网格lat}:{网格lng}`），网格大小 `weather_coord_grid_degrees` 默认 0.02 度（约 2.2km），坐标漂移落在同一网格即命中，结果默认复用 30 天；
- 每日全局限流落库计数（key=`count:{date}`，按日期自然归零），所有高德 HTTP（regeo 与天气）只经 `_get_json` 一个计数点，默认每日最多 150 次，由 `weather_daily_request_limit` 配置；超限时抛"今日保护上限"并降级；这是成本保护，不是月度配额计量；
- 前端 sunshine 页对推荐结果做 30 分钟本地缓存（key=`sunshineRec:{profileId}:{日期}`），在户外记录的新增/编辑/删除成功后清除，避免刚记录完仍看到过期进度。

天气失败只显示降级提示（weather_available=False），不阻断户外记录。

## 微信登录

生产流程是：

wx.login() → 小程序 code → POST /auth/wechat → 服务端调用 jscode2session
→ openid → 签名 access token → 后续 Bearer 请求

服务端配置：

- WECHAT_APP_ID
- WECHAT_APP_SECRET
- WECHAT_API_BASE_URL=https://api.weixin.qq.com/sns/jscode2session
- AUTH_TOKEN_SECRET（随机长密钥，至少 32 字节，不能提交 Git）

/auth/wechat 不接受 openid，也不把 AppSecret 发给小程序。/auth/dev 仅在 APP_ENV=development 且 DEV_AUTH_ENABLED=true 时可用。当前签名 token 是应用内骨架，正式多实例部署前应使用共享会话/Redis 或经过安全评审的 JWT 密钥轮换方案。

微信开发者工具的 develop 环境仍可使用本机开发身份。trial/release 会调用正式微信登录，并通过 `wx.cloud.callContainer` 访问微信云托管。

## 域名、HTTPS 与部署

本项目的体验版和正式版通过 `wx.cloud.callContainer` 访问微信云托管，因此小程序本身不需要自购域名、HTTPS 证书或 request/uploadFile/downloadFile 合法域名。若以后增加网页、H5 或第三方直接访问 API，才需要已备案的自定义 HTTPS 域名。生产数据库、备份、日志与告警仍需配置。

域名、云主机、数据库、对象存储和短信/第三方 API 是否收费取决于供应商与用量；微信小程序本身不自动提供一个免费的公网 FastAPI 服务器。可以选自建云主机，也可以选微信云开发/云托管等托管方案，需分别核对套餐、流量和数据库费用。

SQLite 只适合本地单进程开发：现在的数据文件在运行后端的机器上的 backend/huyanxia_dev.db。小程序用户不会把数据库“存在手机本地”，而是通过 API 写入后端数据库。若只有自己一台电脑做演示，本地 SQLite 可以；要让审核人员/用户从公网访问，必须部署持久化后端数据（PostgreSQL、云数据库或经评估的云开发数据库），并配置备份。

## 运营与隐私

代码可以完成：不暴露密钥、签名登录、位置不入库、天气失败降级、排行榜默认关闭、接口响应头和数据隔离。

运营主体、联系方式、隐私政策中的处理者信息、儿童个人信息处理说明、第三方服务清单、保存期限、用户删除/注销流程和微信后台隐私保护指引，必须由运营者填写并在公众平台完成配置；代码无法替代这些法律与平台声明。
