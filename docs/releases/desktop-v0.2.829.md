# ANet Desktop v0.2.829

## 本版变化 / What's new

- **Codex 切换失败提示（#7028）**：当节点拒绝更改模型或思考程度时，客户端会显示 Hub 返回的原因。提示会遮盖敏感内容，并截短过长的错误信息。
- **Codex settings (#7028)**: If a node rejects a change to the model or reasoning effort, the app now shows the reason reported by the Hub, with sensitive details redacted and long messages shortened.
- **多网络节点（#7031）**：打开非默认网络中的节点时，详情、密钥和规则页现在使用该节点所属的网络，避免误报需要升级，并恢复「从密钥库授权」。
- **Nodes on other networks (#7031)**: Node details, keys and rules now use the node’s own network rather than your default network. This fixes incorrect upgrade prompts and restores authorization from the vault.
