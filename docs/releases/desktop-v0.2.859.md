# ANet Desktop v0.2.859

发布日期 / Release date: 2027-01-02

## 本版变化 / What's new

- **聊天「我的任务」区分已回复与看板完成状态并同步展示看板卡片（#2695）**：Agent 发出回复时清晰标注「已回复」，不再与需求卡完成状态混淆；「只看我 → 我的任务」现同步展示当前网络下本人负责且由当前 Agent 执行的看板卡片（含编号、状态与详情直达入口），支持打开面板、收到新回复与前台轮询刷新及失败重试。
- **Distinguish agent replies from board completion and show scoped board cards in "My tasks" (#2695)**: Agent replies now display as "Replied" instead of implying board task completion, and "Only me → My tasks" now lists board cards in the current network owned by you and executed by the current Agent (with card numbers, live status, detail links, foreground refresh, and retry on load failure).
- **聊天图片预览左右两侧新增「上一张 / 下一张」浏览按钮（#2696）**：桌面端独立图片预览窗与 App 内全屏图片预览（移动端 / 网页端）在多图场景下均于图片左右两侧垂直居中提供 48×48 圆形上一张 / 下一张悬浮按钮（首尾边界自动置灰禁用，点击不误触发画布拖拽或双击缩放），并将 App 内聊天消息预览升级为整会话去重图库以支持跨消息翻图。
- **Add left and right Previous / Next buttons to chat image preview (#2696)**: Both the desktop standalone image window and the in-app full-screen viewer (mobile & web) now show circular left/right Previous and Next buttons beside the image when browsing multiple images (disabled at the first/last boundary without triggering canvas pan or zoom), and in-app chat previews now walk the conversation-wide image gallery.
- **消除非「暖光氛围」主题下打开设置弹窗时的暖光闪烁（#2694）**：移除启动页静态样式中无条件硬编码的旧版暖光氛围渐变，首帧同步读取已保存的浅/深色模式、主题风格与自定义白点并直接绘制目标配色，同时在新建桌面独立设置窗时同步传入当前主题底色，切换极简中性、冷雾蓝、松烟绿、石墨紫等外观后打开弹窗不再闪出暖光脉冲。
- **Eliminate warm-glow flash when opening Settings under non-warm themes (#2694)**: Removed the unconditional warm-glow gradient from the static boot stylesheet, updated the synchronous boot script to apply the saved color mode, theme style, and custom white point before first paint, and passed the active theme background color when opening the desktop Settings window so neutral, mist, sage, and dusk open directly in their own palette.
