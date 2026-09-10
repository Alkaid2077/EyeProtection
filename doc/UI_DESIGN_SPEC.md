# 户眼侠｜UI_DESIGN_SPEC v0.1

> 视觉主题：**暖阳自然系极简设计**
>
> 产品气质：像一个安静、可靠、温暖的家庭健康工具；不是儿童游戏，不是医院系统，也不是“AI 科技大屏”。

---

## 1. Design Philosophy

### 核心 UX
**少看、少点、少填；多说、多听、多出去。**

### 关键词
- Soft Minimal
- Nature
- Family
- Warm
- Quiet
- Airy
- Friendly
- Low visual load

### 设计判断标准
如果一个视觉元素：
- 不帮助用户完成当前任务
- 不提供必要反馈
- 不帮助建立信息层级

则默认删除。

**空白是设计的一部分。**

---

## 2. Color Tokens

### Primary｜Sun Yellow

```css
--sun-500: #F4B942;
--sun-400: #F6C85F;
```

用途：
- 主 CTA
- 核心语音按钮
- 户外进度重点
- 户眼侠章
- 品牌太阳元素

避免：
- 大面积整屏黄色
- 黄色小字号正文

### Leaf Green

```css
--leaf-500: #8FBF9F;
--leaf-300: #A8CFAF;
```

用途：
- 达标
- 完成
- 眼保健操完成状态
- 正向状态

### Sky Blue

```css
--sky-400: #A9CBE8;
```

用途：
- 天气
- 信息提示
- 次级状态

### Warm Background

```css
--bg-primary: #FFFDF8;
--bg-secondary: #FAF9F5;
```

### Neutral
实际开发时根据 WCAG/微信实际显示效果微调：
```css
--text-primary: #252522;
--text-secondary: #6F6F68;
--text-tertiary: #999990;
--border-soft: #ECE9E0;
```

---

## 3. Accessibility

颜色不得作为唯一状态标记。

例如完成状态：
- ✅ 图标
- “已完成”文字
- 绿色辅助

正文、按钮文字需保证可读对比度。

字体不得因追求“可爱”而使用低可读性手写体。

---

## 4. Typography

优先：
```text
PingFang SC
system-ui
```

建议只保留四类层级：

### Display
用于：
- 86 / 120 min
- 月度关键数字

### Heading
页面标题、模块标题。

### Body
主要说明与数据标签。

### Caption
辅助信息、示例文本。

避免：
- 一页出现 7–8 种字号
- 大量全粗体
- 装饰字体

---

## 5. Spacing

建立固定 spacing token：

```text
4 / 8 / 12 / 16 / 24 / 32 / 48
```

页面左右安全边距建议：
```text
16–20px 等效视觉尺度
```

模块之间优先通过空白分隔，不依赖大量卡片边框。

---

## 6. Radius

建议：
- 小元素：8
- 普通卡片：12
- 强调卡片：16
- pill：999
- Voice CTA：circle

圆润但不要“宝宝软件化”。

---

## 7. Shadow

默认无阴影或极轻阴影。

禁止：
- 多层悬浮阴影
- 发光
- glassmorphism
- neon

优先用：
- 背景层级
- 1px soft border
- spacing

建立视觉层级。

---

## 8. Iconography

统一：
- 线性
- 圆角
- 同一套 stroke weight

核心图标：
- Sun
- Microphone
- Eye
- Calendar
- Cloud
- Medal
- Report
- Timer

Emoji 仅用于少量鼓励文案，不作为主要导航 icon。

---

## 9. Motion

### 原则
动效必须：
- 短
- 有目的
- 可忽略
- 不抢注意力

建议：
```text
150–300ms UI transition
< 1s achievement feedback
```

允许：
- 语音按钮轻微 breathing
- 达到 30 min 后太阳轻亮
- 达成目标后短暂完成反馈

禁止：
- 常驻漂浮动画
- 粒子
- 烟花
- 金币
- 高频闪烁
- 大面积 parallax

---

## 10. 首页规范

首页是产品最重要页面。

### Above the fold 只能有
1. 当前 Profile
2. 一句状态
3. 主 Voice CTA
4. 一句语音示例

示意：

```text
大宝

今天还差 42 分钟户外

          ☀️
        [ 🎙 ]
       按住说话

“今天下午在公园玩了一个小时”
```

### 次级入口
手动记录 / 户外计时应位于 Voice CTA 下方或页面下部，视觉权重明显更低。

### 首页禁止
- 图表
- 排行榜
- 多张天气卡
- AI 聊天框
- 周报卡
- 视力趋势
- banner
- 广告
- 多个同权重 CTA

---

## 11. Voice Interaction

### Idle
暖黄色圆形 Voice CTA。

### Recording
- 轻微 breathing
- 文案：“正在听你说”
- 可显示极简音量反馈，但不能满屏动态波形

### Processing
文案：
> “正在整理记录…”

### Confirmation
确认卡仅展示：
- 日期
- 时间
- 时长
- 地点（若有）

按钮：
- 确认记录
- 修改

### Clarification
一次只问一个必要问题。

---

## 12. 户眼侠页

优先顺序：

1. 今日户外
2. 推荐户外时间
3. 眼保健操
4. 连续坚持 / 月度打卡
5. 排行榜入口

不要把 5 个区块都做成厚重卡片。

---

## 13. 报告页

### 日 / 周 / 月
使用清晰 tab 或 segmented control。

### 图表
只建议：
- line chart
- bar chart
- progress ring

每屏最多突出 1 个主要图表。

AI 解读保持短段落，可一键播放。

---

## 14. Child Mode

儿童模式不是独立产品。

特点：
- 字号更大
- 页面元素更少
- Voice CTA 更大
- 无复杂数据
- 无排行榜
- 无视力数值
- 无设置

示例：

```text
☀️ 今天出去玩了吗？

       [ 🎙 ]

     按住告诉我
```

完成后：
> “听到啦！今天又收集到 60 分钟阳光。”

随后尽快结束流程，把设备交还家长。

---

## 15. Eye Exercise Mode

### 学习模式
允许：
- 一张简洁动作示意图
- 语音说明
- 上一步 / 下一步

### 跟练模式
屏幕极简：

```text
👀 闭上眼睛

第一节

02:13

🔊 正在语音指导
```

不要视频常驻播放。

---

## 16. Leaderboard

整体感觉：
- 温和
- 鼓励坚持
- 不制造极端竞争

展示：
```text
9 月户眼侠榜

🥇 小太阳  8 天
🥇 大宝    8 天
🥉 星星    7 天
```

允许并列。

不要展示：
- 总户外小时排名
- 夸张差距
- “击败 99% 用户”式刺激文案

---

## 17. Empty / Error States

语气简洁、友好。

例如天气失败：
> 天气建议暂时不可用，户外记录仍可正常使用。

AI 次数用尽：
> 今天的 AI 语音次数用完啦。你仍可使用手动记录和户外计时。

不要用技术错误码直接面向家长。

---

## 18. 禁止设计模式

Codex 不得默认使用：
- 紫蓝 AI gradient
- cyberpunk
- glassmorphism
- dashboard-first
- card-everything
- neon
- heavy shadows
- game economy UI
- high-density charts
- floating chatbot

---

## 19. Product Design Plugin 使用原则

如 Codex 可使用 Product Design plugin：

使用它来：
- 检查信息层级
- 评估用户流程
- 审查首页是否过密
- 检查一致性
- 提出 2–3 个可审查方案

不得让插件：
- 改变已确定产品定位
- 自行增加功能
- 覆盖本文件色彩与交互规则
- 引入不符合低屏幕理念的视觉趋势

用户最新指令与本项目文档优先。
