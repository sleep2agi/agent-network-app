import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { setLanguagePreference, t as translate } from './i18n';
import './i18n-chat';
import './i18n-composer-agent';
import './i18n-daemon';
import './i18n-agent-org';
import './i18n-profile-card';
import './i18n-about';
import './i18n-settings';
import './i18n-rail';
import './i18n-tasks';
import './i18n-project-doc';
import './i18n-task-issues';
import './i18n-task-tags';
import './i18n-tag-status';
import './i18n-task-fields';
import './i18n-accounts';
import './i18n-users';
import './i18n-sessions';
import './i18n-password';
import './i18n-changelog';
import './i18n-fatal';
import './node-adoption';
import './i18n-node-source';
import './node-control-access';
import './i18n-provider';
import './i18n-backend-pending';
import './i18n-hub-scope';
import './i18n-hub-provider-management';
import './i18n-guided-setup';
import './i18n-hub-token-management';
import './i18n-runtime-support';
import './i18n-node-permissions';
import './i18n-node-grants';
import './i18n-hub-voice';
import './i18n-call';
import './i18n-hub-storage';
import './i18n-hub-transfer';
import './i18n-prompt-pending';
import './i18n-needs-you';
import './i18n-codex-login';
import './i18n-studio';
import './i18n-git-worktree';
import './i18n-theme-styles';
import './i18n-chat-only-me';
import './i18n-parallel-sessions';
import './i18n-node-mcp';
import './i18n-node-inbox';
import './i18n-onboarding-cloud';
import './i18n-local-tunnel';

let p = 0, t = 0;
const ck = (name: string, ok: boolean) => { t++; if (ok) p++; console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}`); };
// Expand this explicit migration boundary as additional surfaces are translated.
const migrated = ['src/MobileNavRail.tsx', 'src/ServerSidebar.tsx', 'src/ChatScreen.tsx', 'src/ComposerModelPalette.tsx', 'src/ChatInfoPanel.tsx', 'src/ComposerRowParts.tsx', 'src/VoiceInputUI.tsx', 'src/DesktopVoiceBar.tsx', 'src/LanguageSettings.tsx', 'src/SettingsScreen.tsx', 'src/SettingsPhonePages.tsx', 'src/SettingsEditPages.tsx', 'src/UiScaleSettings.tsx', 'src/ShortcutsSettings.tsx', 'src/VoiceSettingsSection.tsx'];
migrated.push(...['TasksScreen', 'RequirementBoard', 'TaskBoardParts', 'TaskCardMenu', 'TaskChecklist', 'TaskCreateDialog', 'TaskDescriptionEditor', 'TaskDescriptionFullscreen', 'TaskSelectMenu', 'TaskFieldPickers', 'TaskWindow', 'TaskDetailPanel', 'TaskDetailScreen', 'TaskDuePicker', 'TaskFilterSidebar', 'TaskProjectManager', 'TaskRelations', 'RequirementPeoplePicker', 'RequirementAssignmentsEditor'].map(name => `src/${name}.tsx`));
migrated.push('src/TaskIssueBindings.tsx');
migrated.push('src/RichDescriptionEditor.tsx');
migrated.push('src/TaskTags.tsx');
migrated.push('src/TaskListFields.tsx', 'src/TaskListTable.tsx', 'src/TaskListCellEditor.tsx');
migrated.push('src/TaskTimeCell.tsx');
migrated.push('src/TaskGantt.tsx', 'src/TaskCalendar.tsx');
migrated.push('src/TaskDashboard.tsx', 'src/ShareCardNative.tsx');
migrated.push('src/TaskTagStatusChart.tsx');
migrated.push('src/AccountSwitcher.tsx', 'src/AccountRowActions.tsx');
migrated.push('src/UserManagementPanel.tsx', 'src/DmChatScreen.tsx');
migrated.push('src/MemberEditor.tsx', 'src/MemberEditorKit.tsx', 'src/TaskAccessSection.tsx', 'src/RemoveSheet.tsx');
migrated.push('src/ChangelogScreen.tsx');
migrated.push('src/FatalBoundary.tsx', 'src/LastCrashChip.tsx');
migrated.push('src/ManageDepartment.tsx');
migrated.push('src/ChangePasswordPanel.tsx', 'src/WeakPasswordBanner.tsx');
migrated.push('src/NodeAdoptionControls.tsx');
migrated.push('src/ChatForkPalette.tsx');
migrated.push('src/ManualNodeFork.tsx');
migrated.push('src/NodeControlCard.tsx');
migrated.push('src/CodexProviderFields.tsx');
migrated.push('src/OpenCodeProviderNote.tsx');
migrated.push('src/DaemonRuntimeProviders.tsx');
migrated.push('src/DaemonManagementScreen.tsx');
migrated.push('src/DaemonOverviewSection.tsx');
migrated.push('src/DaemonOverviewFixtureScreen.tsx');
migrated.push('src/BackendPendingDemo.tsx');
migrated.push('src/HubPendingScreen.tsx');
migrated.push('src/HubDaemonEntryScreen.tsx');
migrated.push('src/RuntimeSupportScreen.tsx');
migrated.push('src/backend-pending-ui.tsx');
migrated.push('src/HubScopeScreen.tsx');
migrated.push('src/HubScopeFixtureScreen.tsx');
migrated.push('src/AgentOrgScreen.tsx');
migrated.push('src/NodePermissionSection.tsx');
migrated.push('src/NodeGrantsCard.tsx');
migrated.push('src/NodeLifecycleGrantsCard.tsx');
migrated.push('src/NodeLifecycleAuditCard.tsx');
migrated.push('src/HubVoiceSettingsCard.tsx');
migrated.push('src/HubStorageSettingsCard.tsx');
migrated.push('src/HubDataTransferCard.tsx');
migrated.push('src/PromptPendingCard.tsx');
migrated.push('src/AgyQuotaCard.tsx');
migrated.push('src/TokenUsageCard.tsx');
migrated.push('src/ChatSearchPanel.tsx');
migrated.push('src/NeedsYouBar.tsx');
migrated.push('src/CodexLoginCard.tsx');
migrated.push('src/GitWorktreeWizardSection.tsx', 'src/NodeWorktreeCard.tsx');
migrated.push('src/ThemeStylePicker.tsx');
migrated.push('src/ChatOnlyMeControl.tsx');
migrated.push('src/ChatParallelSessions.tsx', 'src/ParallelSessions.tsx');
migrated.push('src/DraftVideoTile.tsx');
migrated.push('src/ImageAnnotatorModal.tsx');
migrated.push('src/ComposerVariantPicker.tsx');
migrated.push(
  'src/StudioScreen.tsx',
  'src/StudioPanoramaCanvas.tsx',
  'src/StudioTopologyCanvas.tsx',
  'src/StudioProjectBoard.tsx',
  'src/StudioRightHud.tsx',
  'src/StudioScreenPreviewModal.tsx',
);
migrated.push('src/ProfileCard.tsx');
migrated.push('src/NodeMcpHealthCard.tsx');
migrated.push('src/NodeInboxSection.tsx');
migrated.push('src/SystemVoiceSetting.tsx');
migrated.push('src/CloudQuickEntry.tsx');
migrated.push('src/LocalTunnelCard.tsx');
migrated.push('src/OrgGoalEditorPane.tsx');
migrated.push('src/OrgGoalEditorWindow.tsx');
migrated.push('src/OrgWorkspaceWindow.tsx');
migrated.push('src/GlobalCallHost.tsx', 'src/FloatingCallPill.tsx');
function untranslated(file: string, raw: string): string[] {
  const source = raw.replace(/\r\n?/g, '\n');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split('\n');
  const failures: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (/\p{Script=Han}/u.test(node.text)) {
        const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line;
        // Only a reasoned adjacent comment can waive a data/protocol literal.
        const allowed = /\/\/ i18n-allow: \S.+/.test(lines[line - 1] || '');
        if (!allowed) failures.push(`${file}:${line + 1} ${node.text.trim().slice(0, 60)}`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return failures;
}
ck('reject JSX Chinese', untranslated('x.tsx', '<Text>发送</Text>').length === 1);
ck('reject Chinese accessibility copy', untranslated('x.tsx', '<View accessibilityLabel="返回" />').length === 1);
ck('ignore explanatory comments', untranslated('x.tsx', '// 中文说明\nconst x = "key";').length === 0);
ck('reasoned data exception and CRLF', untranslated('x.tsx', '// i18n-allow: protocol marker, not UI\r\nconst x = "附件";').length === 0);
ck('reason-free exception is not accepted', untranslated('x.tsx', '// i18n-allow:\nconst x = "发送";').length === 1);
ck('scope paths are POSIX', migrated.every(file => file === path.posix.normalize(file) && !file.includes('\\')));
for (const file of migrated) {
  const failures = untranslated(file, readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  ck(`${file} contains no untranslated UI literals${failures.length ? '\n' + failures.join('\n') : ''}`, failures.length === 0);
}
// App also contains login/onboarding, intentionally outside this first migration.
// Still scan every navigation definition instead of silently exempting the whole file.
const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const navigation = [...app.matchAll(/const (?:DESKTOP_TABS|MOBILE_TABS|MOBILE_RAIL_TABS) = \[([\s\S]*?)\] as const;/g)];
ck('all three App navigation definitions are guarded', navigation.length === 3 && navigation.every(match => untranslated('App.tsx', match[0]).length === 0));
const missing: string[] = [];
for (const file of migrated) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['t', 'tr'].includes(node.expression.text)) {
      const key = node.arguments[0];
      if (key && ts.isStringLiteral(key) && translate(key.text) === key.text) missing.push(`${file}: ${key.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
}
ck(`all literal translation keys exist${missing.length ? '\n' + missing.join('\n') : ''}`, missing.length === 0);

// Guard against accidental i18next-style double-brace placeholders (`{{count}}`)
// in this repo's single-brace (`{count}`) interpolation engine.
function doubleBracePlaceholders(file: string, raw: string): string[] {
  const source = raw.replace(/\r\n?/g, '\n');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /\{\{\s*[A-Za-z0-9_]+\s*\}\}/.test(node.text)) {
      const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line;
      hits.push(`${file}:${line + 1} ${node.text.trim().slice(0, 60)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return hits;
}
ck('reject double-brace interpolation typo', doubleBracePlaceholders('x.ts', "const t = { k: ['{{count}} 组', '{{count}} teams'] };").length === 2);
ck('accept single-brace interpolation', doubleBracePlaceholders('x.ts', "const t = { k: ['{count} 组', '{count} teams'] };").length === 0);
const i18nFiles = readdirSync(new URL('.', import.meta.url))
  .filter(name => /^i18n(?:-[a-z0-9-]+)?\.ts$/.test(name))
  .sort();
const doubleBraceHits = i18nFiles.flatMap(name =>
  doubleBracePlaceholders(`src/${name}`, readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')),
);
ck(`all i18n translation tables use single-brace interpolation (${i18nFiles.length} files)${doubleBraceHits.length ? '\n' + doubleBraceHits.join('\n') : ''}`, doubleBraceHits.length === 0);
setLanguagePreference('zh');
const subteamsZh = translate('agentOrg.matrix.subteamsCount', { count: 2 });
setLanguagePreference('en');
const subteamsEn = translate('agentOrg.matrix.subteamsCount', { count: 2 });
setLanguagePreference('zh');
ck('agentOrg.matrix.subteamsCount interpolates cleanly without stray braces', subteamsZh === '2 组' && subteamsEn === '2 teams');

console.log(`${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
