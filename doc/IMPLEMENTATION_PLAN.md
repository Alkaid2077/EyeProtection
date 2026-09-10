# 户眼侠｜IMPLEMENTATION_PLAN v0.1

> 目标：将 PRD 和 Technical Design 转换为 Codex 可逐阶段执行、可验收、可回滚的开发计划。
> 开发原则：**先打通垂直链路，再扩功能；每个 Milestone 必须可运行、可测试、可提交。**

---

## 0. 开发前准备

### 0.1 必备文档
Codex 开始工作前必须先阅读：

1. `/docs/PRD.md`
2. `/docs/TECHNICAL_DESIGN.md`
3. `/docs/UI_DESIGN_SPEC.md`
4. `/AGENTS.md`

如文档冲突：
- 用户最新明确指令优先
- `PRD.md` 决定产品行为
- `TECHNICAL_DESIGN.md` 决定技术边界
- `UI_DESIGN_SPEC.md` 决定视觉与交互
- `AGENTS.md` 决定 Codex 工作方式

### 0.2 插件 / Skill
推荐启用：
- **Product Design**：前端信息架构、交互审查、视觉一致性与原型检查

可选：
- **Figma**：仅当项目实际采用 Figma 作为设计源时启用
- **Mobbin**：仅用于 UI/UX 参考，不作为产品需求来源

不要为了“插件越多越好”安装大量 Skill。
任何 Skill 的指导不得覆盖本项目 PRD、技术设计或用户最新指令。

### 0.3 初始化检查
Codex 在修改代码前应确认：
- Node / npm 版本
- Python 版本
- 微信开发者工具是否可用
- PostgreSQL 或本地开发数据库方案
- `.env.example` 已创建
- `.gitignore` 已排除 secrets
- Git 仓库已初始化

---

# Milestone 1｜项目骨架 + Profile + 手动户外记录

## 目标
完成第一个完整 vertical slice：

```text
微信小程序
→ 家长身份
→ 创建儿童档案
→ 手动添加户外记录
→ 后端保存
→ 首页正确显示今日累计
```

## 前端
完成：
- 原生微信小程序 + TypeScript 基础项目
- 4 个底部 tab 占位：
  - 记录
  - 户眼侠
  - 报告
  - 我的
- 首页符合低视觉负担设计
- 创建/选择儿童 Profile
- 手动户外记录表单
- 今日户外累计显示

## 后端
完成：
- FastAPI 项目骨架
- DB 连接
- User / Profile / OutdoorLog model
- Profile CRUD
- OutdoorLog CRUD
- 今日累计 metrics

## API
至少完成：
```text
POST /auth/dev
GET  /profiles
POST /profiles
PATCH /profiles/{id}

POST /outdoor-logs
GET  /outdoor-logs

GET  /metrics/daily
```

开发阶段如真实微信登录会阻塞，可先用 `/auth/dev` 建立开发身份。
但必须把 Auth service 抽象出来，后续替换微信登录。

## 测试
必须覆盖：
- 创建 Profile
- 新建 OutdoorLog
- 多条记录累计
- 跨日期记录不计入今日
- Profile 之间数据隔离
- 非法 duration 拒绝

## 验收
- 小程序可运行
- 创建孩子后刷新仍存在
- 手动新增 60 分钟记录后首页显示 +60
- 后端测试通过
- 无 secret 写入前端
- UI 未出现密集 dashboard

---

# Milestone 2｜Timer 户外计时

## 目标
打通：

```text
开始户外
→ 计时
→ 结束
→ 用户确认
→ OutdoorLog
→ 今日累计更新
```

## 关键规则
- 开始时间服务端/客户端都可保留，但最终保存前校验
- 防止负数时长
- 防止明显异常长记录
- 用户可以取消
- 保存前展示起止时间与总时长

## 测试
- 正常 start / stop
- 重复点击
- 页面切换
- timer 恢复
- 跨小时
- 异常状态恢复

---

# Milestone 3｜ASR + AI 语音解析

## 目标
实现核心比赛 Demo：

```text
按住说话
→ ASR
→ 文本
→ Rule Parser
→ LLM fallback
→ JSON
→ 确认卡
→ 保存
```

## 语音输入
示例：
- “今天在公园玩了一个小时”
- “下午四点到五点半在楼下”
- “昨天出去半小时”

## 不确定输入
例如：
> “今天出去玩了。”

必须进入 clarification：
> “今天大约户外活动了多久？”

## 非业务输入
例如：
> “帮我写论文。”

返回 unsupported，不提供通用聊天回答。

## Quota
免费：
- 每日成功 AI 语音记录 5 次

不扣次数：
- ASR 失败
- 网络错误
- 服务端错误

## 测试
建立至少 30 条 voice parser fixtures：
- 完整表达
- 口语表达
- 时间模糊
- 只有 duration
- 相对日期
- ASR 常见错字
- 无关输入
- 过长输入

---

# Milestone 4｜户眼侠页 + Weather Recommendation

## 目标
让产品从“记录工具”升级为“行为管理工具”。

## 展示
- 今日户外：X / 120 min
- 户眼侠章：30 min 门槛
- 今日剩余目标
- 推荐户外时间段
- 眼保健操占位

## Weather Engine
程序负责：
- 读取小时级天气
- 筛掉明显不适合的窗口
- 根据今日剩余时长选候选时段

AI 可负责：
- 把结果转成简短自然语言

不得让 LLM 自己计算天气数据。

## 降级
如果天气 API 不可用：
- 不影响记录功能
- 页面显示“天气建议暂不可用”

---

# Milestone 5｜日报 / 周报 / 月报

## 目标
建立统一 Metrics + Report Engine。

## Metrics
代码计算：
- total minutes
- daily average
- goal days
- check-in days
- longest streak
- weekday/weekend average
- period-over-period change

## 日报
优先模板化。

## 周报 / 月报
结构化指标 → LLM 解读。

## 输出约束
AI 不得：
- 修改指标
- 诊断近视
- 建立因果关系
- 生成未经来源支持的医疗结论

---

# Milestone 6｜视力记录 P0 + P1

## P0
- exam date
- left visual acuity
- right visual acuity
- notes

## P1
增加：
- sphere
- cylinder
- axis
- axial length

## UI
高级字段折叠：
> 添加更多检查指标

## 趋势
保持简单：
- 单一折线图
- 不做复杂 dashboard

---

# Milestone 7｜眼保健操语音跟练

## 目标
建立“低屏幕”第二核心 Demo。

## 模式

### 学习模式
- 简洁示意图
- 标准固定讲解
- 可暂停 / 重播

### 跟练模式
- 固定音频
- 节拍
- 自动切换
- 屏幕极简

## 内容要求
标准动作必须来自权威、人工审核内容。
严禁 LLM 动态生成动作指令。

## 计划
- weekday
- planned time
- enabled

## 完成
完成后写入 ExerciseLog。

---

# Milestone 8｜排行榜 + 徽章

## 排行指标
每自然月：

> `outdoor_minutes >= 30` 的有效打卡天数

每天最多 1 个有效日。

## 类型
- 好友榜
- 全国匿名榜

## 隐私
全国榜仅：
- display nickname
- check-in days

默认 opt-out。

## 并列
相同天数允许并列，不通过总时长强制 tie-break。

---

# Milestone 9｜儿童语音模式 + 音频报告

## 儿童语音模式
- 大按钮
- 少文字
- 短反馈
- 家长确认

## TTS
优先：
- 周报
- 月报
- 儿童鼓励语

固定健康指导内容仍优先静态音频。

---

# Milestone 10｜比赛前打磨

## 功能
- P0 全部完成
- 优先补齐 P1 中展示价值最大的部分

## 视觉
逐页对照 `UI_DESIGN_SPEC.md`。

## 稳定性
测试：
- 弱网
- API timeout
- ASR 失败
- AI quota 用尽
- 天气 API 失败
- 无定位权限
- DB 迁移
- 多 Profile

## 隐私
检查：
- API key
- 日志
- leaderboard
- 位置字段
- 视力数据
- 儿童昵称提示

## Demo Path
比赛展示建议固定演示：

```text
1. 极简首页
2. 孩子说：“我今天在公园玩了一个小时”
3. AI 自动解析并确认
4. 今日户外进度更新
5. 天气推荐今日剩余户外时段
6. 开启纯语音眼保健操
7. 打开周报，展示结构化数据 + AI 解读
8. 展示月度户眼侠榜
```

---

# Commit 规则

每个 milestone：
1. 先列实施计划
2. 小步修改
3. 运行相关测试
4. 修复失败
5. 简洁总结变更
6. Git commit

建议 commit：
```text
feat(profile): add child profile flow
feat(outdoor): add manual outdoor logging
feat(ai): add structured voice parser
feat(weather): add outdoor recommendation
feat(report): add weekly metrics and interpretation
```

---

# Definition of Done

任何功能只有满足以下条件才算完成：

- 用户路径可实际操作
- 数据可持久化
- 错误状态有处理
- 关键业务逻辑有测试
- UI 符合低屏幕规则
- 未暴露 secret
- 未引入与 PRD 冲突的新功能
- Codex 已报告修改文件与验证结果
