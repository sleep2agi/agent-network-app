# 整窗暖桃洗色移除（2026-12-12，v6）

- `1-color-layer-before-after.png`：**色层对照**（不是 App 截图）。左＝旧 CSS（`chat-glow-gradient.ts` v5 的
  `GLOW_WARM.light = 248,218,184`、`ALPHA.light = 0.6→0.25`、`ellipse 75% 80%` 两处），右＝新中性底 `#f6f7f9`。
- `2-login-shell-after-web.png`：改后 **真实 web 导出**的登录页（`npx expo export -p web` + headless chromium 截图），
  可见外壳已是 `#f6f7f9` + 白卡片，没有任何暖色。

为什么没有"登录后聊天窗"的改前/改后真机截图：当前无头环境没有可登录的 Hub
（`?chat=<alias>` 需要账号与会话数据），登录页之前的 App 外壳已被 `AppRoot` 的不透明底盖住，
所以暖洗色只会在登录后的聊天窗里可见。复现命令：

```bash
npm run web           # 或 npx expo export -p web && python3 -m http.server
# 登录后打开聊天窗，对比 docs/chat-glow-neutral/1-color-layer-before-after.png 的左侧色层
```
