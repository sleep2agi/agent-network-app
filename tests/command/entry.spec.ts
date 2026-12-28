/// <reference types="node" />
// Run at the repository root: bun tests/command/entry.spec.ts build > /tmp/command.js
// node --experimental-strip-types tests/command/entry.spec.ts /tmp/command.js (Playwright + Chromium)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Bundle the real RN Web editor and transport; only hardware and directory reads are synthetic.
async function build() {
  const api = readFileSync('src/api.ts','utf8');
  const replace = api.slice(api.indexOf('export async function replaceQueuedDelivery'),api.indexOf('export type QueueActionResult'));
  const bun = (globalThis as any).Bun;
  const result = await bun.build({ entrypoints: ['./tests/command/entry.spec.ts'], target: 'browser',
    define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
    plugins: [{ name: 'command-fixture', setup(b: any) {
      b.onResolve({ filter: /^react-native$/ }, () => ({ path: bun.resolveSync('react-native-web', process.cwd()) }));
      b.onLoad({ filter: /entry\.spec\.ts$/ }, () => ({ loader: 'tsx', contents: `
        import { createRoot } from 'react-dom/client';
        import { CommandBar } from '../../src/CommandBar';
        import { setThemeMode } from '../../src/theme';
        import { setLanguagePreference } from '../../src/i18n';
        const root = createRoot(document.getElementById('root'));
        setThemeMode(window.app); setLanguagePreference(window.lang);
        window.renderNet = n => root.render(<CommandBar network={n} mode={window.studio}
          cfg={{ serverUrl: 'https://fixture.invalid', token: 'local', networkId: n }} />);
        window.renderNet('net');` }));
      b.onLoad({ filter: /src\/(icons|api|useVoiceInput|requirements-hub|user-admin-api)\.tsx?$/ }, () => ({ loader: 'tsx', contents: `
        import { appFetch } from './app-fetch';
        const withTimeout = f => f(new AbortController().signal);
        ${replace}
        export const Ionicons = ({color, name}) => <span style={{color}}>{name === 'close' ? '×' : '◎'}</span>, createDashboardRequestId = () => String(++window.seq),
          useVoiceInput = opts => ({available:true, state:{phase:'idle'}, micHandlers:{onClick:()=>opts.onInsert('draft')}}),
          listProjects = async () => [{id:'p',name:'Project'}],
          fetchAuthMe = async () => ({networks:[{network_id:'net',member_role:window.role}]}),
          fetchScopedStatus = async () => ({sessions:[{network_id:'net',node_id:'a',alias:'Lead',status:'idle'},{network_id:'other',node_id:'b',alias:'Foreign',status:'idle'}]});` }));
      b.onLoad({ filter: /harmony-bridge\.ts$/ }, () => ({ loader: 'js', contents: 'export const isHarmonyShell=()=>false,harmonyFetch=fetch' }));
      b.onLoad({ filter: /safe-area-runtime\.tsx?$/ }, () => ({ loader: 'js', contents: 'export const useModalSafePadding=()=>({paddingBottom:0,paddingTop:0,paddingLeft:0,paddingRight:0})' }));
    } }],
  });
  if (!result.success) throw Error(String(result.logs));
  process.stdout.write(await result.outputs[0].text());
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const source = readFileSync(process.argv[2], 'utf8');
  try {
    for (const [width,height] of [[390,844],[840,590],[1440,900]]) for (const app of ['light','dark']) {
      for (const studio of [undefined, 'light', 'dark']) {
        const page = await browser.newPage({ viewport: {width,height}, hasTouch: true });
        page.setDefaultTimeout(2500);
        const errors: string[] = [], posts: Record<string, any>[] = [];
        let scenario = 'risk', saves = 0, unchanged = 0;
        const actions: string[] = [], at = new Date().toISOString();
        const receipt_id = '00000000-1234-1234-1234-000000000000';
        let recalled = false;
        await page.clock.install();
        page.on('pageerror', (e: Error) => errors.push(e.message));
        await page.route('**/*', (r: any) => {
          const req = r.request(), url = new URL(req.url());
          const send = (status: number, json: object) => r.fulfill({status, json, headers: {'access-control-allow-origin':'*',
            'access-control-allow-headers':'authorization,content-type,if-none-match','access-control-allow-methods':'GET,PUT,POST'}});
          if (url.hostname !== 'fixture.invalid') return r.abort();
          if (req.method() === 'OPTIONS') return send(200, {});
          if (url.pathname.endsWith('/agent-teams')) return send(200, {ok:true,network_id:'net',teams:[{id:'t',name:'Team'}]});
          if (url.pathname === '/api/networks/net/commander') {
            if (req.method() === 'PUT') { saves++; assert.deepEqual(req.postDataJSON(), {default_commander_node_id:'a'}); }
            return send(200, {ok:true,network_id:'net',default_commander_node_id:saves?'a':null});
          }
          if (url.pathname.startsWith('/api/tasks/') && req.method()==='POST') {
            actions.push(url.pathname);
            if (url.pathname.endsWith('/tree/recall')) {
              if (!studio) return send(width===390?404:width===840?405:501,{});
              recalled=true;
              return send(200,{ok:true,root_task_id:'root',recalled:['2'],already_recalled:[],skipped_terminal:[{task_id:'3'}],truncated:true});
            }
            if (url.pathname.includes('/queue/')) assert.deepEqual(req.postDataJSON(),{receipt_id,confirm:true,...(app==='dark'?{target_node_id:'a'}:{})});
            return send(200,{ok:true,task_id:'new'});
          }
          if (url.pathname === '/api/tasks/root/tree') {
            assert.equal(req.method(),'GET');
            if (scenario === 'ok') return send(width === 390 ? 404 : width === 840 ? 405 : 501, {});
            const headers = {'access-control-allow-origin':'*', 'access-control-expose-headers':'etag', etag:'"tree1"'};
            if (recalled) headers.etag='"tree2"';
            if (req.headers()['if-none-match'] === headers.etag) { unchanged++; return r.fulfill({status:304,headers}); }
            const rows = ['Lead','Design','Review','Audit'].map((to_name,depth) => ({to_name,depth,network_id:'net',
              task_id:depth ? String(depth) : 'root',parent_task_id:depth===1?'root':String(depth-1),
              status:['replied','failed','running','replied'][depth],content_preview:['Plan','Draft','token=fixture','Done'][depth]}));
            Object.assign(rows[1],{to_node_id:'old',queue:{version:1,phase:'not_started',guarded:true,receipt_id,actions:['retry','transfer'],queued_at:at,reported_at:at,deadline_at:at}});
            rows[2].status = recalled?'cancelled':'created';
            const uncertain = {...rows[1],task_id:'u',uncertain:true};
            return r.fulfill({status:200,headers,json:{ok:true,root:rows[0],children:[...rows.slice(1),uncertain],summary:{total:4,terminal:recalled?4:3,truncated:true}}});
          }
          assert.equal(url.pathname,'/api/command');
          const body = req.postDataJSON(); posts.push(body);
          if (scenario === 'offline') return r.abort();
          if (scenario === 'legacy') return send(404, {});
          if (scenario === 'missing') return send(409, {error:'commander_not_configured'});
          if (scenario === 'ok') return send(200, {ok:true,task_id:'root'});
          if (body.confirm_token) return send(202, {ok:false,queued:true,task_id:'root'});
          return send(428, {error:'confirmation_required',commander:{alias:'Lead'},risk_reasons:['production_change'],
            confirm_token:'local-confirm', expires_at:new Date(Date.now()+120000).toISOString()});
        });
        const lang = app === 'dark' ? 'en' : 'zh';
        await page.setContent(`<body style="margin:0">Local fixture · ${app}/${studio}<div id="root"></div>
          <script>Object.assign(window,{global:window,app:'${app}',studio:${JSON.stringify(studio)},lang:'${lang}',role:'owner',seq:0})</script>`);
        await page.addScriptTag({content:`(()=>{${source}\n})()`});
        const id = (s: string) => page.getByTestId('command-'+(s==='close'?'panel-close':s)), click = (s: string) => id(s).click();
        const start = async () => { await click('open'); await click('mic'); assert.equal(await id('text').inputValue(),'draft'); };
        await start(); await click('team'); await click('choice-t'); await click('project'); await click('choice-p');
        assert.equal(posts.length,0);
        await click('send'); await id('confirm').waitFor();
        assert.deepEqual(posts[0].scope,{team_id:'t',project_id:'p'});
        const panel = await id('panel').innerText();
        for (const word of ['Lead','Team','Project','draft']) assert(panel.includes(word));
        const bg = await id('panel').evaluate((el: HTMLElement) => getComputedStyle(el).backgroundColor);
        assert.equal(Number(bg.match(/\d+/)[0]) < 128,(studio ?? app) === 'dark');
        const contrast = (locator: any) => locator.evaluate((root: HTMLElement) => {
          const lum = (color: string) => color.match(/\d+/g)!.slice(0,3).map(Number).map(n => n/255)
            .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4).reduce((sum,v,i) => sum+v*[.2126,.7152,.0722][i],0);
          return Math.min(...Array.from(root.querySelectorAll<HTMLElement>('*')).filter(el => !el.childElementCount && el.innerText?.trim()).map(el => {
            let parent = el;
            while (parent !== root && getComputedStyle(parent).backgroundColor.endsWith(', 0)')) parent = parent.parentElement!;
            const a = lum(getComputedStyle(el).color), b = lum(getComputedStyle(parent).backgroundColor);
            return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
          }));
        });
        const minimum = await contrast(id('panel'));
        assert(Number.isFinite(minimum) && minimum >= 4.5, `contrast ${minimum}`);
        for (const key of ['confirm','cancel','close']) {
          const box = await id(key).boundingBox(); assert(box.width>=44 && box.height>=44 && box.x+box.width<=width);
        }
        if (process.env.SHOTS) await page.screenshot({path:`${process.env.SHOTS}/local-${width}-${app}-${studio}.png`});
        await click('cancel'); assert.equal(posts.length,1); await id('text').fill('changed'); await click('send');
        await id('confirm').dblclick(); await id('result').waitFor();
        assert.equal(posts.length,3); assert(!posts[1].confirm_token); assert.notEqual(posts[0].client_request_id,posts[1].client_request_id);
        assert.deepEqual(posts[2],{...posts[1],confirm_token:'local-confirm'}); assert.equal(await id('send').count(),0);
        const tree = page.getByTestId('task-tree'), toggle = page.getByTestId('tree-toggle');
        const action = (s:string)=>page.getByTestId('tree-'+s);
        await toggle.click(); await action('depth-3-3').waitFor();
        const box = await toggle.boundingBox(); assert(box.width>=44 && box.height>=44 && box.x+box.width<=width);
        const text = await tree.innerText();
        for (const word of ['3/4','Plan','Design','Review','Audit','Done',lang==='zh'?'部分任务':'Partial tree']) assert(text.includes(word),text);
        assert(!text.includes('fixture'));
        const ratio = await contrast(tree); assert(Number.isFinite(ratio) && ratio>=4.5);
        const response = page.waitForResponse((r:any)=>r.url().endsWith('/tree') && r.status()===304);
        await page.clock.fastForward(8000); await response; assert(unchanged>0); assert.equal(await tree.innerText(),text);
        await tree.scrollIntoViewIfNeeded();
        if (process.env.SHOTS) await page.screenshot({path:`${process.env.SHOTS}/tree-${width}-${app}-${studio}.png`});
        for (const key of ['retry-u','transfer-u','recall-3']) assert.equal(await action(key).count(),0);
        for (const key of ['tree-root','retry-1','transfer-1','recall-2']) {
          const hit = await action(key).boundingBox(); assert(hit.width>=44 && hit.height>=44 && hit.x+hit.width<=width);
        }
        await action('tree-root').click(); await action('cancel').click(); assert.equal(actions.length,0);
        const op = app==='dark'?'transfer':'retry';
        await action(op+'-1').click();
        if (op==='transfer') { await action('target-a').click(); assert.equal(await action('target-b').count(),0); }
        await action('confirm').dblclick(); await tree.getByText(/已转交|已重新排队|Transferred|Requeued/).waitFor();
        await action('recall-2').click(); await action('confirm').click(); await tree.getByText(/已撤回|Recalled/).waitFor();
        await action('tree-root').click(); await action('confirm').click();
        await tree.getByText(studio?/跳过终态 1|Skipped terminal 1/:/不支持|Unsupported/).waitFor();
        if (studio) await action('tree-root').waitFor({state:'hidden'});
        assert.deepEqual(actions,[`/api/tasks/1/queue/${op}`,'/api/tasks/2/recall','/api/tasks/root/tree/recall']);
        await toggle.click(); assert.equal(await action('depth-1-1').count(),0);
        if (!studio) {
          await click('close'); scenario='missing'; await start(); await click('send');
          await page.getByText('Lead · a').click(); assert.equal(await page.getByText(/Foreign/).count(),0); await click('save');
          await page.getByText(/已保存|Saved/).waitFor(); assert.equal(saves,1); assert.equal(posts.length,4);
          scenario='offline'; await click('send'); await page.getByText(/未知|unknown/).waitFor();
          scenario='ok'; await click('send'); await id('result').filter({hasText:/root/}).waitFor(); assert.deepEqual(posts[4],posts[5]);
          await tree.getByText(/仅显示根任务|only the root/).waitFor(); assert.equal(await toggle.count(),0);
          await click('close'); scenario='legacy'; await start(); await click('send'); await page.getByText(/升级|Upgrade/).waitFor();
          await click('close'); scenario='missing'; await page.evaluate('window.role="member"'); await start(); await click('send');
          await page.getByText(/联系网络管理员|Ask a network admin/).waitFor(); assert.equal(await id('save').count(),0);
          await click('close'); scenario='risk'; await start(); await click('send'); await id('confirm').waitFor();
          await page.evaluate('const initial=Date.now();Date.now=()=>initial+121000');
          await page.getByText(/已过期|expired/).waitFor(); assert.equal(await id('confirm').count(),0);
        } else {
          await click('close'); await start(); await click('send'); await id('confirm').waitFor();
          await page.evaluate('window.renderNet("other")'); await id('panel').waitFor({state:'hidden'}); assert.equal(posts.length,4);
        }
        assert.deepEqual(errors,[]); await page.close(); process.stdout.write(`PASS ${width} ${app} ${studio} tree ${ratio.toFixed(2)}:1 304=${unchanged}\n`);
      }
    }
  } finally { await browser.close(); }
}
void (process.argv[2] === 'build' ? build() : run());
