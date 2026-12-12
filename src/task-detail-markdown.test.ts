// #6150：任务派发详情页把 Markdown 当纯文本渲染（admin 截图：满屏 **加粗** / `反引号` / - 列表）。
// 纯模型测试抓不到这个缺陷（内容没错，错的是渲染方式），所以钉源码结构。
import fs from 'node:fs';

const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const screen = read('./TaskDetailScreen.tsx');

/** 取某个 Section 的源码块（到下一个 Section 为止）。 */
function block(testID: string): string {
  const i = screen.indexOf(`testID="${testID}"`);
  if (i < 0) return '';
  const j = screen.indexOf('<Section ', i + 10);
  return screen.slice(i, j < 0 ? undefined : j);
}

const content = block('task-detail-block-content');
const result = block('task-detail-block-result');

const checks: Array<[string, boolean]> = [
  ['详情页引入 MarkdownMessage', /import MarkdownMessage from '\.\/MarkdownMessage'/.test(screen)],
  ['CONTENT 非空走 Markdown', /task\.content \?[\s\S]*?<MarkdownMessage>\{task\.content\}<\/MarkdownMessage>/.test(content)],
  ['RESULT 非空走 Markdown', /task\.result \?[\s\S]*?<MarkdownMessage>\{task\.result\}<\/MarkdownMessage>/.test(result)],

  // 空态判据必须原样保留（既有单测与「尚未回复」语义都按它判）。
  ['CONTENT 空态保留占位文案', content.includes("tr('tasks.copy.158')")],
  ['RESULT 空态保留占位文案', result.includes("tr('tasks.copy.160')")],
  ['RESULT 空态保留 bodyMuted 样式', /styles\.bodyMuted/.test(result)],
  ['两个 block 的 testID 未变', screen.includes('testID="task-detail-block-content"') && screen.includes('testID="task-detail-block-result"')],

  // 45 位 idem_ id：中间省略，否则撑满顶栏右侧。
  ['taskId 单行 + 中间省略', /<Text style=\{styles\.taskIdChip\}[^>]*numberOfLines=\{1\}[^>]*ellipsizeMode="middle"|<Text style=\{styles\.taskIdChip\}[^>]*ellipsizeMode="middle"/.test(screen)],
  ['taskIdChip 允许收缩', /taskIdChip: \{[^}]*flexShrink: 1/.test(screen)],
  ['taskIdChip 不留最小宽度', /taskIdChip: \{[^}]*minWidth: 0/.test(screen)],
];

let failed = 0;
for (const [name, ok] of checks) {
  if (ok) console.log(`PASS: ${name}`);
  else { failed++; console.log(`FAIL: ${name}`); }
}
console.log(`task detail markdown: ${checks.length - failed}/${checks.length} passed`);
if (failed) process.exit(1);
