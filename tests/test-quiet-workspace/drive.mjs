import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { initScript, serveExport, ANDROID_UA, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const out = process.env.OUT;
if (out) mkdirSync(out, { recursive: true });

function fixture() {
  const date = new Date().toISOString();
  const names = ['登录页布局适配', '补充深色模式图标', '任务筛选回归测试', '整理客户端更新日志', '优化列表滚动', '搜索历史记录', '消息提醒设置', '优化文件预览'];
  const row = n => ({
    id: 'r' + n, seq: n, name: names[(n - 1) % names.length] + ' · ' + n,
    column: n % 3 === 0 ? 'doing' : n % 3 === 1 ? 'pool' : 'done', priority: n % 4 === 0 ? 'high' : 'normal', comment_count: n % 5, assignee: '',
    owner: { kind: 'user', id: 'u_tester' }, agent_owner: { kind: 'node', id: n % 2 ? 'design' : 'client' },
    description: '', checklist: [], project_id: n % 5 ? 'project' : null, participants: [], createdAt: date, updatedAt: date, archived: false,
  });
  window.__tasksFixture = {
    requirements: Array.from({ length: 42 }, (_, i) => row(i + 1)), archived: [],
    capabilities: ['archived', 'agent_owner', 'projects', 'requirement_seq', 'description', 'search', 'paging'],
    projects: [{ id: 'project', name: '客户端优化', color: '#3478eb', sort: 1, archived: false }],
    people: [{ id: 'u_tester', kind: 'user', name: '测试成员', networkId: 'net-sweep' },
      ...['client', 'design', 'qa'].map((id, i) => ({ id, kind: 'node', networkId: 'net-sweep', name: ['客户端牛2号', '设计助手', '测试助手'][i] }))],
  };
}

async function check(browser, phone) {
  const layout = phone ? 'phone' : 'desktop';
  const theme = phone ? 'dark' : 'light';
  const page = await browser.newPage({
    locale: 'zh-CN', colorScheme: theme,
    viewport: phone ? { width: 320, height: 844 } : { width: 1440, height: 900 },
    ...(phone ? { userAgent: ANDROID_UA, hasTouch: true, isMobile: true } : {}),
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.route('**/*', route => route.request().url().startsWith(web.url) ? route.continue() : route.abort());
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture);
  await page.addInitScript(({ phone, theme }) => {
    localStorage.setItem('theme_mode_v1', theme);
    localStorage.setItem('theme_style_v1', phone ? 'mist' : 'neutral');
    if (phone) localStorage.setItem('ui_scale_v1', JSON.stringify({ font: 'xlarge', density: 'compact' }));
    const code = 'const updated = tasks.map(task => task.id === selected.id ? { ...task, status: nextStatus, updatedAt: Date.now() } : task);';
    window.__chatTasksFixture = Array.from({ length: 65 }, (_, i) => {
      const date = new Date(Date.now() - i * 60000).toISOString();
      return {
        task_id: 'quiet_' + i, from_name: 'tester', to_name: '示例-A', network_id: 'net-sweep',
        content: '如何保留长列表的阅读位置？', status: 'replied',
        result: i ? 'Keep the visible rows stable and update only the matching task.' : '按节点更新任务列表\n\n```ts\n' + code + '\n```',
        created_at: date, updated_at: date, completed_at: date,
      };
    });
  }, { phone, theme });
  await page.goto(web.url + '?safeAreaSim=' + (phone ? '24,0,16,0' : '0,0,0,0'));
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  const show = screen => page.evaluate(s => window.__anetLayoutSweep.setScreen(s), screen);
  const shot = async name => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
    if (out) await page.screenshot({ path: out + '/' + layout + '-' + name + '.png' });
  };

  await show({ name: 'chat', alias: '示例-A', networkId: 'net-sweep' });
  const code = page.getByText('const updated = tasks.map', { exact: false }).last();
  await code.waitFor();
  await shot('chat');
  const scroll = await code.evaluate(el => {
    const ancestor = axis => {
      for (let p = el; p; p = p.parentElement) {
        const overflow = axis === 'x' ? getComputedStyle(p).overflowX : getComputedStyle(p).overflowY;
        const extra = axis === 'x' ? p.scrollWidth - p.clientWidth : p.scrollHeight - p.clientHeight;
        if (extra > 10 && ['scroll', 'auto'].includes(overflow)) return p;
      }
    };
    const h = ancestor('x'), v = ancestor('y');
    if (h) h.scrollLeft = 80;
    if (v) v.scrollTop = 100;
    return { x: h?.scrollLeft, y: v?.scrollTop, selectable: getComputedStyle(el).userSelect };
  });
  assert.ok(scroll.x > 0 && scroll.y > 0 && scroll.selectable === 'text', JSON.stringify(scroll));

  await show({ name: 'tasks' });
  await page.getByTestId('tasks-view-board').click();
  const card = page.getByTestId('req-card-r40');
  await card.waitFor();
  assert.match(await card.innerText(), /优化文件预览/);
  assert.equal(await card.evaluate(el => getComputedStyle(el).boxShadow), 'none');
  await shot('board');

  await show({ name: 'nodeDetail', alias: '示例-A' });
  await page.getByTestId('node-overview-facts-card').waitFor();
  await page.getByTestId('node-header-status-text').waitFor();
  if (!phone) {
    const tab = page.getByTestId('node-section-rail-overview');
    await tab.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await page.waitForFunction(() => document.activeElement.dataset.testid === 'node-section-rail-overview'
      && getComputedStyle(document.activeElement).boxShadow.includes('inset'));
  }
  await shot('node');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(layout, 'passed');
}

try {
  for (const phone of [false, true]) {
    const browser = await chromium.launch({ executablePath: findChromium() });
    try {
      await check(browser, phone);
    } finally {
      await browser.close();
    }
  }
} finally {
  web.close();
}
