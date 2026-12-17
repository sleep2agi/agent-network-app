# Fork a node from chat

Open the chat header’s **⋯ → Fork current node**. The app resolves one authorized node in the current network from fresh `/api/status` and `/api/nodes` reports. Missing or ambiguous identities stop the flow before any write.

## Manually started nodes

When the Hub reports `managed: "none"` for an Antigravity or OpenCode V2 node, choose one of these actions.

- **New copy** creates a new node through `create_node` on an explicitly selected online supervisor. The source machine needs no supervisor. The copy keeps the runtime, reported model and department, with a fresh identity and conversation. When the destination reports a workspace root, the app shows and requests a new directory under it. For older hosts the action explicitly says it uses the default folder, which may be shared. The request omits credentials, environment, permissions, history and source paths. The destination must have its own runtime and login. OpenCode V2 also requires a valid provider/model pair and explicit permission to run local tools on that machine.
- **Local CLI** is available for Antigravity. Copy the command and run it from the original project on the original machine. This shares the workspace and keeps local tool and permission settings. Avoid concurrent edits to the same file. The CLI may ask for credentials before launching the new node.
- **Hosting** opens the existing same-machine adoption flow. After binding, review and confirm the managed fork separately.

The copy form rechecks the source and target before submitting. After dispatch it checks the request ID, child ID, runtime, name and online session in the same network. OpenCode V2 also requires launch verification. Reopening the palette in the same app process resumes the pending request. If the receipt was lost, check the node list before trying again.

| Original offline-supervisor prompt | Independent copy |
| --- | --- |
| ![Original prompt](evidence/before.png) | ![Pick a destination](evidence/copy.png) |

[CLI preview](evidence/local.png) · [Phone in dark mode](evidence/phone.png)

## Managed nodes

The managed OpenCode V2 flow sends `network_id`, `source_node_id`, the native `ses_` session ID, `mode=fork_independent`, `child_name` and `intent_id`. A missing native ID or a rejected fork never triggers an ordinary create. Managed Antigravity nodes continue to use `clone_node`.

## Run

```sh
npm run typecheck
bun run src/manual-node-fork.test.ts
bun run src/chat-fork-source.test.ts
bun run src/node-adoption.test.ts
bun run src/chat-info-model.test.ts
bun run src/node-source-palette.test.ts
bun run src/session-source-fork.test.ts
bun run src/drive-registry.test.ts
npx expo export -p web --output-dir /tmp/chat-fork-web
WEB_DIR=/tmp/chat-fork-web \
SHOT_DIR=/tmp/chat-fork-shots \
node tests/chat-fork-entry/drive.mjs
```

Set `PLAYWRIGHT_MODULE` and `CHROMIUM_PATH` when using cached browser tools.
The registered drive mounts production React with synthetic transport on desktop and phone. It exercises source selection, an offline source supervisor, CLI validation, remote host selection, lost receipts, registration, V2 consent, adoption and managed fork failures. The screenshots use synthetic accounts. Native runtime startup requires separate testing.

For each change, run the `node-source-palette` and `composer-model-palette` drives against the same web export to check the shared palette and composer.
