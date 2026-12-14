import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { colors, onThemeChange, spacing, radius, themeMode } from './theme';
import { fetchHostSupervisors, fetchHubNodes, fetchStatus, type HubConfig } from './api';
import { buttonStyle, buttonTextStyle } from './elevation';
import {
  hubDaemonView,
  type HubDaemonView,
  daemonChecklist,
  installBlocker,
  installLocalDaemon,
  scanLocalDaemon,
  type LocalDaemonInstallReport,
  type LocalDaemonScan,
} from './local-daemon';
import {
  runIdempotentLocalDaemonRetry,
  type LocalDaemonInitialFailure,
} from './first-run-local-recovery';

// app#253 / #6241 —— 「选服务器」空状态里的本机 daemon 一键扫描/安装与原地重试卡片(只在桌面端 Local workspace 出现)。
// 不自己偷偷起(Vincent 定):扫描、安装、重试都要点按钮;首次启动自动安装失败/超时后会完整保留具体原因，
// 允许用户原地重试（不重建工作区、不重复注册），完成后由父组件刷新 host_supervisor 列表。
export default function LocalDaemonSetupCard({
  cfg,
  onInstalled,
  initialFailure = null,
  onClearInitialFailure,
}: {
  cfg: HubConfig;
  onInstalled: () => void;
  /** #6241: 首次启动本机服务安装失败/超时带入的原始原因与步骤日志，用于原位展示和幂等重试。 */
  initialFailure?: LocalDaemonInitialFailure | null;
  onClearInitialFailure?: () => void;
}) {
  const [hubView, setHubView] = useState<HubDaemonView | null>(null);
  const fetchHubView = async (nodeId: string | null | undefined, alias: string): Promise<HubDaemonView> => {
    const errors: { sessions?: string; nodes?: string; supervisors?: string } = {};
    const [sessions, nodes, supervisors] = await Promise.all([
      fetchStatus(cfg).then(r => r.sessions ?? []).catch(e => { errors.sessions = String(e); return null; }),
      fetchHubNodes(cfg, { light: true }).then(r => r.nodes ?? []).catch(e => { errors.nodes = String(e); return null; }),
      fetchHostSupervisors(cfg).then(r => (r.ok ? r.daemons : [])).catch(e => { errors.supervisors = String(e); return null; }),
    ]);
    return hubDaemonView({ nodeId, alias, sessions, nodes: nodes as any, supervisors: supervisors as any, errors });
  };
  const loadHubView = async (nodeId: string | null | undefined, alias: string) => {
    setHubView(await fetchHubView(nodeId, alias));
  };
  const [scan, setScan] = useState<LocalDaemonScan | null>(() => initialFailure?.scan ?? null);
  const [scanning, setScanning] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [report, setReport] = useState<LocalDaemonInstallReport | null>(() => initialFailure?.report ?? null);
  const [activeFailure, setActiveFailure] = useState<LocalDaemonInitialFailure | null>(() => initialFailure ?? null);
  const [alreadyReadyNotice, setAlreadyReadyNotice] = useState<string | null>(null);
  const [error, setError] = useState('');
  const retryingRef = useRef(false);

  useEffect(() => {
    if (!initialFailure) return;
    setActiveFailure(initialFailure);
    if (initialFailure.scan) setScan(prev => prev ?? initialFailure.scan);
    if (initialFailure.report) setReport(prev => prev ?? initialFailure.report);
  }, [initialFailure]);

  const runScan = async () => {
    if (retryingRef.current) return;
    setScanning(true); setError(''); setAlreadyReadyNotice(null);
    try {
      const next = await scanLocalDaemon();
      setScan(next);
      if (next.profileExists) await loadHubView(next.nodeId, next.daemonName);
      else setHubView(null);
    } catch (e) { setError(String(e)); } finally { setScanning(false); }
  };

  /** 幂等原地重试：同步互斥防连点，不重建工作区；若上一次超时后本机 daemon 实际已在线注册则直接复用，绝不重复注册。 */
  const runIdempotentInstall = async () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setInstalling(true); setError(''); setAlreadyReadyNotice(null);
    try {
      const outcome = await runIdempotentLocalDaemonRetry({
        scanLocalDaemon,
        installLocalDaemon,
        loadHubView: fetchHubView,
      });
      if (outcome.scan) setScan(outcome.scan);
      if (outcome.kind === 'already_ready') {
        setHubView(outcome.hubView);
        setActiveFailure(null);
        setAlreadyReadyNotice(`本机服务已在运行（${outcome.nodeId}），无需重复注册，正在刷新列表…`);
        onClearInitialFailure?.();
        onInstalled();
        return;
      }
      if (outcome.kind === 'blocked') {
        setActiveFailure(outcome.failure);
        setError(outcome.blocker);
        return;
      }
      if (outcome.hubView) setHubView(outcome.hubView);
      if (outcome.report) setReport(outcome.report);
      if (outcome.kind === 'installed') {
        setActiveFailure(null);
        onClearInitialFailure?.();
        onInstalled();
        return;
      }
      // 失败/超时：完整保留最新具体原因，绝不清空为无上下文状态
      setActiveFailure(outcome.failure);
      setError('');
    } finally {
      retryingRef.current = false;
      setInstalling(false);
    }
  };
  const blocker = scan ? installBlocker(scan) : null;
  const displaySteps = report?.steps ?? activeFailure?.report?.steps ?? [];

  return (
    <View style={styles.card} testID="local-daemon-setup-card">
      {activeFailure ? (
        <View style={styles.failureBox} testID="local-daemon-initial-failure" accessibilityRole="alert">
          <Ionicons name="alert-circle-outline" size={18} color={colors.failed} style={{ marginTop: 1 }} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.failureTitle}>{activeFailure.timedOut ? '本机服务安装超时' : '本机服务安装未完成'}</Text>
            <Text style={styles.failureReason} testID="local-daemon-failure-reason" selectable>{activeFailure.summary}</Text>
            <Text style={styles.failureHint}>本地工作区已就绪。点下方「原地重试」仅继续本机服务，不会重建工作区或重复注册。</Text>
          </View>
        </View>
      ) : null}
      <Text style={styles.title}>{activeFailure ? '原地重试本机服务' : '本机就是这台服务器?一键装上本机 daemon'}</Text>
      <Text style={styles.body}>
        {activeFailure
          ? '不需要敲命令行。直接点击「原地重试」，系统会先核对本机服务是否已就绪，仅补齐未完成步骤。'
          : '扫描本机的 Node.js / npm / anet CLI,缺什么装什么(缺 Node 或版本太低会自动下载一份私有 Node 22,装在 app 自己的目录里,不动系统、不要 sudo),然后用本地 Hub 的凭据注册并启动 host_supervisor。每一步都由你点按钮触发,不会后台偷偷装。'}
      </Text>
      <View style={styles.actions}>
        {activeFailure ? (
          <Pressable
            disabled={installing || scanning || !!blocker}
            testID="local-daemon-retry-inplace"
            accessibilityRole="button"
            accessibilityLabel="原地重试本机服务"
            style={({ pressed }) => [styles.button, (installing || scanning || blocker) && styles.buttonDisabled, pressed && { opacity: 0.7 }]}
            onPress={() => { void runIdempotentInstall(); }}
          >
            <Text style={styles.buttonText}>{installing ? '正在重试本机服务…' : '原地重试'}</Text>
          </Pressable>
        ) : null}
        <Pressable disabled={scanning || installing} testID="local-daemon-scan" style={({ pressed }) => [styles.button, styles.buttonGhost, pressed && { opacity: 0.7 }]} onPress={() => { void runScan(); }}>
          <Text style={styles.buttonGhostText}>{scanning ? '扫描中…' : activeFailure ? '重新检测环境' : scan ? '重新扫描' : '扫描本机'}</Text>
        </Pressable>
        {!activeFailure && scan ? (
          <Pressable disabled={installing || !!blocker} testID="local-daemon-install" style={({ pressed }) => [styles.button, (installing || blocker) && styles.buttonDisabled, pressed && { opacity: 0.7 }]} onPress={() => { void runIdempotentInstall(); }}>
            <Text style={styles.buttonText}>{installing ? '安装中…' : scan.profileExists ? '重新注册并启动本机 daemon' : '一键安装并启动本机 daemon'}</Text>
          </Pressable>
        ) : null}
      </View>
      {alreadyReadyNotice ? <Text style={[styles.rowLabel, styles.markOk]} testID="local-daemon-already-ready">{alreadyReadyNotice}</Text> : null}
      {scan ? (
        <View style={styles.checklist}>
          {daemonChecklist(scan).map(row => (
            <View key={row.key} style={styles.row}>
              <Text style={[styles.mark, row.state === 'ok' ? styles.markOk : styles.markBad]}>{row.state === 'ok' ? '✓' : '✗'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel}>{row.label}</Text>
                <Text style={styles.rowDetail} selectable>{row.detail}</Text>
              </View>
            </View>
          ))}
          {hubView ? (
            <View style={styles.row} testID="local-daemon-hub-view">
              <Text style={[styles.mark, hubView.ok ? styles.markOk : styles.markBad]}>{hubView.ok ? '✓' : '✗'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel}>Hub 视角(本地 Hub 怎么看这台 daemon)</Text>
                {hubView.lines.map(line => <Text key={line} style={styles.rowDetail} selectable>{line}</Text>)}
                <Text style={[styles.rowDetail, { color: hubView.ok ? colors.running : colors.failed }]} selectable>{hubView.verdict}</Text>
              </View>
            </View>
          ) : null}
          {blocker ? <Text style={styles.blocker}>{blocker}</Text> : null}
        </View>
      ) : null}
      {installing ? (
        <View style={styles.progress}><ActivityIndicator color={colors.accent} /><Text style={styles.rowDetail}>正在核对并恢复本机服务……首次下载私有 Node 和运行时约 1–3 分钟，不会重建已有工作区。</Text></View>
      ) : null}
      {report || displaySteps.length > 0 ? (
        <View style={styles.report}>
          {report ? (
            <Text style={[styles.rowLabel, report.ok ? styles.markOk : styles.markBad]}>
              {report.ok ? `已注册并启动:${report.nodeId ?? ''}。列表会在 10 秒内出现。` : `没有完成:${report.error ?? activeFailure?.rawReason ?? ''}`}
            </Text>
          ) : null}
          {displaySteps.length > 0 ? (
            <ScrollView style={styles.log} contentContainerStyle={{ padding: spacing.sm }} testID="local-daemon-steps">
              {displaySteps.map((step, index) => (
                <View key={`${index}-${step.name}`} style={{ marginBottom: spacing.sm }}>
                  <Text style={[styles.stepName, step.ok ? styles.markOk : styles.markBad]}>{step.ok ? '✓' : '✗'} {step.name}</Text>
                  {step.output ? <Text style={styles.stepOutput} selectable>{step.output}</Text> : null}
                </View>
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : null}
      {error ? <Text style={styles.blocker}>{error}</Text> : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.surface, borderWidth: 1, borderColor: colors.accent, padding: spacing.lg, marginBottom: spacing.lg, gap: spacing.md },
  failureBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.control,
    backgroundColor: themeMode() === 'light' ? '#fff1f2' : '#291417',
    borderWidth: 1,
    borderColor: themeMode() === 'light' ? '#fecdd3' : '#552329',
  },
  failureTitle: { color: colors.failed, fontSize: 13, fontWeight: '600', lineHeight: 18 },
  failureReason: { color: colors.text, fontSize: 12.5, lineHeight: 18 },
  failureHint: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  title: { color: colors.text, fontSize: 15, fontWeight: '600' },
  body: { color: colors.textSecondary, fontSize: 13, lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { ...buttonStyle('primary') },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { ...buttonTextStyle('primary') },
  buttonGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border },
  buttonGhostText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  checklist: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  mark: { width: 18, fontSize: 14, fontWeight: '600' },
  markOk: { color: colors.running },
  markBad: { color: colors.failed },
  rowLabel: { color: colors.text, fontSize: 13, fontWeight: '600' },
  rowDetail: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  blocker: { color: colors.failed, fontSize: 12, lineHeight: 17 },
  progress: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  report: { gap: spacing.sm },
  log: { maxHeight: 220, backgroundColor: colors.bg, borderRadius: radius.item, borderWidth: 1, borderColor: colors.border },
  stepName: { fontSize: 12, fontWeight: '600' },
  stepOutput: { color: colors.textMuted, fontSize: 11, lineHeight: 15, fontFamily: 'Menlo' },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
