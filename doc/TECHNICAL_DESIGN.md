# 户眼侠｜Technical Design v0.1

> 目标：为 Codex 提供明确、可执行、可分阶段实现的技术设计。  
> 原则：AI 只做适合 AI 的事；确定性逻辑全部由代码完成。

---

## 1. 推荐技术栈

### 前端
- 微信小程序原生
- TypeScript
- 微信小程序组件体系

### 后端
- Python
- FastAPI

### 数据库
- PostgreSQL

### AI / 外部能力
- ASR：第三方语音识别 Provider
- LLM：OpenAI-compatible Provider
- TTS：第三方 Provider；固定内容优先预生成音频
- Weather API：第三方天气 Provider
- OCR：P2 后接入

### 文件存储
- 对象存储保存临时语音/固定音频

### 部署
优先保证：
- 服务端 API 可公网访问
- HTTPS
- API Key 仅服务端持有
- 日志不记录敏感原文

---

## 2. 项目目录

```text
zhuiguang/
│
├── miniprogram/
│   ├── pages/
│   │   ├── record/
│   │   ├── sunshine/
│   │   ├── reports/
│   │   ├── profile/
│   │   ├── vision/
│   │   ├── exercise/
│   │   └── leaderboard/
│   ├── components/
│   ├── services/
│   ├── utils/
│   ├── types/
│   └── app.ts
│
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── api/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── services/
│   │   │   ├── asr_service.py
│   │   │   ├── llm_service.py
│   │   │   ├── weather_service.py
│   │   │   ├── metrics_service.py
│   │   │   ├── report_service.py
│   │   │   └── quota_service.py
│   │   ├── prompts/
│   │   ├── core/
│   │   └── db/
│   ├── tests/
│   └── requirements.txt
│
├── docs/
│   ├── PRD.md
│   ├── TECHNICAL_DESIGN.md
│   ├── API_SPEC.md
│   ├── DATA_SCHEMA.md
│   ├── AI_SPEC.md
│   └── IMPLEMENTATION_PLAN.md
│
└── README.md
```

---

## 3. Provider 抽象

不要把第三方 AI / ASR / TTS 服务直接写死在业务层。

### ASRProvider

```python
class ASRProvider:
    async def transcribe(self, audio_path: str) -> str:
        ...
```

### LLMProvider

```python
class LLMProvider:
    async def parse_outdoor_log(self, text: str, context: dict) -> dict:
        ...

    async def generate_report(self, metrics: dict) -> str:
        ...
```

### WeatherProvider

```python
class WeatherProvider:
    async def get_hourly_weather(self, location: dict) -> list[dict]:
        ...
```

### TTSProvider

```python
class TTSProvider:
    async def synthesize(self, text: str) -> bytes:
        ...
```

目标：
- 可替换供应商
- 便于 mock
- 便于测试
- 控制成本

---

## 4. 核心数据模型

至少包含：

```text
users
profiles
outdoor_logs
vision_records
exercise_plans
exercise_logs
ai_usage
daily_metrics
report_snapshots
leaderboard_preferences
```

---

## 5. 数据表建议

### 5.1 users

```text
id
wechat_openid
nickname
subscription_type
daily_ai_limit
created_at
updated_at
```

---

### 5.2 profiles

```text
id
user_id
profile_type
nickname
birth_date（公历完整日期；birth_year 仅保留为历史兼容字段）
gender
daily_outdoor_goal_minutes
leaderboard_enabled
created_at
updated_at
```

`profile_type`：
- child
- self

比赛版默认 child。

---

### 5.3 outdoor_logs

```text
id
profile_id
date
start_time
end_time
duration_minutes
location_text
activity_type
source
created_at
updated_at
```

`source`：
- voice
- manual
- timer
- gps_suggestion

---

### 5.4 vision_records

```text
id
profile_id
exam_date

left_visual_acuity
right_visual_acuity

left_sphere
right_sphere

left_cylinder
right_cylinder

left_axis
right_axis

left_axial_length
right_axial_length

notes
created_at
updated_at
```

---

### 5.5 exercise_plans

```text
id
profile_id
weekday
planned_time
enabled
created_at
```

---

### 5.6 exercise_logs

```text
id
profile_id
date
planned_time
completed_at
created_at
```

---

### 5.7 ai_usage

```text
id
user_id
date
voice_parse_count
report_count
input_tokens
output_tokens
created_at
updated_at
```

---

### 5.8 daily_metrics

可实时计算，也可缓存：

```text
id
profile_id
date
outdoor_minutes
outdoor_goal_met
sunshine_checkin
eye_exercise_completed
created_at
updated_at
```

---

### 5.9 leaderboard_preferences

```text
id
profile_id
enabled
display_nickname
scope
created_at
updated_at
```

`scope`：
- friend
- national

---

## 6. P0 API

```text
POST   /auth/wechat

GET    /profiles
POST   /profiles
PATCH  /profiles/{id}

POST   /outdoor-logs
GET    /outdoor-logs
PATCH  /outdoor-logs/{id}
DELETE /outdoor-logs/{id}

POST   /ai/voice/parse
GET    /ai/quota

GET    /weather/recommendation

POST   /vision-records
GET    /vision-records

GET    /metrics/daily
GET    /metrics/weekly
GET    /metrics/monthly

GET    /reports/daily
GET    /reports/weekly
GET    /reports/monthly
```

---

## 7. P1 API

```text
/exercise/*
/leaderboard/*
/knowledge/*
/tts/*
```

---

## 8. AI 语音解析流程

完整 pipeline：

```text
Audio
  ↓
Upload
  ↓
ASR
  ↓
Text
  ↓
Rule Parser
  ↓
Can parse?
 ├─ Yes → Structured JSON
 └─ No  → LLM
           ↓
      Structured JSON
  ↓
Server Validation
  ↓
User Confirmation
  ↓
Save OutdoorLog
```

---

## 9. Rule Parser

目标：
优先处理高频、简单句式，减少 LLM 调用。

示例：
- “户外一小时”
- “今天下午四点到五点”
- “昨天出去半小时”

Rule Parser 可识别：
- 日期
- 时间
- 时长
- 简单地点

只有规则无法可靠解析时才 fallback 到 LLM。

---

## 10. LLM Structured Output

禁止自由文本解析结果。

标准 schema：

```json
{
  "valid": true,
  "intent": "outdoor_log",
  "date": "2026-09-08",
  "start_time": "16:00",
  "end_time": "17:30",
  "duration_minutes": 90,
  "location": "楼下公园",
  "activity": "户外玩耍",
  "needs_clarification": false,
  "clarification_question": null
}
```

若缺信息：

```json
{
  "valid": true,
  "intent": "outdoor_log",
  "date": "2026-09-08",
  "start_time": null,
  "end_time": null,
  "duration_minutes": null,
  "location": null,
  "activity": null,
  "needs_clarification": true,
  "clarification_question": "今天大约户外活动了多久？"
}
```

若与业务无关：

```json
{
  "valid": false,
  "intent": "unsupported",
  "needs_clarification": false,
  "clarification_question": null
}
```

---

## 11. AI Safety / 防滥用

必须在服务端实现：

- 每用户每日调用次数
- 单次录音最长时长
- 单次文本长度
- 单次 token 上限
- 最大输出 token
- rate limit
- domain-specific prompt
- 强制 JSON schema
- 无通用聊天入口
- 非业务请求不返回通用回答

示例：
用户说：
> 帮我写一篇 3000 字论文

系统应：
- 不调用通用对话能力
- 返回 unsupported
- 前端提示：
  > “没听懂记录内容，可以试试说：今天下午在公园玩了一个小时。”

---

## 12. AI Quota

免费用户默认：

```text
voice_ai_daily_limit = 5
```

流程：

```python
check_quota(user_id)
```

通过后才调用 AI。

成功完成解析后：

```python
consume_quota(user_id)
```

规则：
- ASR 失败不扣额度
- 服务器异常不扣额度
- 成功解析后才扣
- 手动记录和 timer 永久不受限

---

## 13. Weather Recommendation Engine

天气 API 不只是显示天气。

输入：
- 当前时间
- 用户位置
- 小时级天气
- 温度
- 降水
- UV
- 今日剩余户外目标

程序先筛选可用时间窗口。

示意：

```python
candidate_slots = weather_service.find_suitable_slots(
    hourly_weather=weather,
    remaining_minutes=remaining
)
```

然后可由规则或 AI 生成简短说明：

> 今天还差 48 分钟户外，17:00 后温度较舒适，可以考虑安排约 1 小时户外活动。

LLM 不负责筛选天气数据本身。

---

## 14. Metrics Engine

所有统计必须由代码完成。

建议函数：

```python
daily_outdoor_minutes(profile_id, date)
weekly_goal_days(profile_id, week)
monthly_checkin_days(profile_id, month)
longest_streak(profile_id)
exercise_completion_rate(profile_id, period)
week_over_week_change(profile_id)
month_over_month_change(profile_id)
```

LLM 禁止直接计算：
- 平均数
- 总和
- 达标天数
- 排行榜名次
- streak

---

## 15. Report Engine

流程：

```text
Database
 ↓
Metrics Engine
 ↓
Structured Metrics JSON
 ↓
LLM
 ↓
Natural Language Interpretation
 ↓
Optional TTS
```

示例 metrics：

```json
{
  "outdoor_total_minutes": 805,
  "daily_average_minutes": 115,
  "goal_days": 5,
  "checkin_days": 7,
  "longest_streak": 6,
  "exercise_completed": 8,
  "exercise_planned": 10,
  "weekday_average": 92,
  "weekend_average": 173,
  "change_vs_last_week": 0.12
}
```

原则：
- 日报优先模板化
- 周报/月报可调用 LLM
- 不把完整原始数据库直接暴露给 LLM
- 报告不做医疗诊断

---

## 16. Eye Exercise 技术方案

### 固定跟练音频优先
标准动作不要每次动态 TTS。

建议固定资源：

```text
intro.mp3
section_1.mp3
section_2.mp3
section_3.mp3
section_4.mp3
finish.mp3
```

优势：
- 低成本
- 低延迟
- 内容稳定
- 可人工审核
- 不会出现 AI 动作幻觉

个性化提醒可选用 TTS，例如：
> “大宝，下午的眼保健操时间到了。”

---

## 17. Knowledge 技术原则

护眼医学内容采用：
- 固定知识条目
- 人工审核
- 可选固定音频

AI 仅可：
- 推荐
- 简化表达
- 根据场景选择知识

不允许：
- 自由生成治疗建议
- 自动诊断
- 生成未经审核的眼保健操动作

---

## 18. Privacy

### 儿童不独立注册
Profile 挂载在家长微信账户下。

### 昵称优先
不要求真实姓名。

### 排行榜
默认关闭，家长主动 opt-in。

全国榜仅展示：
- nickname
- checkin_days

不得展示：
- 学校
- 精确位置
- 家庭地址
- 视力记录
- 真实姓名

### 日志
服务端日志不得默认记录：
- 完整语音文件内容
- 视力敏感数据
- 精确儿童位置

---

## 19. 前端硬规则

写入项目开发规则：

```text
HOME SCREEN RULES

1. Default page should contain no charts.
2. Primary interactive element must be the voice button.
3. No more than one primary CTA above the fold.
4. Avoid dense cards.
5. Avoid unnecessary animations.
6. Child-facing flows must minimize text.
7. Any action achievable through audio should not require prolonged visual attention.
8. Do not use AI-style purple gradients.
9. Keep the UI consistent with the warm-sun natural minimal design system.
10. Empty space is part of the design.
```

---

## 20. 开发策略：Vertical Slice

不要先写完整前端再补后端。

### Slice 1
```text
微信登录
→ 创建孩子
→ 数据库保存
→ 重新打开仍能读取
```

### Slice 2
```text
手动记录户外
→ 保存 OutdoorLog
→ 今日累计正确变化
```

### Slice 3
```text
语音
→ ASR
→ Parser
→ JSON
→ 用户确认
→ OutdoorLog
```

### Slice 4
```text
OutdoorLog
→ Metrics
→ 日报
```

### Slice 5
```text
Weather
→ Recommendation
→ 护眼页
```

### Slice 6
```text
VisionRecord
→ 趋势展示
```

### Slice 7
```text
Eye Exercise
→ Plan
→ Log
```

### Slice 8
```text
Leaderboard
→ Monthly Check-in
→ Privacy
```

每个 slice 完成后：
- 跑测试
- 修 bug
- commit
- 再进入下一阶段

---

## 21. P0 / P1 / P2 技术实现顺序

### P0
1. 项目骨架
2. 微信登录
3. Profile
4. OutdoorLog
5. Metrics
6. 手动记录
7. Timer
8. ASR
9. Rule Parser
10. LLM Parser
11. Quota
12. Weather
13. VisionRecord basic
14. Reports
15. UI polish
16. Privacy checks

### P1
1. Eye Exercise
2. Exercise Plan
3. Exercise Logs
4. TTS Report
5. VisionRecord advanced
6. Leaderboard
7. Badges
8. Child Voice Mode
9. Audio Knowledge Cards

### P2
1. OCR
2. GPS Suggestion
3. Family Collaboration
4. Sharing Cards
5. Advanced Recommendation
6. Advanced Vision Trend
7. Community

---

## 22. Testing

### Backend 必须测试
- OutdoorLog 时长计算
- Daily / Weekly / Monthly metrics
- 30 min 打卡逻辑
- 120 min 目标逻辑
- streak
- AI quota
- unsupported voice input
- clarification case
- leaderboard 并列
- privacy filter

### AI 测试集
至少准备：
- 完整时间句
- 只有时长
- 只有起止时间
- “昨天/前天/今天”
- 模糊时长
- 儿童口语
- ASR 错字
- 与业务无关输入
- 极长输入
- 缺少关键字段

### 前端
测试：
- 弱网
- AI 超时
- ASR 失败
- quota 用尽
- 没有位置权限
- 没有天气数据
- Profile 切换

---

## 23. Codex 总开发指令

建议作为项目级 instruction：

```text
You are implementing a production-oriented WeChat Mini Program for family eye-health behavior management.

Follow /docs/PRD.md and /docs/TECHNICAL_DESIGN.md as the source of truth.

Do not invent new product features without approval.

Implement one milestone at a time.

Preserve the voice-first, low-screen-interaction UX principle.

All AI calls must happen server-side.

Never expose API keys to the Mini Program client.

Deterministic metrics must be calculated in code rather than by an LLM.

LLM outputs must use validated structured schemas.

When requirements are ambiguous, ask before making irreversible architectural decisions.

Add tests for backend business logic before moving to the next milestone.

Do not turn the UI into a dense dashboard. Empty space is intentional.
```

---

## 24. 当前首个 Milestone

第一阶段不要接 AI。

先跑通：

```text
微信小程序骨架
→ 微信登录
→ 创建儿童 Profile
→ 手动记录户外
→ 保存数据库
→ 今日累计正确展示
```

验收标准：
- 登录流程可跑通
- Profile 可创建/读取
- OutdoorLog 可创建/查询
- 今日累计计算正确
- 页面符合低视觉负担设计
- API Key/Secret 不出现在前端
- 有对应 backend tests
