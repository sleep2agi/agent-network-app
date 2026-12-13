// @ts-nocheck -- repository test scripts run directly under Bun.
// #6173 — 聊天信息抽屉 & 聊天页补齐 Codex 账号卡与一键 Device Code 登录（拉齐 AGY）
// 覆盖：
//   1. chatInfoGroups / chatInfoRowVisual('codexLogin') 位置与 28×28 徽章语义；
//   2. formatCodexChatInfoDetail 第三层账号脱敏与疑似凭据/JWT 拒绝；
//   3. shouldShowCodexChatBanner 仅在 codex_login_capable && (expired|needs_login) 显示，老节点/非 Codex/已登录静默零占位；
//   4. 5 主题 × 浅深色（10 组合）提示条 WCAG 2.1 对比度门禁；
//   5. ChatScreen / ChatInfoPanel / i18n-chat / NodeDetailScreen / NeedsYouBar 完整接线与零回归。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  chatInfoGroups,
  chatInfoRowVisual,
  formatCodexChatInfoDetail,
  shouldShowCodexChatBanner,
  type ChatInfoInput,
} from './chat-info-model';
import { extractCodexLoginProjection } from './codex-login-api';
import { chatTranslations } from './i18n-chat';
import { resolvePalette, THEME_STYLE_IDS, type ThemeMode } from './theme';

let passed = 0;
let failed = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    failed++;
    console.error(`FAIL: ${name}`, detail ?? '');
  }
};

const baseInput: ChatInfoInput = {
  alias: '通信牛',
  canOpenNode: true,
  hasRulesTarget: true,
  skillsCapable: true,
  secretsCapable: true,
};

// ── 1. chatInfoGroups & chatInfoRowVisual ───────────────────────────────────────
{
  const withCodex = chatInfoGroups({
    ...baseInput,
    department: { label: '研发部', editable: true },
    codexLogin: {
      state: 'expired',
      account: 'sma***am@gmail.com',
      detail: 'sma***am@gmail.com · 已过期',
    },
  });
  ck('chatInfoGroups places codexLogin inside the top Apple rounded groupCard right after department',
    JSON.stringify(withCodex[0]?.map(r => r.key)) === JSON.stringify(['node', 'department', 'codexLogin'])
    && withCodex[0]?.[2]?.kind === 'link'
    && withCodex[0]?.[2]?.label === 'Codex 账号'
    && withCodex[0]?.[2]?.detail === 'sma***am@gmail.com · 已过期');

  const withoutNodeSettings = chatInfoGroups({
    ...baseInput,
    canOpenNode: false,
    codexLogin: {
      state: 'needs_login',
      account: null,
      detail: '未登录',
    },
  });
  ck('chatInfoGroups still exposes codexLogin standalone group when canOpenNode is false',
    JSON.stringify(withoutNodeSettings[0]?.map(r => r.key)) === JSON.stringify(['codexLogin']));

  const legacyOrNonCodex = chatInfoGroups({ ...baseInput, codexLogin: null });
  ck('chatInfoGroups omits codexLogin completely (zero placeholder) when codexLogin is null',
    !legacyOrNonCodex.flat().some(r => r.key === 'codexLogin'));

  const visual = chatInfoRowVisual('codexLogin');
  const agyVisual = chatInfoRowVisual('agyLogin');
  ck('chatInfoRowVisual(codexLogin) aligns with agyLogin (person-circle-outline + accent 28x28 badge)',
    visual.icon === 'person-circle-outline' && visual.tone === 'accent'
    && visual.icon === agyVisual.icon && visual.tone === agyVisual.tone);
}

// ── 2. formatCodexChatInfoDetail & 3rd-layer credential/JWT defense ────────────
{
  const labels = { loggedIn: '已登录', expired: '已过期', needsLogin: '未登录', unknown: '未登录' };
  ck('logged_in with masked account formats status-first as "已登录 · <account>"',
    formatCodexChatInfoDetail({ state: 'logged_in', account: 'sma***am@gmail.com' }, labels) === '已登录 · sma***am@gmail.com');
  ck('expired with masked account formats status-first as "已过期 · <account>"',
    formatCodexChatInfoDetail({ state: 'expired', account: 'sma***am@gmail.com' }, labels) === '已过期 · sma***am@gmail.com');
  ck('needs_login hides stale account and formats as "未登录"',
    formatCodexChatInfoDetail({ state: 'needs_login', account: 'stale***aa@gmail.com' }, labels) === '未登录');
  ck('accidental plaintext email is forcibly masked by 3rd-layer defense',
    formatCodexChatInfoDetail({ state: 'logged_in', account: 'vincent.hu@gmail.com' }, labels) === '已登录 · vin***hu@gmail.com');
  ck('JWT, API keys, refresh tokens, and Bearer strings are strictly rejected from detail',
    formatCodexChatInfoDetail({ state: 'logged_in', account: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig' }, labels) === '已登录'
    && formatCodexChatInfoDetail({ state: 'expired', account: 'sk-proj-1234567890abcdef' }, labels) === '已过期'
    && formatCodexChatInfoDetail({ state: 'logged_in', account: 'rt_abcdefghij1234567890' }, labels) === '已登录'
    && formatCodexChatInfoDetail({ state: 'logged_in', account: 'Bearer secret_token_xyz' }, labels) === '已登录');
}

// ── 3. shouldShowCodexChatBanner gating & backwards compatibility ──────────────
{
  const expired = extractCodexLoginProjection({
    runtime: 'codex-app-server',
    codex_login_capable: true,
    codex_login_state: 'expired',
    codex_account: 'sma***am@gmail.com',
  });
  const needsLogin = extractCodexLoginProjection({
    runtime: 'codex-tui',
    codex_login_capable: true,
    codex_login_state: 'needs_login',
  });
  const loggedIn = extractCodexLoginProjection({
    runtime: 'codex-app-server',
    codex_login_capable: true,
    codex_login_state: 'logged_in',
    codex_account: 'sma***am@gmail.com',
  });
  const legacyCodex = extractCodexLoginProjection({
    runtime: 'codex-tui',
    codex_login_state: 'expired',
  });
  const nonCodex = extractCodexLoginProjection({
    runtime: 'opencode-cli',
    codex_login_capable: true,
    codex_login_state: 'expired',
  });

  ck('banner shows for capable Codex node in expired or needs_login state with valid nodeId',
    shouldShowCodexChatBanner(expired, 'n_codex_1')
    && shouldShowCodexChatBanner(needsLogin, 'n_codex_1'));
  ck('banner hides silently for logged_in, legacy node (no capable), non-Codex runtime, missing nodeId, or null projection',
    !shouldShowCodexChatBanner(loggedIn, 'n_codex_1')
    && !shouldShowCodexChatBanner(legacyCodex, 'n_codex_1')
    && !shouldShowCodexChatBanner(nonCodex, 'n_oc_1')
    && !shouldShowCodexChatBanner(expired, null)
    && !shouldShowCodexChatBanner(expired, '   ')
    && !shouldShowCodexChatBanner(null, 'n_codex_1'));
}

// ── 4. 10-combo WCAG 2.1 contrast check for Codex banner ───────────────────────
{
  const parseHex = (h: string): [number, number, number] => {
    const s = h.replace('#', '').slice(0, 6);
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  };
  const lum = (hex: string) => {
    const [r, g, b] = parseHex(hex).map(v => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const cr = (a: string, b: string) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  let allContrastOk = true;
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as ThemeMode[]) {
      const p = resolvePalette(mode, style);
      const textOnCard = cr(p.text, p.card);
      const btnTextOnAccent = cr(p.onAccent, p.accent);
      const iconAccentOnCard = cr(p.accent, p.card);
      if (textOnCard < 4.5 || btnTextOnAccent < 4.5 || iconAccentOnCard < 3.0) {
        allContrastOk = false;
        console.error(`CONTRAST FAIL ${style}/${mode}`, { textOnCard, btnTextOnAccent, iconAccentOnCard });
      }
    }
  }
  ck('Codex chat banner passes WCAG 2.1 contrast across all 5 themes × light/dark (10 combos)', allContrastOk);
}

// ── 5. Source wiring & regression guards ───────────────────────────────────────
{
  const read = (f: string) => readFileSync(join(import.meta.dir, f), 'utf8').replace(/\r\n?/g, '\n');
  const chatSrc = read('ChatScreen.tsx');
  const infoSrc = read('ChatInfoPanel.tsx');
  const nodeDetailSrc = read('NodeDetailScreen.tsx');
  const needsYouSrc = read('NeedsYouBar.tsx');

  ck('ChatScreen wires CodexLoginModal, extractCodexLoginProjection, codexLogin row, banner, focus handoff, and post-login refresh',
    chatSrc.includes("import { CodexLoginModal } from './CodexLoginCard'")
    && chatSrc.includes('extractCodexLoginProjection(')
    && chatSrc.includes('formatCodexChatInfoDetail(')
    && chatSrc.includes('shouldShowCodexChatBanner(')
    && chatSrc.includes("case 'codexLogin':")
    && chatSrc.includes('testID="chat-codex-login-banner"')
    && chatSrc.includes('testID="chat-codex-login-banner-action"')
    && chatSrc.includes('<CodexLoginModal')
    && chatSrc.includes('setCodexLoginOpen(false)')
    && chatSrc.includes('agyLoginOpen || codexLoginOpen || searchOpen'));

  ck('ChatInfoPanel renders codexLogin detail with middle ellipsizeMode inside unified groupCard',
    infoSrc.includes("row.key === 'codexLogin' ? 'middle' : 'tail'"));

  const requiredKeys = [
    'chat.info.codexLogin',
    'chat.info.codexLoginState.logged_in',
    'chat.info.codexLoginState.expired',
    'chat.info.codexLoginState.needs_login',
    'chat.info.codexLoginState.unknown',
    'chat.codexBanner.expired',
    'chat.codexBanner.needsLogin',
    'chat.codexBanner.relogin',
    'chat.codexBanner.login',
    'chat.codexBanner.a11yExpired',
    'chat.codexBanner.a11yNeedsLogin',
  ] as const;
  ck('all 11 i18n keys for Codex chat info & banner exist with non-empty zh and en copy',
    requiredKeys.every(k => {
      const row = (chatTranslations as Record<string, readonly string[]>)[k];
      return Array.isArray(row) && row.length >= 2 && !!row[0]?.trim() && !!row[1]?.trim() && row[0] !== row[1];
    }));

  ck('NodeDetailScreen and NeedsYouBar existing Codex login entries remain intact',
    nodeDetailSrc.includes('CodexLoginModal')
    && nodeDetailSrc.includes('CodexLoginCard')
    && needsYouSrc.includes('codex'));

  const canCodexLoginLine = nodeDetailSrc.match(/const\s+canCodexLogin\s*=[^;]+;/)?.[0] ?? '';
  const canAgyReloginLine = nodeDetailSrc.match(/const\s+canAgyRelogin\s*=[^;]+;/)?.[0] ?? '';
  ck('NodeDetailScreen canCodexLogin aligns with canAgyRelogin (not blocked by readOnly in nodeInfo from ChatInfoPanel)',
    !!canCodexLoginLine
    && !canCodexLoginLine.includes('readOnly')
    && canCodexLoginLine.includes('codexProjection.isCodex')
    && canCodexLoginLine.includes('codexProjection.capable')
    && canCodexLoginLine.includes('effectiveNodeId')
    && !!canAgyReloginLine
    && !canAgyReloginLine.includes('readOnly'));
}

console.log(`${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);
