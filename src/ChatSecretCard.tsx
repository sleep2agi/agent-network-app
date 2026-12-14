// admin 2026-11-24 / #6230 —— 聊天里的「密钥」卡：AI 调 request_secret 后，单层气泡内直接手填或从 Hub 保险库全量目录一键映射授权。
//
// 硬约束（#88646 C/D）：
//   · 全量读取本网络 Hub 保险库原名元数据（绝不截断为 3 条、绝不含明文）；
//   · 按 Hub / 账号 / 网络 / node_id / cardId + 代次严格隔离，换域/卸载丢弃迟到回执，同名新卡不继承历史成功；
//   · 同步互斥防连点 + Enter，强制只发 1 次节点 put；
//   · 权威回执决定反馈：hot_applied（0 重启 + 1 唤醒）/ hot_pending_idle / next_start / shadowed / unconfirmed；
//   · 离线/空读数/轮询耗尽绝不误当成功，仅确认生效后沿 onSaved(sendPlainText) 唤醒 1 次。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchHubNode, fetchHubSecrets, fetchNodeStatus, runNodeLifecycleAction, type HubConfig } from './api';
import { scopedSecrets } from './scoped-secrets-api';
import type { SecretActivation } from './scoped-secrets';
import { saveHubToken } from './hub-token-management-api';
import SecretRequestCard, {
  type SecretRequestPhase,
  type SecretVaultCatalogStatus,
} from './SecretRequestCard';
import {
  buildVaultCatalogEntries,
  chatSecretCardScopeKey,
  secretSaveErrorText,
  secretSavedMessage,
  selectChatSecretScopes,
  type ChatSecretRequest,
  type HubVaultCatalogItem,
} from './chat-secret-request';
import {
  chatSecretCardStatusText,
  isChatSecretSavedLocally,
  markChatSecretSavedLocally,
  runChatSecretAutoApply,
  type ChatSecretApplyState,
} from './chat-secret-auto-apply';

export default function ChatSecretCard({
  cfg,
  alias,
  targetNodeId,
  request,
  alreadySaved,
  onSaved,
  cardId,
  canWriteNode,
  desktop,
  availableWidth,
}: {
  cfg: HubConfig;
  alias?: string;
  /** 当前会话权威 node_id（若与 request.nodeId 冲突则直接禁写且绝不把当前会话别名套给其他节点）。 */
  targetNodeId?: string | null;
  request: ChatSecretRequest;
  /** 后面的消息里已经有「已保存」⇒ 直接显示已保存（重开聊天时不重复写/唤醒）。 */
  alreadySaved: boolean;
  /** 仅在确认生效后调用：父级用正常发送路径发出 1 次唤醒消息（不含源名/搜索词/值）。 */
  onSaved: (message: string) => void;
  /** 本张请求卡唯一标识（task_id / msgKey），防止同名换钥新卡沿用历史本地已保存态。 */
  cardId?: string;
  /** 明确已知节点写权为 false 时进入只读态，0 写请求。 */
  canWriteNode?: boolean | null;
  desktop?: boolean;
  availableWidth?: number;
}) {
  const scopeKey = useMemo(
    () => chatSecretCardScopeKey({
      serverUrl: cfg.serverUrl,
      profileId: cfg.profileId,
      token: cfg.token,
      networkId: cfg.networkId,
      nodeId: request.nodeId,
      cardId,
    }),
    [cfg.serverUrl, cfg.profileId, cfg.token, cfg.networkId, request.nodeId, cardId],
  );
  const normalizedTargetNodeId = (targetNodeId ?? '').trim() || null;
  const nodeTargetConflict = Boolean(normalizedTargetNodeId && normalizedTargetNodeId !== request.nodeId);
  const trustedAlias = nodeTargetConflict
    ? undefined
    : (targetNodeId === undefined ? alias : (normalizedTargetNodeId === request.nodeId ? alias : undefined));
  const fullCardScopeKey = `${scopeKey}|${request.key}|${normalizedTargetNodeId ?? ''}`;
  const catalogScopeKey = useMemo(
    () => chatSecretCardScopeKey({
      serverUrl: cfg.serverUrl,
      profileId: cfg.profileId,
      token: cfg.token,
      networkId: cfg.networkId,
      nodeId: request.nodeId,
    }),
    [cfg.serverUrl, cfg.profileId, cfg.token, cfg.networkId, request.nodeId],
  );

  const initialSaved = alreadySaved || isChatSecretSavedLocally(scopeKey, request.nodeId, request.key, cardId);
  const [phase, setPhase] = useState<SecretRequestPhase>(initialSaved ? 'saved' : 'idle');
  const [savingAction, setSavingAction] = useState<'manual' | 'vault'>('manual');
  const [error, setError] = useState<string | undefined>();
  const [applyState, setApplyState] = useState<ChatSecretApplyState>('idle');
  const [appliedActivation, setAppliedActivation] = useState<SecretActivation | null>(null);
  const [nodeForbidden, setNodeForbidden] = useState(false);
  const [vaultCatalogStatus, setVaultCatalogStatus] = useState<SecretVaultCatalogStatus>(
    cfg.networkId ? 'loading' : 'unsupported',
  );
  const [vaultRawItems, setVaultRawItems] = useState<HubVaultCatalogItem[]>([]);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [saveToVault, setSaveToVault] = useState(false);
  const [vaultNote, setVaultNote] = useState<string | null>(null);
  const [invalidatedVaultKey, setInvalidatedVaultKey] = useState<string | null>(null);

  const live = useRef<AbortController | null>(null);
  const autoApplyCtrl = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const commitGenRef = useRef(0);
  const catalogGenRef = useRef(0);
  const wokeRef = useRef(initialSaved);
  const scopeKeyRef = useRef(fullCardScopeKey);
  scopeKeyRef.current = fullCardScopeKey;
  const alreadySavedRef = useRef(alreadySaved);
  alreadySavedRef.current = alreadySaved;
  const prevCanWriteRef = useRef<boolean | null | undefined>(canWriteNode);

  // Reset card state cleanly ONLY when scope (Hub / account / network / node / cardId / targetNodeId) changes; drop late responses!
  // Note: alreadySaved flipping false -> true right after our own live wake MUST NOT wipe applyState or vaultNote.
  useEffect(() => {
    commitGenRef.current += 1;
    submittingRef.current = false;
    live.current?.abort();
    autoApplyCtrl.current?.abort();
    const savedNow = alreadySavedRef.current || isChatSecretSavedLocally(scopeKey, request.nodeId, request.key, cardId);
    wokeRef.current = savedNow;
    setPhase(savedNow ? 'saved' : 'idle');
    setError(undefined);
    setApplyState('idle');
    setAppliedActivation(null);
    setNodeForbidden(false);
    setVaultNote(null);
    setSaveToVault(false);
    setInvalidatedVaultKey(null);
  }, [scopeKey, request.nodeId, request.key, cardId, normalizedTargetNodeId]);

  // 仅在外部明确重新确认有权（false -> true）时解除当前域的 nodeForbidden 只读锁。
  useEffect(() => {
    if (prevCanWriteRef.current === false && canWriteNode === true) {
      setNodeForbidden(false);
    }
    prevCanWriteRef.current = canWriteNode;
  }, [canWriteNode]);

  useEffect(() => {
    if (alreadySaved) {
      wokeRef.current = true;
      setPhase(prev => (prev === 'saved' ? prev : 'saved'));
    }
  }, [alreadySaved]);

  useEffect(() => () => {
    commitGenRef.current += 1;
    catalogGenRef.current += 1;
    submittingRef.current = false;
    live.current?.abort();
    autoApplyCtrl.current?.abort();
  }, []);

  const readOnly = nodeTargetConflict || canWriteNode === false || nodeForbidden;
  const readOnlyReason = nodeTargetConflict
    ? '该密钥请求属于其他节点，当前会话已禁止写入。'
    : '无权修改该节点密钥，请联系管理员。';
  const needCatalog = phase !== 'saved' && !readOnly && Boolean(cfg.networkId);

  // 只读本网络 Hub 保险库全量键名与安全用途元数据（永不含明文）；分态处理 loading / 403 / 404-501 / 网络失败。
  useEffect(() => {
    if (!needCatalog) return;
    const gen = ++catalogGenRef.current;
    const startedScope = catalogScopeKey;
    setVaultCatalogStatus('loading');
    setVaultRawItems([]);
    void fetchHubSecrets(cfg, { includeGrants: true }).then(res => {
      if (catalogGenRef.current !== gen || startedScope !== catalogScopeKey) return;
      if (res.ok) {
        setVaultRawItems(
          res.keys.map(k => ({
            key: k.key,
            description: typeof k.description === 'string' ? k.description : null,
          })),
        );
        setVaultCatalogStatus('ready');
        return;
      }
      setVaultRawItems([]);
      if (res.forbidden) {
        setVaultCatalogStatus('forbidden');
      } else if (res.unsupported) {
        setVaultCatalogStatus('unsupported');
      } else {
        setVaultCatalogStatus('error');
      }
    }).catch(() => {
      if (catalogGenRef.current !== gen || startedScope !== catalogScopeKey) return;
      setVaultRawItems([]);
      setVaultCatalogStatus('error');
    });
  }, [cfg.serverUrl, cfg.token, cfg.networkId, catalogScopeKey, catalogAttempt, needCatalog]);

  const allVaultEntries = useMemo(
    () => buildVaultCatalogEntries(request.key, vaultRawItems),
    [request.key, vaultRawItems],
  );
  const exactVaultKey = useMemo(
    () => allVaultEntries.find(e => e.tier === 'exact')?.key ?? null,
    [allVaultEntries],
  );

  const retryVaultCatalog = useCallback(() => {
    setCatalogAttempt(n => n + 1);
  }, []);

  const startAutoApply = (daemonId: string | null, activation?: SecretActivation, resolvedAlias?: string) => {
    autoApplyCtrl.current?.abort();
    const ctrl = new AbortController();
    autoApplyCtrl.current = ctrl;
    const startedScope = scopeKeyRef.current;
    const effectiveAlias = resolvedAlias || trustedAlias || '';
    setAppliedActivation(activation ?? null);
    void runChatSecretAutoApply({
      activation,
      signal: ctrl.signal,
      onState: next => {
        if (ctrl.signal.aborted || scopeKeyRef.current !== startedScope) return;
        setApplyState(next);
      },
      restartNode: () => runNodeLifecycleAction(cfg, 'restart_node', {
        node_id: request.nodeId,
        alias: effectiveAlias,
        ...(daemonId ? { lifecycle_daemon_node_id: daemonId } : {}),
      }),
      readNodeStatus: async () => {
        try {
          const { sessions } = await fetchNodeStatus(cfg, effectiveAlias || undefined);
          // #6230 R1 DoD 3: 严格按可信 node_id 匹配；绝不采纳缺 node_id 的同名 session 行证明已生效。
          const hit = (sessions ?? []).find(s => s.node_id === request.nodeId);
          if (!hit) return null;
          const inFlight = (hit as { process_in_flight_count?: unknown }).process_in_flight_count;
          return {
            status: hit.status,
            inFlightCount: typeof inFlight === 'number' ? inFlight : null,
          };
        } catch {
          return null;
        }
      },
      onApplied: () => {
        if (ctrl.signal.aborted || scopeKeyRef.current !== startedScope) return;
        if (wokeRef.current) return;
        wokeRef.current = true;
        onSaved(secretSavedMessage(request));
      },
    });
  };

  const commitSecret = async (mode: { kind: 'manual'; value: string } | { kind: 'vault'; vaultKey: string }) => {
    // 同步互斥：连点 + Enter 在首次 render 前即被拦住，强制只发 1 次节点 put；只读/冲突态严格 0 写。
    if (submittingRef.current || phase === 'saving' || phase === 'saved' || readOnly || !cfg.networkId) return;
    submittingRef.current = true;
    const gen = ++commitGenRef.current;
    const startedScope = fullCardScopeKey;
    const ctrl = new AbortController();
    live.current = ctrl;
    setSavingAction(mode.kind);
    setPhase('saving');
    setError(undefined);
    setVaultNote(null);
    setInvalidatedVaultKey(null);

    const isStale = () => ctrl.signal.aborted || commitGenRef.current !== gen || scopeKeyRef.current !== startedScope;

    try {
      let daemonId: string | null = null;
      let resolvedNodeAlias: string | undefined = trustedAlias;
      try {
        const { node } = await fetchHubNode(cfg, { nodeId: request.nodeId });
        if (isStale()) return;
        if (node) {
          if (node.node_id && node.node_id !== request.nodeId) {
            setNodeForbidden(true);
            setPhase('idle');
            setError('该密钥请求与目标节点不一致，已禁止写入。');
            return;
          }
          if (node.viewer_can?.permission_mode === false) {
            setNodeForbidden(true);
            setPhase('idle');
            setError(secretSaveErrorText('forbidden'));
            return;
          }
          if (node.node_id === request.nodeId) {
            daemonId = node.lifecycle_daemon_node_id ?? null;
            if (node.alias) resolvedNodeAlias = node.alias;
          }
        }
      } catch { /* fallback to independent node scope */ }
      if (isStale()) return;

      const scopes = selectChatSecretScopes(cfg.networkId, request.nodeId, daemonId);
      let lastErrorKind = 'unconfirmed';
      let putDispatchedUncertain = false;

      for (const scope of scopes) {
        const listed = await scopedSecrets(cfg, scope, ctrl.signal);
        if (isStale()) return;
        if (listed.kind !== 'ready') {
          lastErrorKind = listed.kind;
          if (listed.kind === 'forbidden') {
            // #6230 R1 DoD 1: 节点写拒绝立即清敏并在同域落入只读无权态（0 写按钮、0 显隐入口）。
            setNodeForbidden(true);
            setPhase('idle');
            setError(secretSaveErrorText('forbidden'));
            return;
          }
          if (listed.kind === 'invalid') break;
          continue;
        }
        const isCrossNameMapping = mode.kind === 'vault' && mode.vaultKey !== request.key;
        const put = await scopedSecrets(
          cfg,
          scope,
          ctrl.signal,
          mode.kind === 'vault'
            ? {
                action: 'put',
                key: request.key,
                fromVault: true,
                ...(isCrossNameMapping ? { vaultKey: mode.vaultKey } : {}),
                revision: listed.snapshot.revision,
              }
            : { action: 'put', key: request.key, value: mode.value, revision: listed.snapshot.revision },
        );
        if (isStale()) return;
        if (put.kind === 'ready') {
          // 可选入库仅在手填且勾选时执行；失败绝不回滚节点成功。
          if (mode.kind === 'manual' && saveToVault) {
            const savedNames = await saveHubToken(cfg, request.key, mode.value, ctrl.signal).catch(() => null);
            if (!isStale()) {
              setVaultNote(savedNames ? '已同时存入 Hub 保险库。' : '已保存到节点，未存入保险库。');
            }
          }
          let activation: SecretActivation = put.snapshot.activation;
          // Daemon 托管子节点：若在线且支持热生效/节点密钥，补发只带 key 名的 reload 拿权威 activation（严格按 node_id 匹配）。
          if (scope.daemonId !== null) {
            try {
              const { sessions } = await fetchNodeStatus(cfg, resolvedNodeAlias || undefined);
              if (isStale()) return;
              const hit = (sessions ?? []).find(s => s.node_id === request.nodeId);
              if (hit && hit.status !== 'offline' && (hit.secrets_hot_capable === true || hit.node_secrets_capable === true)) {
                const reloaded = await scopedSecrets(
                  cfg,
                  { networkId: cfg.networkId, daemonId: null, nodeId: request.nodeId },
                  ctrl.signal,
                  { action: 'reload', key: request.key },
                  { timeoutMs: 5000 },
                ).catch(() => null);
                if (!isStale() && reloaded && reloaded.kind === 'ready') {
                  activation = reloaded.snapshot.activation;
                }
              }
            } catch { /* keep put.snapshot.activation fallback */ }
            if (isStale()) return;
          }
          if (activation !== 'shadowed') {
            markChatSecretSavedLocally(scopeKey, request.nodeId, request.key, cardId);
          }
          setPhase('saved');
          startAutoApply(daemonId, activation, resolvedNodeAlias);
          return;
        }

        if (put.kind === 'forbidden') {
          // #6230 R1 DoD 1: 节点 put 明确拒绝，立即在同域转为只读无权态，绝不保留实色保存/显隐/授权入口。
          setNodeForbidden(true);
          setPhase('idle');
          setError(secretSaveErrorText('forbidden'));
          return;
        }

        lastErrorKind = isCrossNameMapping && put.kind === 'unsupported'
          ? 'vault_mapping_unsupported'
          : put.kind;

        // 写出后未确认（如网络超时/回执错号）：绝不跨作用域补写第二次 put！
        if (put.kind === 'unconfirmed') {
          putDispatchedUncertain = true;
          break;
        }
        if (
          put.kind === 'invalid'
          || put.kind === 'vault_key_missing'
          || put.kind === 'vault_unavailable'
          || lastErrorKind === 'vault_mapping_unsupported'
        ) {
          if (put.kind === 'vault_key_missing' && mode.kind === 'vault') {
            setInvalidatedVaultKey(mode.vaultKey);
            retryVaultCatalog();
          }
          break;
        }
      }

      if (isStale()) return;
      if (putDispatchedUncertain || lastErrorKind === 'unconfirmed') {
        setPhase('unconfirmed');
        setError(secretSaveErrorText('unconfirmed'));
      } else {
        setPhase('error');
        setError(secretSaveErrorText(lastErrorKind));
      }
    } finally {
      if (commitGenRef.current === gen) {
        submittingRef.current = false;
      }
    }
  };

  const savedStatusText = useMemo(() => {
    if (phase !== 'saved') return undefined;
    if (applyState === 'idle') return `${request.key} 已保存。`;
    return chatSecretCardStatusText(applyState, appliedActivation, trustedAlias);
  }, [phase, applyState, appliedActivation, trustedAlias, request.key]);

  const savedStatusTone: 'success' | 'warning' | 'neutral' =
    applyState === 'shadowed' || applyState === 'waiting_idle' || applyState === 'unconfirmed'
      ? 'warning'
      : applyState === 'manual' || applyState === 'applying' || applyState === 'restarting'
        ? 'neutral'
        : 'success';

  return (
    <SecretRequestCard
      testID={`chat-secret-${request.key}`}
      scopeKey={fullCardScopeKey}
      bare
      nodeAlias={trustedAlias}
      desktop={desktop}
      availableWidth={availableWidth}
      readOnly={readOnly}
      readOnlyReason={readOnlyReason}
      request={{
        key: request.key,
        ...(request.label ? { label: request.label } : {}),
        ...(request.hint ? { hint: request.hint } : {}),
      }}
      phase={phase}
      savingAction={savingAction}
      error={error}
      savedStatusText={savedStatusText}
      savedStatusTone={savedStatusTone}
      savedNoteText={vaultNote}
      vaultOptions={cfg.networkId ? {
        catalogStatus: vaultCatalogStatus,
        allEntries: allVaultEntries,
        exactKey: exactVaultKey,
        catalogScopeKey,
        invalidatedVaultKey,
        onRetryCatalog: retryVaultCatalog,
        onAuthorizeFromVault: vk => { void commitSecret({ kind: 'vault', vaultKey: vk }); },
        canSaveToVault: vaultCatalogStatus === 'ready' && !exactVaultKey,
        saveToVaultChecked: saveToVault,
        onToggleSaveToVault: () => setSaveToVault(v => !v),
        onResetSaveToVault: () => setSaveToVault(false),
      } : undefined}
      onSave={v => { void commitSecret({ kind: 'manual', value: v }); }}
    />
  );
}
