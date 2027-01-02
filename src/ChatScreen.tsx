import { useChatTheme, chatStyles } from './chat-theme';
import { createElement, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';
import { currentLanguage, t } from './i18n';
import { useTranslation } from './i18n-react';
import { IncomingShareBar } from './IncomingShare';
import './i18n-chat';
import './i18n-tasks';
import TaskExecutionNotice from './TaskExecutionNotice';
import TaskQueueNotice from './TaskQueueNotice';
import RuntimeLogo from './RuntimeLogo';
import { resolveRuntimeBrand, runtimeBrandMeta } from './runtime-brand';
import { readQueueReceipt } from './task-queue-receipt';
import {
  applyTaskFrontToMessages,
  clearTaskBumpableInMessages,
  queueFrontFeedbackKey,
  readTaskQueueFront,
  stableFrontClientRequestId,
} from './task-queue-front';
import ChatReceiptCheck from './ChatReceiptCheck';
import { taskExecutionState } from './task-execution';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';
import { PanResponder, ActivityIndicator, Alert, AppState, BackHandler, FlatList, Image, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { WEB_DEFAULT_CURSOR_STYLE, WEB_NON_INTERACTIVE_PRESSABLE_PROPS } from './web-cursor';
import { isHarmonyShell, registerHarmonyBackHandler } from './harmony-bridge';
import {
  activateLocalNodesScope,
  canUseLocalDirectRead,
  findLocalNodeIdForScope,
  getLocalNodesSnapshot,
  isLocalNodeForScope,
  subscribeLocalNodes,
} from './local-node-direct';
import {
  activateLocalIpcReplyAttachmentsScope,
  appendLocalRelPathHint,
  buildLocalCompatRetryPayload,
  canUseLocalAttachmentForNode,
  extractLocalIpcTaskCompletedAttachments,
  getLocalIpcReplyAttachments,
  isLocalAttachmentCompatError,
  isSyntheticLocalFileId,
  localAttachmentTextHint,
  MAX_LOCAL_STAGE_BYTES,
  openLocalNodeFile,
  planLocalAttachmentSend,
  readLocalNodeReplyAttachments,
  recordLocalIpcReplyAttachments,
  resolveLocalOnlyImageOpenAction,
  stageLocalNodeAttachment,
  supportsLocalAttachments,
  type LocalNodeFileRef,
} from './local-node-attachments';
import { ensureLocalNodesForScope, localNodeLogsScope, peekNodeIdForAlias } from './local-node-logs';
import ChatProcessPanel from './ChatProcessPanel';
import PeerTaskActivity, { PeerExchangeToggle } from './PeerTaskActivity';
import { canFoldPeerExchange, isPeerDispatch } from './peer-task-activity';
import {
  activateChatProcessScope,
  buildRemoteProcessTurn,
  clearRemoteTaskStageSteps,
  createEmptyProcessTurn,
  createProcessEventBatcher,
  describeProcessControlDegrade,
  finalizeProcessTurn,
  getProcessTurnHistory,
  getRemoteTaskStageSteps,
  recordRemoteTaskStageStep,
  reduceLocalIpcEvent,
  resolveProcessStopRoute,
  resolveRowProcessTurn,
  saveProcessTurnHistory,
  shouldShowProcessInlineStop,
  formatProcessSubtitle,
  type ChatProcessTurn,
} from './chat-process';
import {
  activateLocalIpcScope,
  canUseLocalIpc,
  connectLocalIpc,
  disconnectLocalIpc,
  interruptLocalIpc,
  stopLocalIpc,
  subscribeLocalIpcEvents,
  type LocalIpcCapabilities,
} from './local-ipc';
import { useEdgeSwipeBackBlock } from './edge-swipe-back-store';
import { Text, TextInput } from './ui-text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { layoutOs, useModalSafePadding } from './safe-area-runtime';
import { withBasePadding } from './modal-safe-area';
import { Ionicons } from './icons';
import ChatSecretCard from './ChatSecretCard';
import ChatWaitNotice from './ChatWaitNotice';
import { codexWaitNotice } from './chat-codex-timeout';
import { openCodeWaitNotice } from './chat-opencode-timeout';
import { chatSecretRequestFromMeta, secretSavedAfter } from './chat-secret-request';
import {
  canManageFederation,
  displayFederatedText,
  federatedOriginFromMeta,
  federationDirectoryScopeKey,
  fetchFederationPeers,
  isFederatedAlias,
  resolveFederatedChatPolicy,
  resolveFederatedDisplayOrigin,
  summarizeNodeFederation,
  unwrapExternalFederatedText,
  type FederationPeer,
} from './hub-federation';
import { FederatedOriginBadge } from './FederatedOriginBadge';
import PromptPendingCard from './PromptPendingCard';
import { nextPromptPendingOnPoll, type ParsedPromptPending } from './prompt-pending';
import * as Clipboard from 'expo-clipboard';
import AliasAvatar from './AliasAvatar';
import AgentCall, { CallOutcome } from './AgentCall';
import { useGlobalCall } from './GlobalCallHost';
import { callDelivery, callEntryLayout, type CallExit } from './agent-call';
import { ownTask } from './call-tasks';
import { canResumeCall, releaseUnclaimedCall } from './useAgentCall';
import AttachmentFileDesktop from './AttachmentFileDesktop';
import AttachmentAudioDesktop from './AttachmentAudioDesktop';
import AttachmentFileCard from './AttachmentFileCard';
import AuthedAudio from './AuthedAudio';
import { isPlayableAudio } from './attachment-audio-model';
import { localFileStatus } from './attachment-file-model';
import AuthedThumb, { AttachmentFile, AuthedVideo, mimeFromName } from './AuthedThumb';
import AuthedWebThumb from './AuthedWebThumb';
import { isDefiniteSendRejection, isRetryableSendFailure, sendFailureReason, type SendFailureReason } from './send-failure-reason';
import { runWithSendAutoRetry } from './send-auto-retry';
import { ackAgentMessages, ackUserMessages, bumpTaskToFront, createDashboardRequestId, dashboardRequestIdForLocalId, fetchHubHealthCapabilities, fetchHubNode, fetchNodeConfig, fetchNodeStatus, friendlyNetworkErrorText, peekCachedHubNode, pollOpenCodeCatalog, queueOpenCodeCatalog, updateNodeConfig, waitForRulesFileResult, listNodeSkills, fetchHubNodes, fetchStatus, fetchScopedStatus, fetchChatUserMessages, fetchTasks, sendTask, interruptTurn, recallTask, steerInFlight, HubConfig, HubTask, Session, TaskAttachment, TaskPriority, type HostSupervisorDaemon, type NodeConfigRead } from './api';
import { applyLocalRecalledOverlay, canReeditMessage, executeRecallWithPriority, isRecalledTask, isTerminalTaskForRecall, localRecallScopeKey, markTaskRecalled, readLocalRecalledTasksSync, recallEligibility, reeditContentOf, shouldInterruptTaskOnRecall } from './message-recall';
import { proactiveItemsForAgent } from './proactive-messages';
import { replyQuoteFor } from './reply-quote';
import { FOCUS_MAX_LIMIT, nextFocusStep } from './message-focus';
import { bubbleLayout, desktopBubbleCap, replyOuterWidth } from './bubble-layout';
import { notifyOutboxListeners, outboxAdd, outboxEntry, outboxForAlias, outboxLiveImages, outboxMarkFailed, outboxMarkPending, outboxRemove, outboxRemoveAttachment, outboxSetFailReason, subscribeOutbox } from './outbox';
import { imagesForResend, planResend, uploadForSend, type ResendImage } from './resend-plan';
import { beginSend, endSend, orphanedPendingIds, settleEchoes } from './send-lifecycle';
import { recordSendBubble } from './send-timing';
import { mayApplySendResult, reconcileOutboxForSend, shouldExposeSendFailure } from './send-reconciliation';
import { conversationKey, conversationScope, createConversationRequestGate, createConversationStore } from './conversation-store';
import { IDENTITY_PENDING_LABEL, resolveSender } from './chat-sender';
import { keyboardAvoidEnabled, useKeyboardVisible } from './keyboard-visibility';
import { useScreenKeyboardInset } from './screen-keyboard-inset';
import { nextIdentityRetryDelay } from './identity-retry';
import { COMPOSER_CARD_INSET, COMPOSER_HEIGHT_DEFAULT, composerCardHeight, composerDragHandlers, inputMaxHeight, loadComposerHeight, lockDocumentSelection, saveComposerHeight } from './composer-resize';
import {
  ATTACH_ENABLED,
  attachmentLabel,
  attachmentTextHint,
  pickCameraPhoto,
  pickDocument,
  pickFiles,
  pickGalleryMedia,
  pickerErrorMessage,
  prepareForUpload,
  uploadImage,
  toTaskAttachment,
  PickedImage,
} from './attach';
import DraftVideoTile from './DraftVideoTile';
import { useAlbumPreview } from './use-album-preview';
import { releasePhotoAttachment, usePhotoPresend } from './use-photo-presend';
import ImageAnnotatorModal from './ImageAnnotatorModal';
import { canAnnotateDraftItem, replaceDraftAttachment } from './image-annotator-ui-model';
import { getHubStorageSnapshot } from './hub-storage';
import { checkPickedOversize, effectiveHubUploadMaxBytes, VIDEO_EXT_RE } from './media-picker-model';
import { attachmentsFromClipboard, isTauriDesktop } from './clipboard-attachment';
import { composerDrafts, conversationDraftKey, draftTextFor, stashDraftAttachments, takeDraftAttachments, useComposerDraft } from './composer-drafts';
import { pointerUi } from './pointer-ui';
import { attachmentsFromFiles, filesFromTransfer, plusPressAction, transferHasFiles } from './desktop-file-intake';
import { addToDraft, draftCountLabel, draftImageCount, isDraftImage, isDraftVideo, MAX_DRAFT_IMAGES, MAX_UPLOAD_BYTES, oversizeMessage, remainingImageSlots, removeFromDraft, sendBlocker, willCompressBeforeUpload } from './image-draft';
import { createUploadMemo, removeAttachmentAt, UPLOAD_CONCURRENCY, withUploadState, type UploadState } from './upload-queue';
import type { UploadedFile } from './attach';
import { colors as appColors, mixHex, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { bubbleInk, MineBubble } from './bubble-ink';
import { popoutHeaderCenterBalanceRight, popoutHeaderCentersIdentity, popoutHeaderChrome, type PopoutChrome } from './window-shell';
import ChatForkPalette from './ChatForkPalette';
import { sessionControlTarget } from './node-session-control';
import {
  PHONE_HEADER_GAP,
  PHONE_HEADER_IDENTITY_GAP,
  PHONE_HEADER_MIN_HEIGHT,
  PHONE_HEADER_PAD_X,
  PHONE_HEADER_SUBTITLE_LINE_HEIGHT,
  PHONE_HEADER_SUBTITLE_SIZE,
  PHONE_HEADER_TITLE_LINE_HEIGHT,
  PHONE_HEADER_TITLE_SIZE,
  PHONE_HEADER_TOUCH_MIN,
  phoneCallInsets,
  consumeContextCloseFocus,
  consumeInfoCloseFocus,
  createOverlayFocusHandoffState,
  flushPendingContextFocus,
  flushPendingInfoFocus,
  handoffInfoFocusToContext,
  recordContextOpenFocus,
  recordInfoOpenFocus,
  resolveChatHeaderLayout,
  splitHeaderStatus,
} from './chat-header-layout';
import { ds, uiScale } from './ui-scale';
import { shouldShowTimeHeader } from './time';
import { localizedChatHeader as formatChatHeader } from './i18n-chat-time';
import { canShowPermissionSection } from './node-permission-model';
import { descriptionForNode } from './node-description';
import AvatarStatusRing from './AvatarStatusRing';
import { useShowModelInfo } from './model-display-prefs';
import { chatInfoCaps, chatInfoGroups, chatInfoPresentation, formatCodexChatInfoDetail, formatGrokChatInfoDetail, hasAgyLoginCapability, isChatFindKey, normalizeAgyLoginState, resolveChatInfoStatusTone, shouldShowCodexChatBanner, shouldShowGrokChatBanner, type AgyLoginDisplayState, type ChatInfoCaps, type ChatInfoRow } from './chat-info-model';
import { friendlySharedRuntimeName } from './hub-skills';
import { activeComposerModelValue, composerModelShortLabel, composerVariantPillA11y, composerVariantPillHasChevron, composerVariantPillText, composerShowsVariantControl, reportedComposerModel, type ComposerModelSnapshot } from './composer-model-label';
import {
  activeAgentWriteState,
  activeScopedComposerConfig,
  activeModelWriteState,
  activeVariantWriteState,
  AGENT_CONFIRM_POLL_DELAYS_MS,
  applyScopedConfigFailure,
  applyScopedConfigReadback,
  createScopedConfigState,
  evaluateAgentWriteReadback,
  evaluateModelWriteReadback,
  evaluateVariantWriteReadback,
  isNodeConfigWriteBlocked,
  isUncertainNodeConfigWriteResult,
  MODEL_CONFIRM_HOT_POLL_DELAYS_MS,
  pickAccessibleAccent,
  readScopedComposerVariant,
  resolveComposerVariantPillState,
  resolveVariantInlineNotice,
  shouldRefreshComposerConfig,
  VARIANT_CONFIRM_RETRY_DELAYS_MS,
  type AgentWriteState,
  type ModelWriteState,
  type ScopedComposerConfigState,
  type VariantWriteState,
} from './composer-variant-state';
import { buildConfigPatch, variantAfterModelSwitch, variantValueError, variantWritable, type VariantChoices } from './node-variant-patch';
import {
  CATALOG_NODE_LOOKUP_TIMEOUT_MS,
  isOpenCodeV2Node,
  mergeReportedVariants,
  raceCatalogTimeout,
  reportedCatalogWithVariants,
} from './opencode-v2-model-list';
import { nodeProviderDaemon } from './node-provider-target';
import {
  clearScopedCatalogCache,
  composerModelSwitchUnsupported,
  getScopedCatalogCache,
  paletteVariantChoices,
  setScopedCatalogCache,
  type PaletteCatalogSnapshot,
} from './composer-model-palette';
import type { HubNode } from './api';
import ComposerModelPalette from './ComposerModelPalette';
import ComposerVariantPicker from './ComposerVariantPicker';
import ComposerEmojiPicker, { useComposerEmojiPicker } from './ComposerEmojiPicker';
import { insertEmojiAtSelection } from './composer-emoji-model';
import ComposerStopButton from './ComposerStopButton';
import ComposerInjectButton from './ComposerInjectButton';
import { idleInterrupt, interruptable, interruptAfterSend, replyProvesInterrupted, hasFreshInterruptReply, findFreshInterruptFailure, classifyInterruptFailure, statusFlipProvesInterrupted, ackProvesInterrupted, activeInterruptTaskId, taskSettledProvesInterrupted, hasActiveInboundTurn, isStopSuppressed, effectiveTurnStatus, composerTurnBarLayout, INTERRUPT_CONFIRM_MS, INTERRUPT_EXIT_GRACE_MS, INTERRUPT_STOP_TIMEOUT_MS, INTERRUPT_POLL_MS, INTERRUPT_CLEAR_MS, LATE_EVIDENCE_MS, POST_STOP_SUPPRESS_MS, type InterruptState, type StopSuppression } from './turn-interrupt';
import { interruptThenConfirm, shouldInterruptBeforeSend } from './turn-steer';
import { agentSentRow, firstPaintRows, isOutgoingRow, mergeConversationSides, outgoingReplyAuthor, cachedOutgoing, type OutgoingCache } from './chat-outgoing';
import { canSteer, steerThenConfirm, STEER_ACK_WINDOW_MS } from './steer-delivery';
import ChatToolRail, { useChatToolRail } from './ChatToolRail';
import { chatMoreInToolRail, chatToolRailReserve, composerShowsShortcutHint, dockedPanelWidth } from './chat-tool-rail-layout';
import { mobileGlowActive } from './glow-mode';
import { useGlassChrome } from './glass-chrome';
import ChatInfoPanel from './ChatInfoPanel';
import AgyLoginCard, { useAgyLoginDialog } from './AgyLoginCard';
import { agyAccountView } from './agy-account';
import { CodexLoginModal } from './CodexLoginCard';
import { extractCodexLoginProjection } from './codex-login-api';
import { useCodexQuotaLiveView } from './CodexQuotaCard';
import { extractCodexQuota, pickAccessibleColor } from './codex-quota-model';
import CodexComposerEffort from './CodexComposerEffort';
import { useCodexComposerChange } from './use-codex-composer-change';
import { isCodexModelPaletteRuntime, isCodexReasoningEffort, parseCodexModelEfforts, type CodexReasoningEffort } from './codex-reasoning-effort';
import CodexModelSourcePicker, {
  CodexQuotaFallbackBar,
  useCodexQuotaClock,
  useCodexSourceAuth,
  useCodexSourceSwitchState,
} from './CodexModelSourcePicker';
import {
  cacheOfficialCodexModels,
  codexModelSourceScopeKey,
  codexSourceSummary,
  evaluateCodexQuotaFallback,
  executeCodexModelSourceSwitch,
  extractCodexModelSourceProjection,
  formatCodexComposerSummary,
  getCachedOfficialCodexModels,
  isCodexSourceWriteLocked,
  isOfficialCodexQuotaExhausted,
  reconcileCodexSourceSnapshot,
  resolveConfirmedCodexDisplay,
  sanitizeCodexModelSource,
} from './codex-model-source';
import { GrokLoginModal } from './GrokLoginCard';
import { extractGrokLoginProjection } from './grok-login-api';
import { useGrokQuotaLiveView } from './GrokQuotaCard';
import { extractGrokQuota } from './grok-quota-model';
import {
  clearGrokPendingWriteGuarded,
  evaluateGrokConfigReadback,
  grokConfigScopeKey,
  resolveGrokPrimaryButtonColors,
  setGrokPendingWriteGuarded,
  type GrokPendingConfigWrite,
} from './grok-model-palette';
import { AgyQuotaBadge } from './AgyQuotaCard';
import { chatUsageQuota } from './chat-context-popover-model';
import ChatContextPopover, { ChatContextRingButton, type PopoverAnchorRect } from './ChatContextPopover';
import { SessionTokenUsageStrip, TurnTokenUsageChip } from './TurnTokenUsageBar';
import {
  fetchSessionTurnTokenUsage,
  fetchTaskTurnTokenUsage,
  isTurnUsageUnsupported,
  peekSessionTurnTokenUsage,
  peekTaskTurnTokenUsage,
  schedulePostFirstPaint,
  repliedUsageIds,
  type SessionTurnTokenUsage,
  type TaskTurnTokenUsage,
} from './turn-token-usage';
import { useTokenUsageIndex } from './token-usage-store';
import { extractOpencodeUsage, resolveSessionTokenUsage, type OpencodeUsageSnapshot } from './token-usage-model';
import { extractAgyQuota, pickFresherAgyQuota, type AgyQuotaSnapshot } from './agy-quota-model';
import MessageSenderInfo from './MessageSenderInfo';
import { messageAvatarAuthor } from './message-avatar-target';
import { extractAnchorRect, type ProfileCardAnchorRect } from './profile-card-bus';
import NodeDepartmentPicker from './NodeDepartmentPicker';
import NodeOwnerPickerModal from './NodeOwnerPickerModal';
import NodeFederationModal from './NodeFederationModal';
import { fetchHumans } from './human-dm-api';
import type { Human } from './human-dm';
import { canAssignNodeOwner, resolveCurrentOwnerDisplay, supportsNodeOwnerAssign } from './node-owner-model';
import {
  canEditDepartments,
  departmentDisplayLabel,
  departmentReadonlyReasonKey,
  nodeDepartmentsVersion,
  subscribeNodeDepartments,
  type OrgLike,
} from './node-department-edit';
import { fetchOrg } from './org-api';
import { useDesktopWindowPin } from './DesktopWindowPin';
import { nodeInfoSectionKey, requestNodeSection } from './node-section-request';
import { turnCapabilities } from './turn-capabilities';
import { chatComposerKind, isHostSupervisorAlias, nodeRolesVersion, subscribeNodeRoles } from './daemon-node';
import DaemonManagementScreen from './DaemonManagementScreen';
import ListPaneToggleButton from './ListPaneToggleButton';
import { echoSupersededByFetched } from './chat-echo';
import { DecisionAction, useDecisionPlugin } from './DecisionEntries';
import { messageMenuGroups, selectionBarActions, type MessageMenuKey } from './message-menu-model';
import {
  collectSelectedMessages,
  deleteSelectedMessageParts,
  initialSelectionKey,
  selectionKey,
  shouldExitSelectionOnEscape,
  toggleSelectionKey,
  type MessageSelectionPart,
} from './chat-multiselect';
import { agentStatusLabel, buildQuote, compactQuoteText, confirmedOutboxIds, copyTextOf, copiedToastVisible, COPIED_TOAST_MS, createLatestScrollScheduler, parseQuoted, quoteLabel, type LatestScrollScheduler, type QuoteRef, mergeMessagesNewestFirst, msgKey, removeMessage, shouldCountIncomingUnread, shouldShowJumpPill, nextUnread, jumpPillLabel, canSend, shouldSendOnEnter, composerShortcutHint } from './chat-actions';
import { isMacKeyboard, sendKeyPref, shortcutBindings, shortcutCaptureActive, subscribeShortcuts } from './shortcuts-store';
import { comboChips, comboFromEvent, shortcutForCombo } from './shortcuts-model';
import { KBD_IDLE, kbdVoiceBlur, kbdVoiceKeyDown, kbdVoiceKeyUp, kbdVoiceSync, type KbdVoiceMode, type KbdVoiceState, type KbdVoiceStep } from './voice-shortcut-model';
import type { GestureResponderEvent, NativeSyntheticEvent, NativeScrollEvent } from 'react-native';
import { usePoll } from './usePoll';
import { chatForeground, useChatForeground } from './chat-foreground';
import { createChatRounds } from './chat-poll-round';
import { withHardDeadline } from './hard-deadline';
import { createChatLoadDiag } from './chat-load-diag';
import { onConversationReply, onConversationTaskStage } from './reply-wake';
import {
  applyStageOverlaysToMessages,
  applyTaskStageToMessages,
  friendlyChatRuntimeName,
  hasEarlierActiveTaskInMessages,
  isTerminalTaskStatus,
  nextSlowHintDelayMs,
  parseHubTimestampMs,
  recordStageOverlay,
  resolveChatWaitingState,
  selectActiveExecutingMessage,
  type TaskStagePatch,
} from './chat-waiting-stage';
import { fetchAuthMe } from './user-admin-api';
import { myNetworkRole, pickDefaultNetworkId, showsCanMessage } from './user-admin';
import { recallConversation, rememberConversation } from './swr-cache';
import { chatSearchState, isHighlighted, isStaleSearch, matchCountLabel, searchItems, shouldLoadOlderForSearch, stepHit, type SearchHit } from './chat-search';
import { extractChatSearchIndex, type ChatSearchSourceMessage, type ChatSearchTab } from './chat-search-media';
import ChatSearchPanel from './ChatSearchPanel';
import { useExecutionCounts } from './use-execution-counts';
import { NodeExecutionCount } from './NodeExecutionCount';
import { ChatMyTasks } from './ChatMyTasks';
import { myTasks } from './chat-my-tasks';
import { chatWork } from './chat-work';
import { ChatParallelSessions } from './ChatParallelSessions';
import { ParallelSettingsEntry } from './ParallelSessions';
import { parallelAttachmentChoice, chatCapacity, parallelMessage, parallelTarget, primaryBody, queuedPrimaryRoute, sessionSlots } from './parallel-sessions';
import { ChatQueueReturn } from './ChatQueueReturn';
import { idleNode, returnPage, type IdleNode, type ReturnPage } from './idle-queue-return';
import { ChatOnlyMeEmptyState, ChatOnlyMeToggle } from './ChatOnlyMeControl';
import { ChatLiveStreamToggle } from './ChatLiveStreamToggle';
import {
  mirrorAliasForTarget, readLiveStreamPref, writeLiveStreamPref,
  subscribeLiveStreamPref, parseMirrorOutput, mirrorToProcessTurn, mergeLiveTurnPreservingThinking, type ParsedMirrorStream,
} from './live-stream-mode';
import { ChatStarterEmptyState } from './ChatStarterEmptyState';
import { isValidFirstReplyMessage, shouldShowFirstChatStarter, starterActions, starterTaskForLanguage, type StarterAccess } from './first-chat-starter';
import { detectClientOs, hasPendingFirstReply, markFirstMessageSent, recordFirstReplyReceived } from './onboarding-funnel';
import { filterOnlyMeMessages, onlyMeAccountScope, readOnlyMeSync } from './chat-only-me-filter';
import { loadChatLocalRecalled, loadChatOnlyMe, removeChatLocalRecalled, saveChatLocalRecalled, saveChatOnlyMe } from './storage';
import './i18n-chat-only-me';
import { retryUnreadPersistFromPoll } from './conversation-unread-persist';
import { conversationOpened } from './conversation-flags';
import { canReadOnInteraction, CHAT_LATEST_OFFSET } from './chat-read';
import { dispatchUnread, getUnreadSnapshot, hubHasAgentUnread, markAgentRepliesSeen, markAgentServerUnreadCleared, recordChatLatestActivity, unackedIdsForAgent } from './unread-store';
import { latestChatMessage } from './agent-row-model';
import { ackAgentUnread } from './agent-ack';
import MarkdownMessage from './MarkdownMessage';
import { CHAT_LIST_PERF, sameChatMessages } from './markdown-message-fold';
import { ChatMetaLine, ChatTimePill } from './ChatTimeText';
import MessageSelectOverlay, { type MessageSelectTarget } from './MessageSelectOverlay';
import { copyValueFor, type SelectionPayload, type SelectMenuKey } from './message-select-model';
import ImageViewer from './ImageViewer';
import { openGallery, viewerImageFor, type ViewerImage, type ViewerState } from './image-viewer-model';
import { conversationGallery, imagePreviewSurface, imageWindowPayload } from './image-window-model';
import { closeImageWindowFor, openImageWindow } from './image-window';
import { selectedTextWithin } from './message-plain-text';
import { cleanAttachmentDebugText, hideGridImageLines, parseAttachmentRefs, parseMetaAttachmentRefs, parseMetaReplyAttachmentRefs, stripAttachmentPlaceholder, stripRenderedAttachmentBoilerplate } from './attachment-display';
import {
  applyAttachmentMetadata,
  attachmentMetadataScope,
  getAttachmentMetadataVersion,
  needsAttachmentMetadata,
  prefetchAttachmentMetadata,
  subscribeAttachmentMetadata,
} from './attachment-metadata';
import { appFetch } from './app-fetch';
import { attachmentCacheScope } from './attach-download';
import { fullTextTitleRef } from './full-text-title';
import ActualRecipientNotice from './ActualRecipientNotice';
import { sendConfirmationFromResponse, sendNoticeFor, type SendConfirmation } from './actual-recipient';
import { beginForward, confirmForward, markForwardAmbiguous, mayProjectForward, resetForwardWithoutResend } from './forward-controller';
import { parseBtwFirstToken } from './btw-command';
import { slashCandidates, slashGroupLabel, slashMenuOpen, moveSlashIndex } from './slash-menu';
import { mentionCandidates, mentionMenuOpen, mergeMentionAgents, type MentionAgent } from './mention-menu';
import { ComposerSuggest } from './ComposerSuggest';
import { parseSkillsPayload, skillsTarget, type SkillSummary } from './node-skills';
import { isTerminal, nextPollDelayMs, requestIdToFollow, resultProblem } from './node-rules';
import { SHOW_BOLT_ENTRY, SHOW_BTW_ENTRY, SHOW_CHAT_TOOL_RAIL, showHeaderCallEntry } from './chat-entry-flags';
import { layoutGeneration, releaseOnUnmount, takeHandoff } from './layout-handoff';
import SideThreadDrawer, { type SideThreadLaunch } from './SideThreadDrawer';
import { sideThreadScopeForMessage } from './side-thread-model';
import { nextPlusPanel, plusPanelHeight, plusPanelItems, plusPanelLayout, type PlusItemKey, type PlusPanelEvent } from './composer-plus-panel';
import { useVoiceInput } from './useVoiceInput';
import { afterRecognized, showVoiceDraftCard, toggleComposerInputMode, type ComposerInputMode, type ComposerModeTransition } from './voice-input-model';
import { SpeechPlayback } from './SpeechPlayback';
import { ComposerModeToggle, VOICE_DRAFT_CARD_BLOCK_MAX, VoiceDraftCard, VoiceHoldBar, VoiceHoldOverlay, VoiceRecordingOverlay, VoiceSettingsPrompt } from './VoiceInputUI';
import { DesktopMicButton, DesktopVoiceBar } from './DesktopVoiceBar';
import { DESKTOP_CLICK_EVENT, desktopVoiceNotice, micClickAction, showVoiceBar, voiceSurface } from './desktop-voice-bar-model';
import { holdOverlayApplies, holdOverlayLayout, zoneAt as holdZoneAt, type HoldOverlayLayout } from './voice-hold-overlay-model';
import { TOO_SHORT_NOTICE } from './voice-input-model';
import { beginVoicePress, createSelectionCapture, hostSelection, insertAtSelection, previewAtSelection, refocusAfterInsert, selectionAcrossModeSwitch, voiceInsertTarget, withPressStart, type TextSelection, type VoiceSource } from './voice-insert-model';
import { webComposerInputHeight } from './composer-input-height';
import { COMPOSER_INPUT_BORDER, COMPOSER_LINE_HEIGHT, composerControlSize, composerInputPadY, composerLineCount, composerRightSlot, composerRowAlign, nextFullEditor, shouldShowExpand, type FullEditorEvent } from './composer-row-layout';
import { ComposerExpandButton, ComposerFullscreenEditor, ComposerRightSlot } from './ComposerRowParts';
import { loadComposerInputMode, saveComposerInputMode } from './voice-prefs';
import { elevated, shadowOnly } from './elevation';
import { CHAT_PAGE, mergeNewestPage, mergeOlderPage, newestPageParams, olderPageHasMore, olderPageParams } from './chat-history-pages';
import { cfgForAgent } from './agent-network';
import { loadChatSources, mergeChatSource, type ChatSource } from './chat-source-load';
import ChatProviderNotice from './ChatProviderNotice';
import {
  providerFailureParts,
  classifyChatProviderError,
  detectChatItemProviderError,
  type ChatProviderErrorDiagnosis,
} from './chat-provider-error';

// Chat with one agent. Open with the newest PAGE messages; scrolling toward
// older history fetches the next older PAGE by cursor (chat-history-pages.ts, #745).
// The FlatList is `inverted`, so index 0 renders at the BOTTOM (newest) —
// the native chat pattern; onEndReached then fires at the visual TOP,
// which is exactly the load-older trigger.

const PAGE = CHAT_PAGE;
/** 定位滚动大约多久停下(动画 + 未量到布局时的补滚):高亮从这时起计时。 */
const LOCATE_SETTLE_MS = 600;
/** 「回到最新」胶囊到输入区顶部的间隙:胶囊自身高度(约 34)+ 一点呼吸空间。 */
const JUMP_PILL_CLEARANCE = 48;

// Local echo: sent messages appear instantly with a pending mark and
// either get replaced by the server copy on the next reload (delivered)
// or flip to a tappable "未送达 · 点击重试" state (#220 roadmap ②).
type ChatItem = HubTask & {
  _localId?: string;
  _pending?: boolean;
  _failed?: boolean;
  _hideSent?: boolean;
  /** #552:Hub 回了明确错误码时的原因(i18n key 后缀,chat.failReason.<key>);超时 / 断网没有。 */
  _failReason?: SendFailureReason;
  /** 超时后正在后台自动重发：气泡写「网络慢，正在重试…」而不是干等的「发送中…」。 */
  _retrying?: boolean;
  _img?: PickedImage;
  /** 回显里的图。从 outbox 重建时可能只剩 hub 上那份(hubFileId,预览带令牌读)——#527。 */
  _imgs?: (PickedImage & { hubFileId?: string })[];
  /** 多图发送:与 _imgs 同序的逐张上传状态(queued/uploading/done/failed)。 */
  _uploads?: UploadState[];
  /** 有附件没传上时的汇总;此时整条不发,等用户重试或移除失败的那几张。 */
  _uploadError?: string;
  /** 发送时的「原图」开关;重试沿用它。 */
  _original?: boolean;
  /** #527:从 outbox 重建时有图拿不回来(旧版本落的盘 / web 重开后既没传上也没有可读的本地 uri)。
   *  此时重试拒发——绝不发出只剩文字的半条。
   *  PR3 review①:说明文案走这个标志单独渲染,
   *  🔴 绝不拼进 content:content 是「要发出去的字」,注解是「给用户看的字」,
   *  共用一个字段迟早串(重试会把注解原样发给对方 agent)。 */
  _restoredNoImage?: boolean;
  _priority?: 'high' | 'normal';
  /** app#160:Agent 主动发给用户的消息(user_inbox),只有回复气泡、没有发送气泡。 */
  _proactive?: boolean;
  _severity?: string;
  /** #499 到期提醒指向的任务(proactive-messages.dueReminderTaskRef)。 */
  _taskNotice?: { requirementId: string; seq: number | null; networkId: string | null };
  /** 2026-09-16:发送成功后本地回显不再立刻撤掉(慢链路上会「吞」几秒),而是记下 hub 返回的
   *  task_id,等轮询把同 id 的服务器行拉回来再让位;没拿到 id 时按内容+时间对账(confirmedOutboxIds)。 */
  _confirmedTaskId?: string;
};

// selectedText:桌面端右键时气泡里已有的鼠标选区(只在这个气泡内才算),菜单据此给「复制选中内容」。
type MessageSelection = { item: ChatItem; text: string; author?: string; selectedText?: string;
  /** 这条内容来自「我自己发的」还是「agent 的回复」—— 转发策略不同（回复不能回灌同一会话）。 */
  kind?: 'sent' | 'reply';
  /** 多选精确气泡半边（用于区分他方请求行 `sent` 与 Agent 回复行 `reply`）。 */
  part?: MessageSelectionPart };

// Received tasks carry attachments inside meta_json (#221). Images get
// tappable thumbnails (Vincent tg 748), other files a 📎 line.
interface AttachmentView {
  key: string;
  name: string;
  isImage: boolean;
  isVideo: boolean;
  isAudio: boolean;
  /** local file uri for fresh echoes, authed API uri otherwise */
  uri?: string;
  /** authed API uris need RN Image headers — unavailable on web <img> */
  needsAuth?: boolean;
  mime?: string;
  size?: number;
  /** True when extracted from plain text / markdown rather than structured Hub `meta.attachments`. */
  fromText?: boolean;
  /** True when parsed from a bare `/api/files/<id>` reference without a user-supplied filename. */
  bareRef?: boolean;
  /** Local echo only: index into the item's _imgs (upload state lookup). */
  localIndex?: number;
  /** #6012 — 本机节点项目内受控相对路径（仅同机桌面端直读/直开）。 */
  localRelPath?: string;
  /** #6012 — true 表示仅存于节点本机、未上传 Hub。 */
  localOnly?: boolean;
  /** #6012 — 归属本机节点 ID。 */
  localNodeId?: string;
}

// 重试不重传:已传上去的那几张按 (hub, uri, 原图档) 记住。
const uploadMemo = createUploadMemo<{ img: PickedImage; up: UploadedFile }>();

const isImageLike = (name?: string, mime?: string) =>
  (mime ?? '').startsWith('image/') || /\.(png|jpe?g|gif|webp|heic)$/i.test(name ?? '');

const isVideoLike = (name?: string, mime?: string) =>
  (mime ?? '').toLowerCase().startsWith('video/') || VIDEO_EXT_RE.test(name ?? '');

const makePusher = (serverUrl: string, out: AttachmentView[]) => {
  const seen = new Map<string, number>();
  return (
    fileId: string,
    name: string,
    mime?: string,
    size?: number,
    fromText?: boolean,
    bareRef?: boolean,
    localMeta?: { localRelPath?: string; localOnly?: boolean; localNodeId?: string },
  ) => {
    const existingIdx = seen.get(fileId);
    if (existingIdx !== undefined) {
      const existing = out[existingIdx]!;
      if (localMeta?.localRelPath && !existing.localRelPath) {
        out[existingIdx] = {
          ...existing,
          localRelPath: localMeta.localRelPath,
          ...(localMeta.localOnly ? { localOnly: true } : {}),
          ...(localMeta.localNodeId ? { localNodeId: localMeta.localNodeId } : {}),
        };
      }
      return;
    }
    const syntheticLocal = isSyntheticLocalFileId(fileId);
    seen.set(fileId, out.length);
    // text refs carry no mime — derive it from the extension so the
    // share sheet can pick a player (Vincent tg 791)
    const resolved = mime ?? mimeFromName(name);
    out.push({
      key: fileId,
      name,
      isImage: isImageLike(name, resolved),
      isVideo: isVideoLike(name, resolved),
      isAudio: isPlayableAudio(name, resolved),
      uri: syntheticLocal ? undefined : `${serverUrl}/api/files/${fileId}`,
      needsAuth: true,
      mime: resolved,
      size,
      fromText,
      bareRef,
      ...(localMeta?.localRelPath ? { localRelPath: localMeta.localRelPath } : {}),
      ...(localMeta?.localOnly ? { localOnly: true } : {}),
      ...(localMeta?.localNodeId ? { localNodeId: localMeta.localNodeId } : {}),
    });
  };
};

// Agents reference uploads in plain text, not meta (Vincent tg 765):
// render any same-origin /api/files/<id> mention as an openable attachment —
// markdown [name](…/api/files/id) keeps its name, bare refs get enriched via Hub metadata (#5916).
const pushTextRefs = (
  text: string,
  serverUrl: string,
  push: (
    id: string,
    name: string,
    mime?: string,
    size?: number,
    fromText?: boolean,
    bareRef?: boolean,
    localMeta?: { localRelPath?: string; localOnly?: boolean; localNodeId?: string },
  ) => void,
) => {
  for (const ref of parseAttachmentRefs(text, serverUrl)) {
    push(ref.fileId, ref.name, ref.mime, ref.size, ref.fromText ?? true, ref.bareRef);
  }
};

/** Attachments belonging to the SENT bubble: local echo, meta, content refs. */
const sentAttachmentViews = (item: ChatItem, serverUrl: string): AttachmentView[] => {
  const localAttachments = item._imgs ?? (item._img ? [item._img] : []);
  if (localAttachments.length) {
    return localAttachments.map((img, localIndex) => {
      // #527:重建的回显里本机已没有原件、只剩 hub 那份 —— 预览照常画(走带令牌的 /api/files)。
      const hubFileId = (img as ResendImage).hubFileId;
      return {
        localIndex,
        key: hubFileId ?? img.uri,
        name: img.fileName,
        isImage: isImageLike(img.fileName, img.mimeType),
        isVideo: isVideoLike(img.fileName, img.mimeType),
        isAudio: isPlayableAudio(img.fileName, img.mimeType),
        uri: hubFileId ? `${serverUrl}/api/files/${hubFileId}` : img.uri,
        needsAuth: hubFileId ? true : undefined,
        mime: img.mimeType,
        size: img.fileSize,
      };
    });
  }
  const out: AttachmentView[] = [];
  const push = makePusher(serverUrl, out);
  for (const a of parseMetaAttachmentRefs((item as any).meta_json)) push(a.fileId, a.name, a.mime, a.size, undefined, undefined, a);
  pushTextRefs(item.content ?? '', serverUrl, push);
  return out;
};

/** Attachments the AGENT sent back — rendered inside the reply bubble
 *  (Vincent tg 771: thumbnail was stranded under the sent bubble while the
 *  reply showed raw markdown). */
const replyAttachmentViews = (item: ChatItem, serverUrl: string): AttachmentView[] => {
  const out: AttachmentView[] = [];
  const push = makePusher(serverUrl, out);
  if ((item as any)._proactive) {
    for (const a of parseMetaAttachmentRefs((item as any).meta_json)) push(a.fileId, a.name, a.mime, a.size, undefined, undefined, a);
  }
  // #1823 —— hub ≥ 0.9.0-preview.50 把回复附件放在 meta_json.reply_attachments
  for (const a of parseMetaReplyAttachmentRefs((item as any).meta_json)) push(a.fileId, a.name, a.mime, a.size, undefined, undefined, a);
  // #6012 —— 同机认证 IPC `task_completed` 事件携带的本机回复附件（兼容老 Hub .319 秒级直显直开）
  const ipcRefs = getLocalIpcReplyAttachments(item.task_id);
  if (ipcRefs.length) {
    for (const a of ipcRefs) {
      if (a.localRelPath && a.localNodeId) {
        const byRel = out.find(v => v.localRelPath === a.localRelPath && v.localNodeId === a.localNodeId);
        if (byRel) continue;
        const byFileId = !isSyntheticLocalFileId(a.fileId) ? out.find(v => v.key === a.fileId) : undefined;
        if (byFileId) {
          byFileId.localRelPath = a.localRelPath;
          byFileId.localNodeId = a.localNodeId;
          if (a.localOnly) byFileId.localOnly = true;
          continue;
        }
        const byName = out.find(v => !v.localRelPath && v.name === a.name);
        if (byName) {
          byName.localRelPath = a.localRelPath;
          byName.localNodeId = a.localNodeId;
          if (a.localOnly) byName.localOnly = true;
          continue;
        }
      }
      push(a.fileId, a.name, a.mime, a.size, undefined, undefined, a);
    }
  }
  pushTextRefs(item.result ?? (item as any).reply ?? '', serverUrl, push);
  return out;
};

/** Replace markdown file links with just the file name — the attachment
 *  itself renders as a thumbnail/📎 row below the text. */
interface Props {
  cfg: HubConfig;
  alias: string;
  onBack: () => void;
  desktop?: boolean;
  /** Studio already has a rail and a network-scoped recipient. */
  studioDocked?: boolean;
  onOpenNodeSettings?: (from?: 'chatInfo') => void;
  /** Desktop Back from an info row restores the drawer, unlike a direct link. */
  initialInfoOpen?: boolean;
  /** app#168(手机端):会话置顶开关;桌面端用窗口置顶 + 列表长按,不传。 */
  pinned?: boolean;
  onTogglePin?: () => void;
  /** 0.2.107(手机端):这个 agent 的「消息免打扰」—— 不弹系统通知,消息照收。 */
  muted?: boolean;
  onToggleMute?: () => void;
  /** Android two-pane: the conversation sits next to the list, so no back chevron. */
  hideBack?: boolean;
  /** Android / tablet two-pane: whether the left agent list pane is currently collapsed. */
  listPaneCollapsed?: boolean;
  /** Android / tablet two-pane: one-click toggle in the chat header left slot to collapse / expand the list. */
  onToggleListPane?: () => void;
  estimatedPaneWidth?: number;
  /** 语音输入未配置时「去设置」跳到 设置 → 语音输入。不传(独立聊天窗口)就只提示位置。 */
  onOpenVoiceSettings?: () => void;
  /** 「去会话」带来的那条(task_id):打开后定位并高亮;不在已加载的那页就往前拉(message-focus.ts),拉到头没有就提示。 */
  focusTaskId?: string;
  /** #1543 —— 定位是「点通知」带来的:找不到那条就安静停在最新,不弹「找不到」提示。 */
  focusSilent?: boolean;
  /** 分离聊天窗:页头兼当标题栏(拖动 / 双击最大化 + 给窗口控件让位,window-shell.ts popoutChatChrome)。主窗 / 手机不传。 */
  windowChrome?: PopoutChrome;
  /** #499 负责 Agent 发的到期提醒:气泡下「查看任务 ›」打开那张任务(同顶部提示)。不传 = 不画(分离聊天窗没有任务页)。 */
  onOpenTask?: (requirementId: string, networkId: string | null) => void;
  /** #908 守护进程管理页的「新建节点」:打开现有向导。不传(分离聊天窗)= 按钮置灰。 */
  onCreateNode?: (daemon: HostSupervisorDaemon) => void;
  /** 守护进程管理页里点托管节点的「对话」。 */
  onOpenManagedChat?: (alias: string) => void;
  /** Sender profile's message action; keep the resolved network with its alias. */
  onOpenSenderChat?: (target: { alias: string; networkId: string }) => void;
  /** #769: 点开这个会话的那一行所在网络。发送 / 历史 / 已读 / 附件都打到它,不是账号当前网络。 */
  networkId?: string;
  /** Hub 概览点机器进守护进程管理:角色尚未从 /api/nodes 确认时也显示管理页与设置入口。 */
  daemonMgmt?: boolean;
  /** #6105 — jump straight to Global Hub Provider management from auth/provider error actions. */
  onOpenHubProviders?: () => void;
}

// Module level on purpose: the cache has to outlive a screen unmount, or
// returning to a conversation is a blank list and a fetch all over again.
const conversations = createConversationStore<ChatItem>();

// 60s in-memory cache of @ mention candidates per (profile, server, network) so
// opening `@` is instantaneous instead of flashing "没有匹配的 Agent" on every keystroke.
const MENTION_CACHE_TTL_MS = 60_000;
const mentionAgentsCache = new Map<string, { at: number; agents: MentionAgent[] }>();
const mentionCacheKeyOf = (cfg: Pick<HubConfig, 'profileId' | 'serverUrl' | 'networkId'>) =>
  `${cfg.profileId ?? ''}|${cfg.serverUrl}|${cfg.networkId ?? ''}`;

export const clearChatConversationCache = (profileId?: string, serverUrl = ''): void => {
  conversations.clearScope(conversationScope(profileId, serverUrl));
  const prefix = `${profileId ?? ''}|${serverUrl}|`;
  for (const k of mentionAgentsCache.keys()) {
    if (k.startsWith(prefix)) mentionAgentsCache.delete(k);
  }
};

// The header and the composer share the launch guard. Once connected the
// phone button can only reveal the captions, never toggle the call itself.
function useCallHeader(voiceBusy: boolean, desktop: boolean, callOpen: boolean, setCallOpen: (open: boolean) => void) {
  const [collapsed, setCollapsed] = useState(false);
  const showAgentCall = () => {
    if (voiceBusy || callOpen) return;
    if (!desktop) Keyboard.dismiss();
    setCallOpen(true);
    setCollapsed(false);
  };
  const expand = () => {
    if (!desktop) Keyboard.dismiss();
    setCollapsed(false);
  };
  const trigger = callOpen && collapsed ? expand : showAgentCall;
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onOpen = () => { trigger(); };
    window.addEventListener('anet:open-agent-call', onOpen);
    return () => { window.removeEventListener('anet:open-agent-call', onOpen); };
  }, [trigger]);
  return { collapsed: callOpen && collapsed, setCollapsed, showAgentCall: trigger };
}

/** Trim non-active cached chat histories + expired mention snapshots on mobile background (#5421). */
export const trimChatConversationCache = (keepConversations = 6): void => {
  conversations.trim(keepConversations);
  const now = Date.now();
  for (const [k, v] of mentionAgentsCache.entries()) {
    if (now - v.at >= MENTION_CACHE_TTL_MS) mentionAgentsCache.delete(k);
  }
};

/**
 * Message bubble wrapper: on desktop (`pointer=true`), renders a plain `<View>` so
 * bubbles stay selectable text/default-cursor containers instead of inheriting RN Web's
 * Pressable `cursor: pointer`, bogus `tabindex="0"`, and press-opacity flicker.
 * On touch devices (`pointer=false`), preserves `<Pressable onLongPress>` selection.
 */
function MessageBubbleHost({
  pointer,
  desktopProps,
  onLongPress,
  accessible,
  style,
  pressedStyle,
  children,
}: {
  pointer: boolean;
  desktopProps: Record<string, unknown>;
  onLongPress?: () => void;
  accessible?: boolean;
  style: StyleProp<ViewStyle>;
  pressedStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  if (pointer) {
    return (
      <View {...(desktopProps as any)} accessible={accessible} style={style}>
        {children}
      </View>
    );
  }
  return (
    <Pressable
      onLongPress={pointer ? undefined : onLongPress}
      delayLongPress={300}
      accessible={accessible}
      style={pressedStyle ? ({ pressed }) => [style, pressed && pressedStyle] : style}
    >
      {children}
    </Pressable>
  );
}

export default function ChatScreen({ cfg: accountCfg, alias, networkId, onBack, desktop = false, studioDocked = false, onOpenNodeSettings, initialInfoOpen = false, pinned = false, onTogglePin, muted = false, onToggleMute, hideBack = false, listPaneCollapsed = false, onToggleListPane, estimatedPaneWidth, onOpenVoiceSettings, focusTaskId, focusSilent = false, windowChrome = null, onOpenTask, onCreateNode, onOpenManagedChat, onOpenSenderChat, daemonMgmt = false, onOpenHubProviders }: Props) {
  const { colors, mode: chatMode } = useChatTheme();
  const styles = useStyles(appStyles);
  const { language } = useTranslation();
  const rawShowModelInfo = useShowModelInfo();
  // #769: everything below is agent-scoped — use THIS agent's network, not the account's current one.
  const cfg = useMemo(() => cfgForAgent(accountCfg, alias, networkId), [accountCfg, alias, networkId]);
  // RFC-044 Phase 2 PR3 (#88): Cross-Hub federated chat capability gate & policy matrix.
  const aliasIsFederated = isFederatedAlias(alias);
  const federatedChatScope = useMemo(
    () => federationDirectoryScopeKey(cfg),
    [cfg.profileId, cfg.serverUrl, cfg.username, cfg.token, cfg.networkId],
  );
  const [fedChatCaps, setFedChatCaps] = useState<{ scope: string; loaded: boolean; caps: string[] }>({
    scope: '',
    loaded: false,
    caps: [],
  });
  useEffect(() => {
    if (!aliasIsFederated) return;
    let live = true;
    const scope = federatedChatScope;
    setFedChatCaps(prev => (prev.scope === scope ? prev : { scope, loaded: false, caps: [] }));
    void fetchHubHealthCapabilities(cfg)
      .then(caps => {
        if (live) setFedChatCaps({ scope, loaded: true, caps });
      })
      .catch(() => {
        if (live) setFedChatCaps({ scope, loaded: true, caps: [] });
      });
    return () => { live = false; };
  }, [aliasIsFederated, federatedChatScope, cfg.serverUrl, cfg.token]);
  const fedPolicy = useMemo(
    () => resolveFederatedChatPolicy(alias, {
      capabilitiesLoaded: fedChatCaps.scope === federatedChatScope && fedChatCaps.loaded,
      capabilities: fedChatCaps.scope === federatedChatScope ? fedChatCaps.caps : [],
    }),
    [alias, fedChatCaps, federatedChatScope],
  );
  const isFederatedChat = fedPolicy.isFederated;
  const showModelInfo = rawShowModelInfo && fedPolicy.allowModelPicker;
  const plugin = useDecisionPlugin(cfg);
  const localChatScope = useMemo(() => localNodeLogsScope(cfg), [cfg.profileId, cfg.username, cfg.serverUrl, cfg.token, cfg.networkId]);
  const localRecallScope = useMemo(
    () => localRecallScopeKey(cfg, alias),
    [cfg.profileId, cfg.serverUrl, cfg.username, cfg.networkId, alias],
  );
  useEffect(() => {
    let active = true;
    void loadChatLocalRecalled(localRecallScope).then(recalled => {
      if (!active || recalled.size === 0) return;
      setMessages(prev => applyLocalRecalledOverlay(prev, recalled));
    });
    return () => { active = false; };
  }, [localRecallScope]);
  const [liveStreamEnabled, setLiveStreamEnabled] = useState<boolean>(() => readLiveStreamPref());
  useEffect(() => subscribeLiveStreamPref(setLiveStreamEnabled), []);
  const [remoteStepsVer, setRemoteStepsVer] = useState(0);
  const localAttachmentEnvRef = useRef<{ isLocal: boolean; nodeId: string | null; nodeCapable: boolean }>({
    isLocal: false,
    nodeId: null,
    nodeCapable: false,
  });
  // Android edge-to-edge draws the composer under the gesture bar (same
  // class of bug as the tg 802 tab bar) — pad by the real bottom inset.
  const insets = useSafeAreaInsets();
  const composerInset = layoutOs() === 'android' ? insets.bottom : 0;
  // The menus / dialogs below are Modals = their own window (safe-area rule, modal-safe-area.ts):
  // bottom action sheets pad sides + bottom inside the sheet, centred panels pad all four.
  const sheetSafe = useModalSafePadding('overlay');
  const dialogSafe = useModalSafePadding('fullScreen');
  const sheetPad = { paddingBottom: spacing.xl + sheetSafe.paddingBottom, paddingLeft: sheetSafe.paddingLeft, paddingRight: sheetSafe.paddingRight };
  const [messages, setMessages] = useState<ChatItem[]>([]);
  // 回复引用条要按 task_id 找到被回的那条(主动消息的 in_reply_to)
  const byTaskId = useMemo(() => new Map(messages.map(m => [msgKey(m), m] as const)), [messages]);
  // i18n-allow: legacy sender fallback participates in quote/forward identity, not translatable UI.
  const [currentUsername, setCurrentUsername] = useState('我');
  const [currentUserId, setCurrentUserId] = useState<string | undefined>();
  // #6143 — 聊天消息「只看与我相关」过滤开关（按账号作用域隔离与持久化，默认关闭）。
  const onlyMeScope = useMemo(
    () => onlyMeAccountScope({ profileId: cfg.profileId, serverUrl: cfg.serverUrl, username: cfg.username }),
    [cfg.profileId, cfg.serverUrl, cfg.username],
  );
  const [onlyMePref, setOnlyMe] = useState<boolean>(() => readOnlyMeSync(onlyMeScope));
  const onlyMe = fedPolicy.allowOnlyMe ? onlyMePref : false;
  useEffect(() => {
    setOnlyMe(readOnlyMeSync(onlyMeScope));
    let alive = true;
    void loadChatOnlyMe(onlyMeScope).then(val => {
      if (alive) setOnlyMe(val);
    });
    return () => { alive = false; };
  }, [onlyMeScope]);
  const toggleOnlyMe = useCallback((next: boolean) => {
    setOnlyMe(next);
    void saveChatOnlyMe(onlyMeScope, next);
  }, [onlyMeScope]);
  const effectiveOnlyMeUsername = currentUsername !== IDENTITY_PENDING_LABEL ? currentUsername : (cfg.username?.trim() || currentUsername);
  const visibleMessages = useMemo(
    () => (onlyMe
      ? filterOnlyMeMessages(messages, { alias, currentUsername: effectiveOnlyMeUsername, currentUserId })
      : messages),
    [onlyMe, messages, alias, effectiveOnlyMeUsername, currentUserId],
  );
  // 旧登录档案缺 cfg.networkId（或从推送通知无 networkId 进入会话）时，用 /api/auth/me 补齐，
  // 避免消息头像身份卡 / 部门选择器直接拿空字符串报错「无法确认发送方身份」。
  const [fallbackNetworkId, setFallbackNetworkId] = useState<string | undefined>();
  const [starterAccess, setStarterAccess] = useState<StarterAccess>('pending');
  const [senderProfile, setSenderProfile] = useState<{
    author: ReturnType<typeof messageAvatarAuthor>;
    previewAlias: string;
    anchor: ProfileCardAnchorRect | null;
  } | null>(null);
  const openSenderProfile = useCallback((e: unknown, previewAlias: string, author: ReturnType<typeof messageAvatarAuthor>) => {
    setSenderProfile({ author, previewAlias, anchor: extractAnchorRect(e) });
  }, []);
  useEffect(() => { setSenderProfile(null); }, [alias, cfg.networkId, cfg.serverUrl, cfg.profileId, cfg.token]);
  useEffect(() => { setCurrentUserId(undefined); setFallbackNetworkId(undefined); }, [cfg.serverUrl, cfg.profileId, cfg.token]);
  const [loaded, setLoaded] = useState(false);
  // admin 2026-11-20 截图：会话打开后骨架一直不消（首屏读没回来，poll 在非前台时根本不跑）。
  // 8 秒还没 loaded 就给一个可点的重试，不再干等。
  const [loadStalled, setLoadStalled] = useState(false);
  const [conversationReady, setConversationReady] = useState(false);
  const [hasOlder, setHasOlder] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraftState] = useState('');
  const [draftCursor, setDraftCursor] = useState<number | undefined>(undefined);
  const [dismissedMentionDraft, setDismissedMentionDraft] = useState<string | null>(null);
  const [slashSkills, setSlashSkills] = useState<SkillSummary[]>([]);
  const [slashSkillNote, setSlashSkillNote] = useState('');
  const mentionCacheKey = mentionCacheKeyOf(cfg);
  const [mentionAgents, setMentionAgents] = useState<MentionAgent[]>(() => mentionAgentsCache.get(mentionCacheKey)?.agents ?? []);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [mentionError, setMentionError] = useState<string | null>(null);
  const [mentionFetchTick, setMentionFetchTick] = useState(0);
  const [suggestIndex, setSuggestIndex] = useState(0);
  // #632 草稿(微信同款):按 账号 + Hub + 网络 + 会话 存在本机,离开 / 切会话 / 退后台 / 重启后放回。
  // 主窗口复用同一个 ChatScreen 切会话 —— key 变就等于离开旧会话、进新会话(composer-drafts.ts)。

  const slashOpen = fedPolicy.allowSlashAndMention && slashMenuOpen(draft);
  const mentionOpen = fedPolicy.allowSlashAndMention && !slashOpen && dismissedMentionDraft !== draft && mentionMenuOpen(draft, draftCursor);

  const slashRows = useMemo(() => slashOpen ? slashCandidates(draft, slashSkills).map(item => ({
    id: item.id,
    kind: item.group,
    group: item.group === "command" ? t("chat.slash.commands") : t("chat.slash.skills"),
    label: item.label,
    description: item.description,
    insert: item.insert,
    cursor: undefined as number | undefined,
    avatarAlias: undefined as string | undefined,
    sublabel: undefined as string | undefined,
    online: undefined as boolean | undefined,
  })) : [], [draft, slashOpen, slashSkills]);
  // #886 —— 列表里出现技能时给一句边界：技能是给 Agent 的提示，不是 Runtime 原生命令。
  const slashSkillBoundaryNote = useMemo(() => slashRows.some(row => row.kind === 'skill') ? t('chat.slash.skillNote') : undefined, [slashRows]);
  const mentionRows = useMemo(() => mentionOpen ? mentionCandidates(draft, mentionAgents, draftCursor).map(item => ({
    id: `agent:${item.alias}`,
    kind: 'mention' as const,
    group: t("chat.mention.agents"),
    label: `@${item.alias}`,
    sublabel: item.label !== item.alias ? item.label : undefined,
    description: item.description,
    avatarAlias: item.alias,
    online: item.online,
    insert: item.insert,
    cursor: item.cursor,
  })) : [], [draft, draftCursor, mentionOpen, mentionAgents]);
  const suggestRows = slashRows.length || slashOpen ? slashRows : mentionRows;
  const suggestOpen = slashOpen || mentionOpen;
  useEffect(() => { setSuggestIndex(0); }, [draft, draftCursor, suggestRows.length]);
  useEffect(() => {
    if (dismissedMentionDraft !== null && dismissedMentionDraft !== draft) setDismissedMentionDraft(null);
  }, [draft, dismissedMentionDraft]);
  useEffect(() => {
    if (!slashOpen) return;
    let live = true;
    setSlashSkillNote(t("chat.slash.loading"));
    (async () => {
      try {
        const status = await fetchStatus(cfg);
        const session = (status.sessions ?? []).find(item => item.alias === alias);
        const target = skillsTarget({ node: session?.node_id ? { node_id: session.node_id, alias, runtime: session.runtime } : null, session: session ? { alias, skills_capable: session.skills_capable } : null });
        if (!target) {
          if (live) { setSlashSkills([]); setSlashSkillNote(t("chat.slash.unsupported")); }
          return;
        }
        const enq = await listNodeSkills(cfg, target);
        const follow = requestIdToFollow(enq);
        if (!follow) {
          // #886：读不到就**清掉旧节点的候选**再报原因，别把上一个会话的技能留在列表里。
          if (live) { setSlashSkills([]); setSlashSkillNote(enq.ok ? t("chat.slash.failed") : enq.error); }
          return;
        }
        const result = await waitForRulesFileResult(cfg, follow, { nextDelayMs: nextPollDelayMs, isTerminal, isCancelled: () => !live });
        if (!live) return;
        const problem = resultProblem(result);
        if (problem !== null || !result.ok || result.status !== 'done') {
          setSlashSkills([]);
          setSlashSkillNote(problem || (!result.ok ? result.error : t("chat.slash.failed")));
          return;
        }
        setSlashSkills(parseSkillsPayload(result.content).skills);
        setSlashSkillNote('');
      } catch (error) {
        if (live) { setSlashSkills([]); setSlashSkillNote(error instanceof Error ? error.message : t("chat.slash.failed")); }
      }
    })();
    return () => { live = false; };
  }, [cfg, alias, slashOpen]);
  // Preload & refresh @ mention candidates progressively:
  // 1) Serve warm cache immediately so typing `@` never flashes "没有匹配的 Agent".
  // 2) Fetch lightweight `/api/status?light=1` and `/api/nodes` independently so either
  //    source failing or lagging never blanks out the list.
  useEffect(() => {
    const cached = mentionAgentsCache.get(mentionCacheKey);
    const fresh = cached && Date.now() - cached.at < MENTION_CACHE_TTL_MS;
    if (cached) setMentionAgents(cached.agents);
    else setMentionAgents([]);
    if (fresh && mentionFetchTick === 0) {
      setMentionLoading(false);
      setMentionError(null);
      return;
    }
    let live = true;
    let statusRows: Session[] | null = null;
    let nodeRows: HubNode[] | null = null;
    let statusDone = false;
    let nodesDone = false;
    let statusFailed = false;
    let nodesFailed = false;
    setMentionLoading(true);
    setMentionError(null);

    const publish = () => {
      if (!live) return;
      if (statusRows !== null || nodeRows !== null) {
        const merged = mergeMentionAgents(nodeRows, statusRows);
        mentionAgentsCache.set(mentionCacheKey, { at: Date.now(), agents: merged });
        setMentionAgents(merged);
        setMentionLoading(false);
        setMentionError(null);
      } else if (statusDone && nodesDone && statusFailed && nodesFailed) {
        setMentionLoading(false);
        setMentionError(t('chat.mention.failed'));
      }
    };

    void fetchStatus(cfg).then(
      res => { statusDone = true; statusRows = res.sessions ?? []; publish(); },
      () => { statusDone = true; statusFailed = true; publish(); },
    );
    void fetchHubNodes(cfg, { light: true }).then(
      res => { nodesDone = true; nodeRows = res.nodes ?? []; publish(); },
      () => { nodesDone = true; nodesFailed = true; publish(); },
    );
    return () => { live = false; };
  }, [cfg, mentionCacheKey, mentionOpen, mentionFetchTick]);
  const pickSuggest = (index: number) => {
    const row = suggestRows[index];
    if (!row) return;
    setDraft(row.insert);
    if (typeof row.cursor === 'number') {
      setDraftCursor(row.cursor);
      placeCursor(row.cursor);
    } else {
      setDraftCursor(row.insert.length);
    }
    setSuggestIndex(0);
    mainComposerRef.current?.focus?.();
  };
  const onSuggestKey = (event: { key?: string; preventDefault?: () => void; nativeEvent?: { key?: string; isComposing?: boolean } }) => {
    if (!suggestOpen) return false;
    // #886：中文输入法正在组字时，Enter/Tab 是在确认候选，不是选菜单 —— 一律不拦。
    if (event.nativeEvent?.isComposing) return false;
    const key = event.key || event.nativeEvent?.key;
    if (key === 'Escape') {
      event.preventDefault?.();
      if (slashOpen) setDraft(draft.replace(/^\s*\//, ''));
      else setDismissedMentionDraft(draft);
      return true;
    }
    if (suggestRows.length === 0) return false;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault?.();
      setSuggestIndex(index => moveSlashIndex(index, suggestRows.length, key === 'ArrowDown' ? 'down' : 'up'));
      return true;
    }
    if (key === 'Enter' || key === 'Tab') {
      event.preventDefault?.();
      pickSuggest(suggestIndex);
      return true;
    }
    return false;
  };

  const composerDraftKey = conversationDraftKey(cfg, { kind: 'node', alias });
  const { setDraft } = useComposerDraft(composerDraftKey, draft, setDraftState);
  // 设置 → 快捷键:Enter 发送(默认)还是 Ctrl/⌘+Enter 发送。
  const sendKey = useSyncExternalStore(subscribeShortcuts, sendKeyPref, sendKeyPref);
  // #908 守护节点(host_supervisor):整页换成管理页,不进对话。角色还没到时仍先按普通会话画。
  useSyncExternalStore(subscribeNodeRoles, nodeRolesVersion, nodeRolesVersion);
  const composerKind = chatComposerKind(isHostSupervisorAlias(alias) || daemonMgmt);
  // Fold/unfold remounts this screen (phone stack ⇄ two-pane); carry the unsent
  // draft across that remount only. Ordinary back/leave still drops it, as before.
  const draftHandoffKey = `chatDraft:${cfg.profileId ?? cfg.serverUrl}:${alias}`;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useLayoutEffect(() => {
    const mountedGeneration = layoutGeneration();
    const handed = takeHandoff<string>(draftHandoffKey);
    if (handed) setDraft(handed);
    return () => releaseOnUnmount(draftHandoffKey, draftRef.current, mountedGeneration);
  }, [draftHandoffKey]);
  const [sendPriority, setSendPriority] = useState<'high' | 'normal'>('normal');
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const [videoRequested, setVideoRequested] = useState(false);
  const [callExit, setCallExit] = useState<CallExit>();
  const endCall = useRef<(() => void) | null>(null);
  const [btwLaunch, setBtwLaunch] = useState<SideThreadLaunch>();
  const mainComposerRef = useRef<TextInput>(null);
  const [composerFocused, setComposerFocused] = useState(false);
  // 语音模式的草稿卡片(不弹软键盘的输入框):大条的识别结果插到它的选区。和输入框不会同时挂着。
  const draftCardRef = useRef<TextInput>(null);
  // 语音插到光标处(voice-insert-model.ts):onSelectionChange 一直喂 track();按下大条 / 桌面麦克风
  // 的第一时间 freeze()(安卓按麦克风可能失焦、再报一次选区 —— 之后到的都不算);松手 take()。
  const selectionCaptureRef = useRef(createSelectionCapture());
  const voiceSourceRef = useRef<VoiceSource>('holdBar');
  // 插完把光标放到插入文字之后:先提交新草稿,下一拍用 selection 受控放光标,再放开(undefined)让用户随便挪。
  const [forcedSelection, setForcedSelection] = useState<TextSelection | undefined>(undefined);
  const pendingSelectionRef = useRef<TextSelection | null>(null);
  const [cursorRequest, setCursorRequest] = useState(0);
  const placeSelection = (sel: TextSelection) => { pendingSelectionRef.current = sel; setCursorRequest(n => n + 1); };
  const placeCursor = (cursor: number) => placeSelection({ start: cursor, end: cursor });
  useEffect(() => {
    const sel = pendingSelectionRef.current;
    if (sel === null) return;
    pendingSelectionRef.current = null;
    selectionCaptureRef.current.track(sel);
    setForcedSelection(sel);
  }, [cursorRequest]);
  useEffect(() => {
    if (!forcedSelection) return;
    const id = setTimeout(() => setForcedSelection(undefined), 120);
    return () => clearTimeout(id);
  }, [forcedSelection]);
  const onComposerSelectionChange = (e: { nativeEvent: { selection: TextSelection } }) => {
    selectionCaptureRef.current.track(e.nativeEvent.selection);
    setDraftCursor(e.nativeEvent.selection.end);
  };
  const handleComposerChangeText = (next: string) => {
    setDraft(next);
    const host = hostSelection(mainComposerRef.current);
    setDraftCursor(host ? host.end : next.length);
  };
  // app#237 —— 桌面端输入区高度可拖拽:根容器高度决定上界(消息区至少留 200px),
  // 值全局持久化(切会话 / 重启保持)。分隔条在输入区上沿,向上拖变高。
  const [rootHeight, setRootHeight] = useState(0);
  // 输入行相对聊天根视图的 y：手机输入区现在包在 composerFooterBlock 里
  // （模型/档位控件 + 浮层锚点），子节点 onLayout.y 只相对这个块，
  // 必须加上块的 y 才是 holdOverlayLayout 需要的根坐标。
  const [composerFooterTop, setComposerFooterTop] = useState(0);
  // 桌面输入卡片里工具栏(模型 / 思考档位那一行)的顶边,相对卡片。模型浮层贴着它往上长,
  // 不再浮在整张卡片上方 —— admin 2026-11-16「这一大片空着了是什么情况？」:空输入框留出一大片空白。
  const [desktopToolbarTop, setDesktopToolbarTop] = useState<number | null>(null);
  const [inputRowLocalTop, setInputRowLocalTop] = useState(0);
  const inputRowTop = composerFooterTop + inputRowLocalTop;
  const keyboardVisible = useKeyboardVisible(Keyboard, Platform.OS);
  // iOS: the composer's keyboard inset, measured in window coordinates (#547, screen-keyboard-inset.tsx).
  const iosKeyboard = useScreenKeyboardInset();
  // 「＋」 panel (composer-plus-panel.ts). Mobile: inline panel under the input row,
  // replacing the keyboard. Desktop opens the system file picker directly.
  const plusOpenRef = useRef(plusMenuOpen);
  plusOpenRef.current = plusMenuOpen;
  const lastKeyboardHeightRef = useRef<number | undefined>(undefined);
  const plusEvent = (event: PlusPanelEvent): boolean => {
    if (!fedPolicy.allowAttachments && event === 'toggle') {
      plusOpenRef.current = false;
      setPlusMenuOpen(false);
      return false;
    }
    const t = nextPlusPanel(plusOpenRef.current, event);
    plusOpenRef.current = t.open;
    if (t.dismissKeyboard && !desktop) {
      mainComposerRef.current?.blur();
      Keyboard.dismiss();
    }
    setPlusMenuOpen(t.open);
    return t.handled;
  };
  useEffect(() => {
    if (!fedPolicy.allowAttachments && plusOpenRef.current) {
      plusOpenRef.current = false;
      setPlusMenuOpen(false);
    }
  }, [fedPolicy.allowAttachments]);
  // Keyboard up (tap on the input, IME restore, …) → panel down: they never stack.
  useEffect(() => {
    if (keyboardVisible) plusEvent('keyboardShown');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyboardVisible]);
  // Reserve the keyboard's actual height while it is visible.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = Keyboard.addListener('keyboardDidShow', (e: any) => {
      const h = e?.endCoordinates?.height;
      if (typeof h === 'number' && h > 0) lastKeyboardHeightRef.current = h;
    });
    return () => sub.remove();
  }, []);
  // Android back closes the panel before it leaves the chat.
  useEffect(() => {
    if (!plusMenuOpen || desktop || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => plusEvent('back'));
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plusMenuOpen, desktop]);
  useEffect(() => {
    if (!plusMenuOpen || desktop || Platform.OS !== 'web' || !isHarmonyShell()) return;
    return registerHarmonyBackHandler(() => plusEvent('back'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plusMenuOpen, desktop]);
  useEffect(() => {
    plusEvent('conversationChanged');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alias, localChatScope, desktop]);
  const { height: plusWindowHeight, width: windowWidth } = useWindowDimensions();
  // 聊天信息(chat-info-model.ts):搜索 / 置顶 / 免打扰 / 窗口置顶 / 节点设置都在「⋯」里。
  const [infoOpen, setInfoOpen] = useState(initialInfoOpen);
  const [contextPopoverOpen, setContextPopoverOpen] = useState(false);
  const [contextPopoverAnchor, setContextPopoverAnchor] = useState<PopoverAnchorRect | null>(null);
  useEffect(() => { setContextPopoverOpen(false); }, [alias, localChatScope]);
  // #4863 —— 聊天信息里的「所属部门」：值 + 节点/组织上下文（点开直接改，未归属也显示）。
  const [deptInfo, setDeptInfo] = useState<{ label: string; nodeId: string | null; departmentId: string | null; org: OrgLike; editable: boolean; permissionsAllowed: boolean } | null>(null);
  const [deptNote, setDeptNote] = useState<string | null>(null);
  const [deptPickerOpen, setDeptPickerOpen] = useState(false);
  const deptVersion = useSyncExternalStore(subscribeNodeDepartments, nodeDepartmentsVersion, nodeDepartmentsVersion);
  // #7052 —— 聊天信息首屏紧邻「所属部门」的「人类负责人」快捷入口（复用 #7047 能力门控与成员过滤）。
  const [ownerInfo, setOwnerInfo] = useState<{ nodeId: string | null; networkId: string; ownerUserId: string | null; label: string; editable: boolean; humans: Human[] } | null>(null);
  const [ownerNote, setOwnerNote] = useState<string | null>(null);
  const [ownerPickerOpen, setOwnerPickerOpen] = useState(false);
  const ownerReturnInfoRef = useRef(false);
  useEffect(() => { setOwnerInfo(null); setOwnerNote(null); setOwnerPickerOpen(false); ownerReturnInfoRef.current = false; }, [alias, localChatScope]);
  useEffect(() => {
    if (!ownerNote) return;
    const timer = setTimeout(() => setOwnerNote(null), 2500);
    return () => clearTimeout(timer);
  }, [ownerNote]);
  // #86 —— 聊天信息首屏紧邻「人类负责人」的「跨 Hub 联邦」快捷配置入口（仅管理员且 Hub 开启联邦时显示）。
  const [fedInfo, setFedInfo] = useState<{ networkId: string; peers: FederationPeer[] } | null>(null);
  const [fedNote, setFedNote] = useState<string | null>(null);
  const [fedModalOpen, setFedModalOpen] = useState(false);
  const fedReturnInfoRef = useRef(false);
  useEffect(() => { setFedInfo(null); setFedNote(null); setFedModalOpen(false); fedReturnInfoRef.current = false; }, [alias, localChatScope]);
  useEffect(() => {
    if (!fedNote) return;
    const timer = setTimeout(() => setFedNote(null), 2500);
    return () => clearTimeout(timer);
  }, [fedNote]);
  const [agySwitch, setAgySwitch] = useState<{ scope: object; observedAt: string } | null>(null);
  const [agyNodeInfo, setAgyNodeInfo] = useState<{ scope?: object; alias: string; capable: boolean; state: AgyLoginDisplayState; nodeId: string | null; quota: AgyQuotaSnapshot | null; opencodeUsage?: OpencodeUsageSnapshot | null }>({ alias: '', capable: false, state: 'unknown', nodeId: null, quota: null, opencodeUsage: null });
  const [codexLoginOpen, setCodexLoginOpen] = useState(false);
  const [codexQuotaAutoExpand, setCodexQuotaAutoExpand] = useState(false);
  const [codexSourcePickerOpen, setCodexSourcePickerOpen] = useState(false);
  const [codexSourcePickerFocus, setCodexSourcePickerFocus] = useState<'default' | 'alternatives'>('default');
  const [codexSourceReturnSelector, setCodexSourceReturnSelector] = useState<string | null>(null);
  const codexUnifiedPickerRef = useRef(false);
  const [codexNodeInfo, setCodexNodeInfo] = useState<{
    alias: string;
    node: Pick<
      HubNode,
      | 'node_id'
      | 'runtime'
      | 'codex_login_capable'
      | 'codex_login_state'
      | 'codex_account'
      | 'codex_quota'
      | 'codex_provider_switch_capable'
      | 'codex_model_source'
      | 'codex_models'
      | 'codex_model_efforts'
      | 'codex_hot_config_capable'
      | 'viewer_can'
      | 'config_snapshot'
    > | null;
  }>({ alias: '', node: null });
  const [grokLoginOpen, setGrokLoginOpen] = useState(false);
  const [grokLoginEntry, setGrokLoginEntry] = useState<'info' | 'banner' | null>(null);
  const [grokQuotaAutoExpand, setGrokQuotaAutoExpand] = useState(false);
  const [grokPendingWrite, setGrokPendingWrite] = useState<GrokPendingConfigWrite | null>(null);
  const [grokNodeInfo, setGrokNodeInfo] = useState<{
    scopeKey: string;
    alias: string;
    nodeId: string | null;
    node: Pick<HubNode, 'node_id' | 'runtime' | 'grok_login_capable' | 'grok_login_state' | 'grok_account' | 'grok_quota' | 'grok_hot_config_capable' | 'grok_hot_model_capable' | 'grok_model_switch' | 'grok_reasoning_effort_switch' | 'grok_models' | 'grok_model_efforts' | 'grok_model_contexts' | 'config_snapshot'> | null;
  }>({ scopeKey: '', alias: '', nodeId: null, node: null });
  const grokReqGenRef = useRef(0);
  const [forkOpenScope, setForkOpenScope] = useState<object | null>(null);
  // 右侧边栏(ChatToolRail)停靠:root 的 paddingRight 让出它的宽度,气泡区随之变窄。
  // root 的 onLayout 量到的是含 padding 的外宽,paneWidth 要扣掉侧栏才是聊天区真实宽度。
  // 桌面主窗口整窗渐变时（glass-chrome.tsx）聊天页不再自带光斑，底色让给窗口；独立弹出的聊天窗仍自带。
  const glass = useGlassChrome();
  const [rootWidth, setRootWidth] = useState(0);
  const [toolRail, setToolRail] = useChatToolRail();
  const showToolRail = desktop && !studioDocked && SHOW_CHAT_TOOL_RAIL && fedPolicy.allowToolRail;
  const moreInToolRail = chatMoreInToolRail(windowChrome, showToolRail);
  const toolRailReserve = showToolRail ? chatToolRailReserve(toolRail.open, toolRail.width, rootWidth) : 0;
  const paneWidth = rootWidth > 0 ? Math.max(0, rootWidth - toolRailReserve) : 0;
  const [headerHeight, setHeaderHeight] = useState(0);
  const windowPin = useDesktopWindowPin();
  // Switching conversation (two-pane sidebar) never carries the panel over.
  useEffect(() => { setInfoOpen(fedPolicy.allowNodeInfoPanel ? initialInfoOpen : false); }, [alias, initialInfoOpen, fedPolicy.allowNodeInfoPanel]);
  const [parallelBarHeight, setParallelBarHeight] = useState(0);
  // Leave the existing message-list reserve intact when the desktop composer
  // was dragged to maximum height and the parallel task list opens above it.
  const composerRoom = rootHeight ? Math.max(1, rootHeight - parallelBarHeight) : undefined;
  const composerRoomRef = useRef(composerRoom);
  composerRoomRef.current = composerRoom;
  const [composerHeightRaw, setComposerHeightRaw] = useState<number>(() => loadComposerHeight() ?? COMPOSER_HEIGHT_DEFAULT);
  // 卡片高度 = 拖出来的高度(下限)与内容高度(自动长高,到窗格 40% 为止)取大 —— composer-resize.ts。
  const [composerContentHeight, setComposerContentHeight] = useState(0);
  const composerHeight = composerCardHeight(composerHeightRaw, composerContentHeight, composerRoom);
  // 拖拽从**当前看到的**高度起算(自动长高后再拖,不能先跳回拖过的旧值)。
  const composerHeightRawRef = useRef(composerHeight);
  composerHeightRawRef.current = composerHeight;
  // 🔴 只创建一次(空依赖):每次高度变化重建 PanResponder 会让 react-native-web 在拖拽中途
  // 换 responder config,新 gestureState 的 dy 从 0 重新累计 → 拖不动(见 composer-resize.ts)。
  // 会变的值全部经 ref 现读。
  const composerPan = useMemo(() => PanResponder.create(composerDragHandlers({
    getHeight: () => composerHeightRawRef.current,
    getRootHeight: () => composerRoomRef.current,
    setHeight: setComposerHeightRaw,
    save: saveComposerHeight,
    lockSelection: Platform.OS === 'web' ? lockDocumentSelection : undefined,
  })), []);
  // 桌面气泡最大宽度:窗格的 85%,但不超过 DESKTOP_BUBBLE_MAX(宽窗口里一行字不拉满)。手机不变。
  const bubbleCap = desktopBubbleCap(desktop, paneWidth);
  // The measured chat pane already excludes the tool rail. Reserve list padding, avatar and gap once.
  const estimatedWidth = estimatedPaneWidth ?? windowWidth * (desktop || hideBack ? 0.6 : 1);
  const replyCap = { maxWidth: replyOuterWidth(paneWidth, estimatedWidth, 2 * spacing.lg + ds(36) + spacing.sm) };
  const sending = false; // optimistic echo frees the input immediately
  const limitRef = useRef(PAGE);
  // #745:当前会话已拉到的 hub 行(newest-first)。轮询刷新最新一页、往上翻按游标接更早的一页,都只改它。
  const hubRowsRef = useRef<HubTask[]>([]);
  // 上一轮补拉到的出站行(按 alias);入站先画时一起带上,免得每轮刷新出站行先消失再出现(chat-outgoing.ts firstPaintRows)。
  const outgoingCacheRef = useRef<OutgoingCache<HubTask> | null>(null);
  const loadSequenceRef = useRef(0);

  // app#166 —— 微信式「聊天记录搜索」:范围永远是当前会话;结果只认开始搜索时的会话 key。
  const SEARCH_MAX_OLDER_PAGES = 5;
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTab, setSearchTab] = useState<ChatSearchTab>('messages');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchCurrent, setSearchCurrent] = useState(-1);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const searchPagesRef = useRef(0);
  const searchInputRef = useRef<TextInput>(null);
  const [openExchanges, setOpenExchanges] = useState<ReadonlySet<string>>(() => new Set());
  const [highlight, setHighlight] = useState<{ key: string; at: number } | null>(null);
  const [highlightTick, setHighlightTick] = useState(0);
  const lastOffsetRef = useRef(0);
  const savedOffsetRef = useRef<number | null>(null);

  const conversationKeyFor = conversationKey(cfg.profileId, cfg.serverUrl, cfg.networkId, alias);
  // Updated during render, before effects: an async send from the previous
  // sidebar selection must see the new owner immediately.
  const visibleConversationKeyRef = useRef(conversationKeyFor);
  // #4685：插话要等回执（最长 ~10s）。这期间再点一次会真的发两条 steer，所以用同步 ref 防连点
  // （state 来不及，点击间隔 < 一次渲染）。
  const injectBusyRef = useRef(false);
  // 打断并发送在慢退出 runtime（如 antigravity-acp）上可能等待 10–20s；同步 ref 防止连点重复打断/发送。
  const interruptSendBusyRef = useRef(false);
  visibleConversationKeyRef.current = conversationKeyFor;
  const requestGateRef = useRef<ReturnType<typeof createConversationRequestGate> | null>(null);
  if (!requestGateRef.current) requestGateRef.current = createConversationRequestGate();
  const requestGate = requestGateRef.current;
  const mountedRef = useRef(true);
  // #5998 — 会话内单调 `task_stage` SSE 叠加表（按会话切换清空，防陈旧轮询回退阶段）与超 5 秒单次唤醒时钟。
  const stageOverlayRef = useRef<Map<string, TaskStagePatch>>(new Map());
  const [waitingNowMs, setWaitingNowMs] = useState(() => Date.now());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const token = requestGate.current();
      if (token) requestGate.close(token);
    };
  }, []);

  const loadDiag = useRef(createChatLoadDiag());

  const foreground = useChatForeground();
  const { value: execution, begin: beginExecution } = useExecutionCounts(cfg, alias, foreground);
  const [queuePage, setQueuePage] = useState<ReturnPage | null>(null);
  const [idle, setIdle] = useState<IdleNode | null>(null);
  const statusRead = useRef(0);
  const rounds = useMemo(() => createChatRounds(), [conversationKeyFor, cfg]);
  const readRound = useCallback(
    async (limit: number, primarySettled?: () => void) => {
      const token = requestGate.current();
      if (!token || token.key !== conversationKeyFor) return;
      const sequence = ++loadSequenceRef.current;
      const startedAt = Date.now();
      loadDiag.current.loadStarted(sequence, requestGate.isCurrent(token), limit);
      const isCurrent = () => requestGate.isCurrent(token) && mountedRef.current && sequence === loadSequenceRef.current;
      const params = newestPageParams(alias, limit);
      const acceptExecution = beginExecution();
      const paint = (source: ChatSource, rows: ChatItem[], fetched: HubTask[] = [], confirmed = new Set<string>()) => {
        if (!isCurrent()) return;
        // mergedRows 必须是真的算出来的那一份：诊断的 ② 就是靠「paint 发生了、但渲染数组里没有这些行」判定的，
        // 写死 -1 会让这条日志永远印同一个值、对定性无用（2026-11-22 review）。
        let mergedCount = -1;
        setMessages(prev => {
          if (!isCurrent()) return prev;
          const kept = prev.filter(t => !t._localId || (!confirmed.has(t._localId) && !echoSupersededByFetched(t, fetched)));
          const merged = applyLocalRecalledOverlay(
            applyStageOverlaysToMessages(
              settleEchoes<ChatItem>(mergeChatSource(kept, rows, source), outboxEntry),
              stageOverlayRef.current,
            ),
            readLocalRecalledTasksSync(localRecallScope),
          );
          conversations.put(token.key, merged);
          // Only server rows enter the bounded disk cache; never echoes or local attachments.
          rememberConversation(cfg.profileId, token.key, merged.filter(t => !t._localId) as unknown as Record<string, unknown>[]);
          mergedCount = merged.length;
          return sameChatMessages(prev, merged) ? prev : merged;
        });
        loadDiag.current.paintApplied(sequence, rows.length, mergedCount);
        recordChatLatestActivity(alias, latestChatMessage(rows), cfg.networkId);
        setLoaded(true);
      };
      let outgoing: Promise<void> | undefined;
      const results = await loadChatSources({
        // 只等入站（to_name=本 agent）先画：首屏不能被第二次请求拖慢（drives 的首屏/时延断言就是量这个）。
        tasks: () => withHardDeadline(fetchTasks(cfg, { ...params, includeExecution: !isFederatedChat }), 'chat tasks'),
        proactive: () => withHardDeadline(fetchChatUserMessages(cfg), 'chat user messages'),
        isCurrent,
        onTasks: data => {
          acceptExecution(isFederatedChat ? null : data.execution);
          const fetched = data.tasks ?? [];
          setQueuePage(returnPage(fetched, Date.now()));
          if (fetched.length < params.limit) setHasOlder(false);
          const rows = hubRowsRef.current = mergeNewestPage(hubRowsRef.current, fetched, params.limit);
          const confirmed = new Set(confirmedOutboxIds(outboxForAlias(alias), fetched));
          confirmed.forEach(outboxRemove);
          // 先画入站 + 上一轮已知的出站(同一 agent),出站行不再每轮刷新先消失再出现。
          const displayLimit = Math.max(rows.length, limitRef.current);
          paint('tasks', firstPaintRows(rows, outgoingCacheRef.current, alias, displayLimit), fetched, confirmed);
          // 出站（from_name=本 agent）再补一次：这些行 to_name 是别的节点，result 才是**对方回给它的**内容，
          // 只拉入站会让「节点回给它的那半」永远不出现。**不阻塞首屏**，回来后再合并重画一次。
          if (!chatForeground() || isFederatedChat) return;
          outgoing = fetchTasks(cfg, { from_name: alias, limit: params.limit, skipStats: true })
            .then(out => {
              if (!isCurrent()) return;
              const outgoingRows = mergeNewestPage(cachedOutgoing(outgoingCacheRef.current, alias), (out.tasks ?? []).filter(r => (r.from_name ?? '') === alias), params.limit);
              const hadOutgoing = cachedOutgoing(outgoingCacheRef.current, alias).length > 0;
              outgoingCacheRef.current = { alias, rows: outgoingRows };
              // 原来没有、现在也没有 → 不用重画;原来有、现在没了 → 照实重画(行确实不在了)。
              if (!outgoingRows.length && !hadOutgoing) return;
              const currentRows = hubRowsRef.current;
              paint('tasks', mergeConversationSides(currentRows, outgoingRows, Math.max(currentRows.length, limitRef.current)), fetched, confirmed);
            })
            .catch(() => { /* 出站补拉失败就保持入站视图，不清空已画内容 */ });
        },
        onProactive: data => paint('proactive', proactiveItemsForAgent(data.messages as any, alias, cfg.username)),
      });
      if (isCurrent()) {
        // First paint needn't wait, but unread acknowledgements still wait for both reads.
        if (!results[0]) { acceptExecution(null); setQueuePage(null); }
        if (results.every(Boolean)) setConversationReady(true);
        setLoaded(true);
      }
      loadDiag.current.loadSettled(sequence, Date.now() - startedAt,
        !requestGate.isCurrent(token) ? 'token' : !mountedRef.current ? 'unmounted' : sequence !== loadSequenceRef.current ? 'sequence' : 'none');
      void retryUnreadPersistFromPoll();
      primarySettled?.();
      await outgoing;
    },
    [cfg, alias, conversationKeyFor, beginExecution, localRecallScope],
  );
  const load = useCallback((limit: number) => rounds.run(() => readRound(limit), false), [rounds, readRound]);
  const tick = useCallback((first = false, primarySettled?: () => void) => rounds.tick(Math.max(limitRef.current, hubRowsRef.current.length),
    limit => chatForeground() ? readRound(limit, primarySettled) : Promise.resolve(), first), [rounds, readRound]);

  // Reset the lazy window when the chat target changes; usePoll does the
  // initial fetch + polling (fires fn() right after this effect → limit=PAGE).
  // PR3 判据C:同时把该会话的 outbox 未送达条目并回列表(上次 app 被杀时留下的)。
  // 恢复项带 _localId → :188 的 merge 会让它们在轮询重载中存活;_failed → 渲染成
  // 「未送达 · 点击重试」,retry 复用同一 id。#527:恢复项带回它的图(imagesForResend),
  // 否则重试只会发出「[附件] x.png」这行字。
  useEffect(() => {
    limitRef.current = PAGE;
    hubRowsRef.current = [];
    stageOverlayRef.current.clear();
    // #518: a 'pending' entry nobody in this process is sending (the app was killed mid-send, or the
    // instance that started it let go) would otherwise paint 「发送中…」 forever. It becomes 「未送达」;
    // the load below still retires it if the hub has its client_request_id.
    orphanedPendingIds(outboxForAlias(alias)).forEach(outboxMarkFailed);
    const restored = outboxForAlias(alias).map<ChatItem>((e) => {
      const { imgs, lost } = imagesForResend(e, outboxLiveImages(e.id), cfg.serverUrl);
      return {
        content: e.content, // 保持原文——重试发的就是它
        created_at: new Date(e.createdAt).toISOString(),
        _localId: e.id,
        _pending: e.state === 'pending',
        _failed: e.state === 'failed',
        ...(e.failReason ? { _failReason: e.failReason } : {}),
        ...(imgs.length ? { _imgs: imgs as ChatItem['_imgs'] } : {}),
        _restoredNoImage: lost > 0,
        _original: !!e.original,
        _priority: e.priority ?? 'normal',
      };
    });
    // Opening invalidates anything still in flight for the previous
    // conversation, then hands back this one's cached content.
    const token = requestGate.open(conversationKeyFor);
    const snapshot = conversations.open(conversationKeyFor);
    const restoredNewestFirst = restored.reverse(); // inverted 列表:新的在前
    if (snapshot && snapshot.messages.length > 0) {
      // Cached: show it in the same frame as the title change, then refresh in
      // the background. A spinner over content we already have is a downgrade.
      setMessages(applyLocalRecalledOverlay(mergeMessagesNewestFirst(restoredNewestFirst, snapshot.messages), readLocalRecalledTasksSync(localRecallScope)));
      setLoaded(true);
      setConversationReady(true);
    } else {
      // Nothing cached: an empty list plus loaded=false is the skeleton state.
      // Never carry the previous conversation's messages into this frame.
      setMessages(restoredNewestFirst);
      setLoaded(false);
      setConversationReady(false);
      // Cold start: paint this conversation's last-known hub rows from disk (swr-cache.ts) while
      // the live read is in flight. Only if the live read has not landed yet; not "ready" —
      // unread acks and focus-jumps wait for live data, a disk copy can be days old.
      void recallConversation<ChatItem>(cfg.profileId, conversationKeyFor).then(cached => {
        if (!cached || !requestGate.isCurrent(token) || !mountedRef.current || conversations.peek(conversationKeyFor)) return;
        setMessages(prev => applyLocalRecalledOverlay(mergeMessagesNewestFirst(prev, cached), readLocalRecalledTasksSync(localRecallScope)));
        setLoaded(true);
      });
    }
    setHasOlder(true);
    return () => {
      requestGate.close(token);
    };
  }, [load, alias, conversationKeyFor]);

  // 首屏 8 秒没画出来 → 显示「重试」（轮询在非前台/刚唤醒时不跑，手动重试必须能救回来）。
  useEffect(() => {
    if (loaded) { setLoadStalled(false); return; }
    const timer = setTimeout(() => setLoadStalled(true), 8000);
    return () => clearTimeout(timer);
  }, [loaded, alias]);

  // #518: echoes follow the outbox. Another ChatScreen instance (before a remount / a sidebar switch)
  // may finish the send that owns an echo shown here; re-derive 发送中 / 已送达 / 未送达 when it does.
  useEffect(() => subscribeOutbox(() => {
    if (!mountedRef.current) return;
    orphanedPendingIds(outboxForAlias(alias)).forEach(outboxMarkFailed);
    setMessages(prev => settleEchoes(prev, outboxEntry));
  }), [alias]);

  // Foreground-only message polling: 5s while visible, paused in background,
  // instant refresh on resume (shared hook). Reads the live window via limitRef.
  usePoll(tick, 5000, [tick], foreground);
  // 回复推送(reply-wake.ts):hub 的网络事件流一报「这个 agent 回复了」就立刻读,不等下一次 5 s 轮询。
  // 只是叫醒;内容照旧从同一个 /api/tasks 读。流不在 / 断了 / 漏了,轮询照旧兜底。
  const shownTaskIds = useRef<Set<string>>(new Set());
  shownTaskIds.current = new Set(messages.map(m => m.task_id).filter((id): id is string => !!id));
  useEffect(() => {
    if (!foreground) return;
    let live = true;
    const off = onConversationReply(cfg, alias, () => {
      void rounds.reply(async () => {
        if (live && chatForeground()) await readRound(limitRef.current);
      }).catch(() => {});
    }, { isShownTask: id => shownTaskIds.current.has(id) });
    return () => { live = false; off(); };
  }, [cfg, alias, rounds, readRound, foreground]);

  // #5998 / #6006 — 同条共享网络事件流上的 `task_stage` 推送：就地单调推进已送达 → 启动中 → 思考/工具/回复实时步骤，零额外轮询往返。
  useEffect(() => {
    if (!foreground) return;
    const off = onConversationTaskStage(cfg, alias, stage => {
      if (!mountedRef.current) return;
      if (stage.queueChanged) {
        void rounds.reply(async () => {
          if (mountedRef.current && chatForeground()) await readRound(limitRef.current);
        }).catch(() => {});
        return;
      }
      recordStageOverlay(stageOverlayRef.current, stage);
      if (recordRemoteTaskStageStep(localChatScope, stage.task_id, stage)) {
        setRemoteStepsVer(v => v + 1);
      }
      setMessages(prev => applyTaskStageToMessages(prev, stage));
    }, { isShownTask: id => shownTaskIds.current.has(id) });
    return off;
  }, [cfg, alias, localChatScope, foreground, rounds, readRound]);

  // #5998 — 仅在有 < 5 秒等待消息时预约单次唤醒，跨过 5 秒阈值后自动停表（零空闲轮询）。
  useEffect(() => {
    if (!foreground) return;
    const delay = nextSlowHintDelayMs(messages, waitingNowMs);
    if (delay === null) return;
    const timer = setTimeout(() => setWaitingNowMs(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [messages, waitingNowMs, foreground]);

  useEffect(() => {
    // 2026-09-17 Vincent:身份只查一次,走 RELAY 隧道那一次失败,整场会话都不知道
    // 「我是谁」——别人派给这个 agent 的任务全按占位身份显示成「我」。改成退避重试。
    let alive = true;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setStarterAccess('pending');
    const lookup = () => {
      fetchAuthMe(cfg)
        .then(data => {
          const username = data?.user?.username;
          if (!alive) return;
          setCurrentUserId(data?.user?.user_id);
          // current_network may be an object. Never pass the raw value to a chat or usage query.
          setFallbackNetworkId(pickDefaultNetworkId(data));
          const role = myNetworkRole(data, cfg.networkId || pickDefaultNetworkId(data));
          setStarterAccess(showsCanMessage(role) ? 'ready' : 'viewer');
          if (typeof username === 'string' && username.trim()) { setCurrentUsername(username.trim()); return; }
          schedule();
        })
        .catch(() => { if (alive) schedule(); });
    };
    const schedule = () => {
      attempt += 1;
      timer = setTimeout(lookup, nextIdentityRetryDelay(attempt));
    };
    lookup();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [cfg.serverUrl, cfg.token, cfg.networkId]);

  // #745:往上翻只拉「比已加载最老一条更早的一页」,接在末尾(inverted 列表的视觉顶部 ⇒ 当前可视区不跳)。
  const loadOlder = async () => {
    if (loadingOlder || !hasOlder || !loaded) return;
    const params = olderPageParams(alias, hubRowsRef.current);
    const token = requestGate.current();
    if (!params || !token) return;
    setLoadingOlder(true);
    try {
      const page = (await fetchTasks(cfg, params)).tasks ?? [];
      if (!requestGate.isCurrent(token) || !mountedRef.current) return;
      const { rows, added } = mergeOlderPage(hubRowsRef.current, page);
      hubRowsRef.current = rows;
      // Track display history and the minute calibration; ordinary ticks always use CHAT_PAGE.
      limitRef.current = Math.max(limitRef.current, rows.length);
      if (!olderPageHasMore(page.length, added)) setHasOlder(false);
      setMessages(prev => {
        const shown = new Set(prev.map(msgKey));
        const merged = applyLocalRecalledOverlay(
          mergeMessagesNewestFirst<ChatItem>([], [...prev, ...rows.slice(rows.length - added).filter(r => !shown.has(msgKey(r)))]),
          readLocalRecalledTasksSync(localRecallScope),
        );
        conversations.put(token.key, merged);
        return merged;
      });
    } finally {
      if (mountedRef.current) setLoadingOlder(false);
    }
  };

  const [attached, setAttached] = useState<PickedImage[]>([]);
  // 「原图」开关(微信式,默认关)。web/桌面在发送前按它压缩;原生端在选图时按它决定 picker quality。
  const [sendOriginal, setSendOriginal] = useState(false);
  const sendOriginalRef = useRef(sendOriginal);
  sendOriginalRef.current = sendOriginal;
  // 草稿区的轻提示(超过 9 张、超过 12MB…),2.5s 自动消失。
  const [composerNotice, setComposerNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!composerNotice) return;
    const timer = setTimeout(() => setComposerNotice(null), 2500);
    return () => clearTimeout(timer);
  }, [composerNotice]);
  // #5379 Phase 1 — 排队气泡一键置顶（每条任务独立幂等键与在途防重入，切会话重置）。
  const [bumpingTaskIds, setBumpingTaskIds] = useState<Record<string, boolean>>({});
  const [optimisticFrontIds, setOptimisticFrontIds] = useState<Set<string>>(() => new Set());
  const bumpingTaskIdsRef = useRef<Set<string>>(new Set());
  const frontRequestIdsRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    bumpingTaskIdsRef.current.clear();
    frontRequestIdsRef.current.clear();
    setBumpingTaskIds({});
    setOptimisticFrontIds(new Set());
  }, [cfg, alias]);
  const bumpQueuedTaskToFront = useCallback(async (taskId: string) => {
    const cleanId = taskId.trim();
    if (!cleanId || bumpingTaskIdsRef.current.has(cleanId)) return;
    const startedKey = visibleConversationKeyRef.current;
    bumpingTaskIdsRef.current.add(cleanId);
    setBumpingTaskIds(prev => ({ ...prev, [cleanId]: true }));
    const clientRequestId = stableFrontClientRequestId(cleanId, frontRequestIdsRef.current);
    try {
      const res = await bumpTaskToFront(cfg, cleanId, clientRequestId);
      if (!mountedRef.current || visibleConversationKeyRef.current !== startedKey) return;
      if (res.ok) {
        setOptimisticFrontIds(prev => {
          if (prev.has(cleanId)) return prev;
          const next = new Set(prev);
          next.add(cleanId);
          return next;
        });
        setMessages(prev => applyTaskFrontToMessages(prev, cleanId));
        hubRowsRef.current = applyTaskFrontToMessages(hubRowsRef.current, cleanId);
        return;
      }
      if (res.reason === 'already_started' || res.reason === 'not_queued' || res.reason === 'task_not_found') {
        setMessages(prev => clearTaskBumpableInMessages(prev, cleanId));
        hubRowsRef.current = clearTaskBumpableInMessages(hubRowsRef.current, cleanId);
        setComposerNotice(t(queueFrontFeedbackKey(res.reason)));
        void readRound(limitRef.current).catch(() => {});
        return;
      }
      setComposerNotice(t(queueFrontFeedbackKey(res.reason)));
    } finally {
      bumpingTaskIdsRef.current.delete(cleanId);
      if (mountedRef.current) {
        setBumpingTaskIds(prev => {
          if (!prev[cleanId]) return prev;
          const next = { ...prev };
          delete next[cleanId];
          return next;
        });
      }
    }
  }, [cfg, readRound]);
  // 手机 / 双栏的输入方式(微信式):键盘,或整条「按住 说话」。每台设备记住用户**点切换**选的那个;
  // 点语音草稿卡片切到键盘是临时状态(文字要给人改),不写回偏好 —— 下次进来还是用户选的语音模式。
  const [inputMode, setInputMode] = useState<ComposerInputMode>('keyboard');
  const focusAfterInsertRef = useRef(false);
  useEffect(() => { void loadComposerInputMode().then(setInputMode).catch(() => {}); }, []);
  // 点 ⌨ 切回键盘:切换那一刻拍下的选区,输入框挂上、focus 之后放回去(语音 → 键盘选区不丢)。
  const selectionAfterFocusRef = useRef<TextSelection | null>(null);
  const applyComposerTransition = (tr: ComposerModeTransition) => {
    if (tr.focusInput) focusAfterInsertRef.current = true;
    if (tr.mode) setInputMode(tr.mode);
    if (tr.mode && tr.persist) void saveComposerInputMode(tr.mode);
  };
  // 语音输入(按住说话):识别结果进草稿,不自动发送。🔴 大条松手后留在语音模式、不聚焦输入框
  // (owner:「按住说话之后，别直接把输入法弹出来」):文字插到「按住 说话」上方草稿卡片的选区(没点过卡片 =
  // 末尾),光标落在插入文字之后 → 连着按依次往后接;右格变「发送」。
  // 桌面麦克风:插到按下时冻结的光标处(选中了就替换),光标落在插入文字之后,焦点还给输入框。
  const insertVoiceText = (text: string) => {
    const source = voiceSourceRef.current;
    const frozen = selectionCaptureRef.current.take();
    const r = insertAtSelection(draftRef.current, text, voiceInsertTarget(source, frozen));
    if (!refocusAfterInsert(source)) {
      draftRef.current = r.value;
      setDraft(r.value);
      placeCursor(r.cursor);
      applyComposerTransition(afterRecognized());
      return;
    }
    draftRef.current = r.value;
    setDraft(r.value);
    placeCursor(r.cursor);
    mainComposerRef.current?.focus();
  };
  // 手机「按住 说话」浮层(微信式,VoiceHoldOverlay):铺满聊天页根视图;✕ / 文 两个圈的命中判定用浮层同一份几何。
  // 手指坐标是窗口坐标 → 减去根视图在窗口里的原点(按下时量一次,originProbe 是根视图左上角的 0×0 视图)。
  // (layout 本身在 voiceMode 算出来之后填,见下面 holdLayout。)
  const holdLayoutRef = useRef<HoldOverlayLayout | null>(null);
  const originProbeRef = useRef<View>(null);
  const rootOriginRef = useRef({ x: 0, y: 0 });
  const measureRootOrigin = () => originProbeRef.current?.measureInWindow((x, y) => { rootOriginRef.current = { x, y }; });
  const voice = useVoiceInput({
    cfg, suspended: callOpen || !fedPolicy.allowVoiceInput,
    onInsert: text => {
      insertVoiceText(text);
    },
    // admin 2026-11-25「你那个语音按住之后，你不能直接发出去啊？还是先得进输入框吧？要是有很多东西输错怎么办？」：
    // 保留豆包式蓝色光晕 / 波形 / 上移取消体验，但松手后一律先放进输入框/草稿让用户校对，不再直接发出去。
    // 手机:「说话时间太短」由浮层在屏幕中间提示(微信式),不再在输入区上方重复一条。
    onNotice: text => { if (holdLayoutRef.current && text === TOO_SHORT_NOTICE) return; setComposerNotice(text); },
    zoneAt: (pageX, pageY, prev) => {
      const l = holdLayoutRef.current;
      if (!l) return null;
      return holdZoneAt({ x: pageX - rootOriginRef.current.x, y: pageY - rootOriginRef.current.y }, l, prev);
    },
  });
  // 每个麦克风包一层:按下第一时间记来源(+ 冻结选区);上一句还在识别时不覆盖。
  const voiceHandlersFor = (source: VoiceSource) => withPressStart(
    voice.micHandlers,
    () => {
      // 网页 / 桌面 webview:直接读 textarea 的当前选区(选区事件是异步的,程序化改的选区可能根本不报);
      // 原生上 ref 不是 DOM 节点 → null → 用 onSelectionChange 跟踪到的值。
      // 语音模式挂着的是草稿卡片(大条插到它的选区),键盘模式 / 桌面是输入框。
      if (source === 'holdBar') measureRootOrigin();
      const host = hostSelection(source === 'holdBar' ? draftCardRef.current : mainComposerRef.current);
      if (host) selectionCaptureRef.current.track(host);
      voiceSourceRef.current = beginVoicePress(source, selectionCaptureRef.current);
    },
    () => voice.state.phase === 'idle',
  );
  // 桌面:点 🎤 开始 / 完成 ✓(Enter)/ 取消 ✕(Esc),走同一套麦克风处理(按下冻结光标处选区 → 插到光标处)。
  const desktopMicClick = () => {
    if (!fedPolicy.allowVoiceInput) return;
    const a = micClickAction(voice.state.phase);
    if (a === 'start') voiceHandlersFor('desktopMic').onResponderGrant(DESKTOP_CLICK_EVENT as unknown as GestureResponderEvent);
    else if (a === 'done') desktopVoiceDone();
  };
  const desktopVoiceDone = () => voice.micHandlers.onResponderRelease(DESKTOP_CLICK_EVENT as unknown as GestureResponderEvent);
  const desktopVoiceCancel = () => voice.micHandlers.onResponderTerminate();
  const voiceMode = !desktop && voice.available && inputMode === 'voice';
  // 面板盖住整个底部块(模型行 + 输入行) + 草稿卡片能长到的最高处(卡片在按住期间会显示光标处预览,不能从面板上方露出来)。
  // 模型行在输入行上面(admin 2026-11-10),所以从底部块顶端算,不从输入行算。
  const holdCoverTop = inputRowTop > 0 ? composerFooterTop - (showVoiceDraftCard(voiceMode, draft) ? VOICE_DRAFT_CARD_BLOCK_MAX : 0) : undefined;
  // 只在手机(安卓 / iOS / 折叠屏双栏)画;桌面(含窄到 phone 布局的桌面窗口)永远不画,见 holdOverlayApplies。
  const holdOverlayOn = holdOverlayApplies({ desktop, os: Platform.OS, userAgent: Platform.OS === 'web' ? String((globalThis as any).navigator?.userAgent ?? '') : '' });
  const holdLayout = holdOverlayOn && paneWidth > 0 && rootHeight > 0 ? holdOverlayLayout(paneWidth, rootHeight, composerInset, holdCoverTop) : null;
  holdLayoutRef.current = holdLayout;
  // 微信式输入行(composer-row-layout.ts):输入超过 3 行 → 左上角 ⤢ 打开全屏编辑(同一份草稿)。
  const [fullEditorOpen, setFullEditorOpen] = useState(false);
  const fullEditorEvent = (event: FullEditorEvent): boolean => {
    const t = nextFullEditor(fullEditorOpen, event);
    // 全屏编辑器里改过的草稿,主输入框的选区已不可信 → 当作光标在末尾。
    if (fullEditorOpen && !t.open) selectionCaptureRef.current.reset();
    setFullEditorOpen(t.open);
    return t.handled;
  };
  const [inputContentHeight, setInputContentHeight] = useState<number | undefined>(undefined);
  // Smallest content height seen = one line (the empty input reports it on mount).
  const oneLineHeightRef = useRef<number | undefined>(undefined);
  const onInputContentSize = (h: number) => {
    if (!(h > 0)) return;
    if (oneLineHeightRef.current === undefined || h < oneLineHeightRef.current) oneLineHeightRef.current = h;
    setInputContentHeight(h);
  };
  const inputLines = composerLineCount(draft, inputContentHeight, oneLineHeightRef.current);
  useEffect(() => {
    fullEditorEvent('conversationChanged');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alias]);
  const voiceBusy = voice.state.phase !== 'idle';
  const globalCall = useGlobalCall();
  const chatNodeIdRef = useRef<string | null>(null);
  const requestOpenCall = (open: boolean) => {
    if (!open) { setCallOpen(false); return; }
    const conflict = globalCall.getConflict(cfg, alias, chatNodeIdRef.current);
    if (conflict) {
      globalCall.requestSwitchCall({
        currentAlias: conflict.currentAlias,
        targetAlias: alias,
        onConfirm: () => setCallOpen(true),
        onCancel: () => setVideoRequested(false),
      });
      return;
    }
    setCallOpen(true);
  };
  const { collapsed, setCollapsed, showAgentCall } = useCallHeader(voiceBusy, desktop, callOpen, requestOpenCall);
  // 按住大条期间:流式中间结果在草稿卡片的光标处预览(只画,不进草稿;终稿松手后替换它)。
  // 预览期间卡片的选区受控跟着预览走,卡片报上来的选区不记(那是预览文字里的位置,不是草稿里的)。
  const draftCardPreview = voiceMode && voiceBusy && voiceSourceRef.current === 'holdBar'
    ? previewAtSelection(draft, voice.interim, selectionCaptureRef.current.peek().frozen)
    : null;
  // 一句结束(插入 / 取消 / 失败):卡片回到草稿,选区放回跟踪到的那个(插入了 = 插入文字之后,见 placeCursor)。
  const wasVoiceBusyRef = useRef(false);
  useEffect(() => {
    const was = wasVoiceBusyRef.current;
    wasVoiceBusyRef.current = voiceBusy;
    if (!was || voiceBusy || !voiceMode) return;
    placeSelection(selectionAcrossModeSwitch(selectionCaptureRef.current.peek().live, draftRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceBusy]);
  // 点 ⌨ 切回键盘:TextInput 这一帧才重新挂上,挂上之后再 focus,再把切换时的选区放回去。
  useEffect(() => {
    if (voiceMode || !focusAfterInsertRef.current) return;
    focusAfterInsertRef.current = false;
    const keep = selectionAfterFocusRef.current;
    selectionAfterFocusRef.current = null;
    const id = setTimeout(() => {
      mainComposerRef.current?.focus();
      if (keep) placeSelection(keep);
    }, 30);
    return () => clearTimeout(id);
  }, [voiceMode]);
  const toggleInputMode = () => {
    const next = toggleComposerInputMode(inputMode);
    // 切换的那一刻拍下选区:草稿卡片 ↔ 输入框是同一份草稿,选区原样带过去(新挂上的那个先报的默认选区不算)。
    const keep = selectionAcrossModeSwitch(selectionCaptureRef.current.peek().live, draftRef.current);
    setInputMode(next);
    void saveComposerInputMode(next);
    placeSelection(keep);
    if (next === 'voice') {
      if (plusOpenRef.current) plusEvent('toggle'); // ＋ 面板收起
      mainComposerRef.current?.blur();
      Keyboard.dismiss();
    } else {
      selectionAfterFocusRef.current = keep;
      focusAfterInsertRef.current = true;
    }
  };
  const attachedRef = useRef<PickedImage[]>([]);
  attachedRef.current = attached;
  // #632 选了还没发的附件:按会话留在本次运行的内存里(切走再回来还在;重启不保留,见 composer-drafts.ts)。
  useLayoutEffect(() => {
    const restored = takeDraftAttachments(composerDraftKey);
    attachedRef.current = restored;
    setAttached(restored);
    return () => stashDraftAttachments(composerDraftKey, attachedRef.current);
  }, [composerDraftKey]);
  // 选择顺序即发送顺序:addToDraft 只追加、不排序;超出 9 张图 / 20 个附件的部分被拒并提示。
  const appendAttachments = useCallback((incoming: PickedImage[]) => {
    if (!incoming.length) return;
    const result = addToDraft(attachedRef.current, incoming);
    result.rejected.forEach(releasePhotoAttachment);
    attachedRef.current = result.next;
    setAttached(result.next);
    // 超限的图片在发送前仍可按原图开关压缩，不在此预拦截；视频/文件等不可压缩附件直接前置提示（#6144）。
    const maxBytes = isTauriDesktop() && localAttachmentEnvRef.current.isLocal && localAttachmentEnvRef.current.nodeId
      ? MAX_LOCAL_STAGE_BYTES
      : effectiveHubUploadMaxBytes(getHubStorageSnapshot());
    const oversize = checkPickedOversize(
      result.accepted,
      maxBytes,
      img => willCompressBeforeUpload(img, { original: sendOriginalRef.current, platform: Platform.OS }),
    );
    const oversizeMsg = oversize.first
      ? t(oversize.first.isVideo ? 'chat.videoOversizeNotice' : 'chat.oversizeNotice', {
          name: oversize.first.fileName,
          size: oversize.first.sizeMb,
          limit: oversize.first.limitMb,
        })
      : null;
    if (oversizeMsg) {
      setComposerNotice(result.notice ? `${result.notice} · ${oversizeMsg}` : oversizeMsg);
      if (!desktop && oversize.first?.isVideo) {
        Alert.alert(t('chat.videoOversizeTitle'), oversizeMsg);
      }
    } else if (result.notice) {
      setComposerNotice(result.notice);
    }
  }, [desktop]);
  const appendAttachment = useCallback((next: PickedImage) => appendAttachments([next]), [appendAttachments]);
  const [annotatingDraft, setAnnotatingDraft] = useState<PickedImage | null>(null);
  const removeAttachment = useCallback((uri: string) => {
    const { next, removed } = removeFromDraft(attachedRef.current, uri);
    releasePhotoAttachment(removed);
    setAnnotatingDraft(cur => (cur?.uri === uri ? null : cur));
    attachedRef.current = next;
    setAttached(next);
  }, []);
  const replaceAttachment = useCallback((originalUri: string, annotated: PickedImage) => {
    const result = Platform.OS === 'web' ? annotated : { ...annotated, preserveImageBytes: true };
    const { next, replaced } = replaceDraftAttachment(attachedRef.current, originalUri, result);
    if (!replaced && !next.some(item => item.uri === annotated.uri)) releasePhotoAttachment(annotated);
    if (replaced && replaced.uri !== annotated.uri) {
      releasePhotoAttachment(replaced);
    }
    attachedRef.current = next;
    setAttached(next);
  }, []);
  // 原图关闭的图在上传前才压缩(原生 expo-image-manipulator / web canvas),这里不按原始体积拦它。
  const willCompressLater = useCallback(
    (img: PickedImage) => willCompressBeforeUpload(img, { original: sendOriginal, platform: Platform.OS }),
    [sendOriginal],
  );
  // 原图开关在发送时才生效:选图一律取原字节,所以切换对草稿里已有的图同样有效。
  const toggleSendOriginal = () => setSendOriginal(value => !value);

  // React Native Web does not expose clipboard files through TextInput's
  // onChangeText. Listen at the window while this chat is mounted so Ctrl+V
  // (Windows/Linux) and Cmd+V (macOS) can reuse the normal attachment flow.
  // Text-only pastes are deliberately untouched.
  // 剪贴板里有几个文件就收几个(desktop-file-intake.ts,与「＋」和拖放同一个出口)。
  useEffect(() => {
    if (!(desktop || isTauriDesktop()) || !fedPolicy.allowAttachments || typeof window === 'undefined') return;
    const onPaste = (event: ClipboardEvent) => {
      const pasted = attachmentsFromClipboard(event.clipboardData?.items);
      if (!pasted.length) return;
      event.preventDefault();
      appendAttachments(pasted);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [appendAttachments, desktop, fedPolicy.allowAttachments]);
  // 桌面:把文件拖进聊天区(整个会话窗格,不只是输入框)= 加进草稿。拖的是文字 / 链接不接。
  // Tauri 窗口要关掉原生拖放(tauri.conf.json / desktop-chat-menu.ts 的 dragDropEnabled: false),
  // 否则系统拖进来的文件被 Tauri 截走,网页里收不到 drop。
  const [dropActive, setDropActive] = useState(false);
  useEffect(() => {
    const doc = (globalThis as any).document;
    if (!desktop || !fedPolicy.allowAttachments || !doc?.addEventListener) return;
    let clear: ReturnType<typeof setTimeout> | null = null;
    const inPane = (event: DragEvent) => !!(event.target as Element | null)?.closest?.('[data-testid="chat-pane"]');
    const onOver = (event: DragEvent) => {
      if (!transferHasFiles(event.dataTransfer) || !inPane(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setDropActive(true);
      if (clear) clearTimeout(clear);
      clear = setTimeout(() => setDropActive(false), 200);
    };
    const onDrop = (event: DragEvent) => {
      if (!inPane(event)) return;
      const files = filesFromTransfer(event.dataTransfer);
      if (!files.length) return;
      event.preventDefault();
      setDropActive(false);
      appendAttachments(attachmentsFromFiles(files));
    };
    doc.addEventListener('dragover', onOver);
    doc.addEventListener('drop', onDrop);
    return () => {
      if (clear) clearTimeout(clear);
      doc.removeEventListener('dragover', onOver);
      doc.removeEventListener('drop', onDrop);
    };
  }, [appendAttachments, desktop, fedPolicy.allowAttachments]);
  // 图片预览(ImageViewer.tsx):同一条消息的全部图片 + 当前第几张。null = 未打开。
  // 预览层带「下载原图」(多图方格里放不下那一行)。
  // #5916 — 裸文件引用 / 缺失扩展名附件的 Hub 元数据解析（按账号/网络严格隔离，不下载文件体）
  const attachmentMetaScope = attachmentMetadataScope({
    serverUrl: cfg.serverUrl,
    token: cfg.token,
    networkId: cfg.networkId,
    profileId: cfg.profileId,
  });
  const attachmentMetaVersion = useSyncExternalStore(
    subscribeAttachmentMetadata,
    getAttachmentMetadataVersion,
    getAttachmentMetadataVersion,
  );
  const enrichAttachments = (views: AttachmentView[]): AttachmentView[] => {
    void attachmentMetaVersion;
    return applyAttachmentMetadata(views, attachmentMetaScope);
  };
  const [ipcReplyAttachmentsVer, setIpcReplyAttachmentsVer] = useState(0);
  void ipcReplyAttachmentsVer;
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const viewerEnv = { os: Platform.OS, tauri: !!(globalThis as any).__TAURI_INTERNALS__ };
  const galleryOf = (views: AttachmentView[]): ViewerImage[] =>
    enrichAttachments(views).map(a => viewerImageFor(a, viewerEnv)).filter((v): v is ViewerImage => !!v);
  // 2026-09-27 Vincent:桌面端点图不再盖住整个主窗口,开独立的「图片预览」窗口(image-window.ts),
  // ←/→ 走整个会话的图片;手机端和纯网页仍是上面的全屏 ImageViewer。开窗失败 → 退回 ImageViewer。
  const openViewer = (gallery: ViewerImage[], key: string, resolvedUri?: string) => {
    if (!gallery.some(g => g.key === key)) {
      const matched = messages
        .flatMap(item => [
          ...(item._proactive ? [] : sentAttachmentViews(item, cfg.serverUrl)),
          ...replyAttachmentViews(item, cfg.serverUrl),
        ])
        .find(v => v.key === key);
      const localFile = matched ? localFileRefFor(matched) : undefined;
      const action = resolveLocalOnlyImageOpenAction({
        key,
        name: matched?.name ?? 'image',
        mime: matched?.mime,
        resolvedUri,
        hasLocalFile: Boolean(localFile),
      });
      if (action.kind === 'in_app_viewer') {
        setViewer({ images: [action.image], index: 0 });
        return;
      }
      if (action.kind === 'open_local_file' && localFile) {
        void openLocalNodeFile(localFile.cfg, localFile.nodeId, localFile.relPath).catch(() => undefined);
        return;
      }
    }
    const hasEditable = gallery.some(g => g.editable);
    // messages 是倒序(最新在前);会话图库按从旧到新、每条先发出的气泡再回复气泡。
    const conversation = hasEditable
      ? []
      : conversationGallery([...messages].reverse().map(item => galleryOf([
          ...(item._proactive ? [] : sentAttachmentViews(item, cfg.serverUrl)),
          ...replyAttachmentViews(item, cfg.serverUrl),
        ])));
    const inAppGallery = !hasEditable && conversation.some(g => g.key === key) ? conversation : gallery;
    const inApp = openGallery(inAppGallery, key, resolvedUri);
    if (imagePreviewSurface(viewerEnv) !== 'window' || hasEditable) { setViewer(inApp); return; }
    const payload = imageWindowPayload({
      conversation,
      message: gallery,
      tappedKey: key,
      profileId: cfg.profileId,
      serverUrl: cfg.serverUrl,
      title: alias,
      now: Date.now(),
    });
    if (!payload) { setViewer(inApp); return; }
    void openImageWindow(payload, { measureUri: resolvedUri }).then(ok => { if (!ok) setViewer(inApp); });
  };
  const attachmentViewerScope = `${conversationKeyFor}::${attachmentCacheScope(cfg.serverUrl, cfg.token)}`;
  // A blob: URL (Tauri web) and a file: URI (native) both identify bytes that
  // were fetched under the previous credentials. Closing the parent modal is
  // part of the auth boundary; resetting only the child thumbnail would leave
  // those already-open bytes visible after a profile/Hub/conversation switch.
  useEffect(() => setViewer(null), [attachmentViewerScope]);
  // 独立的图片预览窗口同理:本窗口的账号/Hub/凭据一变,它拿那个账号取来的图就不能再挂着。
  const credentialScope = attachmentCacheScope(cfg.serverUrl, cfg.token);
  const shownAccount = useRef({ scope: credentialScope, profileId: cfg.profileId, serverUrl: cfg.serverUrl });
  useEffect(() => {
    const previous = shownAccount.current;
    if (previous.scope === credentialScope) return;
    shownAccount.current = { scope: credentialScope, profileId: cfg.profileId, serverUrl: cfg.serverUrl };
    void closeImageWindowFor(previous);
  }, [credentialScope]);
  // #5916 — 为当前会话里缺文件名/缺扩展名/缺 MIME 的同源 Hub 裸文件引用做去重元数据补齐（/direct 优先，旧 Hub 回退 HEAD）
  useEffect(() => {
    const targets: Array<{ fileId: string; sourceUrl?: string }> = [];
    for (const item of messages) {
      const views = [
        ...(item._proactive ? [] : sentAttachmentViews(item, cfg.serverUrl)),
        ...replyAttachmentViews(item, cfg.serverUrl),
      ];
      for (const v of views) {
        if (!v.localOnly && !isSyntheticLocalFileId(v.key) && needsAttachmentMetadata(v)) {
          targets.push({ fileId: v.key, sourceUrl: v.uri });
        }
      }
    }
    if (!targets.length) return;
    void prefetchAttachmentMetadata({
      cfg: {
        serverUrl: cfg.serverUrl,
        token: cfg.token,
        networkId: cfg.networkId,
        profileId: cfg.profileId,
      },
      items: targets,
      fetchImpl: appFetch,
    });
  }, [messages, cfg.serverUrl, cfg.token, cfg.networkId, cfg.profileId]);
  // 更像微信·round-2: 长按气泡的动作菜单(引用/删除)。null = 未打开。
  const [menuFor, setMenuFor] = useState<(MessageSelection & { selectedRange?: Range }) | null>(null);
  // 菜单接管焦点时 WebView 可能不再绘制原生选区。临时高亮跟随原文排版，不拆分文本节点。
  useLayoutEffect(() => {
    const range = menuFor?.selectedRange;
    if (!range || range.collapsed) return;
    // WebKit 回退字体有时能绘制字形，却没有选区行高，此时连 ::highlight 的底色也会丢失。
    // 只在测不到选区时为这段文字补充具名字体，正常选区沿用原字体。
    const node = range.commonAncestorContainer;
    const host = node instanceof HTMLElement ? node : node.parentElement;
    const fallback = host && !range.getClientRects().length ? host : null;
    const originalFont = fallback?.style.fontFamily ?? '';
    if (fallback) {
      fallback.style.fontFamily = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "WenQuanYi Zen Hei", "DejaVu Sans", sans-serif';
      if (!range.getClientRects().length) {
        fallback.style.fontFamily = originalFont;
        return;
      }
    }
    const style = document.createElement('style');
    const paint = 'background-color: #2563eb; color: white;';
    // 旧版 WebView 仍可使用 ::selection。分开写，避免未知伪元素使整条规则失效。
    style.textContent = `[data-message-key]::selection, [data-message-key] *::selection {${paint}}
      ::highlight(anet-message-selection) {${paint}}`;
    document.head.appendChild(style);
    const registry = globalThis.CSS?.highlights;
    const mark = registry && typeof Highlight === 'function' ? new Highlight(range) : null;
    if (mark) registry.set('anet-message-selection', mark);
    return () => {
      if (fallback) fallback.style.fontFamily = originalFont;
      if (mark && registry.get('anet-message-selection') === mark) registry.delete('anet-message-selection');
      style.remove();
    };
  }, [menuFor?.selectedRange]);
  // 0.2.78 Vincent:「右键的效果和微信对齐」—— 桌面端菜单落在光标处(微信桌面端就是这样),
  // 触摸端仍是底部 action sheet。null = 用底部 sheet。
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  // 鼠标 + 键盘(pointer-ui.ts):Tauri 壳里任何窗口宽度都是。右键 / 悬停「⋯」开锚定菜单,
  // 不挂长按 —— 桌面上按住鼠标是在拖选文字,不该冒出手机的底部 action sheet。
  const pointer = pointerUi(desktop);
  // 分离聊天窗:页头 = 标题栏(整行拖动 + 给红黄绿灯 / – □ × 让位);其余场景是空对象,页头不变。
  const headerChrome = popoutHeaderChrome(windowChrome, spacing.lg);
  // macOS 分离聊天窗:红黄绿灯在左上角,把头像+名字居中到页头正中,并按左右占用差补齐对称留白。
  const centerHeaderIdentity = popoutHeaderCentersIdentity(windowChrome);
  useEffect(() => {
    if (!fedPolicy.allowAttachments && attachedRef.current.length) {
      attachedRef.current.forEach(releasePhotoAttachment);
      attachedRef.current = [];
      setAttached([]);
    }
  }, [fedPolicy.allowAttachments]);
  // A narrow Tauri window uses the phone layout but still has desktop controls.
  const showHeaderCall = showHeaderCallEntry(pointer) && fedPolicy.allowVoiceCall;
  const callEntry = callEntryLayout(desktop, !!windowChrome, paneWidth || windowWidth, spacing.md, ds(100), showHeaderCall);
  const headerContentWidth = callEntry.remaining;
  const trailingWidth =
    (callEntry.button > 0 ? callEntry.button : 0) +
    (!moreInToolRail ? HEADER_MORE_WIDTH : 0) +
    (callEntry.button > 0 && !moreInToolRail ? spacing.md : 0);
  const centerHeaderBalance = popoutHeaderCenterBalanceRight(
    windowChrome,
    spacing.lg,
    trailingWidth,
    spacing.md,
  );
  // When both controls outgrow the Mac traffic-light inset, balance the other side.
  const centerHeaderLeft = centerHeaderIdentity
    ? Math.max(0, trailingWidth + spacing.md + spacing.lg - (headerChrome.style?.paddingLeft ?? 0)) : 0;
  // 放大阅读:单条消息的全屏可选中视图(我们的代码块很长,气泡里读不完)。
  const [expandFor, setExpandFor] = useState<MessageSelection | null>(null);
  // #537 手机长按 = 就地选区 + 微信式浮动菜单(MessageSelectOverlay)。null = 没在选。
  const [selectFor, setSelectFor] = useState<(MessageSelectTarget & { selection: MessageSelection }) | null>(null);
  // 长按时要量气泡在窗口里的位置:每个气泡 View 按「消息键:sent|reply」登记。回调按键缓存,滚动重渲染不反复解绑。
  const bubbleViews = useRef(new Map<string, View>());
  const bubbleRefFns = useRef(new Map<string, (el: View | null) => void>());
  const bubbleRef = (key: string) => {
    let fn = bubbleRefFns.current.get(key);
    if (!fn) {
      fn = (el: View | null) => { if (el) bubbleViews.current.set(key, el); else bubbleViews.current.delete(key); };
      bubbleRefFns.current.set(key, fn);
    }
    return fn;
  };
  // 换了会话(双栏里点了别人)选区层与多选模式不能挂着上一个会话的状态。
  useEffect(() => {
    setSelectFor(null);
    setSelectionMode(false);
    setSelectedKeys([]);
  }, [conversationKeyFor]);
  const openSelect = (bubbleKey: string, selection: MessageSelection, tone: MessageSelectTarget['tone']) => {
    const el = bubbleViews.current.get(bubbleKey) as unknown as { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void } | undefined;
    // 量不到(极少:气泡刚被回收)就退回原来的底部菜单,长按至少有反应。
    if (!el?.measureInWindow) { setMenuFor({ ...selection, kind: tone }); return; }
    el.measureInWindow((x, y, width, height) => {
      if (!(width > 0 && height > 0)) { setMenuFor({ ...selection, kind: tone }); return; }
      setSelectFor({ rect: { x, y, width, height }, raw: selection.text, tone, selection: { ...selection, kind: tone } });
    });
  };
  // 光标定位的菜单要夹在窗口内,否则贴右/贴底时会被切掉。
  const { width: menuWindowWidth, height: menuWindowHeight } = useWindowDimensions();
  // 多选:进入后气泡带复选框,底栏给转发/删除。
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  // 微信式引用:选中「引用」后不往输入框塞文字,而是在输入框上方挂一条引用条(可 ×),发送时拼成
  // 「@作者: 文本」前缀;对方气泡下方渲染成灰色引用条。null = 没在引用。
  const [quote, setQuote] = useState<QuoteRef | null>(null);
  // 复制消息(Vincent 2026-09-16):动作菜单里的「复制」+ 桌面端悬停气泡时右上角的复制按钮。
  // 复制成功后底部居中出一个「已复制」小 pill,1.4s 自动消失。
  const [copiedAt, setCopiedAt] = useState<number | null>(null);
  // 悬停只认 DOM 的 mouseenter / mouseleave(移到子元素上不算离开)。RN-web Pressable 的 onHoverOut 不行:
  // 它带 contain,指针一进气泡里的「复制 / ⋯」这两个嵌套 Pressable 就判外层「离开」→ 按钮被卸掉,永远点不到。
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  // 悬停「⋯」:菜单落在给定点(和右键同一个锚定菜单)。
  const openMenuAt = (at: { x: number; y: number }, selection: MessageSelection) => { setMenuAt(at); setMenuFor(selection); };
  const copyMessage = (text: string) => copyValue(copyTextOf(text));
  // 原样复制(选中内容 / 选择视图的全文):不再过 copyTextOf,那会把以「」开头的选区当引用行剥掉。
  const copyValue = async (value: string) => {
    if (!value) return;
    try {
      await Clipboard.setStringAsync(value);
    } catch {
      // RN Web / 旧 WebView 没有原生剪贴板时退回浏览器 API
      try { await (globalThis as any).navigator?.clipboard?.writeText?.(value); } catch { return; }
    }
    setCopiedAt(Date.now());
  };
  useEffect(() => {
    if (copiedAt === null) return;
    const timer = setTimeout(() => setCopiedAt(null), COPIED_TOAST_MS);
    return () => clearTimeout(timer);
  }, [copiedAt]);
  const [forwardFor, setForwardFor] = useState<MessageSelection | null>(null);
  // 多选转发:一批消息按时间顺序逐条转发。每条仍走各自的 beginForward(操作键含正文哈希),
  // 所以去重/fail-closed 语义与单条完全一致;**第一条失败即停**,剩下的不发。
  const [forwardBatch, setForwardBatch] = useState<MessageSelection[] | null>(null);
  const [forwardProgress, setForwardProgress] = useState<string | null>(null);
  const [forwardUiOwner, setForwardUiOwner] = useState<string | null>(null);
  const [forwardTargets, setForwardTargets] = useState<Session[]>([]);
  const [forwardQuery, setForwardQuery] = useState('');
  const [forwardingTo, setForwardingTo] = useState<string | null>(null);
  const forwardingRef = useRef(false);
  const forwardOperationKeyRef = useRef<string | null>(null);
  const [forwardAmbiguous, setForwardAmbiguous] = useState(false);
  const [sendConfirmation, setSendConfirmation] = useState<SendConfirmation | null>(null);
  // 成功且送达如你所愿时这里是 null,于是什么都不渲染 —— 气泡角上的「已送达 ✓」
  // 已经说过一次了。
  const sendNotice = sendConfirmation ? sendNoticeFor(sendConfirmation, alias) : null;

  // ChatScreen is reused while navigating between aliases. A confirmation is
  // scoped to the conversation where that write completed, never the next one.
  useEffect(() => {
    setSendConfirmation(null); setForwardFor(null); setForwardUiOwner(null); setForwardingTo(null); setForwardAmbiguous(false);
    // app#166 —— 快速切换会话时,上一个 Agent 的搜索结果一条都不能留下。
    setSearchOpen(false); setSearchQuery(''); setSearchHits([]); setSearchCurrent(-1); setSearchLoading(false); setSearchFailed(false);
    searchPagesRef.current = 0; savedOffsetRef.current = null; setHighlight(null);
    setOpenExchanges(new Set());
  }, [conversationKeyFor]);

  // app#166 —— 搜索:先在已加载历史里找;没命中就向 hub 要更早的页(有上限),结果只认当前会话。
  const searchable = visibleMessages.map(m => ({
    key: msgKey(m),
    text: [displayFederatedText(m.content), displayFederatedText(m.result ?? m.reply)].filter(Boolean).join('\n'),
    sender: resolveSender(m, currentUsername).alias,
    createdAt: m.created_at,
  }));
  useEffect(() => {
    if (!searchOpen || searchTab !== 'messages') return;
    const startedKey = conversationKeyFor;
    const hits = searchItems(searchable, searchQuery);
    setSearchHits(hits);
    setSearchCurrent(prev => (hits.length === 0 ? -1 : Math.min(Math.max(prev, 0), hits.length - 1)));
    if (!shouldLoadOlderForSearch({ hits: hits.length, hasOlder, pagesLoaded: searchPagesRef.current, maxPages: SEARCH_MAX_OLDER_PAGES })) {
      setSearchLoading(false);
      return;
    }
    if (loadingOlder) return; // 上一页还在路上;它落地后 messages 变化会再进这里
    let cancelled = false;
    setSearchLoading(true);
    setSearchFailed(false);
    (async () => {
      try {
        searchPagesRef.current += 1;
        await loadOlder();
      } catch {
        if (!cancelled && !isStaleSearch(startedKey, visibleConversationKeyRef.current)) setSearchFailed(true);
      } finally {
        if (!cancelled && !isStaleSearch(startedKey, visibleConversationKeyRef.current)) setSearchLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen, searchTab, searchQuery, visibleMessages, hasOlder, conversationKeyFor]);

  const openSearch = (initialTab: ChatSearchTab = 'messages') => {
    savedOffsetRef.current = lastOffsetRef.current;
    searchPagesRef.current = 0;
    setSearchFailed(false);
    setSearchTab(initialTab);
    setSearchOpen(true);
    setTimeout(() => searchInputRef.current?.focus(), 50);
  };
  const closeSearch = () => {
    setSearchOpen(false);
    setSearchTab('messages');
    setSearchQuery(''); setSearchHits([]); setSearchCurrent(-1); setSearchLoading(false); setSearchFailed(false);
    // 关闭搜索回到同一会话、同一滚动位置。
    const saved = savedOffsetRef.current;
    if (saved !== null) {
      setTimeout(() => listRef.current?.scrollToOffset({ offset: saved, animated: false }), 0);
      savedOffsetRef.current = null;
    }
  };
  const locateSearchMediaMessage = (key: string) => {
    savedOffsetRef.current = null;
    closeSearch();
    locateKey(key);
  };
  const searchMediaIndex = useMemo(() => {
    if (!searchOpen) return { files: [], media: [], links: [], senders: [] };
    void attachmentMetaVersion;
    void ipcReplyAttachmentsVer;
    const source: ChatSearchSourceMessage[] = visibleMessages.map(m => {
      const sender = resolveSender(m, currentUsername);
      const replyOutgoing = isOutgoingRow(m, alias) && !m._proactive;
      return {
        key: msgKey(m),
        sentText: displayFederatedText(m.content),
        replyText: displayFederatedText(m.result ?? m.reply),
        metaJson: (m as any).meta_json,
        sentAttachments: enrichAttachments(sentAttachmentViews(m, cfg.serverUrl)),
        replyAttachments: enrichAttachments(replyAttachmentViews(m, cfg.serverUrl)),
        sentSenderName: sender.isCurrentUser ? t('chat.me') : sender.alias,
        sentIsCurrentUser: sender.isCurrentUser,
        replySenderName: replyOutgoing ? outgoingReplyAuthor(m, alias) : alias,
        createdAt: m.created_at,
        replyCreatedAt: m.completed_at ?? m.created_at,
        recalled: isRecalledTask(m),
      };
    });
    return extractChatSearchIndex({ messages: source, serverUrl: cfg.serverUrl, peerAlias: alias });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen, visibleMessages, cfg.serverUrl, alias, currentUsername, attachmentMetaVersion, ipcReplyAttachmentsVer, attachmentMetaScope]);
  const retrySearchOlder = () => {
    setSearchFailed(false);
    searchPagesRef.current = Math.max(0, searchPagesRef.current - 1);
    setSearchQuery(q => q); // 触发 effect 重跑
    setHighlightTick(t => t + 1);
  };
  // 用 key 找**当前** messages 里的下标(列表可能在结果算出后又长了),滚过去并高亮 2 秒。
  // 搜索定位和回复引用条点击共用。
  // align 'top'(「去会话」落到那一条):消息顶边对齐可视区顶边 —— 定时任务的回复常常比一屏还高,居中会把回复的
  // 开头推到屏幕外面。列表是 inverted 的,viewPosition 1 = 视觉上的顶边。搜索 / 引用条仍居中。
  const locateViewPosRef = useRef(0.5);
  const scrollToKey = (key: string, viewPosition: number, animated = true) => {
    const index = visibleMessages.findIndex(m => msgKey(m) === key);
    if (index < 0) return false;
    locateViewPosRef.current = viewPosition;
    listRef.current?.scrollToIndex({ index, animated, viewPosition });
    return true;
  };
  const flashMessage = useCallback((key: string) => {
    setHighlight({ key, at: Date.now() });
    // 远处的目标要先滚过去(还没量到布局时 onScrollToIndexFailed 再补一次):滚完再从头计 2 秒,
    // 不然人看到它的时候高亮已经过了一大半(#463 量到:落地后只亮了 0.5 秒)。
    setTimeout(() => setHighlight(h => (h && h.key === key ? { key, at: Date.now() } : h)), LOCATE_SETTLE_MS);
    setTimeout(() => setHighlightTick(t => t + 1), LOCATE_SETTLE_MS + 2100);
  }, []);
  const locateKey = (key: string, align: 'center' | 'top' = 'center') => {
    if (scrollToKey(key, align === 'top' ? 1 : 0.5)) flashMessage(key);
  };
  const locateHit = (i: number) => {
    const hit = searchHits[i];
    if (!hit) return;
    setSearchCurrent(i);
    locateKey(hit.key);
  };
  const stepSearch = (dir: 'older' | 'newer') => {
    const next = stepHit(searchCurrent, searchHits.length, dir);
    if (next >= 0) locateHit(next);
  };
  // Android 返回键:先关搜索,不退出会话。
  useEffect(() => {
    if (!searchOpen || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeSearch(); return true; });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen]);
  useEffect(() => {
    if (!searchOpen || Platform.OS !== 'web' || !isHarmonyShell()) return;
    return registerHarmonyBackHandler(() => { closeSearch(); return true; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen]);
  // Android / Harmony 返回键:多选模式下先退出多选,不退出会话。
  useEffect(() => {
    if (!selectionMode || searchOpen || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { exitSelectionMode(); return true; });
    return () => sub.remove();
  }, [selectionMode, searchOpen]);
  useEffect(() => {
    if (!selectionMode || searchOpen || Platform.OS !== 'web' || !isHarmonyShell()) return;
    return registerHarmonyBackHandler(() => { exitSelectionMode(); return true; });
  }, [selectionMode, searchOpen]);
  // #5969 iOS 左边缘右滑返回：上层打开搜索/多选/加号面板/聊天信息/图片预览/弹窗时避让，不穿透误退会话。
  useEdgeSwipeBackBlock(
    selectionMode || searchOpen || plusMenuOpen || callOpen || infoOpen || contextPopoverOpen || !!viewer || !!menuFor || !!expandFor || !!forwardFor || deptPickerOpen || ownerPickerOpen || fedModalOpen || !!forkOpenScope,
  );
  // 桌面 Ctrl/⌘+F:直接打开「查找聊天内容」(已开就把光标放回搜索框)。登记在 设置 → 快捷键
  // (shortcuts-model.ts FIXED_SHORTCUTS 'chatFind')。只在会话页挂着时生效(节点页的规则文件有自己的 Ctrl/⌘+F)。
  const openSearchRef = useRef(openSearch);
  openSearchRef.current = openSearch;
  useEffect(() => {
    const doc = (globalThis as any).document;
    if (!(desktop || isTauriDesktop()) || !doc?.addEventListener) return;
    const mac = isMacKeyboard();
    const onKey = (e: KeyboardEvent) => {
      if (callOpen || e.defaultPrevented || !isChatFindKey(e, mac)) return;
      e.preventDefault();
      setInfoOpen(false);
      openSearchRef.current();
    };
    doc.addEventListener('keydown', onKey);
    return () => doc.removeEventListener('keydown', onKey);
  }, [desktop, callOpen]);
  // 桌面语音快捷键(设置 → 快捷键 → 输入:按住说话 / 语音输入开关,voice-shortcut-model.ts):走和工具栏麦克风
  // 同一套处理(按下冻结光标处选区、松开识别后插到光标处)。挂在 window 的捕获阶段 —— 先于 DesktopWorkspace 的
  // document 捕获监听:这里接住的它就不再管;这里没挂(没有会话)时它提示「先打开一个会话」。
  const [kbdVoice, setKbdVoice] = useState<{ mode: KbdVoiceMode; combo: string } | null>(null);
  const kbdStateRef = useRef<KbdVoiceState>(KBD_IDLE);
  // 动作就是录音条的三个动作(desktop-voice-bar-model.ts):开始 = 点 🎤,松开 = 完成,Esc = 取消。
  const kbdVoiceRef = useRef({ voice, start: desktopMicClick, done: desktopVoiceDone, cancel: desktopVoiceCancel });
  kbdVoiceRef.current = { voice, start: desktopMicClick, done: desktopVoiceDone, cancel: desktopVoiceCancel };
  useEffect(() => {
    const win = (globalThis as any).window;
    const doc = (globalThis as any).document;
    if (!desktop || !win?.addEventListener) return;
    const mac = isMacKeyboard();
    const run = (r: KbdVoiceStep, event?: Event) => {
      kbdStateRef.current = r.state;
      if (r.consume) { event?.preventDefault(); event?.stopPropagation(); }
      const { voice: v, start, done, cancel } = kbdVoiceRef.current;
      if (r.effect === 'press') {
        if (!v.available) { setComposerNotice(t('chat.voiceUnavailable')); kbdStateRef.current = KBD_IDLE; return; }
        start();
        // 未配置:麦克风那条路弹「去设置」提示、不开录 —— 键盘这边不进入录音态(否则开关模式要多按一次)。
        if (!v.configured) kbdStateRef.current = KBD_IDLE;
        else if (r.state.mode !== 'idle') setKbdVoice({ mode: r.state.mode, combo: r.state.combo });
      } else if (r.effect === 'release') done();
      else if (r.effect === 'cancel') cancel();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || shortcutCaptureActive()) return;
      const combo = comboFromEvent(e, mac);
      const id = shortcutForCombo(shortcutBindings(), combo);
      const shortcut = id === 'input.voiceHold' ? 'hold' : id === 'input.voiceToggle' ? 'toggle' : null;
      const escape = e.key === 'Escape' || e.key === 'Esc';
      if (!shortcut && !escape) return;
      if (callOpen) {
        // The call owns this microphone. Do not also start dictation.
        if (escape && !e.defaultPrevented) { e.preventDefault(); if (!e.repeat) endCall.current?.(); }
        if (shortcut) { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      run(kbdVoiceKeyDown(kbdStateRef.current, { shortcut, combo, repeat: e.repeat, escape }, { composer: true, voiceIdle: kbdVoiceRef.current.voice.state.phase === 'idle' }), e);
    };
    const onKeyUp = (e: KeyboardEvent) => run(kbdVoiceKeyUp(kbdStateRef.current, e, mac), e);
    const onBlur = () => run(kbdVoiceBlur(kbdStateRef.current));
    const onVisibility = () => { if (doc?.visibilityState === 'hidden') onBlur(); };
    win.addEventListener('keydown', onKeyDown, true);
    win.addEventListener('keyup', onKeyUp, true);
    win.addEventListener('blur', onBlur);
    doc?.addEventListener?.('visibilitychange', onVisibility);
    return () => {
      win.removeEventListener('keydown', onKeyDown, true);
      win.removeEventListener('keyup', onKeyUp, true);
      win.removeEventListener('blur', onBlur);
      doc?.removeEventListener?.('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop, callOpen]);
  // 录音自己结束了(60 s 上限 / 太短 / 开麦失败 / 未配置):键盘这边也回 idle;整句结束后录音条换回普通提示。
  useEffect(() => {
    kbdStateRef.current = kbdVoiceSync(kbdStateRef.current, voice.state.phase);
    if (voice.state.phase === 'idle') setKbdVoice(null);
  }, [voice.state.phase]);
  const searchState =chatSearchState({ query: searchQuery, loading: searchLoading, hits: searchHits.length, failed: searchFailed });
  void highlightTick;
  const focusExtra = useMemo(() => ({ highlight, highlightTick }), [highlight, highlightTick]);

  useEffect(() => {
    const doc = (globalThis as any).document;
    if (!pointer || !doc?.addEventListener) return;
    const handleMessageContextMenu = (event: any) => {
      if (selectionMode) return;
      const bubble = event.target?.closest?.('[data-message-key]');
      const key = bubble?.getAttribute?.('data-message-key');
      const part = bubble?.getAttribute?.('data-message-part');
      if (!key || !part) return;
      const item = messages.find(message => msgKey(message) === key);
      const rawText = part === 'reply' ? (item?.result ?? item?.reply ?? '')
        : bubble.getAttribute('data-primary-requested') ? primaryBody(item?.content ?? '') : (item?.content ?? '');
      const text = displayFederatedText(rawText);
      if (!item || !text) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      const author = part === 'reply' ? alias : resolveSender(item, currentUsername).alias;
      // 微信桌面端的菜单落在光标处,不是屏幕底部。坐标在这里就有,不用再测一次布局。
      const x = typeof event.clientX === 'number' ? event.clientX : null;
      const y = typeof event.clientY === 'number' ? event.clientY : null;
      setMenuAt(x !== null && y !== null ? { x, y } : null);
      // 我们的右键菜单替掉了浏览器自带的「复制」:拖选完再右键,要能只复制选中的那段。
      const selection = globalThis.getSelection?.();
      const selectedText = selectedTextWithin(bubble, selection);
      const selectedRange = selectedText && selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined;
      setMenuFor({ item, text, author, selectedText, selectedRange, kind: part === 'reply' ? 'reply' : 'sent' });
    };
    doc.addEventListener('contextmenu', handleMessageContextMenu, true);
    return () => doc.removeEventListener('contextmenu', handleMessageContextMenu, true);
  }, [pointer, messages, selectionMode]);

  // 菜单/放大阅读:Esc 关闭(桌面端)。微信桌面端也没有「取消」那一行。
  useEffect(() => {
    const doc = (globalThis as any).document;
    if (!pointer || !doc?.addEventListener) return;
    if (!menuFor && !expandFor) return;
    const onKeyDown = (event: any) => {
      if (event.key !== 'Escape') return;
      event.preventDefault?.();
      if (expandFor) setExpandFor(null);
      else setMenuFor(null);
    };
    doc.addEventListener('keydown', onKeyDown);
    return () => doc.removeEventListener('keydown', onKeyDown);
  }, [pointer, menuFor, expandFor]);

  // 多选模式:按 Esc 退出多选（若有上层弹窗/转发选择器/菜单/搜索等，让上层优先处理）。
  useEffect(() => {
    const doc = (globalThis as any).document;
    if (!selectionMode || !doc?.addEventListener) return;
    const hasBlockingOverlay = Boolean(
      menuFor || expandFor || forwardFor || viewer || searchOpen || infoOpen || contextPopoverOpen
      || callOpen || deptPickerOpen || ownerPickerOpen || fedModalOpen || forkOpenScope
      || selectFor || senderProfile || fullEditorOpen,
    );
    const onKeyDown = (event: any) => {
      if (!shouldExitSelectionOnEscape({
        selectionMode,
        key: event.key,
        defaultPrevented: event.defaultPrevented,
        isComposing: event.isComposing,
        hasBlockingOverlay,
      })) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      exitSelectionMode();
    };
    doc.addEventListener('keydown', onKeyDown);
    return () => doc.removeEventListener('keydown', onKeyDown);
  }, [selectionMode, menuFor, expandFor, forwardFor, viewer, searchOpen, infoOpen, contextPopoverOpen, callOpen, deptPickerOpen, ownerPickerOpen, fedModalOpen, forkOpenScope, selectFor, senderProfile, fullEditorOpen]);

  const openForwardPicker = async (selection: MessageSelection, batch?: MessageSelection[]) => {
    setMenuFor(null);
    setForwardFor(selection);
    setForwardBatch(batch && batch.length > 1 ? batch : null);
    setForwardProgress(null);
    setForwardUiOwner(conversationKeyFor);
    setForwardQuery('');
    setForwardAmbiguous(false);
    // 转发 agent 的回复时，不允许把它原样回灌到**同一个会话**：
    // 那会变成「用户自己发了一段 agent 的话」，观感上是假消息，Hub 里也查不清是谁说的。
    const forwardingReply = (batch ?? [selection]).some(sel => sel.kind === 'reply');
    try {
      const data = await fetchStatus(cfg);
      setForwardTargets((data.sessions ?? [])
        .filter(session => session.alias)
        .filter(session => !(forwardingReply && session.alias === alias)));
    } catch {
      setForwardTargets([]);
    }
  };

  const forwardMessage = async (target: string) => {
    if (!forwardFor || forwardingRef.current || forwardAmbiguous) return;
    const startedKey = conversationKeyFor;
    const mayWrite = () => mayProjectForward(startedKey, visibleConversationKeyRef.current, mountedRef.current);
    // 一批消息按时间顺序逐条发。每条各自 beginForward,所以「同一条重复转发」仍然被操作键挡住;
    // 🔴 第一条不确定就停 —— 继续发下去会把「哪一条没确认」埋进一串成功里。
    const queue = forwardBatch ?? [forwardFor];
    forwardingRef.current = true;
    setForwardingTo(target);
    let sent = 0;
    let lastResponse: Awaited<ReturnType<typeof sendTask>> | null = null;
    try {
      for (const selection of queue) {
        // 兜底（选择器理论上已过滤）：agent 回复不许静默回灌同一会话。
        if (selection.kind === 'reply' && target === alias) {
          setComposerNotice(t('chat.forwardReplySameChat'));
          return;
        }
        const begun = beginForward(startedKey, target, selection.text, createDashboardRequestId);
        forwardOperationKeyRef.current = begun.operation.key;
        if (!begun.started) {
          // 这条已经有一个未完成的转发操作(pending/ambiguous):不重发,停在这里。
          if (mayWrite()) {
            setForwardAmbiguous(true);
            setForwardProgress(queue.length > 1 ? t('chat.forwardPartial', { sent, total: queue.length }) : null);
          }
          return;
        }
        try {
          lastResponse = await sendTask(cfg, target, selection.text, undefined, 'normal', begun.operation.requestId);
          confirmForward(begun.operation.key);
          sent += 1;
        } catch (error) {
          // No public forward reconciliation endpoint currently proves whether an
          // ACK-loss write committed. Fail closed and disable repeat taps.
          markForwardAmbiguous(begun.operation.key);
          if (mayWrite()) {
            setForwardAmbiguous(true);
            setForwardProgress(queue.length > 1 ? t('chat.forwardPartial', { sent, total: queue.length }) : null);
            Alert.alert(
              t('chat.forwardUncertain'),
              queue.length > 1
                ? t('chat.forwardPartialUncertain', { sent, total: queue.length })
                : t('chat.checkDestination'),
            );
          }
          return;
        }
      }
      if (mayWrite()) {
        if (lastResponse) setSendConfirmation(sendConfirmationFromResponse(lastResponse));
        setForwardFor(null);
        setForwardBatch(null);
        setForwardProgress(null);
        exitSelectionMode();
      }
    } finally {
      forwardingRef.current = false;
      if (mayWrite()) setForwardingTo(null);
    }
  };

  // ── 菜单动作(0.2.78) ────────────────────────────────────────────────────
  const [turnReport, setTurnReport] = useState<{ cfg: typeof cfg; alias: string; session: Session | null } | null>(null);
  const turnCaps = turnCapabilities(turnReport?.cfg === cfg && turnReport.alias === alias ? turnReport.session : null);
  const recallCheckFor = (sel: MessageSelection | null | undefined) => {
    if (!sel) return { allowed: false as const, reason: 'none' };
    const sender = resolveSender(sel.item, currentUsername);
    return recallEligibility({
      item: sel.item,
      kind: sel.kind,
      isMine: sender.isCurrentUser && !isOutgoingRow(sel.item, alias),
      canInterrupt: turnCaps.interrupt,
    });
  };
  const canReeditFor = (sel: MessageSelection | null | undefined) => {
    if (!sel) return false;
    const sender = resolveSender(sel.item, currentUsername);
    return canReeditMessage({
      item: sel.item,
      kind: sel.kind,
      isMine: sender.isCurrentUser && !isOutgoingRow(sel.item, alias),
      text: sel.text,
    });
  };
  const fillComposerForReedit = (text?: string | null) => {
    const next = reeditContentOf(text);
    if (!next) return;
    setDraft(next);
    mainComposerRef.current?.focus?.();
  };
  const sideThreadScopeFor = (sel: MessageSelection | null | undefined) => {
    if (!sel) return undefined;
    return sideThreadScopeForMessage(sel.item, {
      isOutgoing: isOutgoingRow(sel.item, alias),
      isRecalled: isRecalledTask(sel.item),
    });
  };
  const launchSideThreadFromSelection = (selection: MessageSelection) => {
    const anchorScope = sideThreadScopeFor(selection);
    if (!anchorScope) return;
    const preview = compactQuoteText(selection.text, 48);
    setBtwLaunch(current => ({
      id: (current?.id ?? 0) + 1,
      scope: anchorScope,
      anchorPreview: preview || undefined,
    }));
  };
  const recallInterruptCtxRef = useRef<{
    activeExecutingTaskId: string | null;
    latestWaitingTaskId: string | null;
    interruptForTask: (taskId: string) => Promise<boolean>;
    clearLiveProcess: (taskId: string) => void;
  }>({
    activeExecutingTaskId: null,
    latestWaitingTaskId: null,
    interruptForTask: async () => interruptTurn(cfg, alias).then(r => !!r?.ok).catch(() => false),
    clearLiveProcess: () => {},
  });
  const performTaskRecall = async (
    item: ChatItem,
    opts: { force: boolean; allowUnsupportedFallback: boolean; allowFailedFallback: boolean },
  ) => {
    const targetId = item.task_id;
    if (!targetId) return;
    const startedConvKey = conversationKeyFor;
    const optimisticAt = new Date().toISOString();
    const ctx = recallInterruptCtxRef.current;
    const needsInterrupt = shouldInterruptTaskOnRecall({
      item,
      activeExecutingTaskId: ctx.activeExecutingTaskId,
      latestWaitingTaskId: ctx.latestWaitingTaskId,
    });
    const snapshotRow = item;
    // 用户优先：先在本地乐观撤回原消息与回复、清掉思考过程面板并持久化本地撤回态，再并行撤回与中断。
    void saveChatLocalRecalled(localRecallScope, targetId, optimisticAt);
    ctx.clearLiveProcess(targetId);
    setMessages(prev => prev.map(row => (row.task_id === targetId ? markTaskRecalled(row, optimisticAt) : row)));
    const outcome = await executeRecallWithPriority({
      needsInterrupt,
      allowTerminalFallback: true,
      allowUnsupportedFallback: opts.allowUnsupportedFallback,
      allowFailedFallback: opts.allowFailedFallback,
      recall: () => recallTask(cfg, targetId, {
        force: opts.force,
        networkId: item.network_id ?? cfg.networkId,
      }),
      interrupt: () => ctx.interruptForTask(targetId),
    });
    if (outcome.ok) {
      if (outcome.recalledAt) {
        void saveChatLocalRecalled(localRecallScope, targetId, outcome.recalledAt);
        if (mountedRef.current && visibleConversationKeyRef.current === startedConvKey) {
          setMessages(prev => prev.map(row => (row.task_id === targetId ? markTaskRecalled(row, outcome.recalledAt) : row)));
        }
      }
      return;
    }
    if (outcome.rollback) {
      void removeChatLocalRecalled(localRecallScope, targetId);
      if (mountedRef.current && visibleConversationKeyRef.current === startedConvKey) {
        setMessages(prev => prev.map(row => (row.task_id === targetId ? snapshotRow : row)));
      }
    }
    if (mountedRef.current && visibleConversationKeyRef.current === startedConvKey) {
      setComposerNotice(
        outcome.reason === 'unsupported'
          ? t('chat.recall.unsupported')
          : t('chat.recall.failed'),
      );
    }
  };
  const recallMessage = async (selection: MessageSelection) => {
    const check = recallCheckFor(selection);
    if (!check.allowed || !selection.item.task_id) return;
    await performTaskRecall(selection.item, {
      force: true,
      allowUnsupportedFallback: false,
      allowFailedFallback: false,
    });
  };
  const recallAndReeditMessage = async (selection: MessageSelection) => {
    fillComposerForReedit(selection.text);
    if (!selection.item.task_id) {
      if (selection.item._localId) outboxRemove(selection.item._localId);
      if (selection.item._failed) selection.item._imgs?.forEach(releasePhotoAttachment);
      setMessages(prev => removeMessage(prev, selection.item));
      return;
    }
    await performTaskRecall(selection.item, {
      force: true,
      allowUnsupportedFallback: true,
      allowFailedFallback: isTerminalTaskForRecall(selection.item),
    });
  };
  const menuGroups = useMemo(
    () => messageMenuGroups({ hasText: !!menuFor?.text, selectionMode, canForward: true, touch: !pointer, selectedText: menuFor?.selectedText, canReedit: canReeditFor(menuFor), canSideThread: !!sideThreadScopeFor(menuFor), canRecall: recallCheckFor(menuFor).allowed }),
    [menuFor, selectionMode, pointer, currentUsername, alias, turnCaps.interrupt],
  );
  const onMenuAction = (key: MessageMenuKey) => {
    const selection = menuFor;
    if (!selection) return;
    if (key === 'copy') { setMenuFor(null); void copyMessage(selection.text); return; }
    if (key === 'copySelection') { setMenuFor(null); void copyValue(selection.selectedText ?? ''); return; }
    if (key === 'quote') {
      setQuote({ author: selection.author, text: compactQuoteText(selection.text) });
      setMenuFor(null);
      mainComposerRef.current?.focus?.();
      return;
    }
    if (key === 'reedit') { setMenuFor(null); void recallAndReeditMessage(selection); return; }
    if (key === 'recall') { setMenuFor(null); void recallMessage(selection); return; }
    if (key === 'forward') { void openForwardPicker(selection); return; }
    if (key === 'sideThread') { setMenuFor(null); launchSideThreadFromSelection(selection); return; }
    if (key === 'multiSelect') {
      setMenuFor(null);
      const initialKey = initialSelectionKey(selection.item, selection.part ?? selection.kind);
      setSelectionMode(true);
      setSelectedKeys(initialKey ? [initialKey] : []);
      return;
    }
    if (key === 'expand') { setMenuFor(null); setExpandFor(selection); return; }
    if (key === 'delete') { setMessages(prev => removeMessage(prev, selection.item)); setMenuFor(null); }
  };

  // #537 浮动菜单动作:整条选中 = 与原来长按菜单同一条路(复制走 copyTextOf);只选了一段 = 就那一段。
  const onSelectAction = (key: SelectMenuKey, payload: SelectionPayload) => {
    const target = selectFor;
    if (!target) return;
    const selection = target.selection;
    const part = payload.kind === 'part' ? payload.text : null;
    setSelectFor(null);
    // #650:「复制」直接进剪贴板 + 底部「已复制」,浮层已在上面关掉 —— 不再经过任何选区卡片 / 全屏页。
    if (key === 'copy') { void copyValue(copyValueFor(payload, selection.text, copyTextOf)); return; }
    if (key === 'forward') { void openForwardPicker(part !== null ? { ...selection, text: part } : selection); return; }
    if (key === 'quote') {
      setQuote({ author: selection.author, text: compactQuoteText(part ?? selection.text) });
      mainComposerRef.current?.focus?.();
      return;
    }
    if (key === 'reedit') { void recallAndReeditMessage(selection); return; }
    if (key === 'sideThread') { launchSideThreadFromSelection(selection); return; }
    if (key === 'recall') { void recallMessage(selection); return; }
    if (key === 'multiSelect') {
      const initialKey = initialSelectionKey(selection.item, selection.part ?? selection.kind);
      setSelectionMode(true);
      setSelectedKeys(initialKey ? [initialKey] : []);
      return;
    }
    // 'selectText' 由浮层自己就地切到划选(#650),不会传到这里;不再开全屏「选择文本」页。
    if (key === 'expand') { setExpandFor(selection); return; }
    if (key === 'delete') setMessages(prev => removeMessage(prev, selection.item));
  };

  // ── 多选(0.2.78；逐条消息独立选择 + Esc 退出) ───────────────────────────
  const exitSelectionMode = () => { setSelectionMode(false); setSelectedKeys([]); };
  const toggleSelected = (key: string) =>
    setSelectedKeys(prev => toggleSelectionKey(prev, key));
  /** 选中的消息按会话顺序(旧→新)排，逐条保留发送/回复各自的正文、作者与 kind。 */
  const selectedSelections = (): MessageSelection[] =>
    collectSelectedMessages(messages, selectedKeys, {
      isRecalled: isRecalledTask,
      sentMeta: item => {
        const sender = resolveSender(item, currentUsername);
        const raw = item.content ?? '';
        const text = displayFederatedText(capacity && sender.isCurrentUser && !isOutgoingRow(item, alias) ? primaryBody(raw) : raw);
        return { author: sender.alias, text };
      },
      replyMeta: item => {
        const replyOut = isOutgoingRow(item, alias) && !item._proactive;
        return {
          author: replyOut ? outgoingReplyAuthor(item, alias) : alias,
          text: displayFederatedText(item.result ?? item.reply ?? ''),
        };
      },
    });
  const onSelectionAction = (key: MessageMenuKey) => {
    const chosen = selectedSelections();
    if (key === 'delete') {
      setMessages(prev => deleteSelectedMessageParts(prev, selectedKeys, isRecalledTask));
      exitSelectionMode();
      return;
    }
    if (key === 'forward' && chosen.length > 0) void openForwardPicker(chosen[0], chosen);
  };
  // 更像微信·round-3: 滚离底部时的「回到最新」pill + 未读计数。
  const listRef = useRef<FlatList<ChatItem>>(null);
  const latestScrollRef = useRef<LatestScrollScheduler | null>(null);
  if (!latestScrollRef.current) {
    latestScrollRef.current = createLatestScrollScheduler(() => listRef.current);
  }
  useEffect(() => () => { latestScrollRef.current?.cancel(); }, [conversationKeyFor]);
  const [showJump, setShowJump] = useState(false);
  const [unread, setUnread] = useState(0);
  const newestKeyRef = useRef<string | undefined>(undefined);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y; // inverted: 0 = 底部(最新)
    lastOffsetRef.current = y;
    setShowJump(shouldShowJumpPill(y));
    if (y < CHAT_LATEST_OFFSET) setUnread(0); // 回到底部 → 清未读
  };
  const jumpToLatest = () => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    setUnread(0);
    setShowJump(false);
  };
  const scrollToLatestAfterSend = (localId?: string) => {
    setFocusTarget(null);
    savedOffsetRef.current = null;
    lastOffsetRef.current = 0;
    if (localId) newestKeyRef.current = localId;
    setUnread(0);
    setShowJump(false);
    latestScrollRef.current?.schedule(true);
  };
  // 滚在上面时来了新消息(最新条 key 变化)→ 未读 +1;停在底部则清零;自己刚发出的乐观消息不计入未读。
  useEffect(() => {
    const newest = messages[0];
    if (shouldCountIncomingUnread(newest, newestKeyRef.current)) {
      setUnread(u => nextUnread(u, !showJump, 1));
    }
    newestKeyRef.current = newest ? msgKey(newest) : undefined;
  }, [messages, showJump]);

  // 「去会话」落到那一条(message-focus.ts):定时任务执行记录 / 事件流带来的 task_id、回复引用条点的那条。
  // 已加载就滚过去高亮;不在已加载的消息里就往前多拉(每次 FOCUS_PAGE_STEP 条,最多 FOCUS_MAX_LIMIT),
  // 到头还没有就提示一句、停在最新。
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const goToMessage = (key: string) => setFocusTarget(key);
  const finishCall = (exit?: CallExit) => {
    setCallOpen(false);
    setVideoRequested(false);
    if (!exit || exit.state === 'unverified') { setCallExit(exit); return; }
    const { taskId, nodeId } = exit;
    const row = messages.find(m => ownTask(m, { cfg, alias, nodeId }, taskId));
    const seen = row && callDelivery(row);
    // Chat can receive the reply before the next call poll, or vice versa.
    const state = seen === 'reply' || seen === 'ended' || (seen === 'working' && (exit.state === 'submitted' || exit.state === 'queued'))
      ? seen : exit.state;
    setCallExit({ ...exit, state });
    if (state === 'reply' && seen !== 'reply') {
      // A long call can outlive the newest page. Make one bounded lookup
      // using the existing chat focus limit without enlarging normal polling.
      const recent = hubRowsRef.current.slice(0, PAGE).some(m => m.task_id === taskId);
      void load(recent ? limitRef.current : FOCUS_MAX_LIMIT);
    }
  };
  const replyRow = callExit?.state === 'reply' && visibleMessages.find(m =>
    ownTask(m, { cfg, alias, nodeId: callExit.nodeId }, callExit.taskId) && callDelivery(m) === 'reply');
  const replyKey = replyRow && msgKey(replyRow);
  const awaitingReplyRow = callExit?.state === 'reply' && (!replyKey || highlight?.key !== replyKey);
  useEffect(() => {
    if (!callExit) return;
    if (callOpen) { setCallExit(undefined); return; }
    const timer = setTimeout(() => setCallExit(undefined), awaitingReplyRow ? 10000 : 4000);
    return () => clearTimeout(timer);
  }, [callExit, callOpen, awaitingReplyRow]);
  // A distant, virtualized row can mount after a whole highlight interval.
  const onReplyMount = useCallback((node: View | null) => {
    if (node && replyKey) flashMessage(replyKey);
  }, [replyKey, flashMessage]);
  useEffect(() => {
    if (!replyKey) return;
    // The reply sits near the bottom of the inverted row, above the quote.
    // Let the list reclaim the call panel's height before locating it.
    const frame = requestAnimationFrame(() => scrollToKey(replyKey, 0.12, false));
    return () => cancelAnimationFrame(frame);
  }, [replyKey]);
  const focusedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusTaskId || focusedRef.current === focusTaskId) return;
    focusedRef.current = focusTaskId;
    setFocusTarget(focusTaskId);
  }, [focusTaskId]);
  useEffect(() => {
    if (!focusTarget) return;
    const step = nextFocusStep({ index: messages.findIndex(m => msgKey(m) === focusTarget), ready: conversationReady, hasOlder, loading: loadingOlder, limit: limitRef.current });
    if (step.kind === 'wait') return;
    if (step.kind === 'locate') { setFocusTarget(null); setTimeout(() => locateKey(focusTarget, 'top'), 0); return; }
    // #1543:通知里那条已经被翻页挤出/删掉时,退回「只打开会话」,不弹提示。
    if (step.kind === 'missing') { setFocusTarget(null); if (!focusSilent) setComposerNotice(t('chat.focusNotFound')); return; }
    setLoadingOlder(true);
    limitRef.current = step.limit;
    void load(step.limit).finally(() => setLoadingOlder(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget, conversationReady, messages, hasOlder, loadingOlder]);

  // #161 列表徽标：打开会话不清零；只有消息真正展示到最新才清。
  useEffect(() => {
    dispatchUnread({ kind: 'conversation_opened', agent: alias });
    // 列表菜单里手动「标为未读」的红点:点进会话就算读过(微信同款)。
    conversationOpened(cfg, alias);
    return () => {
      dispatchUnread({ kind: 'conversation_left' });
    };
  }, [alias]);
  // The sidebar can receive a new unread count without changing conversationReady
  // or showJump. Reuse the same receipt on interaction, without subscribing the
  // message list to every sidebar poll.
  const pendingRead = useRef<{ agent: string; body: unknown } | null>(null);
  const markLatestRead = () => {
    const snap = getUnreadSnapshot();
    dispatchUnread({ kind: 'rendered_to_latest', agent: alias });
    markAgentRepliesSeen(alias);
    if (hubHasAgentUnread()) {
      if (pendingRead.current?.agent === alias && pendingRead.current.body === snap.serverBody) return;
      const pending = { agent: alias, body: snap.serverBody };
      pendingRead.current = pending;
      void ackAgentUnread(alias, {
        ackAgent: agent => ackAgentMessages(cfg, agent),
        ackIds: ids => ackUserMessages(cfg, ids),
        idsFor: agent => unackedIdsForAgent(agent, snap),
        clearServerUnread: agent => {
          // A later poll or profile switch may have replaced this count.
          if (getUnreadSnapshot().serverBody === snap.serverBody) markAgentServerUnreadCleared(agent);
        },
        warn: (message, error) => console.warn(message, error),
      }).finally(() => {
        if (pendingRead.current === pending) pendingRead.current = null;
      });
    }
  };
  useEffect(() => {
    if (!conversationReady) return;
    if (showJump) {
      dispatchUnread({ kind: 'conversation_opened', agent: alias });
      return;
    }
    markLatestRead();
  }, [alias, conversationReady, showJump]);

  const readOnInteraction = () => {
    if (!conversationReady || showJump || !chatForeground()) return;
    if (canReadOnInteraction(getUnreadSnapshot(), alias, visibleMessages, lastOffsetRef.current)) markLatestRead();
  };
  // RN Web Pressable consumes the click on bubbles. Observe pointer release
  // without taking the responder or interfering with selection and long press.
  const readEvents = Platform.OS === 'web'
    ? { onPointerUp: (e: { nativeEvent: { button: number } }) => { if (e.nativeEvent.button === 0) readOnInteraction(); } }
    : { onTouchEnd: readOnInteraction };

  const localFileRefFor = (a: Pick<AttachmentView, 'localRelPath' | 'localNodeId' | 'localOnly'>): LocalNodeFileRef | undefined => {
    const env = localAttachmentEnvRef.current;
    if (!canUseLocalAttachmentForNode(a, env.nodeId, env.isLocal)) return undefined;
    return { cfg, nodeId: env.nodeId!, relPath: a.localRelPath! };
  };

  // shared by the sent bubble and the reply bubble (tg 771)
  // mine:画在「我发出的」实底气泡里(#545)—— 直接画在底色上的「📎 文件名」/ 上传状态改用 onBubbleMine。
  const renderAttachment = (a: AttachmentView, gallery: ViewerImage[] = galleryOf([a]), mine = false) => {
    const localFile = localFileRefFor(a);
    const hasHubCopy = Boolean(a.uri && !isSyntheticLocalFileId(a.key));
    if (a.localOnly && !hasHubCopy && !localFile) {
      return (
        <AttachmentFileCard
          key={a.key}
          name={a.name}
          mime={a.mime}
          size={a.size}
          status="ready"
          detail={t('chat.file.localOnlyRemote')}
          testID={`attachment-local-only-${a.name}`}
        />
      );
    }
    return a.isImage && a.uri && !a.needsAuth ? (
      <Pressable key={a.key} onPress={() => openViewer(gallery, a.key, a.uri)}>
        <Image source={{ uri: a.uri }} style={styles.thumb} resizeMode="contain" />
      </Pressable>
    ) : a.isImage && a.needsAuth && Platform.OS === 'web' ? (
      <AuthedWebThumb
        key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`}
        uri={a.uri ?? ''}
        name={a.name}
        mime={a.mime}
        token={cfg.token}
        localFile={localFile}
        localOnly={a.localOnly}
        hasHubCopy={hasHubCopy}
        onPress={objectUrl => openViewer(gallery, a.key, objectUrl)}
      />
    ) : a.isImage && a.needsAuth && Platform.OS !== 'web' ? (
      <View key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`} style={styles.attachmentImage}>
        <AuthedThumb
          fileId={a.key}
          name={a.name}
          mime={a.mime}
          serverUrl={cfg.serverUrl}
          token={cfg.token}
          onPress={localUri => openViewer(gallery, a.key, localUri)}
        />
        <AttachmentFile
          fileId={a.key}
          name={a.name}
          mime={a.mime}
          serverUrl={cfg.serverUrl}
          token={cfg.token}
          label={t('chat.downloadOriginal')}
        />
      </View>
    ) : a.isVideo && a.needsAuth && Platform.OS !== 'web' ? (
      <AuthedVideo
        key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`}
        fileId={a.key}
        name={a.name}
        mime={a.mime}
        size={a.size}
        serverUrl={cfg.serverUrl}
        token={cfg.token}
      />
    ) : a.isAudio && a.needsAuth && Platform.OS !== 'web' ? (
      <AuthedAudio
        key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`}
        fileId={a.key}
        name={a.name}
        mime={a.mime}
        size={a.size}
        serverUrl={cfg.serverUrl}
        token={cfg.token}
      />
    ) : a.isAudio && a.needsAuth && a.uri && Platform.OS === 'web' ? (
      <AttachmentAudioDesktop
        key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`}
        uri={a.uri}
        name={a.name}
        mime={a.mime}
        token={cfg.token}
        size={a.size}
      />
    ) : !a.isImage && localFile && Platform.OS === 'web' && !!(globalThis as any).__TAURI_INTERNALS__ ? (
      <AttachmentFileDesktop
        key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`}
        uri={a.uri ?? ''}
        name={a.name}
        token={cfg.token}
        size={a.size}
        mime={a.mime}
        localFile={localFile}
        localOnly={a.localOnly}
        hasHubCopy={hasHubCopy}
      />
    ) : a.needsAuth && Platform.OS !== 'web' ? (
      <AttachmentFile
        key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`}
        fileId={a.key}
        name={a.name}
        mime={a.mime}
        size={a.size}
        serverUrl={cfg.serverUrl}
        token={cfg.token}
      />
    ) : a.needsAuth && a.uri && Platform.OS === 'web' && !!(globalThis as any).__TAURI_INTERNALS__ ? (
      // 桌面端非图片附件(含视频):此前只画一行文字没接点击(Vincent 2026-09-07「点击了没反应」)
      <AttachmentFileDesktop
        key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`}
        uri={a.uri}
        name={a.name}
        token={cfg.token}
        size={a.size}
        mime={a.mime}
        localFile={localFile}
        localOnly={a.localOnly}
        hasHubCopy={hasHubCopy}
      />
    ) : a.needsAuth && a.uri && Platform.OS === 'web' ? (
      <AttachmentFileDesktop
        key={`${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`}
        uri={a.uri} name={a.name} mime={a.mime} token={cfg.token} size={a.size}
      />
    ) : !a.isImage ? (
      <AttachmentFileCard key={a.key} name={a.name} mime={a.mime} size={a.size} status="uploaded" />
    ) : (
      <Text key={a.key} style={[styles.attachmentLine, bubbleInk(mine, 'link')]}>
        📎 {a.name}
      </Text>
    );
  };

  // 多图(≥2 张能画缩略图的图)= 微信式 3 列方格;单图/文件/视频仍走 renderAttachment,不改原样子。
  const gridRenderable = (a: AttachmentView) =>
    (a.isImage && !!localFileRefFor(a)) || a.isImage && !!a.uri;
  const renderGridCell = (a: AttachmentView, item: ChatItem | undefined, gallery: ViewerImage[]) => {
    const state = a.localIndex !== undefined ? item?._uploads?.[a.localIndex] : undefined;
    const failed = state?.status === 'failed';
    const cellKey = `${attachmentCacheScope(cfg.serverUrl, cfg.token)}-${a.key}`;
    const localFile = localFileRefFor(a);
    const hasHubCopy = Boolean(a.uri && !isSyntheticLocalFileId(a.key));
    const inner = !a.needsAuth ? (
      <Pressable onPress={() => openViewer(gallery, a.key, a.uri)} accessibilityLabel={t('chat.previewName', { name: a.name })}>
        <Image source={{ uri: a.uri }} style={styles.gridImage} resizeMode="cover" />
      </Pressable>
    ) : Platform.OS === 'web' ? (
      <AuthedWebThumb
        uri={a.uri ?? ''}
        name={a.name}
        mime={a.mime}
        token={cfg.token}
        localFile={localFile}
        localOnly={a.localOnly}
        hasHubCopy={hasHubCopy}
        compact
        onPress={objectUrl => openViewer(gallery, a.key, objectUrl)}
      />
    ) : (
      <AuthedThumb fileId={a.key} name={a.name} mime={a.mime} serverUrl={cfg.serverUrl} token={cfg.token} compact onPress={localUri => openViewer(gallery, a.key, localUri)} />
    );
    return (
      <View key={cellKey} style={[styles.gridCell, failed && styles.gridCellFailed]} testID="chat-image-grid-cell">
        {inner}
        {state && state.status !== 'done' ? (
          <View style={[styles.gridOverlay, failed && styles.gridOverlayFailed]} pointerEvents={failed ? 'box-none' : 'none'}>
            {state.status === 'uploading' ? <ActivityIndicator size="small" color="#fff" /> : null}
            <Text style={styles.gridOverlayText} numberOfLines={2}>
              {state.status === 'queued' ? t('chat.uploadQueued') : state.status === 'uploading' ? t('chat.uploading') : t('chat.uploadFailed')}
            </Text>
          </View>
        ) : null}
        {failed && item?._failed && a.localIndex !== undefined ? (
          <Pressable
            accessibilityLabel={t('chat.removeName', { name: a.name })}
            hitSlop={8}
            style={styles.gridRemove}
            onPress={() => removeFailedAttachment(item, a.localIndex!)}
          >
            <Text style={styles.gridRemoveText}>✕</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };
  const renderAttachments = (views: AttachmentView[], item?: ChatItem, mine = false) => {
    const resolvedViews = enrichAttachments(views);
    const gridViews = resolvedViews.filter(gridRenderable);
    // 预览里左右滑 = 这条消息的全部图片(方格 + 单图同一套)。
    const gallery = galleryOf(resolvedViews);
    const localFile = (a: AttachmentView) => {
      if (a.isImage || a.localIndex === undefined || !item) return null;
      // A restored Hub copy is already uploaded; settled echoes can download it.
      if (a.needsAuth && !item._pending && !item._failed) return renderAttachment(a, gallery, mine);
      const upload = item._uploads?.[a.localIndex];
      return <AttachmentFileCard key={a.key} name={a.name} mime={a.mime} size={a.size}
        status={localFileStatus(upload, item._pending, item._failed, a.needsAuth)}
        detail={upload?.error ?? (item._failed ? t('chat.retryWholeMessage') : undefined)}
        onPress={item._failed ? () => retry(item) : undefined} testID="chat-local-file-card" />;
    };
    if (gridViews.length < 2) {
      return resolvedViews.map(a => {
        const file = localFile(a);
        if (file) return file;
        const state = a.localIndex !== undefined ? item?._uploads?.[a.localIndex] : undefined;
        if (!state || state.status === 'done') return renderAttachment(a, gallery, mine);
        return (
          <View key={`state-${a.key}`}>
            {renderAttachment(a, gallery, mine)}
            <Text style={[styles.attachmentLine, state.status === 'failed' && { color: colors.failed }, bubbleInk(mine)]}>
              {state.status === 'failed' ? t('chat.uploadError', { error: state.error ?? '' }) : state.status === 'uploading' ? t('chat.uploadProgress') : t('chat.uploadQueued')}
            </Text>
          </View>
        );
      });
    }
    const rest = resolvedViews.filter(a => !gridRenderable(a));
    return (
      <>
        <View style={styles.imageGrid} testID="chat-image-grid">
          {gridViews.map(a => renderGridCell(a, item, gallery))}
        </View>
        {rest.map(a => localFile(a) ?? renderAttachment(a, gallery, mine))}
      </>
    );
  };

  const doSend = async (
    content: string,
    localId: string,
    imgs: PickedImage[] = [],
    priority: TaskPriority = 'normal',
    original = false,
  ) => {
    const startedConversationKey = conversationKeyFor;
    const startedAlias = alias;
    beginSend(localId);
    try {
      await doSendAttempt(content, localId, imgs, priority, original, startedConversationKey, startedAlias);
    } finally {
      endSend(localId);
      // Whatever happened above, any instance still showing this echo re-derives it now.
      notifyOutboxListeners();
    }
  };

  const doSendAttempt = async (
    content: string,
    localId: string,
    imgs: PickedImage[],
    priority: TaskPriority,
    original: boolean,
    startedConversationKey: string,
    startedAlias: string,
  ) => {
    const mayTouchVisibleState = () => mayApplySendResult(
      startedConversationKey,
      visibleConversationKeyRef.current,
      mountedRef.current,
    );
    const reconcileStartedConversation = async () => {
      const data = await fetchTasks(cfg, { to_name: startedAlias, limit: limitRef.current });
      const fetched = data.tasks ?? [];
      const confirmed = new Set(confirmedOutboxIds(outboxForAlias(startedAlias), fetched));
      confirmed.forEach(outboxRemove);
      conversations.put(startedConversationKey, fetched);
    };
    try {
      let attachments: TaskAttachment[] | undefined;
      let outgoing = content;
      const { parallelImages, parallelAttachments } = outboxEntry(localId) ?? {};
      if (imgs.length) {
        // 并发 ≤ 3、按选择顺序;逐张状态画在回显气泡的缩略图上。
        const setState = (index: number, state: UploadState) => {
          if (!mayTouchVisibleState()) return;
          setMessages(prev => prev.map(t => (t._localId === localId ? { ...t, _uploads: withUploadState(t._uploads, imgs.length, index, state) } : t)));
        };
        // #527:已传上的那张(记在 outbox,重挂/重开后也认)复用 file_id,不重传;没传上的才传。
        const run = await uploadForSend<PickedImage & ResendImage>({
          localId,
          imgs,
          upload: async img => {
            const prepared = await prepareForUpload(img, original);
            const localEnv = localAttachmentEnvRef.current;
            const sendPlan = planLocalAttachmentSend({
              isTauriDesktop: isTauriDesktop(),
              isLocalNode: localEnv.isLocal,
              localNodeId: localEnv.nodeId,
              nodeCapable: localEnv.nodeCapable,
              fileSize: prepared.fileSize ?? prepared.webFile?.size,
            });
            const hubMaxBytes = effectiveHubUploadMaxBytes(getHubStorageSnapshot());
            const effectivePlanMax = sendPlan.mode === 'hub_only' ? hubMaxBytes : Math.max(sendPlan.maxBytes, hubMaxBytes);
            const tooBig = oversizeMessage(prepared, effectivePlanMax);
            if (tooBig) throw new Error(tooBig);

            if (sendPlan.mode !== 'hub_only' && localEnv.nodeId) {
              const staged = await stageLocalNodeAttachment(cfg, localEnv.nodeId, {
                fileName: prepared.fileName,
                mime: prepared.mimeType,
                blob: prepared.webFile,
              });
              if (staged.matched && staged.ok) {
                if (sendPlan.mode === 'local_first' || sendPlan.mode === 'local_only_large') {
                  // #6012：本机毫秒级直落盘，零等待 Hub/S3 上传，彻底突破 12MB（绝不写入合成 file_id，不发孤儿后台上传）
                  const localUp: UploadedFile = {
                    path: staged.localRelPath,
                    url: '',
                    size: staged.size,
                    mime: staged.mime,
                    local_rel_path: staged.localRelPath,
                    local_only: true,
                    local_node_id: staged.localNodeId,
                  };
                  return { img: { ...prepared, fileName: staged.name, mimeType: staged.mime, fileSize: staged.size }, up: localUp };
                }
                // 本机老节点（未报 localAttachments/local_attachments_capable）≤12MB：本机已落盘（供桌面零重下直开），
                // 同时保底带 Hub file_id 避免打挂未升级的老节点；若 Hub 临时失败仍可回退纯本机交付。
                try {
                  const hubUp = await uploadImage(cfg, prepared);
                  return {
                    img: prepared,
                    up: {
                      ...hubUp,
                      local_rel_path: staged.localRelPath,
                      local_node_id: staged.localNodeId,
                    },
                  };
                } catch {
                  const localFallbackUp: UploadedFile = {
                    path: staged.localRelPath,
                    url: '',
                    size: staged.size,
                    mime: staged.mime,
                    local_rel_path: staged.localRelPath,
                    local_only: true,
                    local_node_id: staged.localNodeId,
                  };
                  return { img: { ...prepared, fileName: staged.name, mimeType: staged.mime, fileSize: staged.size }, up: localFallbackUp };
                }
              }
              // 本机落盘未命中或失败：>12MB 给出明确错误，≤12MB 无缝回退原有 Hub 上传逻辑
              if (sendPlan.mode === 'local_only_large') {
                throw new Error(staged.matched ? staged.message : t('chat.attachmentFailed'));
              }
            }

            const hubTooBig = hubMaxBytes > MAX_UPLOAD_BYTES ? oversizeMessage(prepared, hubMaxBytes) : oversizeMessage(prepared);
            if (hubTooBig) throw new Error(hubTooBig);
            return { img: prepared, up: await uploadImage(cfg, prepared) };
          },
          memo: {
            get: img => uploadMemo.get(cfg.serverUrl, img.uri, original || !!img.preserveImageBytes),
            set: (img, done) => uploadMemo.set(cfg.serverUrl, img.uri, original || !!img.preserveImageBytes, done),
          },
          concurrency: UPLOAD_CONCURRENCY,
          onState: setState,
          fallbackError: t('chat.attachmentFailed'),
        });
        if (!run.ok) {
          // 🔴 一张没传上就整条不发:绝不静默发出缺图的半条消息。sendTask 根本没调用,
          // 不存在「hub 其实收到了」的歧义,直接标未送达,让用户重试(已传的不重传)或移除失败的那几张。
          const summary = run.summary;
          outboxMarkFailed(localId);
          if (mayTouchVisibleState()) {
            setMessages(prev => prev.map(t => (t._localId === localId ? { ...t, _pending: false, _failed: true, _uploadError: summary } : t)));
          }
          return;
        }
        const uploaded = run.uploaded;
        attachments = uploaded.map(({ img, up }) => toTaskAttachment(img, up));
        outgoing = `${content}${uploaded.map(({ img, up }) => {
          if (parallelAttachments) return attachmentLabel(img, up);
          if (up.local_only && up.local_rel_path) {
            return localAttachmentTextHint(img.fileName, up.mime, up.local_rel_path, up.size);
          }
          const baseHint = attachmentTextHint(img, up);
          return appendLocalRelPathHint(baseHint, up.local_rel_path);
        }).join('')}`;
      }
      const sendTaskWithLocalCompat = async () => {
        if (isFederatedChat) {
          const sendCfg = !cfg.networkId && fallbackNetworkId
            ? { ...cfg, networkId: fallbackNetworkId }
            : cfg;
          return await sendTask(sendCfg, alias, outgoing, undefined, priority, dashboardRequestIdForLocalId(localId), {
            currentNetworkOnly: Boolean(sendCfg.networkId?.trim()),
          });
        }
        const routing = { parallelImages, parallelAttachments, currentNetworkOnly: studioDocked };
        try {
          return await sendTask(cfg, alias, outgoing, attachments, priority, dashboardRequestIdForLocalId(localId),
            routing);
        } catch (err) {
          // 兼容老 Hub .319：若因无 file_id 的 local_only 或 >12MB 被 HTTP 400 (bad_attachments) 拒绝，
          // 将无 file_id 条目移出顶层 attachments（保留已上传项）并完整保留 meta.local_attachments 重发成功。
          const retryPlan = buildLocalCompatRetryPayload(attachments);
          if (retryPlan.shouldRetry && isLocalAttachmentCompatError(err)) {
            return sendTask(
              cfg,
              alias,
              outgoing,
              retryPlan.compatAttachments,
              priority,
              dashboardRequestIdForLocalId(localId),
              { localAttachments: retryPlan.metaLocalAttachments, ...routing },
            );
          }
          throw err;
        }
      };
      const response = await runWithSendAutoRetry(
        sendTaskWithLocalCompat,
        {
          shouldStop: () => !outboxEntry(localId),
          onRetry: () => {
            if (!mayTouchVisibleState()) return;
            setMessages(prev => prev.map(t => (t._localId === localId ? { ...t, _retrying: true } : t)));
          },
        },
      );
      imgs.forEach(releasePhotoAttachment);
      // delivered: drop the echo, the server copy arrives with reload.
      // 🔴 outbox 唯一删除路径=此处(sendTask 确认成功)。
      outboxRemove(localId);
      if (!mayTouchVisibleState()) {
        // The main window reuses ChatScreen while switching aliases. The old
        // send succeeded, but its completion belongs to the old cache only.
        try { await reconcileStartedConversation(); } catch { /* next open refreshes it */ }
        return;
      }
      setPostStopSuppress(null);
      setSendConfirmation(sendConfirmationFromResponse(response));
      // Keep the echo on screen, marked delivered, until the server row arrives; the merge in
      // load() drops it once a fetched row carries the same task_id (or matches by content/time).
      const confirmedTaskId = typeof (response as any)?.task_id === 'string' ? (response as any).task_id : undefined;
      setMessages(prev => prev.map(t => (t._localId === localId ? { ...t, _pending: false, _confirmedTaskId: confirmedTaskId } : t)));
      recordSendBubble(dashboardRequestIdForLocalId(localId), 'sent');
      await load(limitRef.current);
      scheduleQuickStatusRefresh();
    } catch (sendError) {
      const failReason = sendFailureReason(sendError) ?? undefined;
      const definiteRejection = isDefiniteSendRejection(sendError);
      // Timeout is not proof that the write failed. The Hub may have committed
      // the task and lost only the HTTP acknowledgement; reconcile before a
      // red retry action can manufacture duplicate work.
      if (!mayTouchVisibleState()) {
        // A late A failure while B is visible is ambiguous, not a reason to
        // paint a retry under B. Reconcile A directly without borrowing B's
        // request token; leave it pending if the Hub is unreachable.
        if (!definiteRejection) {
          try { await reconcileStartedConversation(); } catch { /* the hub is unreachable: unconfirmed */ }
        }
        // #518: still unconfirmed ⇒ 「未送达」, never a 「发送中…」 that nobody will finish. The instance
        // showing this conversation now (or the next one to open it) picks it up from the outbox; retry
        // reuses the same client_request_id, so a send the hub did take is deduplicated, not doubled.
        if (outboxForAlias(startedAlias).some(entry => entry.id === localId)) {
          outboxMarkFailed(localId);
          if (failReason) outboxSetFailReason(localId, failReason);
          recordSendBubble(dashboardRequestIdForLocalId(localId), 'failed');
        }
        return;
      }
      const exposeFailure = await shouldExposeSendFailure(
        definiteRejection
          ? async () => {}
          : () => reconcileOutboxForSend({
              fetchRows: async () => (await fetchTasks(cfg, newestPageParams(startedAlias, limitRef.current))).tasks ?? [],
              pendingEntries: () => outboxForAlias(startedAlias),
              confirmIds: confirmedOutboxIds,
              removeOutbox: outboxRemove,
              onConfirmed: () => { if (mayTouchVisibleState()) void load(limitRef.current); },
            }),
        () => outboxForAlias(startedAlias).some(entry => entry.id === localId),
      );
      if (!exposeFailure) return;
      outboxMarkFailed(localId); // 盘上也是 failed——杀 app 重开仍可重试
      if (failReason) outboxSetFailReason(localId, failReason);
      setMessages(prev =>
        prev.map(t => (t._localId === localId ? { ...t, _pending: false, _failed: true, _failReason: failReason } : t)),
      );
      recordSendBubble(dashboardRequestIdForLocalId(localId), 'failed');
    }
  };

  const submit = async (opts?: { interruptFirst?: boolean; inject?: boolean }) => {
    if (isFederatedChat && !fedPolicy.canSendPlainText) {
      if (fedPolicy.showUpgradeNotice) setComposerNotice(t('federation.humanChatUnsupportedTitle'));
      return;
    }
    const parsed = isFederatedChat ? { kind: 'plain' as const, content: draft } : parseBtwFirstToken(draft);
    if (parsed.kind === 'invalid') {
      Alert.alert(t('chat.btwQuestion'), parsed.message);
      setBtwLaunch(current => ({ id: (current?.id ?? 0) + 1 }));
      return;
    }
    if (parsed.kind === 'btw') {
      // SideThread owns this prompt from here on. Do not add an optimistic
      // main-chat bubble and never call sendTask as a fallback.
      try {
        const uploaded = await Promise.all(attached.map(item => uploadImage(cfg, item)));
        const attachments = uploaded.map(item => ({ fileId: item.file_id }));
        attached.forEach(releasePhotoAttachment);
        setDraft('');
        setQuote(null);
        setAttached([]);
        setSendPriority('normal');
        setPrimaryScope(null);
        setBtwLaunch(current => ({ id: (current?.id ?? 0) + 1, prompt: parsed.prompt, attachments }));
      } catch (error) {
        Alert.alert(t('chat.btwUpload'), error instanceof Error ? error.message : t('chat.draftKept'));
      }
      return;
    }
    // i18n-allow: outgoing attachment fallback is message content, not interface copy.
    const body = parsed.content.trim() || (attached.length ? `[附件] ${attached.map(item => item.fileName).join('、')}` : '');
    if ((!body && !attached.length) || sending) return;
    const hubMaxBytes = effectiveHubUploadMaxBytes(getHubStorageSnapshot());
    const blocked = isTauriDesktop() && localAttachmentEnvRef.current.isLocal && localAttachmentEnvRef.current.nodeId
      ? sendBlocker(attached, willCompressLater, MAX_LOCAL_STAGE_BYTES)
      : hubMaxBytes > MAX_UPLOAD_BYTES
        ? sendBlocker(attached, willCompressLater, hubMaxBytes)
        : sendBlocker(attached, willCompressLater);
    if (blocked) {
      setComposerNotice(blocked); // 草稿原样保留,用户移除超限的那张再发
      return;
    }
    // #4592 —— **显式**动作才打断：默认发送保持「即时、只发一个请求」的既有契约，
    // 只有用户点了「打断并发送」才走 interrupt → confirm → send。
    // 理由：status 可能是陈旧的（心跳/轮询滞后），隐式打断会让「只想排队」的人误杀自己的回合，
    // 也会把发送延迟从 <500ms 变成最多 8s（#518 的体感就是被这条破坏的）。
    // 拿不到凭据就**不发**：草稿保留 + 明确告知，绝不静默排队或假装已发出。
    // #4685 —— 「插话」：把这条**注入当前正在跑的那一轮**（原生 steer，不打断）。
    // 与「打断并发送」是两件事：这条不停上一轮，上一轮继续跑，只是把新内容并进去。
    // 只有在飞时才走这条路。按钮在空闲时本就不出现；但状态可能在这一拍翻走（轮询滞后/回合刚结束），
    // 所以这里**不能**「不满足条件就落回普通发送」—— 用户点的是插话，悄悄变成普通消息等于骗他。
    if (opts?.interruptFirst === true && !turnCaps.interrupt) return;
    if (opts?.inject === true && (!turnCaps.steer || !canSteer(turnStatus))) {
      setComposerNotice(t('chat.inject.missed'));
      return;
    }
    if (opts?.inject === true) {
      if (injectBusyRef.current) return;
      injectBusyRef.current = true;
      try {
        if (attached.length) {
          // steer 只带文本：带附件的消息没法「插进」当前轮，说清楚而不是悄悄丢附件。
          setComposerNotice(t('chat.inject.attachments'));
          return;
        }
        const injected = quote ? buildQuote(quote.text, 40, quote.author) + body : body;
        setComposerNotice(t('chat.inject.waiting'));
        const { outcome } = await steerThenConfirm({
          send: () => steerInFlight(cfg, alias, injected),
          readRecent: async () => (conversations.peek(visibleConversationKeyRef.current)?.messages ?? [])
            // 回执可能以两种形状到达：①节点另发一条消息（from_name=节点）②作为 result 挂在我们那条上。
            // 所以不能只按 to_name 过滤 —— 那会把 ② 整类回执丢掉，表现就是「永远未确认」。
            // 节点回执统一带 `[alias] ` 前缀（cli.ts: `[${alias}] steer ${json}`），所以这里**不能加行首锚点**，
            // 否则真实回执永远匹配不上、界面表现为「永远未确认」。
            // 只认 result 里含 `steer {`；不放行 content —— 否则用户自己正文写的 steer {...} 会变回假成功。
            .filter(row => row.from_name === alias || /steer\s*\{/.test(row.result ?? ''))
            .map(row => ({
              text: [row.content, row.result].filter(Boolean).join('\n'),
              at: Date.parse(row.created_at ?? row.updated_at ?? '') || 0,
            })),
          sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
          windowMs: STEER_ACK_WINDOW_MS,
          pollMs: 1000,
        });
        if (outcome.phase === 'delivered') {
          setDraft('');
          setQuote(null);
          setPrimaryScope(null);
          // 注入的内容不会产生聊天气泡（它并进了正在跑的那一轮），所以提示里带上用户原话，
          // 让「我刚才插了什么」在当下可回看。截断到 30 字，避免长文本把提示条撑爆。
          setComposerNotice(t('chat.inject.deliveredExcerpt', { text: injected.length > 30 ? `${injected.slice(0, 30)}…` : injected }));
          scrollToLatestAfterSend();
          return;
        }
        if (outcome.phase === 'missed') {
          // 节点明确说「没有在跑的轮次了」⇒ 这条没进去。草稿留着，让用户自己决定发不发。
          setComposerNotice(t('chat.inject.missed'));
          return;
        }
        if (outcome.phase === 'failed') {
          setComposerNotice(t('chat.inject.failed', { message: outcome.detail ?? '' }));
          return;
        }
        // 只拿到 accepted 就拿不到回执 ⇒ 只能如实说未确认，不写「已并入」。
        setComposerNotice(t('chat.inject.unconfirmed'));
        return;
      } finally {
        injectBusyRef.current = false;
      }
    }
    if (opts?.interruptFirst === true && shouldInterruptBeforeSend(turnStatus)) {
      if (interruptSendBusyRef.current) return;
      interruptSendBusyRef.current = true;
      setInterruptSending(true);
      const startedKey = visibleConversationKeyRef.current;
      const seenBefore = new Set(messages.map(interruptIdOf));
      const interruptStartedAt = Date.now();
      const baselineTaskId = activeInterruptTaskId(messages, alias);
      try {
        setComposerNotice(t('chat.steer.interrupting'));
        const { verdict, detail } = await interruptThenConfirm({
          interrupt: () => interruptTurn(cfg, alias),
          readStatus: async () => {
            try {
              const data = await fetchStatus(cfg);
              return (data.sessions ?? []).find(x => x.alias === alias)?.status ?? null;
            } catch {
              return null;
            }
          },
          readTaskSettled: async () => {
            if (!baselineTaskId) return false;
            const cached = conversations.peek(startedKey)?.messages ?? [];
            if (taskSettledProvesInterrupted(baselineTaskId, cached)) return true;
            try {
              const taskData = await fetchTasks(cfg, { to_name: alias, limit: 10, skipStats: true });
              return taskSettledProvesInterrupted(baselineTaskId, taskData.tasks ?? []);
            } catch {
              return false;
            }
          },
          readReplyProof: async () => {
            const cached = conversations.peek(startedKey)?.messages ?? [];
            if (hasFreshInterruptReply(cached, seenBefore, interruptIdOf, interruptStartedAt)) return true;
            try {
              const msgData = await fetchChatUserMessages(cfg);
              const fresh = proactiveItemsForAgent(msgData.messages as any, alias, cfg.username);
              return hasFreshInterruptReply(fresh, seenBefore, interruptIdOf, interruptStartedAt);
            } catch {
              return false;
            }
          },
          onReplyAcked: () => {
            if (mountedRef.current && visibleConversationKeyRef.current === startedKey) {
              setComposerNotice(t('chat.steer.waitingExit'));
            }
          },
          sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
          windowMs: INTERRUPT_CONFIRM_MS,
          graceWindowMs: INTERRUPT_EXIT_GRACE_MS,
          pollMs: 1000,
        });
        if (!mountedRef.current || visibleConversationKeyRef.current !== startedKey) return;
        if (verdict !== 'confirmed') {
          setComposerNotice(
            verdict === 'unsupported' ? t('chat.steer.unsupported')
              : verdict === 'failed' ? t('chat.steer.failed', { message: t(classifyInterruptFailure(detail)) })
                : t('chat.steer.unconfirmed'),
          );
          return;
        }
        setPostStopSuppress(null);
        setComposerNotice(t('chat.steer.interrupted'));
        // #4592 自审：不要本地乐观改写会话状态。打断确认后立刻发新指令，状态马上又会变成 working，
        // 写 idle 只会让 UI 闪一下；交给状态刷新自然更新。
      } finally {
        interruptSendBusyRef.current = false;
        if (mountedRef.current) setInterruptSending(false);
      }
    }
    // 引用条在前、正文在后;agent 端看到的是「@作者: 被引用内容」+ 正文,客户端渲染时再拆开。
    const content = parallelMessage(body, quote ? buildQuote(quote.text, 40, quote.author) : '', messageTarget ?? 'auto');
    const imgs = attached;
    const priority = sendPriority;
    const original = sendOriginal;
    setDraft('');
    setQuote(null);
    attachedRef.current = [];
    setAttached([]);
    setSendOriginal(false);
    setSendPriority('normal');
    setPrimaryScope(null);
    // Optimistic echo: render the message instantly tagged with a
    // client-only _localId (NOT the server task id, which we don't have
    // yet). doSend drops this echo on success — the subsequent reload brings
    // the real server row — or flags _failed so retry() can resend with the
    // same _localId. The dreq id is both the echo key and the stable Hub
    // correlation id, so retrying this bubble cannot create a new logical send.
    // PR3 判据C:id 跨次启动唯一(重开恢复的旧 local-N 不能和新 id 撞车);
    // 🔴 提交即落盘(网络尝试之前)——发送中被杀,重开后它还在。
    const localId = createDashboardRequestId();
    if (messages.length === 0) {
      markFirstMessageSent(conversationKeyFor, {
        os: detectClientOs(Platform.OS),
        runtime: targetRuntimeRef.current,
        source: 'manual',
      });
    }
    const hint = attachmentChoice && messageTarget === 'auto' && matchedControlNodeId && !opts?.interruptFirst
      ? { node_id: matchedControlNodeId, count: imgs.length } : undefined;
    const parallelImages = attachmentChoice === 'images' ? hint : undefined;
    const parallelAttachments = attachmentChoice === 'attachments' ? hint : undefined;
    outboxAdd({ id: localId, alias, content, createdAt: Date.now(), state: 'pending', hadImage: imgs.length > 0, priority, original, parallelImages, parallelAttachments }, imgs);
    setMessages(prev => [
      { content, created_at: new Date().toISOString(), _localId: localId, _pending: true, _imgs: imgs, _priority: priority, _original: original },
      ...prev,
    ]);
    scrollToLatestAfterSend(localId);
    doSend(content, localId, imgs, priority, original);
  };

  const presend = usePhotoPresend({
    scope: composerDraftKey, desktop, enabled: fedPolicy.allowAttachments,
    attached, append: appendAttachments,
  });
  const album = useAlbumPreview({
    scope: composerDraftKey, desktop, enabled: fedPolicy.allowAttachments,
    attached, attachedRef, setAttached, append: appendAttachments, sendOriginal, setSendOriginal,
  });
  // admin 2026-11-24 —— 聊天密钥卡保存成功后，以用户身份发一句「已在卡片里保存 X」（只含名字，不含值），
  // 走和手打消息完全相同的乐观发送 / 落盘 / 重试路径；AI 收到它才继续。
  const sendPlainText = (content: string) => {
    const localId = createDashboardRequestId();
    outboxAdd({ id: localId, alias, content, createdAt: Date.now(), state: 'pending', hadImage: false, priority: 'normal', original: false }, []);
    setMessages(prev => [{ content, created_at: new Date().toISOString(), _localId: localId, _pending: true, _imgs: [], _priority: 'normal', _original: false }, ...prev]);
    scrollToLatestAfterSend(localId);
    doSend(content, localId, [], 'normal', false);
  };
  // An example is an ordinary editable draft. Recheck refs at press time in case typing
  // or a voice/attachment handoff overtook the render that showed the examples.
  const starterComposing = !!draft || attached.length > 0 || voiceBusy || sending;
  const canStart = () => starterAccess !== 'viewer' && !starterComposing && !draftRef.current && !attachedRef.current.length
    && composerDrafts.isHydrated() && !draftTextFor(composerDraftKey)
    && loaded && !messages.length && visibleConversationKeyRef.current === conversationKeyFor;
  const fillStarterExample = (text: string) => {
    if (!canStart()) return;
    draftRef.current = text;
    setDraft(text);
    placeCursor(text.length);
    if (!voiceMode) mainComposerRef.current?.focus();
  };
  // Only the explicit read-only check sends immediately and starts first-reply timing.
  const handleSendStarterTask = () => {
    if (!canStart() || !starterActions(sessionStatus, starterComposing, starterAccess).check) return;
    const spec = starterTaskForLanguage(currentLanguage(), alias);
    markFirstMessageSent(conversationKeyFor, {
      os: detectClientOs(Platform.OS),
      runtime: targetRuntimeRef.current,
      source: 'starter_cta',
    });
    sendPlainText(spec.prompt);
  };
  // 只认**本人**在**这张卡之后**发的「已在卡片里保存 X」：旧确认不会吞掉后来同名的换钥请求（Dash 欧评审 #463）。
  const secretConfirmRows = useMemo(() => messages.map(m => ({ content: m.content, at: m.created_at, own: !m._failed && (!!m._localId || resolveSender(m, currentUsername).isCurrentUser) })), [messages, currentUsername]);

  const retry = (item: ChatItem) => {
    if (!isRetryableSendFailure(item._failReason)) return;
    // #527:重试发的是「这条消息」——字和图一起。图拿不回来就不发,让用户删掉重选(绝不只发文字)。
    const plan = planResend(item);
    if (plan.kind === 'nothing' || !item._localId) return;
    if (plan.kind === 'images_lost') {
      const id = item._localId;
      Alert.alert(t('chat.imagesLostTitle'), t('chat.imagesLostBody'), [
        { text: t('chat.cancel'), style: 'cancel' },
        { text: t('chat.deleteUnsent'), style: 'destructive', onPress: () => {
          outboxRemove(id);
          item._imgs?.forEach(releasePhotoAttachment);
          setMessages(prev => prev.filter(m => m._localId !== id));
        } },
      ]);
      return;
    }
    const retriedAt = Date.now();
    outboxMarkPending(item._localId, retriedAt); // 重试中被杀照样恢复(仍在盘上)
    setMessages(prev => {
      const updated = prev.map(t => (t._localId === item._localId ? { ...t, created_at: new Date(retriedAt).toISOString(), _pending: true, _failed: false, _failReason: undefined, _retrying: undefined, _uploadError: undefined } : t));
      return mergeMessagesNewestFirst(updated.filter(t => t._localId), updated.filter(t => !t._localId));
    });
    const priority = item._priority ?? outboxForAlias(alias).find(e => e.id === item._localId)?.priority ?? 'normal';
    doSend(plan.content, item._localId, plan.imgs, priority, !!(item._original ?? outboxEntry(item._localId)?.original));
  };

  // 失败消息里移除一张没传上的附件(微信:「重发」或「删掉这张」)。只在 _failed 时可用。
  const removeFailedAttachment = (item: ChatItem, index: number) => {
    if (!item._localId || !item._failed) return;
    const removed = (item._imgs ?? (item._img ? [item._img] : []))[index];
    if (removed) releasePhotoAttachment(removed);
    outboxRemoveAttachment(item._localId, index); // outbox 与气泡同序,否则下次重试下标错位(#527)
    setMessages(prev => prev.map(t => {
      if (t._localId !== item._localId) return t;
      const current = t._imgs ?? (t._img ? [t._img] : []);
      const { imgs, states } = removeAttachmentAt(current, t._uploads, index);
      const stillFailing = (states ?? []).some(s => s.status === 'failed');
      return { ...t, _img: undefined, _imgs: imgs, _uploads: states, _uploadError: stillFailing ? t._uploadError : undefined };
    }));
  };

  // Header subtitle, Telegram-style (Vincent tg 739-741): show 正在处理…
  // while a recent task has no result yet, otherwise the session status
  // so he can tell whether the agent is even online.
  const [sessionStatus, setSessionStatus] = useState('');
  // #4591 —— 停止当前回合。Hub 回 accepted 只代表控制消息**入队**，真凭据来自节点回执 / 回合结束；
  // 窗口内没等到就照实说「已发送，节点未确认」，不假装成功（同档位那套 pending≠applied）；迟到凭据 30s 内仍可升级。
  const [interrupt, setInterrupt] = useState<InterruptState>(idleInterrupt);
  const [interruptSending, setInterruptSending] = useState(false);
  const [postStopSuppress, setPostStopSuppress] = useState<StopSuppression | null>(null);
  const quickStatusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevActiveTurnRef = useRef<boolean | null>(null);
  const interruptSeenRef = useRef<Set<string>>(new Set());
  /** 点击那一刻的会话状态：判「回合真的结束了」要跟**点击时**比，不能跟上一次轮询比。
   *  否则状态在工具回执回来之前就翻 idle（停止很快时会这样），翻走这一拍就被「上一拍」吃掉，
   *  之后再也等不到第二次翻转 ⇒ 界面永远停在「节点未确认」。 */
  const interruptBaselineRef = useRef('');
  const interruptTaskIdRef = useRef('');
  const interruptAckedRef = useRef(false);
  const interruptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 点击时刻：迟到凭据只在这个时间点之后 LATE_EVIDENCE_MS 内算数（否则会把自然结束当成停止成功）。 */
  const interruptSentAtRef = useRef(0);
  const lateEvidenceAllowed = () => Date.now() - interruptSentAtRef.current <= LATE_EVIDENCE_MS;
  const interruptBusy = interrupt.phase === 'sending' || interrupt.phase === 'waiting';
  const interruptIdOf = (m: { task_id?: string | null; created_at?: string | null; content?: string | null }) => `${m.task_id ?? ''}|${m.created_at ?? ''}|${m.content ?? ''}`;
  const activeInboundTaskId = useMemo(() => activeInterruptTaskId(messages, alias), [messages, alias]);
  const hasActiveTurnTask = useMemo(() => hasActiveInboundTurn(messages, alias), [messages, alias]);
  const stopSuppressed = isStopSuppressed(postStopSuppress, { sessionStatus, activeTaskId: activeInboundTaskId });
  const turnStatus = effectiveTurnStatus({ sessionStatus, hasActiveTurnTask, suppressedAfterStop: stopSuppressed });
  const [controlState, setControlState] = useState<{ scope: object; attempt: number; kind: 'loading' | 'ready' | 'error'; session: Session | null } | null>(null);
  const [controlAttempt, setControlAttempt] = useState(0);
  // Vincent 2026-10-19: the chat header had empty space next to the name —
  // show which model this agent is running (same row the 30s poll already has).
  const [sessionModel, setSessionModel] = useState('');
  // #4130:模型来自定向全量行,不能使用 light 列表或其他节点的候选。
  const [reportedModel, setReportedModel] = useState<ComposerModelSnapshot | null>(null);
  // cfg is memoized from the account, alias and network above. A new opaque scope
  // rejects old cached text during render, before effect cleanup can run.
  // A-B-A gets a fresh scope as well; no credentials enter a serialized key.
  const composerModelScope = useMemo(() => ({}), [cfg, alias]);
  const controlSession = controlState?.scope === composerModelScope ? controlState.session : null;
  const tokenUsageIndex = useTokenUsageIndex(cfg, true, [controlSession?.network_id, fallbackNetworkId]);
  const localNodesSnap = useSyncExternalStore(subscribeLocalNodes, getLocalNodesSnapshot, getLocalNodesSnapshot);
  const resolvedLocalNodeId = controlSession?.node_id
    ?? findLocalNodeIdForScope(localChatScope, { alias }, localNodesSnap)
    ?? peekNodeIdForAlias(localChatScope, alias)
    ?? null;
  const isLocalChatNode = canUseLocalDirectRead() && isLocalNodeForScope(
    localChatScope,
    { nodeId: resolvedLocalNodeId, alias },
    localNodesSnap,
  );
  const [remoteLiveMirror, setRemoteLiveMirror] = useState<{
    scopeKey: string; at: number; data: ParsedMirrorStream;
  } | null>(null);
  useEffect(() => {
    setRemoteLiveMirror(null);
    if (!liveStreamEnabled || isLocalChatNode || !alias) return;
    let cancelled = false;
    let busy = false;
    const scopeKey = localChatScope + '|' + alias;
    const mirrorAlias = mirrorAliasForTarget(alias);
    const pull = async () => {
      if (cancelled || busy) return;
      busy = true;
      try {
        const res = await fetchNodeStatus({ ...cfg, networkId: process.env.EXPO_PUBLIC_ANET_LIVE_NETWORK_ID?.trim() || cfg.networkId }, mirrorAlias);
        if (cancelled) return;
        const row = res?.sessions?.find(s => s.agent === 'live-relay' && s.alias === mirrorAlias);
        if (!row) return;
        const parsed = parseMirrorOutput(row);
        if (!parsed || (parsed.src && parsed.src !== alias.trim())) return;
        setRemoteLiveMirror({ scopeKey, at: Date.now(), data: parsed });
      } catch {
        // A missing relay or network permission must not interrupt normal chat.
      } finally {
        busy = false;
      }
    };
    void pull();
    const timer = setInterval(() => {
      setRemoteLiveMirror(prev => prev && Date.now() - prev.at > 20000 ? null : prev);
      void pull();
    }, 800);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [liveStreamEnabled, isLocalChatNode, alias, cfg, localChatScope]);

  // #5996 PR-B — 聊天页统一「过程」状态（本机私有 IPC + 远程 task_stage 双数据源，按账号/会话严格隔离）
  const localProcessNodeId = resolvedLocalNodeId;
  const [localIpcConnected, setLocalIpcConnected] = useState(false);
  const [localIpcCaps, setLocalIpcCaps] = useState<LocalIpcCapabilities>({ interrupt: false, stop: false, steer: false, localAttachments: false });
  localAttachmentEnvRef.current = {
    isLocal: isLocalChatNode,
    nodeId: localProcessNodeId,
    nodeCapable: supportsLocalAttachments(controlSession, localIpcCaps),
  };
  const [liveLocalProcess, setLiveLocalProcess] = useState<ChatProcessTurn | null>(null);
  const liveLocalProcessRef = useRef<ChatProcessTurn | null>(null);
  const remoteProcessRef = useRef<ChatProcessTurn | null>(null);
  const liveTurnAccumRef = useRef<ChatProcessTurn | null>(null);
  const savedLiveHistoryIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    liveTurnAccumRef.current = null;
    savedLiveHistoryIdsRef.current.clear();
  }, [localChatScope, alias, liveStreamEnabled, isLocalChatNode]);
  const [processHistoryVer, setProcessHistoryVer] = useState(0);
  const [processControlHint, setProcessControlHint] = useState<string | null>(null);
  const [processInterrupting, setProcessInterrupting] = useState(false);
  const [processNowMs, setProcessNowMs] = useState(() => Date.now());
  const latestWaitingTaskIdRef = useRef<string | null>(null);
  const targetRuntimeRef = useRef<string | null>(null);

  useEffect(() => {
    activateLocalNodesScope(localChatScope);
    activateChatProcessScope(localChatScope);
    activateLocalIpcReplyAttachmentsScope(localChatScope);
    void activateLocalIpcScope(localChatScope);
    liveLocalProcessRef.current = null;
    remoteProcessRef.current = null;
    setLiveLocalProcess(null);
    setLocalIpcConnected(false);
    setLocalIpcCaps({ interrupt: false, stop: false, steer: false, localAttachments: false });
    setIpcReplyAttachmentsVer(v => v + 1);
    setProcessControlHint(null);
    setProcessHistoryVer(v => v + 1);
    setRemoteStepsVer(v => v + 1);
  }, [localChatScope]);

  // #6003：独立弹出聊天窗仅挂载 ChatScreen（不挂 AgentsScreen），需自行触发轻量本机节点探测回填快照，
  // 保证「本机」标识与 local IPC 建连与主窗口完全一致，且已就绪命中时零额外 I/O。
  useEffect(() => {
    if (!foreground || !canUseLocalDirectRead()) return;
    const snap = getLocalNodesSnapshot();
    const knownNodeId = controlSession?.node_id ?? peekNodeIdForAlias(localChatScope, alias);
    if (
      snap.scope === localChatScope
      && snap.hydrated
      && isLocalNodeForScope(localChatScope, { nodeId: knownNodeId, alias }, snap)
    ) {
      return;
    }
    void ensureLocalNodesForScope(cfg, { alias, nodeId: knownNodeId });
  }, [cfg, localChatScope, alias, controlSession?.node_id, foreground]);

  // #6012：本机节点进入会话、刷新消息或新回复落地时受控直读 `<project_dir>/.anet/local-attachments/reply-index.json`，
  // 让老 Hub .319 + Windows（无本机 IPC）+ 刷新/重启后的 node→desktop 回复本机附件 100% 直显直开。
  const localReplyTaskIdsKey = useMemo(() => {
    if (!isLocalChatNode || !localProcessNodeId) return '';
    const ids: string[] = [];
    for (const item of messages) {
      if (ids.length >= 100) break;
      const tid = typeof item.task_id === 'string' ? item.task_id.trim() : '';
      if (!tid) continue;
      if (item.result || item.reply || item._proactive) {
        ids.push(tid);
      }
    }
    return ids.join(',');
  }, [isLocalChatNode, localProcessNodeId, messages]);

  useEffect(() => {
    if (!foreground || !isLocalChatNode || !localProcessNodeId || !canUseLocalDirectRead()) return;
    let cancelled = false;
    const taskIds = localReplyTaskIdsKey ? localReplyTaskIdsKey.split(',').filter(Boolean) : undefined;
    void readLocalNodeReplyAttachments(cfg, localProcessNodeId, taskIds).then(res => {
      if (cancelled || !mountedRef.current || !res.matched || !res.ok) return;
      let changed = false;
      for (const [taskId, refs] of Object.entries(res.tasks)) {
        if (!refs.length) continue;
        recordLocalIpcReplyAttachments(localChatScope, taskId, refs);
        changed = true;
      }
      if (changed) setIpcReplyAttachmentsVer(v => v + 1);
    });
    return () => { cancelled = true; };
  }, [cfg, localChatScope, alias, isLocalChatNode, localProcessNodeId, foreground, localReplyTaskIdsKey]);

  useEffect(() => {
    liveLocalProcessRef.current = null;
    remoteProcessRef.current = null;
    setLiveLocalProcess(null);
    setProcessControlHint(null);
    setLocalIpcConnected(false);
    setLocalIpcCaps({ interrupt: false, stop: false, steer: false, localAttachments: false });
    if (!foreground || !isLocalChatNode || !localProcessNodeId || !canUseLocalIpc()) return;

    let cancelled = false;
    let connectedNode: string | null = null;
    let unsub: (() => void) | null = null;
    const batcher = createProcessEventBatcher(batch => {
      if (cancelled || !mountedRef.current) return;
      let cur = liveLocalProcessRef.current;
      for (const ev of batch) {
        const boundTaskId = ev.taskId ?? cur?.taskId ?? latestWaitingTaskIdRef.current ?? '';
        if (!cur || (ev.taskId && cur.taskId && ev.taskId !== cur.taskId)) {
          if (cur && cur.taskId && cur.status === 'running') {
            saveProcessTurnHistory(localChatScope, alias, finalizeProcessTurn(cur, 'completed', Date.now()));
          }
          cur = createEmptyProcessTurn({
            taskId: boundTaskId || `local-${ev.seq}`,
            source: 'local_ipc',
            runtime: targetRuntimeRef.current,
            startedAtMs: parseHubTimestampMs(ev.ts) ?? Date.now(),
          });
        }
        cur = reduceLocalIpcEvent(cur, ev, { runtime: targetRuntimeRef.current });
      }
      if (!cur) return;
      if (cur.status !== 'running') {
        if (cur.taskId) {
          saveProcessTurnHistory(localChatScope, alias, cur);
          setProcessHistoryVer(v => v + 1);
        }
        // 保持已完成态直至 Hub 回复气泡到达，实现「运行中 → 自动收起灰字」零闪烁无缝衔接
        liveLocalProcessRef.current = cur;
        setLiveLocalProcess(cur);
      } else {
        liveLocalProcessRef.current = cur;
        setLiveLocalProcess(cur);
      }
    });

    void (async () => {
      const conn = await connectLocalIpc(cfg, localProcessNodeId, { afterSeq: 0 });
      if (cancelled || !mountedRef.current) {
        if (conn.ok) void disconnectLocalIpc(localProcessNodeId);
        return;
      }
      if (!conn.ok) {
        // 静默无感回退 Hub task_stage，绝不弹报错吓人
        setLocalIpcConnected(false);
        return;
      }
      connectedNode = conn.nodeId;
      setLocalIpcConnected(true);
      setLocalIpcCaps(conn.capabilities);
      if (conn.runtime && !targetRuntimeRef.current) {
        targetRuntimeRef.current = conn.runtime;
      }
      unsub = await subscribeLocalIpcEvents({
        nodeId: conn.nodeId,
        scope: conn.scope,
        connId: conn.connId,
        onEvent: (ev, meta) => {
          if (ev.kind === 'task_completed') {
            const extracted = extractLocalIpcTaskCompletedAttachments(ev, meta.nodeId);
            if (extracted) {
              recordLocalIpcReplyAttachments(localChatScope, extracted.taskId, extracted.attachments);
              setIpcReplyAttachmentsVer(v => v + 1);
            }
            return;
          }
          batcher.push(ev);
        },
        onState: st => {
          if (cancelled || !mountedRef.current) return;
          if (st.state === 'disconnected') {
            setLocalIpcConnected(false);
          }
        },
      });
    })();

    return () => {
      cancelled = true;
      batcher.dispose();
      try { unsub?.(); } catch { /* ignore */ }
      if (connectedNode) {
        void disconnectLocalIpc(connectedNode);
      }
      liveLocalProcessRef.current = null;
    };
  }, [cfg, alias, localChatScope, isLocalChatNode, localProcessNodeId, foreground]);

  const handleLocalProcessInterrupt = useCallback(() => {
    if (processInterrupting) return;
    if (!localIpcConnected || !localProcessNodeId) {
      setProcessControlHint(describeProcessControlDegrade('disconnected'));
      return;
    }
    const targetTaskId = liveLocalProcessRef.current?.taskId || latestWaitingTaskIdRef.current || null;
    setProcessInterrupting(true);
    setProcessControlHint(null);
    const call = localIpcCaps.interrupt || !localIpcCaps.stop
      ? interruptLocalIpc(cfg, localProcessNodeId, targetTaskId)
      : stopLocalIpc(cfg, localProcessNodeId, targetTaskId);
    void call.then(res => {
      if (!mountedRef.current) return;
      if (res.ok && res.interrupted) {
        if (liveLocalProcessRef.current) {
          const stopped = finalizeProcessTurn(liveLocalProcessRef.current, 'interrupted', Date.now());
          if (stopped.taskId) {
            saveProcessTurnHistory(localChatScope, alias, stopped);
            setProcessHistoryVer(v => v + 1);
          }
          liveLocalProcessRef.current = null;
          setLiveLocalProcess(null);
        }
        setProcessControlHint(null);
        return;
      }
      const code = res.ok ? (res.reason ?? 'not_supported') : (res.reason ?? res.code);
      setProcessControlHint(describeProcessControlDegrade(code));
    }).finally(() => {
      if (mountedRef.current) setProcessInterrupting(false);
    });
  }, [processInterrupting, localIpcConnected, localProcessNodeId, localIpcCaps, cfg, localChatScope, alias]);
  const controlLoad = controlState?.scope === composerModelScope && controlState.attempt === controlAttempt
    ? controlState.kind
    : 'loading';
  // 聊天信息里「规则文件」「技能」出不出现,口径同节点信息页(visibleNodeSections)。
  // 能力位只在全量 /api/status 里有(chat-info-model.ts chatInfoCaps 顶部):下面 30s 的 light 轮询
  // 只给得出 agent-node 那一半(lightCaps,兜底);全量行在进聊天和每次打开聊天信息时取一次(fullCaps)。
  const [lightCaps, setLightCaps] = useState<ChatInfoCaps>({ rules: false, skills: false, secrets: false });
  const [fullCaps, setFullCaps] = useState<ChatInfoCaps | null>(null);
  const sessionCaps = fullCaps ?? lightCaps;
  // 输入框底部：同 scope 受权 config 的有效模型/档位优先；否则只显示会话上报模型、档位按实况展示。
  // #6159：模型与思考档位彻底分离，底栏首屏静默读值且会话保鲜（35s 仅作刷新门槛，绝不清空）。
  const [modelSheetOpen, setModelSheetOpenRaw] = useState(false);
  const [variantPickerOpen, setVariantPickerOpen] = useState(false);
  const [desktopVariantAnchor, setDesktopVariantAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const { emojiPickerOpen, setEmojiPickerOpen, finishEmojiPick } = useComposerEmojiPicker(mainComposerRef);
  const [desktopEmojiAnchor, setDesktopEmojiAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const emojiSelectionRef = useRef<TextSelection | null>(null);
  const variantReturnFocusRef = useRef<any>(null);
  const modelReturnFocusRef = useRef<any>(null);
  const setModelSheetOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(modelSheetOpen) : next;
    if (resolved && !modelSheetOpen) setControlAttempt(n => n + 1);
    setModelSheetOpenRaw(resolved);
  }, [modelSheetOpen]);
  useEffect(() => {
    if (!showModelInfo) {
      setModelSheetOpen(false);
      setCodexSourcePickerOpen(false);
    }
  }, [showModelInfo, setModelSheetOpen]);
  useEffect(() => {
    if (modelSheetOpen) {
      setVariantPickerOpen(false);
      setEmojiPickerOpen(false);
    }
  }, [modelSheetOpen]);
  useEffect(() => {
    setEmojiPickerOpen(false);
  }, [conversationKeyFor]);
  // 切换：复用现有节点设置路径（fetchNodeConfig / updateNodeConfig(baseRevision) / 回读）。
  // 解析出来的目标绑定：**连同作用域一起存**，渲染时再校验一次当前 scope（key 只能保证 remount，
  // 不能替代首帧门：换账号/网络后第一帧就可能拿到旧 state）。
  const [resolvedTarget, setResolvedTarget] = useState<{ scope: object; node: HubNode } | null>(null);
  const [authorizedTarget, setAuthorizedTarget] = useState<{ scope: object; node: HubNode | null; status: 'idle' | 'loading' | 'ready' | 'unauthorized' | 'error' }>({
    scope: composerModelScope,
    node: null,
    status: 'idle',
  });
  const authorizedTargetRef = useRef(authorizedTarget);
  authorizedTargetRef.current = authorizedTarget;
  // 作用域 token：**同步、稳定**，含账号/网络/会话/目标 node_id；不含任何凭据值。
  // 用 useMemo 而不是"effect 里自增 ref"——后者在同一 render 里读到旧值，正是审查指出的错版本。
  const wantedNodeId = controlSession?.node_id ?? null;
  const scopeToken = useMemo(() => ({}), [cfg.profileId, cfg.serverUrl, cfg.networkId, alias, wantedNodeId]);
  const effectiveScope = useMemo(() => ({}), [composerModelScope, scopeToken]);
  const effectiveScopeRef = useRef(effectiveScope);
  effectiveScopeRef.current = effectiveScope;
  const foregroundRef = useRef(foreground);
  foregroundRef.current = foreground;
  const [scopedConfigState, setScopedConfigState] = useState<ScopedComposerConfigState>(() => createScopedConfigState(effectiveScope));
  const scopedConfigRef = useRef(scopedConfigState);
  scopedConfigRef.current = scopedConfigState;
  const inFlightConfigRef = useRef<{ scope: object; nodeId: string; promise: Promise<NodeConfigRead | null> } | null>(null);
  const [modelStatusTick, setModelStatusTick] = useState(0);
  const [variantWriteState, setVariantWriteState] = useState<VariantWriteState>({ kind: 'idle' });
  const variantWriteStateRef = useRef(variantWriteState);
  variantWriteStateRef.current = variantWriteState;
  const [modelWriteState, setModelWriteState] = useState<ModelWriteState>({ kind: 'idle' });
  const modelWriteStateRef = useRef(modelWriteState);
  modelWriteStateRef.current = modelWriteState;
  const [agentWriteState, setAgentWriteState] = useState<AgentWriteState>({ kind: 'idle' });
  const agentWriteStateRef = useRef(agentWriteState);
  agentWriteStateRef.current = agentWriteState;
  const nodeConfigWriteLockRef = useRef(false);
  const [nodeConfigWriteBusy, setNodeConfigWriteBusy] = useState(false);
  const [variantNeedsReselect, setVariantNeedsReselect] = useState<{ scope: object; model: string } | null>(null);
  const [lazyVariantChoices, setLazyVariantChoices] = useState<{ scope: object; model: string; choices: VariantChoices } | null>(null);
  const [loadingVariantOptions, setLoadingVariantOptions] = useState(false);
  const receiveEffectiveConfig = useCallback((value: NodeConfigRead | null) => {
    if (effectiveScopeRef.current !== effectiveScope) return;
    const nodeId = value?.node_id || wantedNodeId || '';
    setScopedConfigState(prev => applyScopedConfigReadback(prev, effectiveScope, nodeId, value, Date.now()));
    if (value?.agy_hot_model_capable && value.last_update?.status === 'applied') {
      setModelStatusTick(n => n + 1);
    }
  }, [effectiveScope, wantedNodeId]);
  // 切作用域时当帧重置面板与写锁，防止跨节点/跨会话残留。
  useEffect(() => {
    setVariantPickerOpen(false);
    setVariantWriteState({ kind: 'idle' });
    setModelWriteState({ kind: 'idle' });
    setVariantNeedsReselect(null);
    setLazyVariantChoices(null);
    setLoadingVariantOptions(false);
    nodeConfigWriteLockRef.current = false;
    setNodeConfigWriteBusy(false);
  }, [effectiveScope]);
  // 缺 node_id 或 scope 不匹配 → 立即不显示旧 target（同一个 render 内判定，不依赖后续 effect）。
  const targetNode = useMemo(() => {
    const rawFromModal = wantedNodeId && resolvedTarget && resolvedTarget.scope === scopeToken ? resolvedTarget.node : null;
    const rawFromPrefetch = wantedNodeId && authorizedTarget.scope === scopeToken ? authorizedTarget.node : null;
    const unauthorizedHere = authorizedTarget.scope === scopeToken && authorizedTarget.status === 'unauthorized';
    const rawFromCache = !unauthorizedHere && wantedNodeId
      ? peekCachedHubNode(cfg, { nodeId: wantedNodeId }, { requireFull: true })
      : null;
    const base = rawFromModal ?? rawFromPrefetch ?? rawFromCache;
    if (!base) return null;
    const reportedVersion = (controlSession as (Session & { version?: string | null }) | null)?.version ?? null;
    return base.version || !reportedVersion ? base : { ...base, version: reportedVersion };
  }, [cfg, wantedNodeId, resolvedTarget, authorizedTarget, scopeToken, controlSession]);
  const [switchState, setSwitchState] = useState<{ kind: 'idle' | 'unsupported' | 'error'; message?: string }>({ kind: 'idle' });
  // footer 的模型/档位：同 scope 受权 config 会话期保鲜（35s 仅作按需刷新门槛，绝不清空），
  // 否则退回定向会话上报；档位额外校验完整模型 ID，绝不混用旧模型档位。
  const effectiveEntry = activeScopedComposerConfig(scopedConfigState, effectiveScope);
  const effectiveValue = effectiveEntry ? { model: effectiveEntry.model || null, modelVariant: effectiveEntry.modelVariant } : null;
  const reportedValue = activeComposerModelValue(reportedModel, composerModelScope);
  const footerModel = (effectiveValue?.model ?? reportedValue?.model ?? '').trim();
  const activeModelWrite = activeModelWriteState(modelWriteState, effectiveScope);
  const footerDisplayModel = activeModelWrite.kind === 'pending'
    ? activeModelWrite.requestedModel
    : activeModelWrite.kind === 'unconfirmed'
      ? (activeModelWrite.previousModel || footerModel)
      : footerModel;
  // #573：文案分「可选择」/「由节点决定」两种；只有 Hub 明确说这次切换不支持时才算固定。
  const modelFixedByNode = switchState.kind === 'unsupported';
  const footerVariant = readScopedComposerVariant(effectiveEntry, footerModel);
  const knownCatalogProviders = useMemo(() => {
    const out = new Set<string>();
    for (const raw of targetNode?.opencode_catalog ?? []) {
      const idx = typeof raw === 'string' ? raw.indexOf('/') : -1;
      if (idx > 0) out.add(raw.slice(0, idx).trim().toLowerCase());
    }
    return out;
  }, [targetNode?.opencode_catalog]);
  const reportedVariantChoices = useMemo<VariantChoices>(() => {
    if (!targetNode || !footerModel) return { kind: 'unknown', options: [] };
    const reported = reportedCatalogWithVariants(targetNode.opencode_catalog, targetNode.opencode_catalog_variants);
    if (!reported.length) return { kind: 'unknown', options: [] };
    return paletteVariantChoices({ models: reported } as PaletteCatalogSnapshot, footerModel);
  }, [targetNode, footerModel]);
  const activeVariantChoices = useMemo<VariantChoices>(() => {
    if (lazyVariantChoices && lazyVariantChoices.scope === effectiveScope && lazyVariantChoices.model === footerModel && lazyVariantChoices.choices.kind !== 'unknown') {
      // A newly reported list supersedes a previously empty catalog for this model.
      if (lazyVariantChoices.choices.kind === 'none' && reportedVariantChoices.kind === 'list') return reportedVariantChoices;
      return lazyVariantChoices.choices;
    }
    return reportedVariantChoices;
  }, [lazyVariantChoices, effectiveScope, footerModel, reportedVariantChoices]);

  // #6159：复用同域在途 fetchNodeConfig，不阻塞首屏消息、不预载模型大全；失权立清，失败保上次读取。
  const loadScopedNodeConfig = useCallback(async (opts?: { force?: boolean; nodeIdOverride?: string }): Promise<NodeConfigRead | null> => {
    const targetId = opts?.nodeIdOverride ?? wantedNodeId;
    const requestScope = effectiveScope;
    if (!targetId || !foregroundRef.current) return null;
    if (!opts?.force && !shouldRefreshComposerConfig(scopedConfigRef.current, requestScope, Date.now())) {
      return activeScopedComposerConfig(scopedConfigRef.current, requestScope)?.config ?? null;
    }
    if (inFlightConfigRef.current && inFlightConfigRef.current.scope === requestScope && inFlightConfigRef.current.nodeId === targetId) {
      return inFlightConfigRef.current.promise;
    }
    // 首读中（尚无同域缓存）才置 loading；刷新中保留同域已确认值，绝不回闪占位。
    setScopedConfigState(prev => {
      if (prev.scope === requestScope && prev.entry && prev.entry.scope === requestScope) return prev;
      return { scope: requestScope, status: 'loading', entry: null };
    });
    let inflightPromise!: Promise<NodeConfigRead | null>;
    inflightPromise = (async () => {
      try {
        const value = await fetchNodeConfig(cfg, targetId);
        if (effectiveScopeRef.current !== requestScope) return null;
        setScopedConfigState(prev => applyScopedConfigReadback(prev, requestScope, targetId, value, Date.now()));
        return value;
      } catch (err) {
        if (effectiveScopeRef.current !== requestScope) return null;
        setScopedConfigState(prev => applyScopedConfigFailure(prev, requestScope, err));
        return null;
      } finally {
        if (inFlightConfigRef.current?.promise === inflightPromise) {
          inFlightConfigRef.current = null;
        }
      }
    })();
    inFlightConfigRef.current = { scope: requestScope, nodeId: targetId, promise: inflightPromise };
    return inflightPromise;
  }, [cfg, effectiveScope, wantedNodeId]);

  // #6159：聊天可见且唯一授权目标解析后，静默异步读取当前节点配置（不预载 81 模型大全，后台 0 轮询）。
  // 同域预取已命中时不再因打开面板刷新 /api/status 而重拉全量 /api/nodes（#88022/#88023）。
  useEffect(() => {
    if (!foreground || !fedPolicy.allowLocalProbes) return;
    let live = true;
    const cachedHit = authorizedTargetRef.current.scope === scopeToken
      && authorizedTargetRef.current.status === 'ready'
      && !!wantedNodeId
      && authorizedTargetRef.current.node?.node_id === wantedNodeId;
    if (cachedHit) {
      if (shouldRefreshComposerConfig(scopedConfigRef.current, effectiveScope, Date.now())) {
        void loadScopedNodeConfig({ force: false, nodeIdOverride: wantedNodeId });
      }
      return () => { live = false; };
    }
    if (controlLoad === 'loading') {
      setAuthorizedTarget({ scope: scopeToken, node: null, status: 'loading' });
      return () => { live = false; };
    }
    if (controlLoad === 'error') {
      setAuthorizedTarget({ scope: scopeToken, node: null, status: 'error' });
      return () => { live = false; };
    }
    if (!wantedNodeId) {
      setAuthorizedTarget({ scope: scopeToken, node: null, status: 'unauthorized' });
      return () => { live = false; };
    }
    setAuthorizedTarget(prev => (prev.scope === scopeToken && prev.node?.node_id === wantedNodeId
      ? prev
      : { scope: scopeToken, node: null, status: 'loading' }));
    void (async () => {
      try {
        const { matches } = await fetchHubNode(cfg, { nodeId: wantedNodeId });
        if (!live || effectiveScopeRef.current !== effectiveScope) return;
        if (matches.length !== 1) {
          setAuthorizedTarget({ scope: scopeToken, node: null, status: 'unauthorized' });
          setScopedConfigState({ scope: effectiveScope, status: 'unauthorized', entry: null });
          return;
        }
        setAuthorizedTarget({ scope: scopeToken, node: matches[0], status: 'ready' });
        await loadScopedNodeConfig({ force: false, nodeIdOverride: matches[0].node_id });
      } catch (err) {
        if (!live || effectiveScopeRef.current !== effectiveScope) return;
        setAuthorizedTarget({ scope: scopeToken, node: null, status: 'error' });
        setScopedConfigState(prev => applyScopedConfigFailure(prev, effectiveScope, err));
      }
    })();
    return () => { live = false; };
  }, [foreground, cfg, scopeToken, effectiveScope, wantedNodeId, controlLoad, loadScopedNodeConfig]);

  // #6159：回前台 / 重新聚焦时按 35s 新鲜度门槛按需复核；失焦 / 后台 0 新增轮询。
  const prevForegroundForConfigRef = useRef(foreground);
  useEffect(() => {
    const resumed = foreground && !prevForegroundForConfigRef.current;
    prevForegroundForConfigRef.current = foreground;
    if (resumed && wantedNodeId && targetNode && shouldRefreshComposerConfig(scopedConfigRef.current, effectiveScope, Date.now())) {
      void loadScopedNodeConfig({ force: false, nodeIdOverride: wantedNodeId });
    }
  }, [foreground, wantedNodeId, targetNode, effectiveScope, loadScopedNodeConfig]);

  useEffect(() => {
    if (!foreground || !wantedNodeId || !targetNode) return;
    const maybeRefresh = () => {
      if (!foregroundRef.current) return;
      if (shouldRefreshComposerConfig(scopedConfigRef.current, effectiveScope, Date.now())) {
        void loadScopedNodeConfig({ force: false, nodeIdOverride: wantedNodeId });
      }
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const onVisibility = () => { if (typeof document !== 'undefined' && document.visibilityState === 'visible') maybeRefresh(); };
      window.addEventListener('focus', maybeRefresh);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
      return () => {
        window.removeEventListener('focus', maybeRefresh);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      };
    }
    const sub = AppState.addEventListener?.('change', state => { if (state === 'active') maybeRefresh(); });
    return () => { sub?.remove?.(); };
  }, [foreground, wantedNodeId, targetNode, effectiveScope, loadScopedNodeConfig]);

  // 当打开独立档位选择器且节点未自报该模型可选档位时，仅按需补查该模型的可选档位（不展示模型大全）。
  useEffect(() => {
    if (!variantPickerOpen || !targetNode || !footerModel) return;
    if (activeVariantChoices.kind !== 'unknown') return;
    if (!isOpenCodeV2Node(targetNode)) return;
    const catalogScope = {
      profileId: cfg.profileId ?? null,
      serverUrl: cfg.serverUrl,
      networkId: cfg.networkId ?? null,
      nodeId: targetNode.node_id,
      runtime: targetNode.runtime ?? null,
      version: targetNode.version ?? targetNode.agent_node_version ?? null,
    };
    const cachedCatalog = getScopedCatalogCache(catalogScope);
    if (cachedCatalog) {
      const cachedChoices = paletteVariantChoices(cachedCatalog.snapshot, footerModel);
      if (cachedChoices.kind !== 'unknown') {
        setLazyVariantChoices({ scope: effectiveScope, model: footerModel, choices: cachedChoices });
        return;
      }
    }
    const daemonNodeId = nodeProviderDaemon(targetNode);
    if (!daemonNodeId) return;
    let live = true;
    const requestScope = effectiveScope;
    const requestModel = footerModel;
    setLoadingVariantOptions(true);
    void (async () => {
      try {
        const queued = await queueOpenCodeCatalog(cfg, { nodeId: targetNode.node_id, daemonNodeId });
        if (!live || effectiveScopeRef.current !== requestScope || !queued?.ok) return;
        const reported = reportedCatalogWithVariants(targetNode.opencode_catalog, targetNode.opencode_catalog_variants);
        for (let i = 0; i < 8; i += 1) {
          const polled = await pollOpenCodeCatalog(cfg, queued.request_id);
          if (!live || effectiveScopeRef.current !== requestScope) return;
          if (!polled?.ok) break;
          if (polled.status === 'ready') {
            const merged = mergeReportedVariants(polled.snapshot as unknown as PaletteCatalogSnapshot, reported);
            const snap = (merged ?? polled.snapshot) as unknown as PaletteCatalogSnapshot;
            setScopedCatalogCache(catalogScope, snap, { note: null });
            const nextChoices = paletteVariantChoices(snap, requestModel);
            setLazyVariantChoices({ scope: requestScope, model: requestModel, choices: nextChoices });
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 400));
        }
      } catch { /* keep unknown honestly */ }
      finally {
        if (live) setLoadingVariantOptions(false);
      }
    })();
    return () => { live = false; setLoadingVariantOptions(false); };
  }, [variantPickerOpen, targetNode, footerModel, activeVariantChoices.kind, cfg, effectiveScope]);

  // 账号/网络身份一变，就作废旧作用域（下一帧起 targetNode 为 null，不展示旧节点）。
  // 目标绑定：controlSession.node_id 在当前账号/network 的受权 nodes 里**唯一**匹配；
  // 缺 ID 或歧义 → 零写（不做 .find(alias) 取首个，也不猜 daemon）。
  useEffect(() => {
    if (!modelSheetOpen) return;
    let live = true;
    const prefetched = typeof authorizedTargetRef !== 'undefined'
      && authorizedTargetRef.current.scope === scopeToken
      && authorizedTargetRef.current.status === 'ready'
      && authorizedTargetRef.current.node
      && authorizedTargetRef.current.node.node_id === wantedNodeId
      ? authorizedTargetRef.current.node
      : null;
    if (!prefetched) setResolvedTarget(null);
    setSwitchState({ kind: 'idle' });
    if (controlLoad === 'loading') return () => { live = false; };
    if (controlLoad === 'error') {
      setSwitchState({ kind: 'error', message: t('chat.modelSessionLoadFailed') });
      return () => { live = false; };
    }
    const wanted = wantedNodeId;
    // 没有 node_id 的会话换模型必须拒绝：按 alias 或其它节点兜底会把别人的模型写进来。
    // 但「查看」不能跟着一起失败 —— 面板会给一张只读卡，显示会话上报的模型和原因。
    if (!wanted) {
      setResolvedTarget(null);
      setSwitchState({ kind: 'unsupported', message: t('chat.modelPicker.nodeUnregistered') });
      return () => { live = false; };
    }
    if (prefetched && prefetched.node_id === wanted) {
      setResolvedTarget({ scope: scopeToken, node: prefetched });
      // #6225：命中预取后 0ms 秒开且不闪 loading，同时后台发单节点定向 force 刷新，
      // 拿到最新 opencode_catalog 立即同步给 resolvedTarget 与 authorizedTarget（失败静默保留 prefetched）。
      const startedScope = typeof effectiveScope !== 'undefined' ? effectiveScope : null;
      void (async () => {
        try {
          const { matches } = await fetchHubNode(cfg, { nodeId: wanted, force: true });
          if (!live || (startedScope !== null && typeof effectiveScopeRef !== 'undefined' && effectiveScopeRef.current !== startedScope)) return;
          if (matches.length !== 1 || matches[0].node_id !== wanted) return;
          const fresh = matches[0];
          setResolvedTarget({ scope: scopeToken, node: fresh });
          if (typeof setAuthorizedTarget === 'function') {
            setAuthorizedTarget({ scope: scopeToken, node: fresh, status: 'ready' });
          }
        } catch {
          // 静默忽略后台刷新失败，保留已有 prefetched 画面不回闪错误
        }
      })();
      return () => { live = false; };
    }
    (async () => {
      try {
        const lookupBound = typeof CATALOG_NODE_LOOKUP_TIMEOUT_MS === 'number' ? CATALOG_NODE_LOOKUP_TIMEOUT_MS : 10_000;
        const fetched = typeof raceCatalogTimeout === 'function'
          ? await raceCatalogTimeout(fetchHubNode(cfg, { nodeId: wanted }), lookupBound)
          : await fetchHubNode(cfg, { nodeId: wanted });
        if (!live) return;
        if (!fetched) {
          setSwitchState({ kind: 'error', message: t('chat.modelPicker.loadingNodeError') });
          return;
        }
        const { matches } = fetched;
        // fetchHubNode(cfg, { nodeId }) 严格按当前账号/network 与 node_id 唯一匹配（兼容旧 Hub 0.9.5 客户端过滤）。
        if (matches.length !== 1) {
          setSwitchState({ kind: 'unsupported', message: matches.length === 0 ? t('chat.forkNodeMissing') : t('chat.forkNodeAmbiguous', { count: matches.length }) });
          return;
        }
        setResolvedTarget({ scope: scopeToken, node: matches[0] });
      } catch (e) {
        if (live) {
          setSwitchState({
            kind: 'error',
            message: friendlyNetworkErrorText(e, t('chat.modelPicker.loadingNodeError')).slice(0, 120),
          });
        }
      }
    })();
    return () => { live = false; };
  }, [modelSheetOpen, cfg, scopeToken, wantedNodeId, controlLoad, controlAttempt]);

  // 手机复用页头空间，但来源与桌面一致：只展示当前 scope 内未过期的上报。
  useEffect(() => {
    if (!foreground || !fedPolicy.allowLocalProbes) return;
    let live = true;
    let generation = 0;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const current = ++generation;
      try {
        const data = await fetchNodeStatus(cfg, alias);
        const value = reportedComposerModel(data.sessions ?? [], cfg.networkId, alias);
        if (live && current === generation) {
          if (expiry) clearTimeout(expiry);
          setReportedModel(value ? { scope: composerModelScope, value, expiresAt: Date.now() + 35_000 } : null);
          if (value) expiry = setTimeout(() => { if (live) setReportedModel(null); }, 35_000);
        }
      } catch {
        if (live && current === generation) {
          if (expiry) clearTimeout(expiry);
          setReportedModel(null);
        }
      }
    };
    void poll();
    const timer = setInterval(poll, 30_000);
    return () => { live = false; clearInterval(timer); if (expiry) clearTimeout(expiry); };
  }, [cfg, alias, composerModelScope, foreground, modelStatusTick]);
  const refreshSessionStatus = useCallback(async () => {
    const startedKey = visibleConversationKeyRef.current;
    const read = ++statusRead.current;
    const current = () => mountedRef.current && visibleConversationKeyRef.current === startedKey && read === statusRead.current;
    try {
      const data = cfg.networkId ? await fetchScopedStatus(cfg, { alias, includeNodeId: true }) : await fetchStatus(cfg);
      if (!current()) return;
      const rows = data.sessions ?? [];
      const s = rows.find(x => x.alias === alias && (!cfg.networkId || !x.network_id || x.network_id === cfg.networkId));
      setIdle(idleNode(rows, cfg.networkId, alias, Date.now()));
      setSessionStatus(s?.status ?? 'offline');
      setSessionModel(typeof s?.model === 'string' ? s.model : '');
      const next = chatInfoCaps(s);
      setLightCaps(c => (c.rules === next.rules && c.skills === next.skills ? c : next));
    } catch {
      // Keep the last header, but never suggest a retry on an unverified connection.
      if (current()) setIdle(null);
    }
  }, [cfg, alias]);
  const scheduleQuickStatusRefresh = useCallback((delayMs = 1500) => {
    if (quickStatusTimerRef.current) clearTimeout(quickStatusTimerRef.current);
    quickStatusTimerRef.current = setTimeout(() => {
      quickStatusTimerRef.current = null;
      if (mountedRef.current && foreground) void refreshSessionStatus();
    }, delayMs);
  }, [foreground, refreshSessionStatus]);
  useEffect(() => () => { if (quickStatusTimerRef.current) clearTimeout(quickStatusTimerRef.current); }, []);
  // Deliberately a slower, separate poll than the 5s message poll above:
  // an agent's online/offline state changes far less often than messages
  // do, so 30s keeps the status badge fresh without doubling the chat's
  // request rate. Don't merge the two — they have different freshness needs.
  useEffect(() => {
    setIdle(null);
    setQueuePage(null);
    if (!foreground) return;
    void refreshSessionStatus();
    const t = setInterval(() => { void refreshSessionStatus(); }, 30000);
    return () => {
      ++statusRead.current;
      clearInterval(t);
    };
  }, [foreground, refreshSessionStatus]);
  // 当 5s 消息流检测到入站活跃任务开始或结束时，主动拉一次轻量 status（+ 1.5s 补一次兜底心跳延迟），
  // 避免「停止 / 打断并发送」按钮受 30s 常规状态轮询拖累而迟到或回合结束后残留 15–20s。
  useEffect(() => {
    if (!foreground) return;
    const prev = prevActiveTurnRef.current;
    prevActiveTurnRef.current = hasActiveTurnTask;
    if (prev === null || prev === hasActiveTurnTask) return;
    void refreshSessionStatus();
    scheduleQuickStatusRefresh(1500);
  }, [foreground, hasActiveTurnTask, refreshSessionStatus, scheduleQuickStatusRefresh]);
  // #4591 / #4937 —— 点「停止」：立即切入「正在停止…」防连点态，覆盖 15–20s 收尾窗口（INTERRUPT_STOP_TIMEOUT_MS）
  // 并以 1.5s 快轮询等真凭据（节点回执 / 状态翻 idle / 基线任务终态或收到回复）；
  // 节点明确拒绝（no_active_turn / no_endpoint / no_session）或超时/网络异常时立即解除转圈并展示双语可读原因。
  const clearInterruptTimer = () => {
    if (interruptTimerRef.current) {
      clearTimeout(interruptTimerRef.current);
      interruptTimerRef.current = null;
    }
  };
  const pressInterrupt = () => {
    if (!turnCaps.interrupt || interruptBusy || !interruptable(turnStatus)) return;
    const startedKey = visibleConversationKeyRef.current;
    interruptSeenRef.current = new Set(messages.map(interruptIdOf));
    interruptSentAtRef.current = Date.now();
    interruptBaselineRef.current = sessionStatus ?? '';
    interruptTaskIdRef.current = activeInterruptTaskId(messages, alias);
    interruptAckedRef.current = false;
    setInterrupt({ phase: 'sending', detail: null });
    clearInterruptTimer();

    const failInterrupt = (rawReason: string | null | undefined, unsupported = false) => {
      clearInterruptTimer();
      const reasonKey = classifyInterruptFailure(rawReason);
      const isUnsupported = unsupported || reasonKey === 'chat.interrupt.reason.not_supported';
      const next = interruptAfterSend({ sent: isUnsupported ? 'unsupported' : 'failed', confirmed: false, timedOut: false, detail: rawReason ?? null });
      setInterrupt(next);
      setComposerNotice(isUnsupported ? t('chat.interrupt.unsupported') : t(reasonKey));
      if (reasonKey === 'chat.interrupt.reason.no_active_turn') void refreshSessionStatus();
    };

    const startWaitingTimeout = () => {
      clearInterruptTimer();
      interruptTimerRef.current = setTimeout(() => {
        if (!mountedRef.current || visibleConversationKeyRef.current !== startedKey) return;
        setInterrupt(prev => {
          if (prev.phase !== 'waiting') return prev;
          setComposerNotice(t('chat.interrupt.unconfirmed'));
          return interruptAfterSend({ sent: 'ok', confirmed: false, timedOut: true });
        });
      }, INTERRUPT_STOP_TIMEOUT_MS);
    };

    const runHubInterrupt = () => {
      void interruptTurn(cfg, alias).then(res => {
        if (!mountedRef.current || visibleConversationKeyRef.current !== startedKey) return;
        if (!res.ok) {
          failInterrupt(res.error, res.unsupported);
          return;
        }
        // Hub 只给 accepted；只有 interrupted===true 才算截断凭据。
        const confirmed = ackProvesInterrupted(res.payload);
        if (confirmed) {
          clearInterruptTimer();
          setInterrupt(interruptAfterSend({ sent: 'ok', confirmed: true, timedOut: false }));
          return;
        }
        setInterrupt(interruptAfterSend({ sent: 'ok', confirmed: false, timedOut: false }));
        startWaitingTimeout();
      }).catch(err => {
        if (!mountedRef.current || visibleConversationKeyRef.current !== startedKey) return;
        failInterrupt(err instanceof Error ? err.message : 'network');
      });
    };

    if (localIpcConnected && localProcessNodeId) {
      const targetTaskId = interruptTaskIdRef.current || liveLocalProcessRef.current?.taskId || null;
      const call = localIpcCaps.interrupt || !localIpcCaps.stop
        ? interruptLocalIpc(cfg, localProcessNodeId, targetTaskId)
        : stopLocalIpc(cfg, localProcessNodeId, targetTaskId);
      void call.then(res => {
        if (!mountedRef.current || visibleConversationKeyRef.current !== startedKey) return;
        if (res.ok && res.interrupted) {
          clearInterruptTimer();
          setInterrupt(interruptAfterSend({ sent: 'ok', confirmed: true, timedOut: false }));
          setProcessControlHint(null);
          return;
        }
        const code = res.ok ? (res.reason ?? 'not_supported') : (res.reason ?? res.code);
        setProcessControlHint(describeProcessControlDegrade(code));
        if (classifyInterruptFailure(code) === 'chat.interrupt.reason.no_active_turn') {
          failInterrupt(code);
          return;
        }
        runHubInterrupt();
      }).catch(() => {
        if (!mountedRef.current || visibleConversationKeyRef.current !== startedKey) return;
        setProcessControlHint(describeProcessControlDegrade('disconnected'));
        runHubInterrupt();
      });
      return;
    }

    runHubInterrupt();
  };
  useEffect(() => () => { clearInterruptTimer(); }, []);
  // 点完停止后不等 30s 常规状态轮询：以 INTERRUPT_POLL_MS 快查节点状态与原活跃任务终态，1–2s 内就能确认停止。
  useEffect(() => {
    if (!foreground) return;
    if (!(interrupt.phase === 'waiting' || (interrupt.phase === 'unconfirmed' && lateEvidenceAllowed()))) return;
    let live = true;
    const probe = async () => {
      if (!live) return;
      if (interrupt.phase === 'unconfirmed' && !lateEvidenceAllowed()) return;
      try {
        const data = await fetchStatus(cfg);
        const s = (data.sessions ?? []).find(x => x.alias === alias);
        if (live && s?.status) setSessionStatus(s.status);
      } catch {
        /* ignore transient poll error */
      }
      const trackedTaskId = interruptTaskIdRef.current;
      if (!live || !trackedTaskId) return;
      try {
        const taskData = await fetchTasks(cfg, { to_name: alias, limit: 10, skipStats: true });
        if (live && taskSettledProvesInterrupted(trackedTaskId, taskData.tasks ?? [])) {
          clearInterruptTimer();
          setInterrupt({ phase: 'interrupted', detail: null });
        }
      } catch {
        /* ignore transient poll error */
      }
    };
    const first = setTimeout(() => { void probe(); }, 500);
    const timer = setInterval(() => { void probe(); }, INTERRUPT_POLL_MS);
    return () => { live = false; clearTimeout(first); clearInterval(timer); };
  }, [cfg, alias, foreground, interrupt.phase]);
  // 真凭据之一：节点回执（`interrupt {"ok":true,"interrupted":true}` / 明确拒因）作为新消息出现，或原活跃任务进入终态/收到回复。
  useEffect(() => {
    // unconfirmed 之后仍要继续听：超过窗口才到的真凭据（回执 / 状态翻转 / 任务终态）照样把状态升回来，
    // 否则用户只会停在一句「未确认」上，而其实早就停了。
    if (interrupt.phase !== 'waiting' && interrupt.phase !== 'unconfirmed') return;
    if (interrupt.phase === 'unconfirmed' && !lateEvidenceAllowed()) return;
    const seen = interruptSeenRef.current;
    if (taskSettledProvesInterrupted(interruptTaskIdRef.current, messages)) {
      clearInterruptTimer();
      setInterrupt({ phase: 'interrupted', detail: null });
      return;
    }
    if (hasFreshInterruptReply(messages, seen, interruptIdOf, interruptSentAtRef.current)) {
      // 慢退出 runtime（如 antigravity-acp）先回 interrupted:true 后仍需 9–16s 收尾：
      // 若会话仍在 working 且基线任务未终态，则在 waiting 态提示「等待收尾」，等翻 idle / 任务落终态再转「已停止」。
      if (interrupt.phase === 'waiting' && interruptable(sessionStatus) && !!interruptTaskIdRef.current) {
        if (!interruptAckedRef.current) {
          interruptAckedRef.current = true;
          setComposerNotice(t('chat.interrupt.teardown'));
          void refreshSessionStatus();
        }
        return;
      }
      clearInterruptTimer();
      setInterrupt({ phase: 'interrupted', detail: null });
      return;
    }
    const failureReason = findFreshInterruptFailure(messages, seen, interruptIdOf, interruptSentAtRef.current);
    if (failureReason) {
      clearInterruptTimer();
      const reasonKey = classifyInterruptFailure(failureReason);
      const isUnsupported = reasonKey === 'chat.interrupt.reason.not_supported';
      setInterrupt(interruptAfterSend({ sent: isUnsupported ? 'unsupported' : 'failed', confirmed: false, timedOut: false, detail: failureReason }));
      setComposerNotice(isUnsupported ? t('chat.interrupt.unsupported') : t(reasonKey));
      if (reasonKey === 'chat.interrupt.reason.no_active_turn') void refreshSessionStatus();
    }
  }, [messages, interrupt.phase, sessionStatus, refreshSessionStatus]);
  // 真凭据之二：会话状态从「在飞」翻走（回合真的结束）。只在刚发过停止时才算。
  useEffect(() => {
    // 若点击时因 30s 状态轮询滞后 sessionStatus 还是 idle（靠 hasActiveTurnTask 触发了停止），
    // 等待期间一旦观察到 working，就把基线升成 working，这样随后翻回 idle 也能作为凭据。
    if ((interrupt.phase === 'sending' || interrupt.phase === 'waiting') && !interruptable(interruptBaselineRef.current) && interruptable(sessionStatus)) {
      interruptBaselineRef.current = sessionStatus;
    }
    // 跟「点击那一刻」比，而不是跟上一拍比：停止很快时状态会在工具回执回来前就翻掉，
    // 那一拍如果被当成「上一拍」就会把唯一一次证据吃掉（真机 chuqi 报的「明明停了却显示未确认」就是这个）。
    if (!(interrupt.phase === 'waiting' || (interrupt.phase === 'unconfirmed' && lateEvidenceAllowed()))) return;
    if (statusFlipProvesInterrupted(interruptBaselineRef.current, sessionStatus) || (interruptAckedRef.current && !interruptable(sessionStatus) && (sessionStatus ?? '').trim() !== '')) {
      clearInterruptTimer();
      setInterrupt({ phase: 'interrupted', detail: null });
    }
  }, [sessionStatus, interrupt.phase]);
  // 已停止 / 过期未确认 / 失败态不再永久挂死在输入栏上。
  useEffect(() => {
    if (interrupt.phase === 'interrupted') {
      setComposerNotice(t('chat.interrupt.interrupted'));
      setPostStopSuppress(prev => prev ?? { at: Date.now(), baselineTaskId: interruptTaskIdRef.current });
      const timer = setTimeout(() => setInterrupt(idleInterrupt()), INTERRUPT_CLEAR_MS);
      return () => clearTimeout(timer);
    }
    if ((interrupt.phase === 'unconfirmed' || interrupt.phase === 'failed' || interrupt.phase === 'unsupported') && !interruptable(turnStatus)) {
      const timer = setTimeout(() => setInterrupt(idleInterrupt()), INTERRUPT_CLEAR_MS);
      return () => clearTimeout(timer);
    }
    if (interrupt.phase === 'unsupported') {
      const timer = setTimeout(() => setInterrupt(idleInterrupt()), 3500);
      return () => clearTimeout(timer);
    }
  }, [interrupt.phase, turnStatus]);
  // 停止已确认但 sessionStatus 仍是陈旧 working 时：立即同步拉一次状态并短间隔追到真实 idle，
  // 期间用 postStopSuppress 阻止 2.2s 清态瞬间「■ 停止」按钮回弹。
  useEffect(() => {
    if (!postStopSuppress) return;
    if (!interruptable(sessionStatus) || (activeInboundTaskId && activeInboundTaskId !== postStopSuppress.baselineTaskId)) {
      setPostStopSuppress(null);
      return;
    }
    const remaining = postStopSuppress.at + POST_STOP_SUPPRESS_MS - Date.now();
    if (remaining <= 0) {
      setPostStopSuppress(null);
      return;
    }
    if (foreground) void refreshSessionStatus();
    const pollTimer = foreground ? setInterval(() => { void refreshSessionStatus(); }, INTERRUPT_POLL_MS) : null;
    const expireTimer = setTimeout(() => setPostStopSuppress(null), remaining);
    return () => {
      if (pollTimer) clearInterval(pollTimer);
      clearTimeout(expireTimer);
    };
  }, [postStopSuppress, sessionStatus, activeInboundTaskId, foreground, refreshSessionStatus]);

  const [nodeRuntimeMeta, setNodeRuntimeMeta] = useState<{ runtime: string | null; generation: string | null }>({ runtime: null, generation: null });

  // 全量行:能力位很少变,不跟 30s 轮询(全量投影比 light 大一个量级)。失败就保留上一次 / 退回 light。
  // 换了聊天对象先清掉,别让上一个 agent 的能力位挂在这一个的聊天信息里。
  useEffect(() => { setFullCaps(null); setControlState(null); }, [cfg, alias]);
  // #6173 / #5937 / #6198: 切换会话时清掉 Codex 登录/来源弹窗、自动展开态与上一个节点的账号/额度/来源投影，避免跨节点串显。
  useEffect(() => {
    setCodexLoginOpen(false);
    setCodexQuotaAutoExpand(false);
    setCodexSourcePickerOpen(false);
    setCodexNodeInfo({ alias: '', node: null });
  }, [cfg, alias]);
  useEffect(() => {
    if (!infoOpen) setCodexQuotaAutoExpand(false);
  }, [infoOpen]);
  // #4591 真机回访：停止的「未确认」提示是**这个会话**的状态，切到别的节点必须清掉，
  // 否则上一次的提示会挂在另一个节点的聊天框上（用户会以为这个节点也没停）。
  const [nodeDescription, setNodeDescription] = useState<string>('');
  const [promptPending, setPromptPending] = useState<ParsedPromptPending | null>(null);
  useEffect(() => {
    clearInterruptTimer();
    if (quickStatusTimerRef.current) clearTimeout(quickStatusTimerRef.current);
    quickStatusTimerRef.current = null;
    prevActiveTurnRef.current = null;
    interruptSendBusyRef.current = false;
    setInterruptSending(false);
    setPostStopSuppress(null);
    interruptSeenRef.current = new Set();
    interruptSentAtRef.current = 0;
    interruptBaselineRef.current = '';
    interruptAckedRef.current = false;
    setInterrupt(idleInterrupt());
    setComposerNotice(null);
    interruptTaskIdRef.current = '';
    setNodeDescription('');
    setPromptPending(null);
    setNodeRuntimeMeta({ runtime: null, generation: null });
    setAgyNodeInfo({ alias: '', capable: false, state: 'unknown', nodeId: null, quota: null });
  }, [cfg, alias]);
  const controlFlagGen = controlSession?.config_snapshot?.flags?.opencodeGeneration;
  const resolvedRuntime = nodeRuntimeMeta.runtime ?? reportedValue?.runtime ?? controlSession?.runtime ?? targetNode?.runtime ?? null;
  const resolvedGeneration = nodeRuntimeMeta.generation ?? controlSession?.opencode_generation ?? targetNode?.opencode_generation ?? (typeof controlFlagGen === 'string' ? controlFlagGen : null);
  const activeWrite = activeVariantWriteState(variantWriteState, effectiveScope);
  const activeAgentWrite = activeAgentWriteState(agentWriteState, effectiveScope);
  const codexMutexScopeKey = wantedNodeId ? codexModelSourceScopeKey(cfg, wantedNodeId) : '';
  const nodeUnconfirmedLocked = activeWrite.kind === 'unconfirmed'
    || activeModelWrite.kind === 'unconfirmed'
    || activeAgentWrite.kind === 'unconfirmed'
    || isCodexSourceWriteLocked(codexMutexScopeKey);
  const codexWrite = useCodexComposerChange(cfg, effectiveScope, wantedNodeId ?? targetNode?.node_id ?? null, receiveEffectiveConfig);
  const nodeWriteBlocked = codexWrite.pending || isNodeConfigWriteBlocked({
    writeBusy: nodeConfigWriteBusy || isCodexSourceWriteLocked(codexMutexScopeKey),
    variantWrite: variantWriteState,
    modelWrite: modelWriteState,
    agentWrite: agentWriteState,
    scope: effectiveScope,
  });
  const variantGate = variantWritable({
    variantCapable: effectiveEntry?.variantCapable ?? null,
    runtime: resolvedRuntime,
  });
  const variantPillState = resolveComposerVariantPillState({
    configState: scopedConfigState,
    scope: effectiveScope,
    effectiveModel: footerModel,
    runtime: resolvedRuntime,
    generation: resolvedGeneration,
    choices: activeVariantChoices,
    loadingOptions: loadingVariantOptions,
    writeState: variantWriteState,
    hasTargetNode: !!targetNode,
    targetLoadPending: controlLoad === 'loading'
      || (!!wantedNodeId && authorizedTarget.scope !== scopeToken)
      || (authorizedTarget.scope === scopeToken && authorizedTarget.status === 'loading')
      || (!!targetNode && scopedConfigState.scope !== effectiveScope),
  });
  const showVariantControl = composerShowsVariantControl({
    runtime: resolvedRuntime,
    agent: controlSession?.agent,
    generation: resolvedGeneration,
    variant: footerVariant,
  }) && variantPillState.kind !== 'unavailable' && fedPolicy.allowVariantPicker;
  const variantInlineNotice = resolveVariantInlineNotice({
    scope: effectiveScope,
    writeState: variantWriteState,
    configState: scopedConfigState,
    needsReselect: !!variantNeedsReselect && variantNeedsReselect.scope === effectiveScope && variantNeedsReselect.model === footerModel,
  });
  const footerShortModel = footerDisplayModel ? composerModelShortLabel(footerDisplayModel, knownCatalogProviders) : '';
  const modelInlineNotice = useMemo(() => {
    if (activeModelWrite.kind === 'pending') {
      return { kind: 'pending' as const, text: t('chat.variantStatus.waiting') };
    }
    if (activeModelWrite.kind === 'rejected') {
      const prevShort = activeModelWrite.previousModel
        ? composerModelShortLabel(activeModelWrite.previousModel, knownCatalogProviders)
        : t('chat.modelUnknown');
      return { kind: 'rejected' as const, text: t('chat.variantStatus.rejected', { value: prevShort }) };
    }
    if (activeModelWrite.kind === 'unconfirmed') {
      return { kind: 'unconfirmed' as const, text: t('chat.variantStatus.unconfirmed') };
    }
    if (activeAgentWrite.kind === 'pending') {
      return { kind: 'pending' as const, text: t('chat.variantStatus.waiting') };
    }
    if (activeAgentWrite.kind === 'unconfirmed') {
      return { kind: 'unconfirmed' as const, text: t('chat.variantStatus.unconfirmed') };
    }
    if (activeAgentWrite.kind === 'rejected') {
      return { kind: 'rejected' as const, text: t('chat.modelPicker.failed', { message: activeAgentWrite.reason }) };
    }
    if (activeAgentWrite.kind === 'confirmed') {
      return { kind: 'confirmed' as const, text: t('composerAgent.applied', { value: activeAgentWrite.agent }) };
    }
    return null;
  }, [activeModelWrite, activeAgentWrite, knownCatalogProviders]);
  // 模型未确认态（含 OpenCode V2 已受理未确认）优先于「上次读取」显示，确保双端均有只读刷新入口且绝不双行叠加。
  const showModelInlineNotice = showModelInfo && !!modelInlineNotice && (
    modelInlineNotice.kind === 'unconfirmed'
    || !showVariantControl
    || !variantInlineNotice
  );
  const showVariantInlineNotice = showVariantControl && !!variantInlineNotice && !showModelInlineNotice;
  const pillAccentColor = pickAccessibleAccent(colors.accent, colors.subtleFill, colors.text, 3.0);

  const restoreTriggerFocus = useCallback((refObj: { current: any }, fallbackTestId: string) => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const pick = () => {
      const target = refObj.current;
      if (target && typeof target.focus === 'function' && target.isConnected !== false) return target;
      return document.querySelector<HTMLElement>(`[data-testid="${fallbackTestId}"]`);
    };
    const el = pick();
    if (el) {
      try { el.focus(); } catch {}
    }
    queueMicrotask(() => {
      const again = pick();
      if (again) { try { again.focus(); } catch {} }
    });
  }, []);

  const closeVariantPicker = useCallback((opts?: { restoreFocus?: boolean }) => {
    setVariantPickerOpen(false);
    if (opts?.restoreFocus !== false) {
      restoreTriggerFocus(variantReturnFocusRef, 'composer-variant-entry');
    }
  }, [restoreTriggerFocus]);

  const closeModelPalette = useCallback((opts?: { restoreFocus?: boolean }) => {
    setModelSheetOpen(false);
    if (opts?.restoreFocus !== false) {
      restoreTriggerFocus(modelReturnFocusRef, 'composer-model-entry');
    }
  }, [setModelSheetOpen, restoreTriggerFocus]);

  const openVariantPicker = useCallback(() => {
    if (variantPillState.kind === 'unavailable') return;
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const triggerEl = document.querySelector<HTMLElement>('[data-testid="composer-variant-entry"]');
      variantReturnFocusRef.current = triggerEl;
      if (desktop && triggerEl) {
        const rect = triggerEl.getBoundingClientRect();
        setDesktopVariantAnchor({
          left: Math.round(rect.left),
          bottom: Math.round(Math.max(0, window.innerHeight - rect.top)),
        });
      }
    }
    if (modelSheetOpen) setModelSheetOpen(false);
    if (emojiPickerOpen) setEmojiPickerOpen(false);
    if (variantPillState.kind === 'unfetched' || shouldRefreshComposerConfig(scopedConfigRef.current, effectiveScope, Date.now())) {
      void loadScopedNodeConfig({ force: variantPillState.kind === 'unfetched' });
    }
    setVariantPickerOpen(true);
  }, [variantPillState.kind, desktop, modelSheetOpen, emojiPickerOpen, setModelSheetOpen, effectiveScope, loadScopedNodeConfig]);

  const toggleEmojiPicker = useCallback(() => {
    if (emojiPickerOpen) {
      setEmojiPickerOpen(false);
      return;
    }
    const host = hostSelection(mainComposerRef.current);
    emojiSelectionRef.current = host ?? selectionCaptureRef.current.peek().live;
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const triggerEl = document.querySelector<HTMLElement>('[data-testid="composer-desktop-emoji"]');
      if (desktop && triggerEl) {
        const rect = triggerEl.getBoundingClientRect();
        setDesktopEmojiAnchor({
          left: Math.round(rect.left),
          bottom: Math.round(Math.max(0, window.innerHeight - rect.top)),
        });
      }
    }
    if (modelSheetOpen) setModelSheetOpen(false);
    if (variantPickerOpen) setVariantPickerOpen(false);
    setCodexSourcePickerOpen(false);
    setEmojiPickerOpen(true);
  }, [emojiPickerOpen, desktop, modelSheetOpen, variantPickerOpen, setModelSheetOpen]);

  const handleSelectEmoji = useCallback((emoji: string) => {
    const inserted = insertEmojiAtSelection(draftRef.current, emoji, emojiSelectionRef.current);
    draftRef.current = inserted.value;
    setDraft(inserted.value);
    setDraftCursor(inserted.cursor);
    if (Platform.OS !== 'web') placeCursor(inserted.cursor);
    emojiSelectionRef.current = { start: inserted.cursor, end: inserted.cursor };
    finishEmojiPick(inserted.cursor);
  }, [setDraft, finishEmojiPick]);

  const toggleModelPalette = useCallback(() => {
    if (codexUnifiedPickerRef.current) {
      setCodexSourcePickerFocus('default');
      setCodexSourceReturnSelector('[data-testid="composer-model-entry"]');
      setVariantPickerOpen(false);
      setModelSheetOpen(false);
      setCodexSourcePickerOpen(prev => !prev);
      return;
    }
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      modelReturnFocusRef.current = document.querySelector<HTMLElement>('[data-testid="composer-model-entry"]');
    }
    if (modelSheetOpen) {
      closeModelPalette();
    } else {
      setVariantPickerOpen(false);
      setModelSheetOpen(true);
    }
  }, [modelSheetOpen, closeModelPalette, setModelSheetOpen]);

  // #6159 / #88044：只读刷新当前节点配置与待确认回执（绝不重发写入，绝不在读回确认终态前提前清空 unconfirmed）。
  const handleRefreshVariantStatus = useCallback(async () => {
    const requestScope = effectiveScope;
    const after = await loadScopedNodeConfig({ force: true });
    if (effectiveScopeRef.current !== requestScope) return;
    const ws = activeVariantWriteState(variantWriteStateRef.current, requestScope);
    if (ws.kind === 'unconfirmed' && after) {
      const judged = evaluateVariantWriteReadback({
        after,
        updateId: ws.updateId,
        requestedModel: ws.model,
        requestedVariant: ws.requestedVariant,
        baseRevision: ws.baseRevision,
      });
      if (judged.kind === 'confirmed') {
        setVariantWriteState({
          kind: 'confirmed',
          scope: requestScope,
          nodeId: ws.nodeId,
          model: ws.model,
          variant: ws.requestedVariant,
          confirmedAt: Date.now(),
        });
      } else if (judged.kind === 'rejected') {
        setVariantWriteState({
          kind: 'rejected',
          scope: requestScope,
          nodeId: ws.nodeId,
          model: ws.model,
          requestedVariant: ws.requestedVariant,
          restoredVariant: ws.previousVariant,
          reason: judged.reason,
        });
      }
    }
    const mw = activeModelWriteState(modelWriteStateRef.current, requestScope);
    if (mw.kind === 'unconfirmed' && after) {
      const judgedModel = evaluateModelWriteReadback({
        after,
        updateId: mw.updateId,
        requestedModel: mw.requestedModel,
        previousModel: mw.previousModel,
        baseRevision: mw.baseRevision,
        applyMode: mw.applyMode,
        requireEffectiveModel: mw.requireEffectiveModel,
      });
      if (judgedModel.kind === 'confirmed') {
        setModelWriteState({ kind: 'idle' });
        if (ws.kind !== 'unconfirmed') setVariantWriteState({ kind: 'idle' });
        setModelStatusTick(n => n + 1);
      } else if (judgedModel.kind === 'rejected') {
        setModelWriteState({
          kind: 'rejected',
          scope: requestScope,
          nodeId: mw.nodeId,
          previousModel: mw.previousModel,
          reason: judgedModel.reason,
        });
      }
    }
    const aw = activeAgentWriteState(agentWriteStateRef.current, requestScope);
    if (aw.kind === 'unconfirmed' && after) {
      const judgedAgent = evaluateAgentWriteReadback({
        after,
        updateId: aw.updateId,
        requestedAgent: aw.requestedAgent,
        baseRevision: aw.baseRevision,
      });
      if (judgedAgent.kind === 'confirmed') {
        setAgentWriteState({
          kind: 'confirmed',
          scope: requestScope,
          nodeId: aw.nodeId,
          agent: aw.requestedAgent,
          confirmedAt: Date.now(),
        });
      } else if (judgedAgent.kind === 'rejected') {
        setAgentWriteState({
          kind: 'rejected',
          scope: requestScope,
          nodeId: aw.nodeId,
          requestedAgent: aw.requestedAgent,
          previousAgent: aw.previousAgent,
          reason: judgedAgent.reason,
        });
      }
    }
  }, [effectiveScope, loadScopedNodeConfig]);

  // #6159：聊天层独立档位切换与确认状态机（同交互帧乐观更新 + 立即收起，浮层卸载不打断）。
  const handleSelectVariant = useCallback((next: string | null) => {
    const requestScope = effectiveScope;
    const entry = activeScopedComposerConfig(scopedConfigRef.current, requestScope);
    const currentConfirmed = readScopedComposerVariant(entry, footerModel);
    // #88044 / #6198：同节点模型/档位/Agent/来源写入互斥，覆盖 pending 与 unconfirmed（未决态严禁二次写入）。
    if (isNodeConfigWriteBlocked({
      writeBusy: nodeConfigWriteLockRef.current || isCodexSourceWriteLocked(codexMutexScopeKey),
      variantWrite: variantWriteStateRef.current,
      modelWrite: modelWriteStateRef.current,
      agentWrite: agentWriteStateRef.current,
      scope: requestScope,
    })) {
      closeVariantPicker();
      return;
    }
    // 原值重选：0 次写，仅收起。
    if (currentConfirmed !== undefined && next === currentConfirmed) {
      closeVariantPicker();
      return;
    }
    if (!targetNode || !entry) {
      closeVariantPicker();
      return;
    }
    const gate = variantWritable({
      variantCapable: entry.variantCapable,
      runtime: resolvedRuntime ?? entry.config.runtime ?? null,
    });
    const effectiveModelId = (entry.config.model_effective ?? '').trim();
    const invalid = variantValueError(next);
    if (!gate.ok || !effectiveModelId || invalid) {
      closeVariantPicker();
      return;
    }
    // 同一交互帧：加锁 + 乐观更新胶囊 + 立即收起浮层。
    nodeConfigWriteLockRef.current = true;
    setNodeConfigWriteBusy(true);
    setVariantNeedsReselect(null);
    setVariantWriteState({
      kind: 'pending',
      scope: requestScope,
      nodeId: targetNode.node_id,
      model: effectiveModelId,
      requestedVariant: next,
      previousVariant: currentConfirmed,
      startedAt: Date.now(),
    });
    closeVariantPicker();

    const requestCfg = cfg;
    const targetNodeId = targetNode.node_id;
    const baseRevision = entry.config.config_revision;
    void (async () => {
      try {
        const res = await updateNodeConfig(requestCfg, {
          nodeId: targetNodeId,
          baseRevision,
          // #4823 / #6159：最小补丁，只发 modelVariant（默认=null、无='none'，绝不带 model key）。
          patch: buildConfigPatch({ modelVariant: next }),
        });
        if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
        if (!res.ok) {
          // #88044：提交丢回执 / 502 / 超时 / 断流等传输结果未知，绝不误判为明确拒绝「未切换」，转入未确认只读刷新态。
          if (isUncertainNodeConfigWriteResult(res)) {
            setVariantWriteState({
              kind: 'unconfirmed',
              scope: requestScope,
              nodeId: targetNodeId,
              model: effectiveModelId,
              requestedVariant: next,
              previousVariant: currentConfirmed,
              baseRevision,
              updateId: undefined,
              reason: res.error || 'transport_uncertain',
            });
            return;
          }
          if (res.conflict) {
            void loadScopedNodeConfig({ force: true, nodeIdOverride: targetNodeId });
          }
          setVariantWriteState({
            kind: 'rejected',
            scope: requestScope,
            nodeId: targetNodeId,
            model: effectiveModelId,
            requestedVariant: next,
            restoredVariant: currentConfirmed,
            reason: res.error || 'rejected',
          });
          return;
        }
        const updateId = res.update_id;
        setVariantWriteState(prev => (prev.kind === 'pending' && prev.scope === requestScope
          ? { ...prev, updateId }
          : prev));
        let lastReason = 'timeout';
        for (let i = 0; i < VARIANT_CONFIRM_RETRY_DELAYS_MS.length; i += 1) {
          const waitMs = VARIANT_CONFIRM_RETRY_DELAYS_MS[i];
          if (i > 0) {
            await new Promise(resolve => setTimeout(resolve, waitMs));
          }
          if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
          // 失焦/后台停止新增轮询：直接转入未决，等回前台再按需查询。
          if (!foregroundRef.current) break;
          let after: NodeConfigRead | null = null;
          try {
            after = await fetchNodeConfig(requestCfg, targetNodeId);
          } catch {
            lastReason = 'network_error';
            continue;
          }
          if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
          const judged = evaluateVariantWriteReadback({
            after,
            updateId,
            requestedModel: effectiveModelId,
            requestedVariant: next,
            baseRevision,
          });
          if (judged.kind === 'confirmed') {
            setScopedConfigState(prev => applyScopedConfigReadback(prev, requestScope, targetNodeId, after, Date.now()));
            setVariantWriteState({
              kind: 'confirmed',
              scope: requestScope,
              nodeId: targetNodeId,
              model: effectiveModelId,
              variant: next,
              confirmedAt: Date.now(),
            });
            return;
          }
          if (judged.kind === 'rejected') {
            if (after) {
              setScopedConfigState(prev => applyScopedConfigReadback(prev, requestScope, targetNodeId, after, Date.now()));
            }
            setVariantWriteState({
              kind: 'rejected',
              scope: requestScope,
              nodeId: targetNodeId,
              model: effectiveModelId,
              requestedVariant: next,
              restoredVariant: currentConfirmed,
              reason: judged.reason,
            });
            return;
          }
          lastReason = judged.reason;
        }
        if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
        setVariantWriteState({
          kind: 'unconfirmed',
          scope: requestScope,
          nodeId: targetNodeId,
          model: effectiveModelId,
          requestedVariant: next,
          previousVariant: currentConfirmed,
          baseRevision,
          updateId,
          reason: lastReason,
        });
      } catch (err) {
        // #88044：请求异常/响应流中断结果未知，转入 unconfirmed 而非误报 rejected。
        if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
        setVariantWriteState({
          kind: 'unconfirmed',
          scope: requestScope,
          nodeId: targetNodeId,
          model: effectiveModelId,
          requestedVariant: next,
          previousVariant: currentConfirmed,
          baseRevision,
          updateId: undefined,
          reason: err instanceof Error ? err.message : String(err),
        });
      } finally {
        if (effectiveScopeRef.current === requestScope) {
          nodeConfigWriteLockRef.current = false;
          if (mountedRef.current) setNodeConfigWriteBusy(false);
        }
      }
    })();
  }, [effectiveScope, footerModel, targetNode, resolvedRuntime, cfg, closeVariantPicker, loadScopedNodeConfig]);

  // #6159 / #6164 / #88022 / #88044：全 Runtime（AGY / OpenCode V2 / 非 AGY ACP）模型切换统一乐观秒关（≤100ms）+ 后台静默确认/冲突重载/失败回退/未确认互斥。
  const handleOptimisticModelSelect = useCallback((input: {
    modelId: string;
    previousModel?: string;
    activeConfig: NodeConfigRead | null;
    choices?: VariantChoices;
    currentVariant?: string | null | undefined;
    requireEffectiveModel?: boolean;
    hotCapable?: boolean;
    isOpenCodeV2?: boolean;
  }) => {
    const requestScope = effectiveScope;
    const prevModel = (input.previousModel ?? footerModel ?? '').trim();
    if (!targetNode) {
      closeModelPalette();
      return;
    }
    if (isNodeConfigWriteBlocked({
      writeBusy: nodeConfigWriteLockRef.current,
      variantWrite: variantWriteStateRef.current,
      modelWrite: modelWriteStateRef.current,
      agentWrite: agentWriteStateRef.current,
      scope: requestScope,
    })) {
      closeModelPalette();
      return;
    }
    const targetNodeId = targetNode.node_id;
    const requestCfg = cfg;
    const isV2 = input.isOpenCodeV2 === true;
    const hotCapable = input.hotCapable ?? (
      isV2
      || input.activeConfig?.agy_hot_model_capable === true
      || effectiveEntry?.config.agy_hot_model_capable === true
      || targetNode.agy_hot_model_capable === true
    );
    const requireEffective = input.requireEffectiveModel ?? isV2;

    // 同一交互帧：加互斥锁 + 乐观显示新模型与待确认 + 立刻关闭浮层/底部 Sheet（≤100ms）。
    nodeConfigWriteLockRef.current = true;
    setNodeConfigWriteBusy(true);
    setAgentWriteState({ kind: 'idle' });
    setModelWriteState({
      kind: 'pending',
      scope: requestScope,
      nodeId: targetNodeId,
      requestedModel: input.modelId,
      previousModel: prevModel,
      applyMode: hotCapable ? 'hot' : 'restart',
    });
    closeModelPalette();

    void (async () => {
      let baseRevision: number | undefined;
      let effectiveApplyMode: string = hotCapable ? 'hot' : 'restart';
      let updateId: string | undefined;
      let writeSubmitted = false;
      try {
        let activeConfig = input.activeConfig ?? activeScopedComposerConfig(scopedConfigRef.current, requestScope)?.config ?? null;
        if (!activeConfig) {
          activeConfig = await fetchNodeConfig(requestCfg, targetNodeId).catch(() => null);
          if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
          if (activeConfig) {
            setScopedConfigState(prev => applyScopedConfigReadback(prev, requestScope, targetNodeId, activeConfig, Date.now()));
          }
        }
        if (!activeConfig) {
          setModelWriteState({ kind: 'rejected', scope: requestScope, nodeId: targetNodeId, previousModel: prevModel, reason: 'no_config' });
          return;
        }
        baseRevision = activeConfig.config_revision;
        writeSubmitted = true;
        const res = await updateNodeConfig(requestCfg, {
          nodeId: targetNodeId,
          baseRevision,
          patch: buildConfigPatch({ model: input.modelId }),
        });
        if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
        if (!res.ok) {
          // #88044：传输结果未知（502/超时/断流）转入 unconfirmed，绝不宣称失败、绝不重发。
          if (isUncertainNodeConfigWriteResult(res)) {
            setModelWriteState({
              kind: 'unconfirmed',
              scope: requestScope,
              nodeId: targetNodeId,
              requestedModel: input.modelId,
              previousModel: prevModel,
              baseRevision,
              updateId: undefined,
              applyMode: effectiveApplyMode,
              requireEffectiveModel: requireEffective,
              reason: res.error || 'transport_uncertain',
            });
            return;
          }
          if (res.conflict) {
            void loadScopedNodeConfig({ force: true, nodeIdOverride: targetNodeId });
          }
          if (isV2 && !res.conflict && composerModelSwitchUnsupported(res.error)) {
            setSwitchState({ kind: 'unsupported' });
          }
          setModelWriteState({ kind: 'rejected', scope: requestScope, nodeId: targetNodeId, previousModel: prevModel, reason: res.error || 'failed' });
          return;
        }
        updateId = res.update_id;
        effectiveApplyMode = res.apply_mode ?? effectiveApplyMode;
        setModelWriteState(prev => (prev.kind === 'pending' && prev.scope === requestScope
          ? { ...prev, baseRevision, updateId, applyMode: effectiveApplyMode }
          : prev));
        const pollDelays = effectiveApplyMode === 'hot' ? MODEL_CONFIRM_HOT_POLL_DELAYS_MS : [200];
        let after: NodeConfigRead | null = null;
        let judged: ReturnType<typeof evaluateModelWriteReadback> = { kind: 'pending', reason: 'timeout' };
        for (let i = 0; i < pollDelays.length; i += 1) {
          if (pollDelays[i] > 0) {
            await new Promise(resolve => setTimeout(resolve, pollDelays[i]));
          }
          if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
          if (!foregroundRef.current) break;
          after = await fetchNodeConfig(requestCfg, targetNodeId).catch(() => null);
          if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
          judged = evaluateModelWriteReadback({
            after,
            updateId,
            requestedModel: input.modelId,
            previousModel: prevModel,
            baseRevision,
            applyMode: effectiveApplyMode,
            requireEffectiveModel: requireEffective,
          });
          if (judged.kind === 'confirmed' || judged.kind === 'rejected') break;
        }
        if (judged.kind === 'confirmed') {
          if (after) {
            setScopedConfigState(prev => applyScopedConfigReadback(prev, requestScope, targetNodeId, after, Date.now()));
          }
          if (isV2 && input.choices) {
            const carry = variantAfterModelSwitch({
              previousModel: prevModel || null,
              nextModel: input.modelId,
              currentVariant: input.currentVariant,
              nextModelVariants: input.choices.kind === 'unknown'
                ? undefined
                : input.choices.kind === 'none'
                  ? []
                  : input.choices.options,
            });
            setLazyVariantChoices({ scope: requestScope, model: input.modelId, choices: input.choices });
            setVariantNeedsReselect(carry.action === 'must-reselect' ? { scope: requestScope, model: input.modelId } : null);
            setVariantWriteState({ kind: 'idle' });
          }
          setModelWriteState({ kind: 'idle' });
          setModelStatusTick(n => n + 1);
          return;
        }
        if (judged.kind === 'rejected') {
          if (after) {
            setScopedConfigState(prev => applyScopedConfigReadback(prev, requestScope, targetNodeId, after, Date.now()));
          }
          if (isV2 && composerModelSwitchUnsupported(null, { updateId, last: after?.last_update })) {
            setSwitchState({ kind: 'unsupported' });
          }
          setModelWriteState({ kind: 'rejected', scope: requestScope, nodeId: targetNodeId, previousModel: prevModel, reason: judged.reason });
          return;
        }
        setModelWriteState({
          kind: 'unconfirmed',
          scope: requestScope,
          nodeId: targetNodeId,
          requestedModel: input.modelId,
          previousModel: prevModel,
          baseRevision,
          updateId,
          applyMode: effectiveApplyMode,
          requireEffectiveModel: requireEffective,
          reason: judged.reason,
        });
      } catch (err) {
        if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (writeSubmitted) {
          setModelWriteState({
            kind: 'unconfirmed',
            scope: requestScope,
            nodeId: targetNodeId,
            requestedModel: input.modelId,
            previousModel: prevModel,
            baseRevision,
            updateId,
            applyMode: effectiveApplyMode,
            requireEffectiveModel: requireEffective,
            reason: msg,
          });
        } else {
          setModelWriteState({ kind: 'rejected', scope: requestScope, nodeId: targetNodeId, previousModel: prevModel, reason: msg });
        }
      } finally {
        if (effectiveScopeRef.current === requestScope) {
          nodeConfigWriteLockRef.current = false;
          if (mountedRef.current) setNodeConfigWriteBusy(false);
        }
      }
    })();
  }, [cfg, effectiveScope, footerModel, targetNode, effectiveEntry, closeModelPalette, loadScopedNodeConfig]);

  const handleOptimisticAgyModelSelect = useCallback((modelId: string, passedConfig: NodeConfigRead | null) => {
    handleOptimisticModelSelect({
      modelId,
      previousModel: footerModel,
      activeConfig: passedConfig,
      requireEffectiveModel: false,
      isOpenCodeV2: false,
    });
  }, [handleOptimisticModelSelect, footerModel]);

  // #6164：OpenCode V2 切 Agent 统一乐观秒关 + 后台静默确认/失败回退/未确认互斥（消灭弹窗内 12×500ms 阻塞）。
  const handleOptimisticAgentSelect = useCallback((agent: string, passedConfig: NodeConfigRead) => {
    const requestScope = effectiveScope;
    if (!targetNode) {
      closeModelPalette();
      return;
    }
    if (isNodeConfigWriteBlocked({
      writeBusy: nodeConfigWriteLockRef.current,
      variantWrite: variantWriteStateRef.current,
      modelWrite: modelWriteStateRef.current,
      agentWrite: agentWriteStateRef.current,
      scope: requestScope,
    })) {
      closeModelPalette();
      return;
    }
    const targetNodeId = targetNode.node_id;
    const requestCfg = cfg;
    const prevAgent = passedConfig.agent;
    const baseRevision = passedConfig.config_revision;

    nodeConfigWriteLockRef.current = true;
    setNodeConfigWriteBusy(true);
    setAgentWriteState({
      kind: 'pending',
      scope: requestScope,
      nodeId: targetNodeId,
      requestedAgent: agent,
      previousAgent: prevAgent,
      baseRevision,
    });
    closeModelPalette();

    void (async () => {
      let updateId: string | undefined;
      let writeSubmitted = false;
      try {
        writeSubmitted = true;
        const res = await updateNodeConfig(requestCfg, {
          nodeId: targetNodeId,
          baseRevision,
          patch: { agent },
        });
        if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
        if (!res.ok) {
          if (isUncertainNodeConfigWriteResult(res)) {
            setAgentWriteState({
              kind: 'unconfirmed',
              scope: requestScope,
              nodeId: targetNodeId,
              requestedAgent: agent,
              previousAgent: prevAgent,
              baseRevision,
              updateId: undefined,
              reason: res.error || 'transport_uncertain',
            });
            return;
          }
          if (res.conflict) {
            void loadScopedNodeConfig({ force: true, nodeIdOverride: targetNodeId });
          }
          setAgentWriteState({
            kind: 'rejected',
            scope: requestScope,
            nodeId: targetNodeId,
            requestedAgent: agent,
            previousAgent: prevAgent,
            reason: res.error || 'failed',
          });
          return;
        }
        updateId = res.update_id;
        setAgentWriteState(prev => (prev.kind === 'pending' && prev.scope === requestScope
          ? { ...prev, updateId }
          : prev));
        let after: NodeConfigRead | null = null;
        let judged: ReturnType<typeof evaluateAgentWriteReadback> = { kind: 'pending', reason: 'timeout' };
        for (let i = 0; i < AGENT_CONFIRM_POLL_DELAYS_MS.length; i += 1) {
          if (AGENT_CONFIRM_POLL_DELAYS_MS[i] > 0) {
            await new Promise(resolve => setTimeout(resolve, AGENT_CONFIRM_POLL_DELAYS_MS[i]));
          }
          if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
          if (!foregroundRef.current) break;
          after = await fetchNodeConfig(requestCfg, targetNodeId).catch(() => null);
          if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
          judged = evaluateAgentWriteReadback({
            after,
            updateId,
            requestedAgent: agent,
            baseRevision,
          });
          if (judged.kind === 'confirmed' || judged.kind === 'rejected') break;
        }
        if (judged.kind === 'confirmed') {
          if (after) {
            setScopedConfigState(prev => applyScopedConfigReadback(prev, requestScope, targetNodeId, after, Date.now()));
          }
          setAgentWriteState({
            kind: 'confirmed',
            scope: requestScope,
            nodeId: targetNodeId,
            agent,
            confirmedAt: Date.now(),
          });
          return;
        }
        if (judged.kind === 'rejected') {
          if (after && after.agent !== agent) {
            setScopedConfigState(prev => applyScopedConfigReadback(prev, requestScope, targetNodeId, after, Date.now()));
          }
          setAgentWriteState({
            kind: 'rejected',
            scope: requestScope,
            nodeId: targetNodeId,
            requestedAgent: agent,
            previousAgent: prevAgent,
            reason: judged.reason,
          });
          return;
        }
        setAgentWriteState({
          kind: 'unconfirmed',
          scope: requestScope,
          nodeId: targetNodeId,
          requestedAgent: agent,
          previousAgent: prevAgent,
          baseRevision,
          updateId,
          reason: judged.reason,
        });
      } catch (err) {
        if (!mountedRef.current || effectiveScopeRef.current !== requestScope) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (writeSubmitted) {
          setAgentWriteState({
            kind: 'unconfirmed',
            scope: requestScope,
            nodeId: targetNodeId,
            requestedAgent: agent,
            previousAgent: prevAgent,
            baseRevision,
            updateId,
            reason: msg,
          });
        } else {
          setAgentWriteState({
            kind: 'rejected',
            scope: requestScope,
            nodeId: targetNodeId,
            requestedAgent: agent,
            previousAgent: prevAgent,
            reason: msg,
          });
        }
      } finally {
        if (effectiveScopeRef.current === requestScope) {
          nodeConfigWriteLockRef.current = false;
          if (mountedRef.current) setNodeConfigWriteBusy(false);
        }
      }
    })();
  }, [cfg, effectiveScope, targetNode, closeModelPalette, loadScopedNodeConfig]);
  // #5501 / #5841 —— 聊天顶栏职责摘要与「CLI 正在等选项」只读信号共用 /api/nodes；
  // 前台 15s 刷新并在回合状态变化 / 开关信息面板时重读，信号消失（null / 缺字段）立即清空旧态。
  const matchedControlNodeId = controlSession?.alias === alias ? controlSession.node_id : null;
  const [primaryScope, setPrimaryScope] = useState<object | null>(null);
  // Keep room for the conversation and let only the visible panel refresh capacity.
  const [taskPanel, setTaskPanel] = useState<'mine' | 'slots' | null>(null);
  useEffect(() => { setTaskPanel(null); }, [conversationKeyFor, onlyMe, effectiveOnlyMeUsername, currentUserId, selectionMode, searchOpen]);
  const knownCapacity = chatCapacity(effectiveEntry?.config, matchedControlNodeId, alias);
  const capacity = knownCapacity?.enabled ? knownCapacity : undefined;
  // Scope the next-send choice just like the composer. A different account,
  // network, alias or node must never inherit a previous primary selection.
  const parallelEnabled = !!capacity;
  useEffect(() => { setPrimaryScope(null); }, [effectiveScope, parallelEnabled]);
  const attachmentChoice = matchedControlNodeId ? parallelAttachmentChoice(capacity, attached, !!quote, !!effectiveEntry?.stale,
    isLocalChatNode && localProcessNodeId === matchedControlNodeId && localAttachmentEnvRef.current.nodeCapable) : undefined;
  const messageTarget = capacity && parseBtwFirstToken(draft).kind === 'ordinary'
    ? parallelTarget(draft, attached.length > 0 && !attachmentChoice, primaryScope === effectiveScope) : null;
  const readParallelConfig = useCallback(() => loadScopedNodeConfig({ force: true }), [loadScopedNodeConfig]);
  const showWork = !effectiveEntry?.stale && (!!capacity?.slots.some(s => s.task_ref) ||
    (taskPanel === 'slots' && !!capacity?.waiting));
  const chatWorkTasks = useMemo(() => showWork ? myTasks(visibleMessages, [], {
    alias, network: cfg.networkId, nodeId: matchedControlNodeId, currentUsername: effectiveOnlyMeUsername, currentUserId,
  }, new Date()) : [],
  [showWork, visibleMessages, alias, cfg.networkId, matchedControlNodeId, effectiveOnlyMeUsername, currentUserId]);
  const parallelRows = useMemo(() => chatWorkTasks.filter(task => task.state === 'running' || task.state === 'waiting')
    .map(task => task.row), [chatWorkTasks]);
  const slots = useMemo(() => capacity ? sessionSlots(capacity, parallelRows) : [], [capacity, parallelRows]);
  const work = useMemo(() => taskPanel === 'slots' && capacity && !effectiveEntry?.stale
    ? chatWork(capacity, slots, chatWorkTasks, visibleMessages, {
      alias, network: cfg.networkId, nodeId: matchedControlNodeId, currentUsername: effectiveOnlyMeUsername,
    }) : null,
  [taskPanel, capacity, effectiveEntry?.stale, slots, chatWorkTasks, visibleMessages, alias, cfg.networkId, matchedControlNodeId, effectiveOnlyMeUsername]);
  const plusItems = plusPanelItems({ os: Platform.OS, desktop, attachEnabled: ATTACH_ENABLED, agentCall: true, albumPreview: album.available });
  const plusLayout = plusPanelLayout(paneWidth || windowWidth, plusWindowHeight, plusItems.length, uiScale().denseFontMultiplier);
  const showAlbumHint = album.available && !plusLayout.compact;
  const plusHeight = plusLayout.height + composerInset + (showAlbumHint ? 38 : 0);
  const coveredHeight = desktop ? 0 : iosKeyboard.inset ||
    (plusMenuOpen ? plusHeight : keyboardVisible ? plusPanelHeight(plusWindowHeight, lastKeyboardHeightRef.current) : 0);
  const parallelComposer = !isFederatedChat && capacity && effectiveEntry && loaded && !selectionMode && !searchOpen ? (
    <ChatParallelSessions key={conversationKeyFor} state={capacity} work={work} fetchedAt={effectiveEntry.fetchedAt}
      attachmentChoice={attachmentChoice}
      mobileWidth={desktop ? undefined : paneWidth || windowWidth}
      roomHeight={(rootHeight || plusWindowHeight) - headerHeight - coveredHeight}
      onHeightChange={desktop ? setParallelBarHeight : undefined}
      open={taskPanel === 'slots'} setOpen={open => setTaskPanel(open ? 'slots' : null)}
      stale={effectiveEntry.stale} active={foreground && !infoOpen && taskPanel !== 'mine'} busy={hasActiveTurnTask || sessionStatus === 'working'}
      refresh={readParallelConfig} target={starterAccess === 'viewer' ? null : messageTarget}
      onChoose={primary => setPrimaryScope(primary ? effectiveScope : null)} onLocate={goToMessage} />
  ) : null;
  useEffect(() => {
    if (!foreground || !fedPolicy.allowLocalProbes) return;
    let live = true;
    const pollNodes = () => {
      const reqGen = grokReqGenRef.current;
      const reqScope = grokConfigScopeKey(cfg, matchedControlNodeId, alias);
      void fetchHubNode(cfg, matchedControlNodeId ? { nodeId: matchedControlNodeId, force: true } : { alias, force: true })
        .then(({ matches }) => {
          if (!live) return;
          const list = matches ?? [];
          setNodeDescription(descriptionForNode(list, { nodeId: matchedControlNodeId, alias }));
          setPromptPending(nextPromptPendingOnPoll(list, { nodeId: matchedControlNodeId, alias }));
          const matched = matchedControlNodeId
            ? list.find(n => n.node_id === matchedControlNodeId)
            : (list.length === 1 ? list[0] : undefined);
          const matchedFlagGen = matched?.config_snapshot?.flags?.opencodeGeneration;
          setNodeRuntimeMeta({
            runtime: matched?.runtime ?? null,
            generation: matched?.opencode_generation ?? (typeof matchedFlagGen === 'string' ? matchedFlagGen : null),
          });
          setAgyNodeInfo({
            scope: effectiveScope,
            alias,
            capable: hasAgyLoginCapability(matched, null),
            state: normalizeAgyLoginState(matched?.agy_login_state ?? matched?.config_snapshot?.agy_login_state),
            nodeId: matched?.node_id ?? null,
            quota: extractAgyQuota(matched),
            opencodeUsage: extractOpencodeUsage(matched),
          });
          setCodexNodeInfo({
            alias,
            node: matched
              ? {
                  node_id: matched.node_id,
                  runtime: matched.runtime,
                  codex_login_capable: matched.codex_login_capable,
                  codex_login_state: matched.codex_login_state,
                  codex_account: matched.codex_account,
                  codex_quota: matched.codex_quota,
                  codex_provider_switch_capable: matched.codex_provider_switch_capable,
                  codex_model_source: matched.codex_model_source,
                  codex_models: matched.codex_models,
                  codex_model_efforts: matched.codex_model_efforts,
                  viewer_can: matched.viewer_can,
                  config_snapshot: matched.config_snapshot,
                }
              : null,
          });
          // #6174/#6175 R1 (#88273/#88274)：按 Hub/账号/网络/node_id 与请求代次守卫，防止同名 A→B 迟到回包污染 B。
          if (grokReqGenRef.current === reqGen && grokScopeRef.current.baseScope === reqScope) {
            const matchedScope = grokConfigScopeKey(cfg, matched?.node_id ?? matchedControlNodeId, alias);
            setGrokNodeInfo({
              scopeKey: matchedScope,
              alias,
              nodeId: matched?.node_id ?? matchedControlNodeId ?? null,
              node: matched
                ? {
                    node_id: matched.node_id,
                    runtime: matched.runtime,
                    grok_login_capable: matched.grok_login_capable,
                    grok_login_state: matched.grok_login_state,
                    grok_account: matched.grok_account,
                    grok_quota: matched.grok_quota,
                    grok_hot_config_capable: matched.grok_hot_config_capable,
                    grok_hot_model_capable: matched.grok_hot_model_capable,
                    grok_model_switch: matched.grok_model_switch,
                    grok_reasoning_effort_switch: matched.grok_reasoning_effort_switch,
                    grok_models: matched.grok_models,
                    grok_model_efforts: matched.grok_model_efforts,
                    grok_model_contexts: matched.grok_model_contexts,
                    config_snapshot: matched.config_snapshot,
                  }
                : null,
            });
          }
        })
        .catch(() => { /* keep previous on transient network error */ });
    };
    pollNodes();
    const timer = setInterval(pollNodes, 15_000);
    return () => { live = false; clearInterval(timer); };
  }, [cfg, alias, matchedControlNodeId, infoOpen, foreground, hasActiveTurnTask, effectiveScope, fedPolicy.allowLocalProbes]);
  useEffect(() => {
    let live = true;
    setControlState(prev => ({
      scope: composerModelScope,
      attempt: controlAttempt,
      kind: alias.includes('@') ? 'ready' : 'loading',
      session: alias.includes('@') ? null : (prev?.scope === composerModelScope ? prev.session : null),
    }));
    if (alias.includes('@')) {
      setTurnReport({ cfg, alias, session: null });
      return;
    }
    fetchNodeStatus(cfg, alias)
      .then(data => {
        if (!live) return;
        const s = (data.sessions ?? []).find(x => x.alias === alias);
        setControlState({ scope: composerModelScope, attempt: controlAttempt, kind: 'ready', session: s ?? null });
        setTurnReport({ cfg, alias, session: s ?? null });
        if (!s) return;
        const next = chatInfoCaps(s);
        setFullCaps(c => (c && c.rules === next.rules && c.skills === next.skills ? c : next));
        // Old status projections omit generation/config; only join by authoritative node_id.
        if (s.node_id && (s.turn_interrupt_capable == null || s.turn_steer_capable == null)) {
          void fetchHubNode(cfg, { nodeId: s.node_id }).then(({ matches }) => {
            if (!live) return;
            if (matches.length !== 1) return;
            const n = matches[0];
            setTurnReport({ cfg, alias, session: {
              ...s,
              turn_interrupt_capable: s.turn_interrupt_capable ?? n.turn_interrupt_capable,
              turn_steer_capable: s.turn_steer_capable ?? n.turn_steer_capable,
              opencode_generation: s.opencode_generation ?? n.opencode_generation,
              opencode_mode: s.opencode_mode ?? n.opencode_mode,
              config_snapshot: s.config_snapshot ?? n.config_snapshot,
              agent_node_version: s.agent_node_version ?? n.agent_node_version,
              build_commit: s.build_commit ?? n.build_commit,
              runtime: s.runtime ?? n.runtime,
            } });
          }).catch(() => { /* Unknown remains hidden. */ });
        }
      })
      .catch(() => {
        if (live) {
          setControlState(prev => ({
            scope: composerModelScope,
            attempt: controlAttempt,
            kind: 'error',
            session: prev?.scope === composerModelScope ? prev.session : null,
          }));
        }
      });
    return () => { live = false; };
  }, [cfg, alias, infoOpen, composerModelScope, controlAttempt]);

  // #4863 —— 打开「聊天信息」时取这台节点的部门归属 + 组织树（用于「所属部门」那一行）。
  // 取不到（旧 Hub / 无部门表）也照样给一行「未归属」——**这一行不能消失**。
  useEffect(() => {
    if (!infoOpen || !fedPolicy.allowNodeInfoPanel) return;
    setDeptNote(null);
    let live = true;
    void (async () => {
      // 优先按 node_id 精确匹配（controlSession.node_id 是权威绑定）；
      // 只有拿不到 node_id 时才退回 alias —— 别用 alias 猜归属，猜错会把「已归属」显示成「未归属」。
      const wantedId = controlSession?.node_id ?? null;
      const force = deptVersion > 0;
      const ownerNetworkId = (controlSession?.network_id ?? '').trim() || (cfg.networkId ?? '').trim() || (fallbackNetworkId ?? '').trim() || '';
      const ownerCfg = ownerNetworkId && ownerNetworkId !== cfg.networkId ? { ...cfg, networkId: ownerNetworkId } : cfg;
      const [nodeRes, org, caps, me, humansList] = await Promise.all([
        fetchHubNode(cfg, wantedId ? { nodeId: wantedId, force } : { alias, force }).catch(() => ({ node: null, matches: [], fromCache: false })),
        fetchOrg(cfg, cfg.networkId ?? '').catch(() => null),
        fetchHubHealthCapabilities(ownerCfg).catch(() => [] as string[]),
        fetchAuthMe(ownerCfg).catch(() => null),
        ownerNetworkId ? fetchHumans(ownerCfg, ownerNetworkId).catch(() => [] as Human[]) : Promise.resolve([] as Human[]),
      ]);
      if (!live) return;
      let node = nodeRes.node ?? null;
      if (!node && ownerCfg !== cfg) {
        const scopedRes = await fetchHubNode(ownerCfg, wantedId ? { nodeId: wantedId, force } : { alias, force }).catch(() => ({ node: null, matches: [], fromCache: false }));
        if (!live) return;
        node = scopedRes.node ?? null;
      }
      const departmentId = node?.department_id ?? null;
      setDeptInfo({
        label: departmentDisplayLabel(org, departmentId, t('nodeDepartment.unassigned')),
        nodeId: node?.node_id ?? null,
        departmentId,
        org,
        editable: canEditDepartments(org, false) && !!node?.node_id,
        // 「权限」行：同一份 /api/nodes 行的 viewer_can（口径同节点页 canShowPermissionSection）。
        permissionsAllowed: canShowPermissionSection(node),
      });
      const ownerUserId = node?.owner_user_id ?? null;
      const ownerNodeId = node?.node_id ?? wantedId ?? null;
      const ownerAssignSupported = supportsNodeOwnerAssign(caps);
      const resolvedOwner = resolveCurrentOwnerDisplay(ownerUserId, humansList);
      setOwnerInfo({
        nodeId: ownerNodeId,
        networkId: ownerNetworkId,
        ownerUserId,
        label: resolvedOwner ? (resolvedOwner.display_name?.trim() || resolvedOwner.username) : t('nodePerm.owner.unassigned'),
        editable: Boolean(ownerNodeId && ownerNetworkId && canAssignNodeOwner({ ownerAssignSupported, me, networkId: ownerNetworkId })),
        humans: humansList,
      });
      const fedNetworkId = ownerNetworkId || pickDefaultNetworkId(me) || '';
      const fedCfg = fedNetworkId && fedNetworkId !== cfg.networkId ? { ...cfg, networkId: fedNetworkId } : cfg;
      const canProbeFed = !daemonMgmt && !isHostSupervisorAlias(alias) && !alias.includes('@') && !alias.includes('*')
        && !!fedNetworkId && canManageFederation(me, fedNetworkId);
      if (canProbeFed) {
        void fetchFederationPeers(fedCfg, fedNetworkId).then(fedRes => {
          if (!live) return;
          if (fedRes.ok) {
            setFedInfo({ networkId: fedNetworkId, peers: fedRes.data });
          } else {
            setFedInfo(null);
          }
        }).catch(() => { if (live) setFedInfo(null); });
      } else {
        setFedInfo(null);
      }
      setAgyNodeInfo({
        scope: effectiveScope,
        alias,
        capable: hasAgyLoginCapability(node, null),
        state: normalizeAgyLoginState(node?.agy_login_state ?? node?.config_snapshot?.agy_login_state),
        nodeId: node?.node_id ?? null,
        quota: extractAgyQuota(node),
        opencodeUsage: extractOpencodeUsage(node),
      });
    })();
    return () => { live = false; };
  }, [cfg, alias, infoOpen, controlSession?.node_id, controlSession?.network_id, fallbackNetworkId, effectiveScope, deptVersion, t]);

  // "正在处理…" only while a real (non-echo) task is still in a pre-result
  // state AND was created within the last 10 min. The 10-min cutoff is a
  // staleness guard: a task that never produced a result (agent crashed,
  // went offline mid-run) would otherwise leave the subtitle spinning
  // forever — after the window we fall back to the plain online/offline
  // status instead. `created_at` is the hub's space-separated UTC string,
  // so swap space→T and append Z before parsing (cf. time.ts).
  const targetRuntime = nodeRuntimeMeta.runtime ?? reportedValue?.runtime ?? controlSession?.runtime ?? controlSession?.agent ?? null;
  const waitingUserMsgs = useMemo(() => {
    return messages.filter(
      m =>
        !m._pending
        && !m._failed
        && !m._proactive
        && !(m.result ?? m.reply)
        && !isRecalledTask(m)
        && resolveSender(m, currentUsername).isCurrentUser,
    );
  }, [messages, currentUsername]);
  const latestWaitingMsg = waitingUserMsgs[0] ?? null;
  const latestWaitingKey = latestWaitingMsg ? msgKey(latestWaitingMsg) : null;
  const latestHasEarlierActive = latestWaitingMsg
    ? hasEarlierActiveTaskInMessages(messages, latestWaitingMsg, waitingNowMs)
    : false;
  const latestWaitingState = latestWaitingMsg
    ? resolveChatWaitingState({
      task: latestWaitingMsg,
      runtime: targetRuntime,
      sessionStatus,
      isLatestWaiting: true,
      hasEarlierActiveTask: latestHasEarlierActive,
      nowMs: waitingNowMs,
    })
    : null;
  // #6056 — 解耦「当前正在执行消息」与「最新排队消息」：后续补发排队消息绝不顶掉正在执行消息的详细过程面板。
  const activeExecutingMsg = useMemo(
    () => selectActiveExecutingMessage(waitingUserMsgs, targetRuntime),
    [waitingUserMsgs, targetRuntime],
  );
  const activeExecutingKey = activeExecutingMsg ? msgKey(activeExecutingMsg) : null;
  const executingHasEarlierActive = activeExecutingMsg
    ? hasEarlierActiveTaskInMessages(messages, activeExecutingMsg, waitingNowMs)
    : false;
  const executingWaitingState = activeExecutingMsg
    ? resolveChatWaitingState({
      task: activeExecutingMsg,
      runtime: targetRuntime,
      sessionStatus,
      isLatestWaiting: true,
      hasEarlierActiveTask: executingHasEarlierActive,
      nowMs: waitingNowMs,
    })
    : null;
  latestWaitingTaskIdRef.current = activeExecutingMsg?.task_id ?? latestWaitingMsg?.task_id ?? null;
  targetRuntimeRef.current = targetRuntime;
  recallInterruptCtxRef.current = {
    activeExecutingTaskId: activeExecutingMsg?.task_id ?? null,
    latestWaitingTaskId: latestWaitingMsg?.task_id ?? null,
    interruptForTask: async (taskId: string): Promise<boolean> => {
      const calls: Promise<boolean>[] = [
        interruptTurn(cfg, alias).then(r => !!r?.ok).catch(() => false),
      ];
      if (localIpcConnected && localProcessNodeId) {
        calls.push(
          (localIpcCaps.interrupt || !localIpcCaps.stop
            ? interruptLocalIpc(cfg, localProcessNodeId, taskId)
            : stopLocalIpc(cfg, localProcessNodeId, taskId)
          ).then(r => !!(r?.ok && r?.interrupted)).catch(() => false),
        );
      }
      const results = await Promise.all(calls);
      return results.some(Boolean);
    },
    clearLiveProcess: (taskId: string) => {
      clearRemoteTaskStageSteps(localChatScope, taskId);
      if (liveLocalProcessRef.current && (!liveLocalProcessRef.current.taskId || liveLocalProcessRef.current.taskId === taskId)) {
        liveLocalProcessRef.current = null;
        setLiveLocalProcess(null);
      }
      setRemoteLiveMirror(prev => (prev && (!prev.data.taskId || prev.data.taskId === taskId) ? null : prev));
    },
  };
  // #6242 — 首条消息发出后监测首个有效回复到达并记录脱敏首回耗时（零消息正文，单次去重，静默降级）。
  useEffect(() => {
    if (!hasPendingFirstReply(conversationKeyFor)) return;
    if (messages.some(m => isValidFirstReplyMessage(m, alias))) {
      recordFirstReplyReceived(conversationKeyFor, {
        os: detectClientOs(Platform.OS),
        runtime: targetRuntime,
        outcome: 'ok',
      });
    }
  }, [messages, conversationKeyFor, alias, targetRuntime]);

  // Bind the snapshot before merging. An explicit relay task ID must never be
  // rewritten to the next executing task when the previous reply arrives.
  const remoteLiveProcessTurn = useMemo(() => {
    if (!liveStreamEnabled || isLocalChatNode || !remoteLiveMirror) return null;
    const { scopeKey, at, data: mirror } = remoteLiveMirror;
    const nowMs = Date.now();
    const age = nowMs - at;
    if (scopeKey !== localChatScope + '|' + alias || age > 20000) return null;
    const prev = liveTurnAccumRef.current;
    const hasContent = mirror.thinking.trim() || mirror.text || mirror.tools.length || mirror.segments?.length;
    const sameTurn = prev && (mirror.taskId ? mirror.taskId === prev.taskId
      : mirror.turnStartedAtMs != null && mirror.turnStartedAtMs === prev.startedAtMs);
    if (!hasContent && (!mirror.active || age > 10000) && !sameTurn) return null;
    const targetTaskId = mirror.taskId || (sameTurn ? prev?.taskId : null) || activeExecutingMsg?.task_id || null;
    const rawTurn = mirrorToProcessTurn({ targetAlias: alias, targetTaskId, mirror, nowMs });
    if (prev && (!prev.taskId || !targetTaskId) && prev.startedAtMs !== rawTurn.startedAtMs) return rawTurn;
    return mergeLiveTurnPreservingThinking(prev, rawTurn);
  }, [liveStreamEnabled, isLocalChatNode, remoteLiveMirror, localChatScope, alias, activeExecutingMsg, processNowMs]);

  // Mirror updates change no message fields. Invalidate the FlatList cells explicitly.
  const highlightExtra = useMemo(
    () => remoteLiveProcessTurn ? { ...focusExtra, remoteLiveProcessTurn } : focusExtra,
    [focusExtra, remoteLiveProcessTurn],
  );
  const liveFallbackKey = useMemo(() => {
    if (!remoteLiveProcessTurn) return null;
    if (remoteLiveProcessTurn.taskId) return null;
    return activeExecutingKey ?? latestWaitingKey;
  }, [remoteLiveProcessTurn, activeExecutingKey, latestWaitingKey]);

  // 同步记录远程等待态过程，并在收到回复时自动收口存档（触发「运行中 → 已思考 N 秒」自动收起）
  const activeRemoteProcess = useMemo(() => {
    if (!activeExecutingMsg || !executingWaitingState) return null;
    if (executingWaitingState.stage !== 'starting' && executingWaitingState.stage !== 'thinking') return null;
    const taskId = activeExecutingMsg.task_id || msgKey(activeExecutingMsg);
    const remoteSteps = activeExecutingMsg.task_id
      ? getRemoteTaskStageSteps(localChatScope, activeExecutingMsg.task_id)
      : [];
    return buildRemoteProcessTurn({
      taskId,
      waiting: executingWaitingState,
      task: activeExecutingMsg,
      remoteSteps,
      nowMs: processNowMs,
    });
  }, [activeExecutingMsg, executingWaitingState, localChatScope, remoteStepsVer, processNowMs]);

  // #6006/#6056 轮询兜底：对所有未回复等待态消息（不局限于最新一条）幂等单调补录远程步骤。
  const waitingStageSig = waitingUserMsgs
    .map(m => `${m.task_id ?? ''}|${m.status ?? ''}|${m.stage ?? ''}|${m.detail ?? ''}|${m.step_count ?? ''}|${m.stage_updated_at ?? ''}|${m.runtime_submitted_at ?? ''}|${m.consumed_at ?? ''}`)
    .join('\n');
  useEffect(() => {
    let changed = false;
    for (const m of waitingUserMsgs) {
      const taskId = m.task_id;
      if (!taskId || isTerminalTaskStatus(m.status)) continue;
      if (!m.stage && !m.detail) continue;
      if (recordRemoteTaskStageStep(localChatScope, taskId, m)) {
        changed = true;
      }
    }
    if (changed) setRemoteStepsVer(v => v + 1);
  }, [localChatScope, waitingStageSig]);

  useEffect(() => {
    if (activeRemoteProcess) {
      remoteProcessRef.current = activeRemoteProcess;
    }
  }, [activeRemoteProcess]);

  useEffect(() => {
    const savedByLocal = new Set<string>();
    const checkFinish = (turn: ChatProcessTurn | null, clear: () => void, isLocal: boolean) => {
      if (!turn || !turn.taskId) return;
      const settled = messages.find(
        m => m.task_id === turn.taskId && (Boolean(m.result ?? m.reply) || isTerminalTaskStatus(m.status)),
      );
      if (!settled) return;
      const hasReply = Boolean(settled.result ?? settled.reply);
      const liveSaved = savedLiveHistoryIdsRef.current.has(turn.taskId);
      if (hasReply && (isLocal || (!liveSaved && !savedByLocal.has(turn.taskId)))) {
        const doneTurn = finalizeProcessTurn(turn, 'completed', Date.now());
        saveProcessTurnHistory(localChatScope, alias, doneTurn);
        if (isLocal) savedByLocal.add(turn.taskId);
      }
      clearRemoteTaskStageSteps(localChatScope, turn.taskId);
      clear();
      setProcessHistoryVer(v => v + 1);
    };
    checkFinish(liveLocalProcessRef.current, () => {
      liveLocalProcessRef.current = null;
      setLiveLocalProcess(null);
    }, true);
    checkFinish(remoteProcessRef.current, () => {
      remoteProcessRef.current = null;
    }, false);
    // #6006 P2：failed / timeout / expired / cancelled 等终态到达时一并清理残留远程步骤缓存
    for (const m of messages) {
      if (m.task_id && (Boolean(m.result ?? m.reply) || isTerminalTaskStatus(m.status))) {
        clearRemoteTaskStageSteps(localChatScope, m.task_id);
      }
    }
  }, [messages, localChatScope, alias]);

  useEffect(() => {
    if (!liveStreamEnabled || isLocalChatNode || !localChatScope || !alias) return;
    const previous = liveTurnAccumRef.current;
    // Commit only after React accepts this render, never from an abandoned render.
    if (remoteLiveProcessTurn) liveTurnAccumRef.current = remoteLiveProcessTurn;

    const saveFinished = (turn: ChatProcessTurn, recent: boolean) => {
      if (!turn.steps.length) return;
      const eligible = (m: ChatItem) => Boolean(m.task_id?.trim()) && !m._proactive
        && !isRecalledTask(m) && resolveSender(m, currentUsername).isCurrentUser;
      // Never transfer a known task to another row merely because it is newer.
      const id = turn.taskId || activeExecutingMsg?.task_id;
      const row = id
        ? messages.find(m => m.task_id === id && eligible(m))
        : messages.find(m => {
            if (!eligible(m)) return false;
            const created = parseHubTimestampMs(m.created_at);
            return created !== null && Math.abs(created - turn.startedAtMs) <= 120000;
          });
      if (!row?.task_id) return;
      const taskId = row.task_id;
      if (!turn.taskId && liveTurnAccumRef.current === turn) {
        liveTurnAccumRef.current = { ...turn, taskId };
      }
      const settled = Boolean(row.result ?? row.reply) || isTerminalTaskStatus(row.status);
      if (!settled && !(recent && turn.status === 'completed')) return;

      const status = (row.status ?? '').toLowerCase();
      const finalStatus = status === 'cancelled' || status === 'canceled' ? 'interrupted'
        : ['failed', 'timeout', 'expired'].includes(status) ? 'failed' : 'completed';
      const saved = savedLiveHistoryIdsRef.current;
      const prior = getProcessTurnHistory(localChatScope, alias, taskId);
      const summarySize = (t: ChatProcessTurn) => t.steps.reduce(
        (sum, step) => sum + (step.kind === 'thinking' ? step.detail?.length ?? 0 : 0), 0,
      );
      const size = summarySize(turn);
      const recorded = prior && !prior.historyMissing ? summarySize(prior) : 0;
      // A second terminal signal can correct the outcome, but an empty replay
      // must never replace a richer history entry, even after reopening the chat.
      if (prior && !prior.historyMissing && prior.status === finalStatus &&
          (recorded > size || (saved.has(taskId) && size <= recorded))) return;
      if (saved.has(taskId) && (!prior || prior.historyMissing)) return;
      const source = prior && recorded > size ? prior : turn;
      const endedAtMs = parseHubTimestampMs(row.completed_at) ?? Date.now();
      const doneTurn: ChatProcessTurn = {
        ...source, taskId, status: finalStatus, headline: t('chat.live.completed'), endedAtMs,
        durationMs: Math.max(500, endedAtMs - (source.startedAtMs || endedAtMs)),
        steps: source.steps.map(step => step.status === 'running' ? { ...step, status: 'done' } : step),
      };
      saveProcessTurnHistory(localChatScope, alias, doneTurn);
      saved.add(taskId);
      setProcessHistoryVer(v => v + 1);
    };

    // A reply and the next task's first snapshot can arrive in the same render.
    if (previous?.taskId && previous.taskId !== remoteLiveProcessTurn?.taskId) saveFinished(previous, false);
    if (remoteLiveProcessTurn) {
      const recent = remoteLiveMirror?.scopeKey === localChatScope + '|' + alias
        && Date.now() - remoteLiveMirror.at <= 20000;
      saveFinished(remoteLiveProcessTurn, recent);
    }
  }, [messages, liveStreamEnabled, isLocalChatNode, remoteLiveProcessTurn, remoteLiveMirror,
    localChatScope, alias, activeExecutingMsg, currentUsername]);

  // 仅当有活跃过程运行中时每秒刷新耗时秒数（空闲态零定时器）
  const hasLiveProcess = liveStreamEnabled && remoteLiveProcessTurn?.status === 'running';
  const hasRunningProcess = Boolean(
    (liveLocalProcess && liveLocalProcess.status === 'running')
    || activeRemoteProcess || hasLiveProcess,
  );
  useEffect(() => {
    if (!hasRunningProcess || (!foreground && !hasLiveProcess)) return;
    setProcessNowMs(Date.now());
    const id = setInterval(() => setProcessNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [foreground, hasRunningProcess, hasLiveProcess]);
  const processing = messages.some(
    m =>
      !m._localId &&
      !m.result &&
      taskExecutionState(m) === 'consumed' &&
      m.created_at &&
      Date.now() - new Date(`${m.created_at.replace(' ', 'T')}Z`).getTime() < 10 * 60 * 1000,
  );
  const subtitleWaitingState = executingWaitingState ?? latestWaitingState;
  const openCodeQueueTitle = subtitleWaitingState?.stage === 'awaiting'
    ? t('chat.waiting.openCodeAwaitingTitle')
    : subtitleWaitingState?.stage === 'submitted'
      ? t('chat.waiting.openCodeSubmittedTitle')
      : subtitleWaitingState?.stage === 'delivered' && subtitleWaitingState.runtimeName === 'OpenCode'
        ? t('chat.receipt.open')
        : null;
  const splitHeader = !desktop && !!onToggleListPane;
  const splitStatus = splitHeader ? splitHeaderStatus(sessionStatus, processing) : null;
  const countOnly = execution?.target && execution.executing > 0 && subtitleWaitingState?.stage === 'thinking'
    && subtitleWaitingState.remoteStage === 'starting' && !subtitleWaitingState.detail;
  const subtitle = countOnly ? '' : openCodeQueueTitle ?? (subtitleWaitingState?.stage === 'thinking'
    ? (subtitleWaitingState.detail
      ? formatProcessSubtitle(subtitleWaitingState.detail, t('chat.waiting.thinking'))
      : t('chat.waiting.thinking'))
    : subtitleWaitingState?.stage === 'starting'
      ? (subtitleWaitingState.runtimeName
        ? t('chat.waiting.subtitleStarting', { runtime: subtitleWaitingState.runtimeName })
        : t('chat.waiting.subtitleStartingGeneric'))
      : subtitleWaitingState?.stage === 'queued'
        ? t('chat.waiting.subtitleQueued')
        : processing
          ? t(splitHeader ? 'chat.peer.processing' : 'chat.processing')
          : sessionStatus
            ? t(sessionStatus === 'working' || sessionStatus === 'running' ? 'chat.statusWorking' : sessionStatus === 'offline' ? 'chat.statusOffline' : 'chat.statusOnline')
            : '');
  const backgroundTarget = sessionControlTarget(cfg, controlSession, alias);

  // Single native photos open the send preview. Other picks stay in the composer.
  const runPlusItem = (key: PlusItemKey) => {
    plusEvent('itemPicked');
    const pickInto = (pick: () => Promise<PickedImage | null>) =>
      pick()
        .then(item => { if (item) appendAttachment(item); })
        .catch(error => Alert.alert(t('chat.cannotOpen'), pickerErrorMessage(error)));
    if (key === 'albumPreview') { void album.pick(); return; }
    if (key === 'album') {
      const slots = remainingImageSlots(attachedRef.current);
      if (slots <= 0) {
        setComposerNotice(t('chat.maxImages', { count: MAX_DRAFT_IMAGES }));
        return;
      }
      pickGalleryMedia(slots)
        .then(presend.picked)
        .catch(error => Alert.alert(t('chat.cannotOpen'), pickerErrorMessage(error)));
    }
    else if (key === 'file') pickInto(pickDocument);
    else if (key === 'camera') pickCameraPhoto().then(presend.picked)
      .catch(error => Alert.alert(t('chat.cannotOpen'), pickerErrorMessage(error)));
    else if (key === 'call') showAgentCall();
    else if (key === 'videoCall') {
      if (voiceBusy && !callOpen) return;
      setVideoRequested(true);
      showAgentCall();
    }
    else setBtwLaunch(current => ({ id: (current?.id ?? 0) + 1 }));
  };
  // 桌面「＋」= 系统文件选择器(多选、任意类型),没有中间面板;手机 = 微信式 相册 / 文件 面板。
  const onPlusPress = () => {
    if (plusPressAction({ desktop, attachEnabled: ATTACH_ENABLED }) === 'panel') { plusEvent('toggle'); return; }
    pickFiles()
      .then(appendAttachments)
      .catch(error => Alert.alert(t('chat.cannotOpen'), pickerErrorMessage(error)));
  };
  // Mobile row, right of the input: ＋ always; 「发送」 next to it once there is something to send.
  const rightSlot = composerRightSlot({ draft, attachmentCount: attached.length, voiceMode });
  const showExpand = !desktop && shouldShowExpand(inputLines, voiceMode);
  // #6049 — 输入栏在飞态动作显隐与布局：空草稿隐藏「打断并发送 / 插话」避免灰字废按钮，并作为过程面板单屏停止去重真源。
  const showComposerStop = turnCaps.interrupt && (interruptable(turnStatus) || interrupt.phase !== 'idle');
  const showInterruptSend = turnCaps.interrupt && interruptable(turnStatus) && canSend(draft, attached.length > 0, sending);
  const showInject = turnCaps.steer && canSteer(turnStatus) && canSend(draft, attached.length > 0, sending) && attached.length === 0;
  const toolbarWidth = (paneWidth || windowWidth) / Math.max(1, uiScale().fontMultiplier);
  const compactActions = toolbarWidth < 320;
  const mobileTurnBarMode = composerTurnBarLayout({
    hasStop: showComposerStop,
    hasInterruptSend: showInterruptSend,
    hasInject: showInject,
    paneWidth: toolbarWidth,
    longLabels: currentLanguage() === 'en',
  });
  const mobileTurnActions = (
    <>
      {showInterruptSend ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('chat.steer.action')}
          accessibilityHint={t('chat.steer.actionHint')}
          testID="composer-interrupt-send"
          onPress={() => void submit({ interruptFirst: true })}
          disabled={interruptSending}
          style={({ pressed }) => [
            styles.mobileTurnAction,
            interruptSending && { opacity: 0.5 },
            pressed && { opacity: 0.7 },
          ]}
        >
          {!compactActions && <Ionicons name="flash-outline" size={14} color={colors.textSecondary} />}
          <Text style={styles.mobileTurnLabel} numberOfLines={1}>{t('chat.steer.action')}</Text>
        </Pressable>
      ) : null}
      {showInject ? (
        <ComposerInjectButton
          enabled
          compact={compactActions}
          onPress={() => void submit({ inject: true })}
        />
      ) : null}
      {showComposerStop ? <ComposerStopButton state={interrupt} enabled={interruptable(turnStatus)} onPress={pressInterrupt} /> : null}
    </>
  );

  const exactSideThreadTask = messages.find(message => message.thread_id && message.turn_id);
  const sideThreadScope = exactSideThreadTask?.thread_id && exactSideThreadTask.turn_id
    ? {
      sourceThreadId: exactSideThreadTask.thread_id,
      boundary: { kind: 'through' as const, turnId: exactSideThreadTask.turn_id },
    }
    : undefined;

  const agyNodeMatchesAlias = agyNodeInfo.scope === effectiveScope && agyNodeInfo.alias === alias
    && (!matchedControlNodeId || agyNodeInfo.nodeId === matchedControlNodeId);
  const agyLoginNodeId = matchedControlNodeId ?? (agyNodeMatchesAlias ? agyNodeInfo.nodeId : null);
  const agyDialog = useAgyLoginDialog(cfg, alias, agyLoginNodeId);
  const agyLoginOpen = agyDialog.open;
  const agyCapable = (agyNodeMatchesAlias && agyNodeInfo.capable) || hasAgyLoginCapability(null, controlSession);
  const reportedAgyLogin: AgyLoginDisplayState = (agyNodeMatchesAlias && agyNodeInfo.state !== 'unknown')
    ? agyNodeInfo.state
    : normalizeAgyLoginState(controlSession?.agy_login_state);
  const agySnapshot = pickFresherAgyQuota(
    agyNodeMatchesAlias ? agyNodeInfo.quota : null,
    extractAgyQuota(controlSession),
  );
  const agyAccount = agyAccountView(reportedAgyLogin, agySnapshot, controlSession?.version,
    agySwitch?.scope === effectiveScope ? agySwitch.observedAt : null, t);
  const { quota: agyQuota, state: agyLoginState } = agyAccount;
  const chatTokenUsage = resolveSessionTokenUsage(
    {
      node_id: controlSession?.node_id ?? (agyNodeMatchesAlias ? agyNodeInfo.nodeId : null),
      alias,
      network_id: controlSession?.network_id ?? fallbackNetworkId,
    },
    tokenUsageIndex,
    cfg.networkId,
  );
  const chatNodeId = controlSession?.node_id ?? (agyNodeMatchesAlias ? agyNodeInfo.nodeId : null) ?? chatTokenUsage?.node_id ?? null;
  chatNodeIdRef.current = chatNodeId;
  // Only a top-level chat can take the call back from Studio. A docked
  // conversation is a sibling of the still-mounted Studio call panel.
  useLayoutEffect(() => {
    const resume = !studioDocked && canResumeCall(cfg, alias, desktop, chatNodeId);
    if (!studioDocked && !resume) releaseUnclaimedCall();
    setCallOpen(resume);
    setVideoRequested(false);
    setCallExit(undefined);
    // Later directory updates are checked by useAgentCall, never reopen a call.
  }, [alias, localChatScope, desktop, studioDocked]);
  const chatNetworkId = controlSession?.network_id ?? cfg.networkId ?? fallbackNetworkId ?? null;
  // Only start accounting after the message list can paint. A view change
  // invalidates both pending reads and deferred React updates (including A→B→A).
  const chatSessionKey = controlSession?.session_key?.trim() || controlSession?.session_id?.trim() || '';
  const usageOwner = useMemo(() => ({}), [composerModelScope, chatNetworkId, chatNodeId, chatSessionKey]);
  const [usageView, setUsageView] = useState<{
    owner: object;
    session: SessionTurnTokenUsage | null;
    tasks: Record<string, TaskTurnTokenUsage>;
  } | null>(null);
  const sessionTurnUsage = usageView?.owner === usageOwner ? usageView.session : null;
  const taskTurnUsageMap = usageView?.owner === usageOwner ? usageView.tasks : {};
  const [usageStart, setUsageStart] = useState(0);
  const onUsageViewChange = useCallback(({ viewableItems }: { viewableItems: { index: number | null }[] }) => {
    const first = viewableItems[0]?.index;
    if (first != null) setUsageStart(first);
  }, []);
  useEffect(() => setUsageStart(0), [composerModelScope]);
  const recentRepliedKey = useMemo(() => loaded && chatNetworkId
    ? JSON.stringify(repliedUsageIds(visibleMessages, alias, chatNetworkId, usageStart)) : '[]',
    [loaded, visibleMessages, alias, chatNetworkId, usageStart]);
  const latestReply = useMemo(() => loaded && chatNetworkId
    ? repliedUsageIds(visibleMessages, alias, chatNetworkId)[0] : undefined,
    [loaded, visibleMessages, alias, chatNetworkId]);
  useEffect(() => {
    if (!chatNetworkId || !foreground || isTurnUsageUnsupported(cfg, chatNetworkId)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const ids: string[] = JSON.parse(recentRepliedKey);
    const seeded: Record<string, TaskTurnTokenUsage> = {};
    for (const id of ids) {
      const hit = peekTaskTurnTokenUsage(cfg, chatNetworkId, id);
      if (hit) seeded[id] = hit;
    }
    const session = chatNodeId && chatSessionKey
      ? peekSessionTurnTokenUsage(cfg, chatNetworkId, chatNodeId, chatSessionKey) ?? null : null;
    setUsageView({ owner: usageOwner, tasks: seeded, session });
    const refreshSession = async (force: boolean) => {
      if (!chatNodeId || !chatSessionKey || signal.aborted) return;
      const next = await fetchSessionTurnTokenUsage(cfg, chatNetworkId, chatNodeId, chatSessionKey, { force, signal });
      if (!signal.aborted) setUsageView(prev =>
        signal.aborted || prev?.owner !== usageOwner ? prev : { ...prev, session: next });
    };
    const refreshTask = async (id: string, force = false) => {
      const row = await fetchTaskTurnTokenUsage(cfg, chatNetworkId, id, { force, signal });
      if (!signal.aborted && row) setUsageView(prev => signal.aborted || prev?.owner !== usageOwner
        ? prev : { ...prev, tasks: { ...prev.tasks, [id]: row } });
      return row;
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    const cancel = schedulePostFirstPaint(loaded, 150, () => {
      void (async () => {
        const newest = latestReply && ids.includes(latestReply) ? latestReply : null;
        if (newest && !seeded[newest]) {
          const row = await refreshTask(newest);
          if (signal.aborted || isTurnUsageUnsupported(cfg, chatNetworkId)) return;
          // The node reports independently of the reply. One bounded retry only
          // for an explicitly empty latest turn, never for a denial or old Hub.
          if (!row && peekTaskTurnTokenUsage(cfg, chatNetworkId, newest) === null) {
            retry = setTimeout(async () => {
              if (await refreshTask(newest, true)) await refreshSession(true);
            }, 2000);
          }
        }
        void refreshSession(Boolean(newest && !seeded[newest]));
        for (const id of ids) {
          if (signal.aborted || isTurnUsageUnsupported(cfg, chatNetworkId)) return;
          if (id !== newest && !seeded[id]) await refreshTask(id);
        }
      })();
    });
    return () => { controller.abort(); cancel(); clearTimeout(retry); };
  }, [loaded, foreground, cfg, usageOwner, chatNetworkId, chatNodeId, chatSessionKey, recentRepliedKey, latestReply]);
  const codexNodeMatchesAlias = codexNodeInfo.alias === alias;
  const codexActiveNode = codexNodeMatchesAlias ? (codexNodeInfo.node ?? targetNode) : targetNode;
  const codexProjection = useMemo(
    () => extractCodexLoginProjection(
      codexActiveNode,
      controlSession,
      effectiveEntry?.config ?? null,
    ),
    [codexActiveNode, controlSession, effectiveEntry?.config],
  );
  const codexQuota = useMemo(
    () => extractCodexQuota(
      codexActiveNode,
      controlSession,
      effectiveEntry?.config ?? null,
    ),
    [codexActiveNode, controlSession, effectiveEntry?.config],
  );
  const codexRawSourceProjection = useMemo(
    () => extractCodexModelSourceProjection({
      node: codexActiveNode,
      session: controlSession,
      config: effectiveEntry?.config ?? null,
    }),
    [codexActiveNode, controlSession, effectiveEntry?.config],
  );
  const codexScopeRef = useRef<{ cfg: HubConfig; alias: string; nodeId: string | null }>({ cfg, alias, nodeId: null });
  const codexNodeId = (codexNodeMatchesAlias ? codexNodeInfo.node?.node_id : null) ?? chatNodeId ?? targetNode?.node_id ?? null;
  codexScopeRef.current = { cfg, alias, nodeId: codexNodeId };
  const codexSourceScopeKey = useMemo(
    () => (codexNodeId ? codexModelSourceScopeKey(cfg, codexNodeId) : ''),
    [cfg, codexNodeId],
  );
  const codexSourceSwitchState = useCodexSourceSwitchState(codexSourceScopeKey);
  const codexSourceWriteLocked = isCodexSourceWriteLocked(codexSourceScopeKey);
  // #6198 R1: keep displayed source/model/quota attribution pinned to confirmed previousSource/previousModel
  // while switching / pending_idle / unconfirmed so conflicting or unverified snapshots never move checkmarks early.
  const codexConfirmedDisplay = useMemo(
    () => resolveConfirmedCodexDisplay({
      rawProjection: codexRawSourceProjection,
      switchState: codexSourceSwitchState,
      rawActiveModel: footerModel || null,
    }),
    [codexRawSourceProjection, codexSourceSwitchState, footerModel],
  );
  const codexSourceProjection = codexConfirmedDisplay.projection;
  const codexDisplayedModel = codexConfirmedDisplay.activeModel;
  const codexViewerCan = (codexActiveNode as Pick<HubNode, 'viewer_can'> | null | undefined)?.viewer_can ?? targetNode?.viewer_can ?? null;
  // #6198 R1: fail-closed authorization shared across all 3 entries (including external 切回官方账号).
  const codexSourceAuth = useCodexSourceAuth({
    cfg,
    nodeId: codexNodeId,
    enabled: codexSourceProjection.isCodex && !!codexNodeId,
    nodeViewerCan: codexViewerCan,
    hasHubProvidersNav: Boolean(onOpenHubProviders),
  });
  const canSwitchCodexSource = codexSourceAuth.canSwitch;
  const canManageCodexHubProviders = codexSourceAuth.canManageHubProviders;
  const codexRawQuota = effectiveEntry?.config?.codex_quota
    ?? codexActiveNode?.codex_quota
    ?? codexActiveNode?.config_snapshot?.codex_quota
    ?? controlSession?.codex_quota
    ?? null;
  const codexQuotaRefreshRef = useRef<() => void>(() => {});
  const codexQuotaNowMs = useCodexQuotaClock(codexQuota, () => codexQuotaRefreshRef.current());
  const codexFallbackBanner = useMemo(
    () => evaluateCodexQuotaFallback({
      projection: codexSourceProjection,
      codexQuota,
      rawQuota: codexRawQuota,
      nowMs: codexQuotaNowMs,
    }),
    [codexSourceProjection, codexQuota, codexRawQuota, codexQuotaNowMs],
  );
  const codexOfficialExhausted = useMemo(
    () => isOfficialCodexQuotaExhausted({ codexQuota, rawQuota: codexRawQuota, nowMs: codexQuotaNowMs }),
    [codexQuota, codexRawQuota, codexQuotaNowMs],
  );
  const codexOfficialModels = useMemo(() => {
    if (codexRawSourceProjection.status === 'official_account') {
      const live = effectiveEntry?.config?.codex_models
        ?? (codexActiveNode as Pick<HubNode, 'codex_models'> | null | undefined)?.codex_models
        ?? targetNode?.codex_models
        ?? null;
      if (live && live.length > 0) return live;
    }
    return getCachedOfficialCodexModels(codexSourceScopeKey)?.models ?? [];
  }, [codexRawSourceProjection.status, effectiveEntry?.config?.codex_models, codexActiveNode, targetNode?.codex_models, codexSourceScopeKey]);

  // Cache official-source catalog strictly under `(scopeKey, official_account)` so third-party models never leak in.
  useEffect(() => {
    if (!codexSourceScopeKey || codexRawSourceProjection.status !== 'official_account') return;
    const liveModels = effectiveEntry?.config?.codex_models
      ?? (codexActiveNode as Pick<HubNode, 'codex_models'> | null | undefined)?.codex_models
      ?? targetNode?.codex_models;
    const liveEfforts = effectiveEntry?.config?.codex_model_efforts
      ?? (codexActiveNode as Pick<HubNode, 'codex_model_efforts'> | null | undefined)?.codex_model_efforts
      ?? targetNode?.codex_model_efforts;
    cacheOfficialCodexModels(codexSourceScopeKey, codexRawSourceProjection.source, liveModels, liveEfforts);
  }, [codexSourceScopeKey, codexRawSourceProjection.status, codexRawSourceProjection.source, effectiveEntry?.config?.codex_models, effectiveEntry?.config?.codex_model_efforts, codexActiveNode, targetNode?.codex_models, targetNode?.codex_model_efforts]);

  // Auto-reconcile pending_idle / unconfirmed switch once a fresher raw snapshot confirms target source + model + generation.
  useEffect(() => {
    if (!codexSourceScopeKey) return;
    const eff = effectiveEntry?.config?.model_effective ?? effectiveEntry?.config?.model ?? footerDisplayModel ?? null;
    reconcileCodexSourceSnapshot(codexSourceScopeKey, codexRawSourceProjection.source, eff);
  }, [codexSourceScopeKey, codexRawSourceProjection.source, effectiveEntry?.config?.model_effective, effectiveEntry?.config?.model, footerDisplayModel]);

  const readCodexSourceSnapshot = useCallback(async () => {
    const startedCfg = cfg;
    const startedAlias = alias;
    const nid = codexScopeRef.current.nodeId;
    if (!nid) return null;
    const [afterCfg, nodeRes] = await Promise.all([
      loadScopedNodeConfig({ force: true, nodeIdOverride: nid }),
      fetchHubNode(startedCfg, { nodeId: nid, force: true }).catch(() => ({ node: null, matches: [] })),
    ]);
    const matched = nodeRes.node?.node_id === nid ? nodeRes.node : (nodeRes.matches ?? []).find(n => n.node_id === nid) ?? null;
    if (!afterCfg && !matched) return null;
    if (codexScopeRef.current.cfg === startedCfg && codexScopeRef.current.alias === startedAlias && codexScopeRef.current.nodeId === nid && matched) {
      setCodexNodeInfo({
        alias: startedAlias,
        node: {
          node_id: matched.node_id,
          runtime: matched.runtime,
          codex_login_capable: matched.codex_login_capable,
          codex_login_state: matched.codex_login_state,
          codex_account: matched.codex_account,
          codex_quota: matched.codex_quota,
          codex_provider_switch_capable: matched.codex_provider_switch_capable,
          codex_model_source: matched.codex_model_source,
          codex_models: matched.codex_models,
          codex_model_efforts: matched.codex_model_efforts,
          viewer_can: matched.viewer_can,
          config_snapshot: matched.config_snapshot,
        },
      });
    }
    const proj = extractCodexModelSourceProjection({
      node: matched,
      session: controlSession,
      config: afterCfg,
    });
    const eff = afterCfg?.model_effective ?? afterCfg?.model ?? matched?.model ?? proj.source?.model ?? null;
    return {
      source: sanitizeCodexModelSource(afterCfg?.codex_model_source) ?? proj.source,
      effectiveModel: eff,
      config: afterCfg,
    };
  }, [cfg, alias, loadScopedNodeConfig, controlSession]);

  const onCodexSourceConfirmed = useCallback((readback: { config?: NodeConfigRead | null }) => {
    if (readback.config) {
      receiveEffectiveConfig(readback.config);
    }
    // Never inherit effort across sources; clear stale variant/model prompts cleanly.
    setVariantNeedsReselect(null);
    setVariantWriteState({ kind: 'idle' });
    setControlAttempt(n => n + 1);
  }, [receiveEffectiveConfig]);

  const handleSwitchCodexOfficialModel = useCallback(async (model: string): Promise<boolean> => {
    if (!codexNodeId || nodeWriteBlocked || codexSourceWriteLocked) return false;
    let activeConfig = effectiveEntry?.config ?? null;
    if (!activeConfig) {
      activeConfig = await loadScopedNodeConfig({ force: true, nodeIdOverride: codexNodeId });
    }
    if (!activeConfig) return false;
    nodeConfigWriteLockRef.current = true;
    setNodeConfigWriteBusy(true);
    try {
      const res = await updateNodeConfig(cfg, {
        nodeId: codexNodeId,
        baseRevision: activeConfig.config_revision,
        patch: { model },
      });
      if (!res.ok) return false;
      for (const delay of [250, 500, 800]) {
        await new Promise(resolve => setTimeout(resolve, delay));
        const after = await loadScopedNodeConfig({ force: true, nodeIdOverride: codexNodeId });
        if (after && (after.model_effective === model || after.model === model || after.config_revision > activeConfig.config_revision)) {
          onCodexSourceConfirmed({ config: after });
          return true;
        }
      }
      setControlAttempt(n => n + 1);
      return true;
    } finally {
      nodeConfigWriteLockRef.current = false;
      setNodeConfigWriteBusy(false);
    }
  }, [codexNodeId, nodeWriteBlocked, codexSourceWriteLocked, effectiveEntry?.config, loadScopedNodeConfig, cfg, onCodexSourceConfirmed]);

  const handleSwitchCodexToOfficial = useCallback(() => {
    if (!codexNodeId || !canSwitchCodexSource || !codexSourceProjection.switchCapable) return;
    if (codexSourceProjection.status !== 'hub_provider') return;
    if (nodeWriteBlocked || codexSourceWriteLocked) return;
    void executeCodexModelSourceSwitch({
      cfg,
      nodeId: codexNodeId,
      targetKind: 'official_account',
      previousSource: codexSourceProjection.source,
      previousModel: footerDisplayModel || footerModel || null,
      readSnapshot: readCodexSourceSnapshot,
      onConfirmed: onCodexSourceConfirmed,
      isExternallyLocked: () => nodeConfigWriteLockRef.current || nodeWriteBlocked,
    });
  }, [codexNodeId, canSwitchCodexSource, codexSourceProjection, nodeWriteBlocked, codexSourceWriteLocked, cfg, footerDisplayModel, footerModel, readCodexSourceSnapshot, onCodexSourceConfirmed]);

  const openCodexSourcePicker = useCallback((focusGroup: 'default' | 'alternatives', returnSelector: string) => {
    setCodexSourcePickerFocus(focusGroup);
    setCodexSourceReturnSelector(returnSelector);
    setVariantPickerOpen(false);
    setModelSheetOpen(false);
    setCodexSourcePickerOpen(true);
  }, [setModelSheetOpen]);

  const refreshCodexQuota = useCallback(() => {
    const startedCfg = cfg;
    const startedAlias = alias;
    const startedNodeId = codexScopeRef.current.nodeId;
    void fetchHubNode(startedCfg, startedNodeId ? { nodeId: startedNodeId, force: true } : { alias: startedAlias, force: true }).then(({ matches }) => {
      if (codexScopeRef.current.cfg !== startedCfg || codexScopeRef.current.alias !== startedAlias) return;
      const list = matches ?? [];
      const matched = startedNodeId
        ? list.find(n => n.node_id === startedNodeId)
        : (list.length === 1 ? list[0] : undefined);
      setCodexNodeInfo({
        alias: startedAlias,
        node: matched
          ? {
              node_id: matched.node_id,
              runtime: matched.runtime,
              codex_login_capable: matched.codex_login_capable,
              codex_login_state: matched.codex_login_state,
              codex_account: matched.codex_account,
              codex_quota: matched.codex_quota,
              codex_provider_switch_capable: matched.codex_provider_switch_capable,
              codex_model_source: matched.codex_model_source,
              codex_models: matched.codex_models,
              codex_model_efforts: matched.codex_model_efforts,
              viewer_can: matched.viewer_can,
              config_snapshot: matched.config_snapshot,
            }
          : null,
      });
    }).catch(() => {});
    setControlAttempt(n => n + 1);
  }, [cfg, alias]);
  codexQuotaRefreshRef.current = refreshCodexQuota;
  const codexCapable = codexProjection.isCodex && codexProjection.capable && !!codexNodeId;
  const showCodexLoginBanner = shouldShowCodexChatBanner(codexProjection, codexNodeId);
  const grokBaseNodeId = chatNodeId ?? targetNode?.node_id ?? matchedControlNodeId ?? null;
  const grokBaseScope = grokConfigScopeKey(cfg, grokBaseNodeId, alias);
  const grokPollBaseScope = grokConfigScopeKey(cfg, matchedControlNodeId, alias);
  const grokNodeMatchesScope = grokNodeInfo.scopeKey !== ''
    && (
      grokNodeInfo.scopeKey === grokBaseScope
      || (
        !grokBaseNodeId
        && grokNodeInfo.alias === alias
        && grokNodeInfo.scopeKey.startsWith(`${cfg.serverUrl}|${cfg.profileId ?? ''}|${cfg.networkId ?? ''}|`)
      )
    )
    && (!grokBaseNodeId || !grokNodeInfo.nodeId || grokNodeInfo.nodeId === grokBaseNodeId);
  const grokActiveNode = grokNodeMatchesScope ? (grokNodeInfo.node ?? targetNode) : targetNode;
  const grokProjection = useMemo(
    () => extractGrokLoginProjection(
      grokActiveNode,
      controlSession,
      effectiveEntry?.config ?? null,
    ),
    [grokActiveNode, controlSession, effectiveEntry?.config],
  );
  const grokQuota = useMemo(
    () => extractGrokQuota(
      grokActiveNode,
      controlSession,
      effectiveEntry?.config ?? null,
    ),
    [grokActiveNode, controlSession, effectiveEntry?.config],
  );
  const grokNodeId = (grokNodeMatchesScope ? grokNodeInfo.node?.node_id : null) ?? grokBaseNodeId;
  const grokWriteScope = grokConfigScopeKey(cfg, grokNodeId);
  const activeGrokPendingWrite = grokPendingWrite && grokPendingWrite.scopeKey === grokWriteScope
    ? grokPendingWrite
    : null;
  const grokScopeRef = useRef<{
    cfg: HubConfig;
    alias: string;
    nodeId: string | null;
    scopeKey: string;
    baseScope: string;
  }>({
    cfg,
    alias,
    nodeId: grokNodeId,
    scopeKey: grokBaseScope,
    baseScope: grokPollBaseScope,
  });
  grokScopeRef.current = {
    cfg,
    alias,
    nodeId: grokNodeId,
    scopeKey: grokBaseScope,
    baseScope: grokPollBaseScope,
  };
  const refreshGrokQuota = useCallback(() => {
    const startedCfg = cfg;
    const startedAlias = alias;
    const startedNodeId = grokScopeRef.current.nodeId;
    const startedScope = grokScopeRef.current.scopeKey;
    const startedGen = grokReqGenRef.current;
    void fetchHubNode(startedCfg, startedNodeId ? { nodeId: startedNodeId, force: true } : { alias: startedAlias, force: true }).then(({ matches }) => {
      if (
        grokReqGenRef.current !== startedGen
        || grokScopeRef.current.scopeKey !== startedScope
        || (startedNodeId && grokScopeRef.current.nodeId && grokScopeRef.current.nodeId !== startedNodeId)
      ) {
        return;
      }
      const list = matches ?? [];
      const matched = startedNodeId
        ? list.find(n => n.node_id === startedNodeId)
        : (list.length === 1 ? list[0] : undefined);
      if (startedNodeId && matched && matched.node_id !== startedNodeId) return;
      const resolvedScope = grokConfigScopeKey(startedCfg, matched?.node_id ?? startedNodeId, startedAlias);
      setGrokNodeInfo({
        scopeKey: resolvedScope,
        alias: startedAlias,
        nodeId: matched?.node_id ?? startedNodeId ?? null,
        node: matched
          ? {
              node_id: matched.node_id,
              runtime: matched.runtime,
              grok_login_capable: matched.grok_login_capable,
              grok_login_state: matched.grok_login_state,
              grok_account: matched.grok_account,
              grok_quota: matched.grok_quota,
              grok_hot_config_capable: matched.grok_hot_config_capable,
              grok_hot_model_capable: matched.grok_hot_model_capable,
              grok_model_switch: matched.grok_model_switch,
              grok_reasoning_effort_switch: matched.grok_reasoning_effort_switch,
              grok_models: matched.grok_models,
              grok_model_efforts: matched.grok_model_efforts,
              grok_model_contexts: matched.grok_model_contexts,
              config_snapshot: matched.config_snapshot,
            }
          : null,
      });
    }).catch(() => {});
    setControlAttempt(n => n + 1);
  }, [cfg, alias]);
  const grokCapable = grokProjection.isGrok && grokProjection.capable && !!grokNodeId;
  const showGrokLoginBanner = shouldShowGrokChatBanner(grokProjection, grokNodeId);
  // 切 Hub/账号/网络/alias/node_id 时立即递增代次、撤除旧快照与弹窗，防止同 alias 跨网/跨节点污染。
  useEffect(() => {
    grokReqGenRef.current += 1;
    setGrokLoginOpen(false);
    setGrokLoginEntry(null);
    setGrokQuotaAutoExpand(false);
    setGrokNodeInfo(prev => (prev.scopeKey === grokBaseScope ? prev : { scopeKey: '', alias: '', nodeId: null, node: null }));
    setGrokPendingWrite(prev => (prev && prev.scopeKey === grokWriteScope ? prev : null));
  }, [cfg.profileId, cfg.serverUrl, cfg.networkId, alias, grokBaseNodeId, grokBaseScope, grokWriteScope]);
  // 当聊天层读回新配置时，同步核对聊天层持有的 Grok 未确认锁（仅按当前 scope + 唯一写入代次条件释放）。
  const grokWriteScopeRef = useRef(grokWriteScope);
  grokWriteScopeRef.current = grokWriteScope;
  useEffect(() => {
    if (!activeGrokPendingWrite || !effectiveEntry?.config) return;
    if (effectiveEntry.config.node_id !== activeGrokPendingWrite.nodeId) return;
    const outcome = evaluateGrokConfigReadback({
      expectedModel: activeGrokPendingWrite.expectedModel,
      expectedEffort: activeGrokPendingWrite.expectedEffort,
      targetModel: activeGrokPendingWrite.targetModel,
      baseRevision: activeGrokPendingWrite.baseRevision,
      baseUpdateId: activeGrokPendingWrite.baseUpdateId,
      updateId: activeGrokPendingWrite.updateId,
      after: effectiveEntry.config,
    });
    if (outcome.kind === 'confirmed' || outcome.kind === 'rejected') {
      const targetScope = activeGrokPendingWrite.scopeKey;
      const targetGen = activeGrokPendingWrite.writeGen;
      setGrokPendingWrite(prev => clearGrokPendingWriteGuarded(prev, targetScope, targetGen));
    }
  }, [activeGrokPendingWrite, effectiveEntry?.config]);
  const chatOpencodeUsage = extractOpencodeUsage(controlSession)
    ?? (agyNodeMatchesAlias ? agyNodeInfo.opencodeUsage ?? null : null);
  const chatInfoRuntimeName = friendlySharedRuntimeName(
    nodeRuntimeMeta.runtime ?? reportedValue?.runtime ?? controlSession?.runtime ?? controlSession?.agent,
  );
  // 模型名只留「模型与运行时」一行右侧，头像下方只展示在线状态 + 运行时友好名，避免重复。
  const chatInfoModelSummary = footerModel || null;
  const chatInfoProfileMeta = chatInfoRuntimeName || null;
  const chatInfoStatusTone = resolveChatInfoStatusTone(sessionStatus, processing, subtitle);
  const baseHeaderLayout = resolveChatHeaderLayout({ desktop, windowChrome, paneWidth: headerContentWidth, windowWidth });
  const headerLayout = isFederatedChat
    ? { ...baseHeaderLayout, showContextRing: false, showTelemetryBadges: false, onlyMeMode: 'info' as const }
    : baseHeaderLayout;
  // Keep the existing reset watchers alive even when the usage popover is closed.
  const quotaLang = language === 'en' ? 'en' : 'zh';
  const { view: codexView } = useCodexQuotaLiveView(codexQuota, agyQuota, quotaLang, refreshCodexQuota);
  const { view: grokView } = useGrokQuotaLiveView(grokQuota, agyQuota, codexQuota, quotaLang, refreshGrokQuota);
  const usageQuota = desktop && !windowChrome
    ? chatUsageQuota(codexView, grokView, codexSourceProjection.status === 'hub_provider')
    : null;
  const scrollFadeGradId = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  // #6149 DoD #5 — Restore keyboard focus to the original trigger when ChatInfoPanel / ChatContextPopover closes,
  // including the two-step handoff (identity / more → ChatInfoPanel → ChatContextPopover → Esc) and direct desktop ring entry.
  const prevInfoOpenRef = useRef(false);
  const prevContextOpenRef = useRef(false);
  const infoOpenRef = useRef(infoOpen);
  infoOpenRef.current = infoOpen;
  const contextPopoverOpenRef = useRef(contextPopoverOpen);
  contextPopoverOpenRef.current = contextPopoverOpen;
  const focusHandoffRef = useRef(createOverlayFocusHandoffState<any>());

  const activeNonBody = (doc: any) => {
    const active = doc?.activeElement ?? null;
    if (!active || active === doc?.body || active === doc?.documentElement) return null;
    return active;
  };
  const restoreFocusTarget = (target: any) => {
    if (!target || typeof target.focus !== 'function' || target.isConnected === false) return;
    try { target.focus(); } catch {}
  };
  const flushInfoReturnFocus = () => {
    const target = flushPendingInfoFocus(
      focusHandoffRef.current,
      infoOpenRef.current || contextPopoverOpenRef.current || grokLoginOpen || codexSourcePickerOpen || agyLoginOpen || codexLoginOpen || searchOpen,
    );
    if (!target) return;
    restoreFocusTarget(target);
    queueMicrotask(() => {
      if (!infoOpenRef.current && !contextPopoverOpenRef.current) restoreFocusTarget(target);
    });
  };
  const flushContextReturnFocus = () => {
    const target = flushPendingContextFocus(
      focusHandoffRef.current,
      infoOpenRef.current || contextPopoverOpenRef.current,
    );
    if (!target) return;
    restoreFocusTarget(target);
    queueMicrotask(() => {
      if (!infoOpenRef.current && !contextPopoverOpenRef.current) restoreFocusTarget(target);
    });
  };
  const openContextDetailsFromInfo = () => {
    const doc = (globalThis as any).document;
    // Hand off ChatInfoPanel's original trigger BEFORE closing ChatInfoPanel so its close effect
    // cannot clear the trigger before ChatContextPopover adopts it.
    handoffInfoFocusToContext(focusHandoffRef.current, activeNonBody(doc));
    setContextPopoverAnchor(null);
    setInfoOpen(false);
    setContextPopoverOpen(true);
  };
  const openContextDetailsDirect = () => {
    const doc = (globalThis as any).document;
    const ringEl = doc?.querySelector?.('[data-testid="chat-header-context-ring"]') ?? null;
    if (ringEl && typeof ringEl.getBoundingClientRect === 'function') {
      const r = ringEl.getBoundingClientRect();
      setContextPopoverAnchor({ x: r.left, y: r.top, width: r.width, height: r.height });
    } else {
      setContextPopoverAnchor(null);
    }
    recordContextOpenFocus(focusHandoffRef.current, activeNonBody(doc) ?? ringEl);
    setContextPopoverOpen(true);
  };

  useLayoutEffect(() => {
    const doc = (globalThis as any).document;
    if (infoOpen && !prevInfoOpenRef.current) {
      // Usage → quota details replaces the popover. Return to its persistent trigger.
      recordInfoOpenFocus(focusHandoffRef.current, focusHandoffRef.current.contextReturn ?? activeNonBody(doc));
    } else if (!infoOpen && prevInfoOpenRef.current) {
      const target = consumeInfoCloseFocus(
        focusHandoffRef.current,
        contextPopoverOpen || grokLoginOpen || codexSourcePickerOpen || agyLoginOpen || codexLoginOpen || searchOpen,
      );
      if (target) {
        queueMicrotask(() => {
          if (!infoOpenRef.current && !contextPopoverOpenRef.current) restoreFocusTarget(target);
        });
      }
    }
    prevInfoOpenRef.current = infoOpen;
  }, [infoOpen, contextPopoverOpen, grokLoginOpen, agyLoginOpen, codexLoginOpen, codexSourcePickerOpen, searchOpen]);
  useLayoutEffect(() => {
    const doc = (globalThis as any).document;
    if (contextPopoverOpen && !prevContextOpenRef.current) {
      recordContextOpenFocus(focusHandoffRef.current, activeNonBody(doc));
    } else if (!contextPopoverOpen && prevContextOpenRef.current) {
      const target = consumeContextCloseFocus(focusHandoffRef.current, infoOpen);
      if (target) {
        queueMicrotask(() => {
          if (!infoOpenRef.current && !contextPopoverOpenRef.current) restoreFocusTarget(target);
        });
      }
    }
    prevContextOpenRef.current = contextPopoverOpen;
  }, [contextPopoverOpen, infoOpen]);

  const codexUnifiedPickerEnabled = codexSourceProjection.isCodex
    && !!codexNodeId
    && (codexSourceProjection.switchCapable || codexSourceProjection.source !== null);
  codexUnifiedPickerRef.current = codexUnifiedPickerEnabled;
  // Only a confirmed selection in this node's scope belongs in the folded composer.
  // Changing this flag never interrupts the turn already in progress.
  const effortNode = codexNodeId && codexActiveNode?.node_id === codexNodeId ? codexActiveNode : null;
  const effortView = codexWrite.before ?? (codexNodeId && effectiveEntry?.config?.node_id === codexNodeId ? effectiveEntry.config : null);
  const effortModel = (effortView?.model || codexDisplayedModel || '').trim();
  const effortEntries = effortView?.codex_model_efforts ?? effortNode?.codex_model_efforts;
  const activeEffort = !!codexNodeId && isCodexModelPaletteRuntime(effortView?.runtime ?? effortNode?.runtime ?? resolvedRuntime)
    ? (effortView ? effortView.flags : effortNode?.config_snapshot?.flags)?.modelReasoningEffort : null;
  const persistentSelected = activeEffort === 'persistent';
  // Keep the previous tier across closing/reopening the picker, never across nodes or models.
  const priorEffort = useRef<{ scope: object; model: string; value: CodexReasoningEffort } | null>(null);
  useEffect(() => {
    if (priorEffort.current?.scope !== effectiveScope || priorEffort.current.model !== effortModel) priorEffort.current = null;
    if (isCodexReasoningEffort(activeEffort) && activeEffort !== 'persistent') {
      priorEffort.current = { scope: effectiveScope, model: effortModel, value: activeEffort };
    }
  }, [effectiveScope, effortModel, activeEffort]);
  const codexPrevious = priorEffort.current?.scope === effectiveScope && priorEffort.current.model === effortModel
    ? priorEffort.current.value : undefined;
  const effortCatalog = useMemo(() => parseCodexModelEfforts(effortEntries), [effortEntries]);
  const showSourceEffort = !!effortModel && (persistentSelected || effortCatalog[effortModel]?.includes('persistent'));
  const needsCodexRefresh = codexWrite.pending && !codexWrite.busy;
  const persistentBadge = needsCodexRefresh ? (
    <Text testID="composer-codex-unconfirmed" style={{ color: pillAccentColor, fontSize: 12, fontWeight: '600' }}>
      {t('chat.persist.pending')}
    </Text>
  ) : persistentSelected ? (
    <View testID="composer-codex-persistent" style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 }}>
      <Ionicons name="infinite-outline" size={16} color={pillAccentColor} />
      <Text style={{ color: pillAccentColor, fontSize: 12, fontWeight: '600' }}>{t('chat.persist.short')}</Text>
    </View>
  ) : null;
  const composerModelLabel = codexUnifiedPickerEnabled
    ? formatCodexComposerSummary({
        projection: codexSourceProjection,
        effectiveModel: codexDisplayedModel,
        fallbackLabel: modelFixedByNode ? t('chat.modelFixed') : t('chat.modelSelect'),
      })
    : (footerDisplayModel || footerModel ? footerShortModel : (modelFixedByNode ? t('chat.modelFixed') : t('chat.modelSelect')));
  const codexPillDescription = needsCodexRefresh ? t('chat.persist.unconfirmed')
    : persistentSelected ? t('chat.persist.title') : '';
  const modelEntryLabel = codexPillDescription
    ? t('chat.modelEntryA11y', { value: composerModelLabel + ' · ' + codexPillDescription })
    : codexUnifiedPickerEnabled || footerDisplayModel
      ? t('chat.modelEntryA11y', { value: codexUnifiedPickerEnabled ? composerModelLabel : footerDisplayModel || '' })
      : t('chat.modelSheetOpen');
  const composerModelSpinning = codexWrite.busy || activeModelWrite.kind === 'pending' || codexSourceSwitchState.kind === 'switching';
  // A model can run on several runtimes. Use the current node/session, never the model ID.
  const composerBrand = resolveRuntimeBrand(resolvedRuntime?.trim() || controlSession?.agent);
  const brandName = composerBrand ? runtimeBrandMeta(composerBrand).label : undefined;
  const modelButtonLabel = brandName ? `${brandName} · ${modelEntryLabel}` : modelEntryLabel;
  const runtimeLogo = composerBrand ? <RuntimeLogo brand={composerBrand} size={18} /> : null;
  const modelButtonIcon = composerModelSpinning || runtimeLogo || desktop ? (
    <View style={styles.composerModelIcon}>
      {composerModelSpinning ? (
        <ActivityIndicator size={12} color={pillAccentColor} testID="composer-model-spinner" />
      ) : runtimeLogo ? (
        Platform.OS === 'web' ? createElement('span', { title: brandName, style: { display: 'flex' } }, runtimeLogo) : runtimeLogo
      ) : (
        <Ionicons name="sparkles-outline" size={14} color={colors.textSecondary} />
      )}
    </View>
  ) : null;
  const compactCodexComposerFallback = (paneWidth > 0 ? paneWidth : windowWidth) <= 340 || uiScale().fontMultiplier >= 1.15;

  const infoGroups = chatInfoGroups({
    showModelInfo,
    alias,
    canOpenNode: !!onOpenNodeSettings,
    onlyMe: headerLayout.onlyMeMode === 'info' ? onlyMe : undefined,
    pin: onTogglePin ? { value: pinned } : null,
    mute: onToggleMute ? { value: muted } : null,
    windowPin: desktop && windowPin.available ? { value: windowPin.pinned } : null,
    searchFiles: true,
    btw: SHOW_BTW_ENTRY,
    fork: true,
    hasRulesTarget: sessionCaps.rules,
    skillsCapable: sessionCaps.skills,
    secretsCapable: sessionCaps.secrets,
    permissionsAllowed: deptInfo?.permissionsAllowed === true,
    department: deptInfo
      ? {
          label: deptInfo.label,
          editable: deptInfo.editable,
          readonlySuffix: t('nodeDepartment.readonlySuffix'),
          note: deptNote ?? (!deptInfo.editable ? t(departmentReadonlyReasonKey(deptInfo.org)) : null),
        }
      : null,
    owner: ownerInfo
      ? {
          label: ownerInfo.label,
          editable: ownerInfo.editable,
          note: ownerNote,
        }
      : null,
    federation: fedInfo
      ? (() => {
          const sum = summarizeNodeFederation(fedInfo.peers, alias);
          return {
            detail: sum.configuredPeerCount > 0
              ? t('federation.nodeSummaryConfigured', { count: sum.configuredPeerCount })
              : t('federation.nodeSummaryNone'),
            note: fedNote,
          };
        })()
      : null,
    agyLogin: agyCapable ? { state: agyLoginState, detail: agyAccount.detail } : null,
    codexLogin: codexCapable
      ? {
          state: codexProjection.state,
          account: codexProjection.account,
          detail: formatCodexChatInfoDetail(codexProjection, {
            loggedIn: t('chat.info.codexLoginState.logged_in'),
            expired: t('chat.info.codexLoginState.expired'),
            needsLogin: t('chat.info.codexLoginState.needs_login'),
            unknown: t('chat.info.codexLoginState.unknown'),
          }),
        }
      : null,
    codexModelSource: codexSourceProjection.isCodex && !!codexNodeId
      ? { detail: codexSourceSummary(codexSourceProjection, codexDisplayedModel).detail }
      : null,
    grokLogin: grokCapable
      ? {
          state: grokProjection.state,
          account: grokProjection.account,
          detail: formatGrokChatInfoDetail(grokProjection, {
            loggedIn: t('chat.info.grokLoginState.logged_in'),
            expired: t('chat.info.grokLoginState.expired'),
            needsLogin: t('chat.info.grokLoginState.needs_login'),
            unknown: t('chat.info.grokLoginState.unknown'),
          }),
        }
      : null,
    modelSummary: chatInfoModelSummary,
  });
  const onInfoRow = (row: ChatInfoRow) => {
    switch (row.key) {
      case 'onlyMe': setInfoOpen(false); toggleOnlyMe(!onlyMe); return;
      case 'pin': onTogglePin?.(); return;
      case 'mute': onToggleMute?.(); return;
      case 'windowPin': windowPin.toggle(); return;
      case 'search': setInfoOpen(false); openSearch(); return;
      case 'searchFiles': setInfoOpen(false); openSearch('files'); return;
      case 'btw': setInfoOpen(false); runPlusItem('btw'); return;
      case 'fork': setInfoOpen(false); setForkOpenScope(composerModelScope); return;
      case 'agyLogin':
        if (!agyCapable) return;
        setInfoOpen(false);
        agyDialog.show();
        return;
      case 'codexLogin':
        setInfoOpen(false);
        setCodexLoginOpen(true);
        return;
      case 'codexModelSource':
        // #6198：保持聊天信息面板挂载，关闭选择器时 Esc 回焦到「模型来源」行。
        openCodexSourcePicker('default', '[data-testid="chat-info-row-codexModelSource"]');
        return;
      case 'grokLogin':
        // #6175 R1 (#88274)：保持聊天信息面板挂载，关闭或完成登录后可可靠回焦到原账号行。
        setGrokLoginEntry('info');
        setGrokLoginOpen(true);
        return;
      case 'department':
        // #4863：不可编辑时**不弹选择器**，保持面板展开展示只读原因。
        if (!deptInfo?.editable) { setDeptNote(t(departmentReadonlyReasonKey(deptInfo?.org))); return; }
        setDeptNote(null); setInfoOpen(false);
        if (deptInfo?.editable) setDeptPickerOpen(true);
        return;
      case 'owner':
        if (!ownerInfo?.editable) return;
        setOwnerNote(null);
        if (chatInfoPresentation({ desktop, hideBack }) === 'page') {
          ownerReturnInfoRef.current = true;
          setInfoOpen(false);
        } else {
          ownerReturnInfoRef.current = false;
        }
        setOwnerPickerOpen(true);
        return;
      case 'federation':
        if (!fedInfo) return;
        setFedNote(null);
        if (chatInfoPresentation({ desktop, hideBack }) === 'page') {
          fedReturnInfoRef.current = true;
          setInfoOpen(false);
        } else {
          fedReturnInfoRef.current = false;
        }
        setFedModalOpen(true);
        return;
      default:
        // 头像行(概览)和各分区行:打开节点信息页的那个分区。
        setInfoOpen(false);
        if (row.section) requestNodeSection(nodeInfoSectionKey(cfg.profileId ?? cfg.serverUrl, alias), row.section);
        onOpenNodeSettings?.('chatInfo');
    }
  };

  const providerNoticeWidth = Math.max(1, Math.min(280, replyCap.maxWidth - 2 * spacing.lg));
  const renderProviderNotice = (diag: ChatProviderErrorDiagnosis, keySuffix: string, details?: ReactNode) => (
    <ChatProviderNotice
      key={keySuffix}
      testID={`chat-provider-error-${keySuffix}`}
      diagnosis={diag}
      availableWidth={providerNoticeWidth}
      onSwitchModel={showModelInfo && (controlSession?.node_id || targetNode) ? () => setModelSheetOpen(true) : undefined}
      onOpenProviders={showModelInfo ? onOpenHubProviders : undefined}
      onOpenNodeSettings={onOpenNodeSettings}
    >
      {showModelInfo ? details : null}
    </ChatProviderNotice>
  );

  // 浮层只挂一次：桌面挂在输入卡片上方，手机挂在输入行 + 模型行上方（bottom:100%），
  // 两种布局都贴着 composer，不盖住聊天记录的最新一条。
  // 桌面:浮层底边 = 工具栏顶边(盖住输入区,紧挨着打开它的模型按钮);量到之前退回卡片上方。
  const desktopPaletteBottom = desktop && desktopToolbarTop !== null
    ? COMPOSER_CARD_INSET + Math.max(0, composerHeight - desktopToolbarTop) : null;
  // #6176 PR 2B — 切会话或点击模型选择器期间，目标会话/节点尚在加载时绝不误判为「旧版插件未登记」。
  const targetNodeLoading = !targetNode
    && switchState.kind === 'idle'
    && (
      controlLoad === 'loading'
      || !!wantedNodeId
      || (authorizedTarget.scope === scopeToken && authorizedTarget.status === 'loading')
    );
  const modelPaletteNode = showModelInfo && modelSheetOpen ? (
    <ComposerModelPalette
      key={`${cfg.profileId ?? cfg.serverUrl}|${cfg.networkId ?? ''}|${alias}|${wantedNodeId ?? 'none'}`}
      cfg={cfg}
      desktop={desktop}
      safeBottom={composerInset}
      initialConfig={effectiveEntry?.config ?? null}
      codexPrevious={codexPrevious}
      codexWrite={codexWrite}
      node={targetNode}
      targetLoading={targetNodeLoading}
      targetError={switchState.kind === 'unsupported' || switchState.kind === 'error' ? switchState.message ?? '' : null}
      currentModel={footerDisplayModel || null}
      currentVariant={footerVariant}
      externalWriteBusy={nodeWriteBlocked}
      unconfirmedLocked={nodeUnconfirmedLocked}
      grokPendingWrite={activeGrokPendingWrite}
      onGrokPendingWriteSet={next => setGrokPendingWrite(prev => setGrokPendingWriteGuarded(prev, next, grokWriteScopeRef.current))}
      onGrokPendingWriteClear={(scopeKey, writeGen) => setGrokPendingWrite(prev => clearGrokPendingWriteGuarded(prev, scopeKey, writeGen))}
      onRefreshUnconfirmed={() => { void handleRefreshVariantStatus(); }}
      onUncertainModelWrite={info => {
        setModelWriteState({
          kind: 'unconfirmed',
          scope: effectiveScope,
          nodeId: info.nodeId,
          requestedModel: info.requestedModel,
          previousModel: info.previousModel,
          baseRevision: info.baseRevision,
          updateId: info.updateId,
          applyMode: info.applyMode,
          requireEffectiveModel: info.requireEffectiveModel,
          reason: info.reason,
        });
      }}
      onWriteBusyChange={busy => {
        nodeConfigWriteLockRef.current = busy;
        setNodeConfigWriteBusy(busy);
      }}
      onOptimisticAgyModelSelect={handleOptimisticAgyModelSelect}
      onOptimisticModelSelect={handleOptimisticModelSelect}
      onOptimisticAgentSelect={handleOptimisticAgentSelect}
      onModelSwitched={({ nextModel, choices, needsReselect }) => {
        setLazyVariantChoices({ scope: effectiveScope, model: nextModel, choices });
        setVariantNeedsReselect(needsReselect ? { scope: effectiveScope, model: nextModel } : null);
        setVariantWriteState({ kind: 'idle' });
      }}
      onReadback={receiveEffectiveConfig}
      onRetryTarget={() => {
        authorizedTargetRef.current = { scope: scopeToken, node: null, status: 'idle' };
        setAuthorizedTarget({ scope: scopeToken, node: null, status: 'idle' });
        setSwitchState({ kind: 'idle' });
        setControlAttempt(n => n + 1);
      }}
      onClose={() => closeModelPalette()}
      onProviderChanged={() => {
        if (targetNode) {
          clearScopedCatalogCache({
            profileId: cfg.profileId ?? null,
            serverUrl: cfg.serverUrl,
            networkId: cfg.networkId ?? null,
            nodeId: targetNode.node_id,
          });
        }
        authorizedTargetRef.current = { scope: scopeToken, node: null, status: 'idle' };
        setAuthorizedTarget({ scope: scopeToken, node: null, status: 'idle' });
        setControlAttempt(n => n + 1);
      }}
      onOpenModelSettings={onOpenNodeSettings ? () => {
        closeModelPalette({ restoreFocus: false });
        requestNodeSection(nodeInfoSectionKey(cfg.profileId ?? cfg.serverUrl, alias), 'model');
        onOpenNodeSettings();
      } : undefined}
    />
  ) : null;
  const modelPaletteOverlay = !modelPaletteNode ? null : desktop ? (
    <View style={[styles.composerPaletteAnchor, desktopPaletteBottom !== null && { bottom: desktopPaletteBottom }]} testID="composer-palette-anchor" pointerEvents="box-none">
      {modelPaletteNode}
    </View>
  ) : modelPaletteNode;
  const emojiPickerModal = (
    <ComposerEmojiPicker
      visible={emojiPickerOpen}
      desktop={desktop}
      safeBottom={composerInset}
      desktopLeft={desktopEmojiAnchor?.left ?? null}
      desktopBottom={desktopEmojiAnchor?.bottom ?? desktopPaletteBottom}
      onSelect={handleSelectEmoji}
      onClose={() => setEmojiPickerOpen(false)}
    />
  );
  const variantPickerModal = (
    <ComposerVariantPicker
      visible={variantPickerOpen}
      desktop={desktop}
      safeBottom={composerInset}
      desktopLeft={desktopVariantAnchor?.left ?? null}
      desktopBottom={desktopVariantAnchor?.bottom ?? desktopPaletteBottom}
      currentVariant={footerVariant}
      choices={activeVariantChoices}
      loadingOptions={loadingVariantOptions}
      pillState={variantPillState}
      writable={variantGate.ok}
      unauthorized={authorizedTarget.scope === scopeToken && authorizedTarget.status === 'unauthorized'}
      writeLocked={nodeWriteBlocked}
      unconfirmedLocked={nodeUnconfirmedLocked}
      writeState={activeWrite}
      stale={effectiveEntry?.stale === true}
      onSelect={handleSelectVariant}
      onRefresh={() => { void handleRefreshVariantStatus(); }}
      onClose={() => closeVariantPicker()}
    />
  );

  if (composerKind === 'daemon') {
    return (
      <DaemonManagementScreen
        cfg={cfg}
        alias={alias}
        desktop={desktop}
        hideBack={hideBack}
        listPaneCollapsed={listPaneCollapsed}
        onToggleListPane={onToggleListPane}
        onBack={onBack}
        onOpenNodeSettings={onOpenNodeSettings}
        onOpenLogs={onOpenNodeSettings ? () => { requestNodeSection(nodeInfoSectionKey(cfg.profileId ?? cfg.serverUrl, alias), 'logs'); onOpenNodeSettings(); } : undefined}
        onOpenManagedChat={onOpenManagedChat}
        onCreate={onCreateNode}
      />
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.root, glass || mobileGlowActive() ? { backgroundColor: 'transparent' } : desktop && { backgroundColor: colors.bg }, iosKeyboard.style, toolRailReserve > 0 && { paddingRight: toolRailReserve }]}
      testID="chat-pane"
      // Edge-to-edge Android ignores adjustResize, so behavior=undefined
      // left the keyboard covering the input (Vincent tg 738). 'padding'
      // works under edge-to-edge. iOS pads itself (iosKeyboard): RN's KAV
      // mixed parent-relative layout with window coordinates and came out one
      // top safe-area inset short once the chat moved under the nav shell, so
      // the IME covered the composer (#547, keyboard-inset.ts).
      behavior={iosKeyboard.handled ? undefined : 'padding'}
      // RN's Android KAV never resets its padding on keyboardDidHide (it
      // recomputes it from the hide event), which left a keyboard-height band
      // under the composer after dismissing (Vincent, 0.2.102 foldable). Only
      // let it pad while the keyboard is actually up. See keyboard-visibility.ts.
      enabled={keyboardAvoidEnabled(Platform.OS, keyboardVisible)}
      onLayout={(event) => { const { height: h, width: w } = event.nativeEvent.layout; setRootHeight(h); setRootWidth(w); }}
      keyboardVerticalOffset={Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) : 0}
    >
      {iosKeyboard.probe}
      <View
        {...({ dataSet: headerChrome.dataSet } as any)}
        style={[
          styles.header,
          desktop && !windowChrome && styles.headerDesktop,
          headerLayout.isPhone && styles.headerMobile,
          headerLayout.isPhone && !hideBack && phoneCallInsets(paneWidth || windowWidth,
            Math.max(PHONE_HEADER_TOUCH_MIN, ds(PHONE_HEADER_TOUCH_MIN)), 2 + Number(onlyMe) + Number(showHeaderCall)),
          (desktop || glass || mobileGlowActive()) && styles.headerOverGlow,
          mobileGlowActive() && styles.headerBorderOverGlow,
          headerChrome.style,
        ]}
        onLayout={(event) => { const h = Math.round(event.nativeEvent.layout.height); setHeaderHeight(c => (c === h ? c : h)); }}
        testID="chat-header"
      >
        {!desktop && !hideBack ? (
          <Pressable
            onPress={onBack}
            hitSlop={desktop ? 8 : undefined}
            accessibilityRole="button"
            accessibilityLabel={t('chat.back')}
            testID="chat-header-back"
            style={({ pressed, hovered, focused }: any) => [
              styles.backBtn,
              headerLayout.isPhone && styles.backBtnMobile,
              { backgroundColor: pressed ? colors.rowActive : hovered ? colors.rowHover : 'transparent' },
              focused && styles.headerFocused,
            ]}
          >
            <Ionicons name="chevron-back" size={20} color={colors.text} />
          </Pressable>
        ) : null}
        {splitHeader && onToggleListPane ? (
          <ListPaneToggleButton
            testID="chat-toggle-list-pane"
            collapsed={listPaneCollapsed}
            onPress={onToggleListPane}
          />
        ) : null}
        {/* #6149 — 头像与名称作为一个整体点击区打开聊天信息，去掉独立右箭头；
            390px 手机端仅保留单行节点名（17/22）+ 在线/工作状态（12/16），将额度/用量与上下文收进 ChatInfoPanel。
            分离聊天窗里这一行仍是 Tauri 拖动标题栏，不包 Pressable。 */}
        {(() => {
          const identity = (
            <>
              {splitHeader ? (
                <AliasAvatar alias={alias} fixedSize size={Math.max(32, ds(36))} borderless />
              ) : (
                <AvatarStatusRing status={sessionStatus} processing={processing} size={ds(32)} testID="chat-header-ring">
                  <AliasAvatar alias={alias} size={32} />
                </AvatarStatusRing>
              )}
              <View style={centerHeaderIdentity ? styles.headerTitleColCentered : styles.headerTitleCol} testID="chat-header-title">
                <View style={styles.headerTitleLine}>
                  <Text style={[styles.title, headerLayout.isPhone && styles.titleMobile, { flexShrink: 1, minWidth: 0 }]} numberOfLines={1} ellipsizeMode="tail" ref={fullTextTitleRef(alias) as any}>
                    {isFederatedChat ? fedPolicy.remoteAlias : alias}
                  </Text>
                  {isFederatedChat ? (
                    <View
                      testID="chat-header-federation-badge"
                      accessibilityRole="text"
                      accessibilityLabel={t('federation.chatHeaderBadge', { peer: fedPolicy.peerName })}
                      style={styles.headerFedBadge}
                    >
                      <Ionicons name="globe-outline" size={12} color={colors.accent} />
                      <Text selectable={false} numberOfLines={1} style={styles.headerFedBadgeText}>
                        {t('federation.chatHeaderBadge', { peer: fedPolicy.peerName })}
                      </Text>
                    </View>
                  ) : null}
                  {!isFederatedChat && isLocalChatNode ? (
                    <Text selectable={false} testID="chat-header-local-tag" style={{ fontSize: typeScale.caption, color: colors.textMuted, fontWeight: weight.regular, flexShrink: 0 }}>
                      {t('chat.tabLocal')}
                    </Text>
                  ) : null}
                  {!isFederatedChat && headerLayout.showTelemetryBadges ? (
                    <AgyQuotaBadge quota={agyQuota} compact={!desktop} size="sm" testID="chat-header-agy-quota" />
                  ) : null}
                </View>
                {!isFederatedChat && (execution || subtitle || (headerLayout.showSubtitleDescription && nodeDescription)) ? (
                  <View style={[styles.subtitleRow, headerLayout.isPhone && styles.subtitleRowMobile]}>
                    {splitStatus && subtitle && !execution ? (
                      <View testID="chat-split-status" style={[styles.splitStatusDot, { backgroundColor: colors[splitStatus.tone] }]}></View>
                    ) : null}
                    <NodeExecutionCount value={execution} compact nodeId={matchedControlNodeId} />
                    {execution && subtitle ? <Text style={{ color: colors.textMuted, fontSize: typeScale.caption, marginRight: 4 }}>·</Text> : null}
                    {subtitle ? (
                      <Text
                        style={[
                          styles.subtitle,
                          headerLayout.isPhone && styles.subtitleMobile,
                          { marginTop: 0, flexShrink: headerLayout.isPhone ? 1 : 0 },
                          (processing || !!openCodeQueueTitle) && { color: colors.accent },
                          sessionStatus === 'offline' && !processing && { color: colors.textMuted },
                          splitHeader && { color: colors.textSecondary },
                        ]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {splitStatus?.label ? t(splitStatus.label) : subtitle}
                      </Text>
                    ) : null}
                    {headerLayout.showSubtitleDescription && nodeDescription ? (
                      <Text
                        style={[centerHeaderIdentity ? styles.subtitleDescCentered : styles.subtitleDesc, { color: colors.textMuted }]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        testID="chat-header-desc"
                      >
                        {subtitle ? ` · ${nodeDescription}` : nodeDescription}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </>
          );
          // 分离聊天窗：这一行是标题栏，不包 Pressable（否则 Tauri 不把它当拖动区）。
          if (windowChrome) {
            return (
              <View
                style={[
                  styles.headerIdentity,
                  headerLayout.isPhone && styles.headerIdentityMobile,
                  centerHeaderIdentity && styles.headerIdentityCentered,
                  centerHeaderBalance > 0 ? { paddingRight: centerHeaderBalance } : null,
                  centerHeaderLeft > 0 ? { paddingLeft: centerHeaderLeft } : null,
                ]}
                testID="chat-header-identity"
              >
                {identity}
              </View>
            );
          }
          return (
            <Pressable
              onPress={onOpenNodeSettings ? () => setInfoOpen(true) : undefined}
              disabled={!onOpenNodeSettings || !fedPolicy.allowNodeInfoPanel}
              accessibilityRole={fedPolicy.allowNodeInfoPanel && onOpenNodeSettings ? 'button' : undefined}
              accessibilityLabel={fedPolicy.allowNodeInfoPanel && onOpenNodeSettings ? t('chat.info') : undefined}
              style={({ focused }: any) => [
                styles.headerIdentity,
                headerLayout.isPhone && styles.headerIdentityMobile,
                splitHeader && styles.headerIdentitySplit,
                focused && styles.headerFocused,
              ]}
              testID="chat-header-identity"
            >
              {identity}
            </Pressable>
          );
        })()}
        {headerLayout.showContextRing ? (
          <ChatContextRingButton
            opencodeUsage={chatOpencodeUsage}
            tokenUsage={chatTokenUsage}
            agyQuota={agyQuota}
            quota={usageQuota}
            hasSession={!!sessionTurnUsage?.has_turn_usage}
            expanded={contextPopoverOpen}
            onPress={openContextDetailsDirect}
            testID="chat-header-context-ring"
          />
        ) : null}
        {!windowChrome && fedPolicy.allowLiveStream ? (
          <ChatLiveStreamToggle
            enabled={liveStreamEnabled}
            compact={headerLayout.onlyMeMode === 'compact'}
            iconOnly={headerLayout.onlyMeMode === 'icon'}
            onToggle={() => writeLiveStreamPref(!liveStreamEnabled)}
          />
        ) : null}
        {!windowChrome && (headerLayout.onlyMeMode !== 'info' || onlyMe) ? (
          <ChatOnlyMeToggle
            enabled={onlyMe}
            dismissOnly={headerLayout.onlyMeMode === 'info'}
            iconOnly={headerLayout.onlyMeMode === 'icon'}
            compact={headerLayout.onlyMeMode === 'compact'}
            onToggle={() => toggleOnlyMe(!onlyMe)}
          />
        ) : null}
        {showHeaderCall ? (
          <Pressable
            accessibilityRole="button"
            testID="chat-header-call"
            accessibilityLabel={t(collapsed ? 'call.expand' : 'chat.plusHint.call')}
            accessibilityHint={t(voiceBusy ? 'chat.call.busy' : collapsed ? 'call.expand' : 'chat.call.notice')}
            accessibilityState={{ disabled: voiceBusy, expanded: callOpen && !collapsed }}
            disabled={voiceBusy}
            {...(Platform.OS === 'web' ? { title: t(voiceBusy ? 'chat.call.busy' : collapsed ? 'call.expand' : 'chat.plusHint.call') } : {})}
            onPress={showAgentCall}
            style={({ pressed, hovered, focused }: any) => [
              styles.headerMore,
              { width: callEntry.button, flexDirection: 'row', gap: 6, flexShrink: 0,
                opacity: voiceBusy ? 0.45 : 1,
                backgroundColor: pressed ? colors.rowActive : hovered ? colors.rowHover : callOpen || callEntry.labeled ? colors.tonalBg : 'transparent' },
              headerLayout.isPhone && styles.headerMoreMobile,
              focused && styles.headerFocused,
            ]}
          >
            <Ionicons name={callOpen ? 'call' : 'call-outline'} size={18} color={callOpen || callEntry.labeled ? colors.accent : colors.textSecondary} />
            {callEntry.labeled && <Text numberOfLines={1} style={{ color: colors.accent, fontWeight: '500', fontSize: 13 }}>{t('chat.call.entry')}</Text>}
          </Pressable>
        ) : null}
        {!moreInToolRail && fedPolicy.allowNodeInfoPanel ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('chat.info')}
            accessibilityHint={t('chat.infoHint')}
            onPress={() => setInfoOpen(true)}
            hitSlop={desktop ? 10 : undefined}
            style={({ pressed, hovered, focused }: any) => [
              styles.headerMore,
              headerLayout.isPhone && styles.headerMoreMobile,
              { backgroundColor: pressed ? colors.rowActive : hovered ? colors.rowHover : 'transparent' },
              focused && styles.headerFocused,
              pressed && { opacity: 0.72 },
            ]}
            testID="chat-header-more"
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} testID="chat-header-more-icon" />
          </Pressable>
        ) : null}
      </View>

      {windowChrome ? (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'flex-end',
            paddingHorizontal: spacing.md,
            paddingTop: spacing.xs,
          }}
          testID="chat-only-me-popout-bar"
        >
          <ChatOnlyMeToggle
            enabled={onlyMe}
            compact
            onToggle={() => toggleOnlyMe(!onlyMe)}
          />
        </View>
      ) : null}
      {!callOpen && callExit && <CallOutcome state={callExit.state} />}
      {callOpen && (
        <AgentCall cfg={cfg} desktop={desktop} alias={alias} nodeId={chatNodeId}
          runtime={friendlyChatRuntimeName(resolvedRuntime)} model={footerShortModel}
          videoRequested={videoRequested} onVideoHandled={() => setVideoRequested(false)}
          endRef={endCall} collapsed={collapsed} onCollapse={setCollapsed}
          onEnd={finishCall} onRefresh={() => void load(limitRef.current)}
          onSettings={onOpenVoiceSettings}
          onLocateTask={taskId => locateKey(taskId, 'top')}
          onOpenTargetChat={targetAlias => {
            if (onOpenSenderChat && cfg.networkId) onOpenSenderChat({ alias: targetAlias, networkId: cfg.networkId });
            else onOpenManagedChat?.(targetAlias);
          }}
          onDraft={text => {
            const next = [draftRef.current, text].filter(Boolean).join('\n');
            setInputMode('keyboard'); setDraft(next); setDraftCursor(next.length);
          }} />
      )}
      {!desktop && <SessionTokenUsageStrip usage={sessionTurnUsage} compact />}
      <PromptPendingCard promptPending={promptPending} compact testID="chat-prompt-pending" />
      {showCodexLoginBanner ? (
        <View
          testID="chat-codex-login-banner"
          accessibilityLiveRegion="polite"
          style={styles.codexBanner}
        >
          <View style={styles.codexBannerLeft}>
            <Ionicons
              name={codexProjection.state === 'expired' ? 'alert-circle-outline' : 'key-outline'}
              size={16}
              color={colors.accent}
            />
            <Text
              testID="chat-codex-login-banner-text"
              style={styles.codexBannerText}
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {codexProjection.state === 'expired'
                ? (codexProjection.account
                    ? `${t('chat.codexBanner.expired')} · ${codexProjection.account}`
                    : t('chat.codexBanner.expired'))
                : t('chat.codexBanner.needsLogin')}
            </Text>
          </View>
          <Pressable
            testID="chat-codex-login-banner-action"
            accessibilityRole="button"
            accessibilityLabel={t(codexProjection.state === 'expired' ? 'chat.codexBanner.a11yExpired' : 'chat.codexBanner.a11yNeedsLogin')}
            onPress={() => setCodexLoginOpen(true)}
            hitSlop={6}
            style={({ pressed, hovered }: any) => [
              styles.codexBannerAction,
              hovered && { opacity: 0.88 },
              pressed && { opacity: 0.72 },
            ]}
          >
            <Text style={styles.codexBannerActionText} numberOfLines={1}>
              {t(codexProjection.state === 'expired' ? 'chat.codexBanner.relogin' : 'chat.codexBanner.login')}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {showGrokLoginBanner ? (() => {
        const narrowBanner = headerLayout.isPhone || (paneWidth > 0 && paneWidth < 480);
        const bannerTextColor = pickAccessibleColor(colors.text, colors.subtleFill, 4.5, colors.text);
        const bannerIconColor = pickAccessibleColor(colors.accent, colors.subtleFill, 3, colors.text);
        const bannerBtnFg = pickAccessibleColor(colors.onAccent, colors.accent, 4.5, colors.text);
        const bannerText = grokProjection.state === 'expired'
          ? (!narrowBanner && grokProjection.account
              ? `${t('chat.grokBanner.expired')} · ${grokProjection.account}`
              : t('chat.grokBanner.expired'))
          : t('chat.grokBanner.needsLogin');
        return (
          <View
            testID="chat-grok-login-banner"
            accessibilityLiveRegion="polite"
            style={styles.grokBanner}
          >
            <View style={styles.codexBannerLeft}>
              <Ionicons
                name={grokProjection.state === 'expired' ? 'alert-circle-outline' : 'key-outline'}
                size={16}
                color={bannerIconColor}
              />
              <Text
                testID="chat-grok-login-banner-text"
                style={[styles.codexBannerText, { color: bannerTextColor }]}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {bannerText}
              </Text>
            </View>
            <Pressable
              testID="chat-grok-login-banner-action"
              accessibilityRole="button"
              accessibilityLabel={t(grokProjection.state === 'expired' ? 'chat.grokBanner.a11yExpired' : 'chat.grokBanner.a11yNeedsLogin')}
              onPress={() => {
                setGrokLoginEntry('banner');
                setGrokLoginOpen(true);
              }}
              style={styles.grokBannerActionHit}
            >
              {({ pressed, hovered }: any) => {
                const btn = resolveGrokPrimaryButtonColors(
                  colors,
                  chatMode,
                  pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                );
                return (
                  <View style={[styles.codexBannerAction, { backgroundColor: btn.bg }]}>
                    <Text style={[styles.codexBannerActionText, { color: btn.fg }]} numberOfLines={1}>
                      {t(grokProjection.state === 'expired' ? 'chat.grokBanner.relogin' : 'chat.grokBanner.login')}
                    </Text>
                  </View>
                );
              }}
            </Pressable>
          </View>
        );
      })() : null}
      {searchOpen ? (
        <ChatSearchPanel
          cfg={cfg}
          alias={alias}
          desktop={desktop}
          pointer={pointer}
          activeTab={searchTab}
          onChangeTab={setSearchTab}
          query={searchQuery}
          onChangeQuery={setSearchQuery}
          inputRef={searchInputRef}
          onClose={closeSearch}
          searchState={searchState}
          searchHits={searchHits}
          searchCurrent={searchCurrent}
          onStepSearch={stepSearch}
          onLocateHit={locateHit}
          onRetrySearchOlder={retrySearchOlder}
          hasOlder={hasOlder}
          loadingOlder={loadingOlder}
          onLoadOlder={() => { void loadOlder(); }}
          reachedSearchLimit={hasOlder && searchPagesRef.current >= SEARCH_MAX_OLDER_PAGES}
          loadedCount={limitRef.current}
          mediaIndex={searchMediaIndex}
          resolveLocalFile={localFileRefFor}
          onLocateMessage={locateSearchMediaMessage}
          onOpenImageViewer={openViewer}
          renderSearchHitMeta={h => (
            <ChatMetaLine name={h.sender ?? '—'} time={h.createdAt ? formatChatHeader(h.createdAt) : ''} textStyle={styles.resultMeta} style={styles.resultMetaRow} />
          )}
        />
      ) : null}


      {idle && queuePage && loaded && foreground && sessionStatus === 'idle' && !hasActiveTurnTask && !selectionMode && !searchOpen ? (
        <ChatQueueReturn conversation={conversationKeyFor} alias={alias} network={cfg.networkId} nodeId={matchedControlNodeId}
          currentUsername={currentUsername} currentUserId={currentUserId} messages={visibleMessages}
          node={idle} page={queuePage} counts={execution} onLocate={goToMessage} />
      ) : null}
      {onlyMe && loaded && foreground && !selectionMode && !searchOpen && (messages.length > 0 || hasOlder || !!matchedControlNodeId) ? (
        <ChatMyTasks key={JSON.stringify([conversationKeyFor, effectiveOnlyMeUsername, currentUserId])}
          cfg={cfg} alias={alias} network={cfg.networkId} nodeId={matchedControlNodeId}
          currentUsername={effectiveOnlyMeUsername} currentUserId={currentUserId}
          messages={visibleMessages} hasOlder={hasOlder} onLocate={goToMessage} slots={slots} onOpenTask={onOpenTask}
          readConfig={readParallelConfig} open={taskPanel === 'mine'} setOpen={open => setTaskPanel(open ? 'mine' : null)} />
      ) : null}
      {!loaded ? (
        // #745:首屏还没到 —— 画几条气泡轮廓,不留一整块空白。
        <View style={styles.historySkeleton} testID="chat-history-skeleton" accessibilityLabel={t('chat.loadingHistory')}>
          {[0.62, 0.44, 0.7, 0.36, 0.55].map((w, i) => (
            <View key={i} style={[styles.skeletonBubble, { width: bubbleCap ? Math.round(w * bubbleCap.maxWidth) : `${Math.round(w * 100)}%`, alignSelf: i % 2 ? 'flex-end' : 'flex-start' }]} />
          ))}
          {loadStalled ? (
            <Pressable
              testID="chat-load-retry"
              accessibilityRole="button"
              onPress={() => { setLoadStalled(false); void load(limitRef.current); }}
              style={({ pressed }) => [styles.loadRetry, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.loadRetryText}>{t('chat.loadStalledRetry')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : onlyMe && messages.length > 0 && visibleMessages.length === 0 ? (
        <ChatOnlyMeEmptyState hiddenCount={messages.length} onShowAll={() => toggleOnlyMe(false)} />
      ) : shouldShowFirstChatStarter({ loaded, messageCount: messages.length, onlyMe }) ? (
        <ChatStarterEmptyState alias={alias} status={sessionStatus} composing={starterComposing}
          access={starterAccess} onExample={fillStarterExample} onSendStarter={handleSendStarterTask} />
      ) : (
        <View style={styles.listViewport} {...readEvents}>
        <FlatList
          ref={listRef}
          onScroll={onScroll}
          scrollEventThrottle={16}
          inverted
          {...CHAT_LIST_PERF}
          keyboardShouldPersistTaps="handled"
          data={visibleMessages}
          onViewableItemsChanged={onUsageViewChange}
          // 高亮(定位 / 搜索)只改 state 不改 data:不传 extraData,列表不重画格子,高亮根本画不出来(#463 量到的)。
          extraData={highlightExtra}
          keyExtractor={(m, i) => m._localId ?? m.task_id ?? String(i)}
          contentContainerStyle={{ padding: spacing.lg }}
          onEndReached={loadOlder}
          onScrollToIndexFailed={info => {
            // 目标还没量到布局:先按平均高度滚过去,再补一次精确定位。
            listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
            setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: locateViewPosRef.current }), 120);
          }}
          onEndReachedThreshold={0.2}
          ListFooterComponent={
            loadingOlder ? (
              <ActivityIndicator color={colors.textMuted} style={{ marginVertical: spacing.md, alignSelf: 'center' }} testID="chat-loading-older" />
            ) : !hasOlder && visibleMessages.length > 0 ? (
              <Text style={styles.beginning}>{t('chat.historyStart')}</Text>
            ) : null
          }
          renderItem={({ item, index }) => {
            // 更像微信·时间分组:仅在与上一条(更早)间隔 >5min 时显示居中时间头,
            // 不再每条气泡都盖时间。inverted 列表下,更早的邻居在 index+1。
            const showHeader = shouldShowTimeHeader(item.created_at, visibleMessages[index + 1]?.created_at);
            // 会话是按收件人拉的(to_name=alias),发件人是谁得读 from_name ——
            // 网络里任何节点都能派单给这个 alias,一律记成本人会把别人的指令
            // 显示成自己说过的话。
            const sender = resolveSender(item, currentUsername);
            // 本 agent 发给别的节点的行：画在发送侧，作者写「本 agent → 收件人」，别当成「别人的来信」。
            const outgoing = isOutgoingRow(item, alias);
            const sentAuthor = outgoing ? `${alias} → ${item.to_name ?? ''}` : sender.alias;
            // 主动消息（item._proactive）的 from_name/to_name 是为「出现在哪个会话里」构造的
            // （proactive-messages.ts：from_name = alias、to_name = 当前登录用户名），恰好满足
            // isOutgoingRow 的形状，把它当成「本 agent 发给别的节点」—— 于是回复气泡的作者/头像
            // 被判成「收件人」，显示成当前登录的人类自己（admin 2026-11-22 截图：「这是谁发出来的？」）。
            // 主动消息永远是「agent → 人」，不会是「本 agent 发给别的节点」，这里强制排除。
            const replyOutgoing = outgoing && !item._proactive;
            const queue = item.task_id && !item._proactive && !isRecalledTask(item)
              ? readQueueReceipt(item) : undefined;
            const queueNotice = queue && item.task_id ? (
              <TaskQueueNotice key={JSON.stringify([conversationKeyFor, item.task_id, queue.queued_at, queue.receipt_id])}
                cfg={cfg} taskId={item.task_id} queue={queue} foreground={foreground}
                primaryRoute={sender.isCurrentUser && !outgoing && !effectiveEntry?.stale
                  ? queuedPrimaryRoute(item, capacity, { alias, nodeId: matchedControlNodeId, network: chatNetworkId, username: currentUsername })
                  : undefined}
                replacement={(item.status === 'failed' || queue.phase === 'attention') && item.to_node_id && item.network_id && item.to_name && item.content && item.expires_at
                  ? { node_id: item.to_node_id, network: item.network_id, alias: item.to_name, content: item.content, expires: item.expires_at }
                  : undefined}
                original={queue.phase === 'not_started' ? (item.result ?? item.reply) : undefined}
                canAct={sender.isCurrentUser && !item.from_node_id && !selectionMode && !!currentUsername && item.from_name === currentUsername}
                refresh={() => readRound(limitRef.current)} />
            ) : null;
            // 微信式引用条:开头的「@作者: 文本」不进气泡,渲染成气泡下方的灰条
            const slot = item.task_id && slots.find(s => s.row?.taskId === item.task_id);
            const rawSentText = capacity && sender.isCurrentUser && !outgoing && item.content ? primaryBody(item.content) : item.content;
            const sentUnwrapped = unwrapExternalFederatedText(rawSentText ?? '');
            const sentText = rawSentText ? sentUnwrapped.text : rawSentText;
            const sentQuoted = parseQuoted(sentText);
            const taskPhase = slot ? t('parallel.' + slot.phase)
              : rawSentText !== item.content ? t('parallel.command') : null;
            const sentEnriched = enrichAttachments(sentAttachmentViews(item, cfg.serverUrl));
            const sentGridNames = sentEnriched.filter(gridRenderable).map(a => a.name);
            const sentRenderedNames = sentEnriched.map(a => a.name);
            const replyUnwrapped = unwrapExternalFederatedText(item.result ?? item.reply ?? '');
            const replyQuoted = parseQuoted(replyUnwrapped.text);
            // #296 —— 主动消息的附件画在回复侧;先算出来,正文占位才有东西可压。
            const replyViews = replyAttachmentViews(item, cfg.serverUrl);
            const replyRenderedNames = enrichAttachments(replyViews).map(a => a.name);
            // admin 2026-11-24 —— AI 调 request_secret 回的那条：画成密钥卡，代替兜底文字。
            const secretCard = chatSecretRequestFromMeta((item as any).meta_json);
            const metaFederatedOrigin = federatedOriginFromMeta((item as any).meta_json, item.from_name ?? (item as any).from_session);
            const federatedOrigin = metaFederatedOrigin ?? resolveFederatedDisplayOrigin(null, item.from_name ?? (item as any).from_session, sentUnwrapped.unwrapped);
            const replyFederatedOrigin = metaFederatedOrigin ?? resolveFederatedDisplayOrigin(
              null,
              replyOutgoing ? outgoingReplyAuthor(item, alias) : (item.from_name ?? (item as any).from_session),
              replyUnwrapped.unwrapped,
            );
            const providerDiag = !replyOutgoing && !secretCard && (item.result || item.reply)
              ? detectChatItemProviderError(item) : null;
            const cleanedReply = stripRenderedAttachmentBoilerplate(stripAttachmentPlaceholder(cleanAttachmentDebugText(replyQuoted.body), replyViews.length > 0), replyRenderedNames);
            const failure = providerDiag ? providerFailureParts(cleanedReply, !showModelInfo || item.status === 'failed' || item.status === 'error') : null;
            // Only redact a recognized runtime error header, never a user's words or partial output.
            const replyText = !showModelInfo && providerDiag && failure
              ? failure.partial || t(providerDiag.titleKey)
              : replyUnwrapped.text;
            // 2026-09-17 Vincent:「Agent 节点回复人类也要这个引用啊」—— 回复没自带引用行时,
            // 挂一条指向它所回的那条请求的引用条,点击定位原文。
            const replyQuote = replyQuoted.quote ? null : replyQuoteFor(item, currentUsername, byTaskId);
            const peer = !sender.isCurrentUser && !secretCard && isPeerDispatch(item, outgoing);
            const exchange = peer && !onlyMe && !selectionMode && !providerDiag && !isRecalledTask(item)
              && canFoldPeerExchange(item, !!(sentEnriched.length || replyViews.length));
            const key = msgKey(item);
            const folded = exchange && !openExchanges.has(key) && highlight?.key !== key;
            const wrapSelectableRow = (part: MessageSelectionPart, node: ReactNode) => {
              if (!selectionMode) return node;
              const selKey = selectionKey(key, part);
              const checked = selectedKeys.includes(selKey);
              return (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={t('chat.select')}
                  accessibilityState={{ checked }}
                  aria-checked={checked}
                  testID={`chat-select-row-${selKey}`}
                  onPress={() => toggleSelected(selKey)}
                  style={({ pressed, hovered }: any) => [
                    styles.selectRow,
                    styles.selectRowInteractive,
                    checked && styles.selectRowChecked,
                    !checked && hovered && styles.selectRowHover,
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  <View style={styles.selectBoxWrap} testID={`chat-select-circle-${selKey}`}>
                    <View style={[styles.selectBox, checked && styles.selectBoxOn]}>
                      {checked ? <Ionicons name="checkmark" size={12} color={colors.onAccent} /> : null}
                    </View>
                  </View>
                  <View style={styles.selectBody} pointerEvents="none">
                    {node}
                  </View>
                </Pressable>
              );
            };
            return (
              <View ref={replyKey === msgKey(item) ? onReplyMount : undefined}
                style={[styles.bubbleWrap, isHighlighted(msgKey(item), highlight, Date.now()) && styles.bubbleHighlight]} testID={`chat-item-${msgKey(item)}`}>
                {showHeader && item.created_at ? (
                  <ChatTimePill time={formatChatHeader(item.created_at)} boxStyle={styles.timePill} textStyle={styles.timePillText} testID="chat-time-pill" />
                ) : null}
                <View style={[styles.messagePair, selectionMode && styles.selectBody]}>
                {isRecalledTask(item) ? (
                <View style={styles.recalledRow} testID="chat-recalled-row">
                  <Text style={styles.recalledText}>{t('chat.recalled')}</Text>
                  {reeditContentOf(item.content) ? (
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={8}
                      testID="chat-recalled-reedit"
                      onPress={() => {
                        setDraft(reeditContentOf(item.content));
                        mainComposerRef.current?.focus?.();
                      }}
                    >
                      <Text style={styles.recalledAction}>{t('chat.recalled.reedit')}</Text>
                    </Pressable>
                  ) : null}
                </View>
                ) : (
                <>
                {!folded && !item._proactive ? (sender.isCurrentUser || outgoing) ? (
                item._hideSent ? null : wrapSelectableRow('sent', (
                <View style={[styles.messageRow, styles.sentRow]}>
                  <View style={[styles.messageContent, styles.sentContent, bubbleCap]}>
                    <ChatMetaLine name={sentAuthor} time={item.created_at ? formatChatHeader(item.created_at) : ''} label={taskPhase} textStyle={styles.messageAuthor} style={styles.authorRow} testID="chat-author-sent" />
                    {sentUnwrapped.unwrapped && federatedOrigin ? <FederatedOriginBadge origin={federatedOrigin} testID="chat-federated-badge-sent" /> : null}
                    <MessageBubbleHost
                      pointer={pointer}
                      desktopProps={{ dataSet: { messageKey: msgKey(item), messagePart: 'sent', primaryRequested: rawSentText !== item.content ? '1' : undefined }, onMouseEnter: () => setHoverKey(`${msgKey(item)}:sent`), onMouseLeave: () => setHoverKey(null) }}
                      onLongPress={pointer ? undefined : () => openSelect(`${msgKey(item)}:sent`, { item, text: sentText ?? '', author: sentAuthor }, 'sent')}
                      style={styles.bubblePressable}
                      pressedStyle={{ opacity: 0.7 }}
                    >
                      {/* admin 2026-11-17「UI/UX 更好一点」：本 agent 发给别的节点的长消息也用实底蓝，整屏一片蓝，
                          而且看着像是你自己说的。实底蓝只留给你本人发的；agent 发出的用浅色底 + 正常字色，位置仍在发送侧。 */}
                      {(() => { const agentSent = agentSentRow(sender.isCurrentUser, outgoing); const sentBody = stripRenderedAttachmentBoilerplate(hideGridImageLines(cleanAttachmentDebugText(sentQuoted.body || (sentQuoted.quote ? '' : '—')), sentGridNames), sentRenderedNames) || (sentQuoted.quote || sentRenderedNames.length > 0 ? '' : '—'); return (
                      <View style={[styles.bubble, agentSent && styles.agentSentBubble]} ref={bubbleRef(`${msgKey(item)}:sent`)}>
                        <MineBubble value={!agentSent}>
                        {pointer && hoverKey === `${msgKey(item)}:sent` && item.content ? (
                          <MessageHoverActions side="sent" styles={styles} onCopy={() => void copyMessage(sentText ?? '')} onMore={at => openMenuAt(at, { item, text: sentText ?? '', author: sender.alias, kind: 'sent' })} />
                        ) : null}
                        {sentBody ? (agentSent ? <MarkdownMessage foldLong>{sentBody}</MarkdownMessage> : <MarkdownMessage tone="mine">{sentBody}</MarkdownMessage>) : null}
                        {(() => { const att = renderAttachments(sentAttachmentViews(item, cfg.serverUrl), item, !agentSent); return !sentBody && sentRenderedNames.length > 0 ? <View style={styles.attachOnlyTop}>{att}</View> : att; })()}
                        </MineBubble>
                      </View>
                      ); })()}
                      {sentQuoted.quote ? (
                        <View style={[styles.quoteChip, styles.quoteChipSent]} accessibilityLabel={t('chat.quote')}>
                          <Text style={styles.quoteChipText} numberOfLines={1}>{quoteLabel(sentQuoted.quote)}</Text>
                        </View>
                      ) : null}
                    </MessageBubbleHost>
                    {plugin?.features.skill && !selectionMode && !secretCard && item.content ? (
                      <DecisionAction key={plugin.revision + alias + msgKey(item)} cfg={cfg} active={plugin} scene="skill" text={item.content}
                        useCandidate={choice => { setDraft(('/' + choice.label + ' ' + draftRef.current)); mainComposerRef.current?.focus?.(); }} />
                    ) : null}
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={sender.alias} testID="chat-sender-avatar-mine" onPress={e => openSenderProfile(e, sender.alias, messageAvatarAuthor({ part: 'sent', outgoing, currentAlias: alias, currentUserId, row: item }))}>
                    <AliasAvatar alias={sender.alias} size={36} />
                  </Pressable>
                </View>
                ))
                ) : (
                // 0.2.72 Vincent:别的节点派给这个 agent 的任务不是「我」说的 ——
                // 放在收到侧,头像用发送方,作者行写「发送方 → 本 agent」。
                item._hideSent ? null : wrapSelectableRow('sent', (
                <View style={[styles.messageRow, styles.foreignRow]}>
                  <Pressable accessibilityRole="button" accessibilityLabel={sender.alias} testID="chat-sender-avatar-foreign" onPress={e => openSenderProfile(e, sender.alias, messageAvatarAuthor({ part: 'sent', outgoing, currentAlias: alias, currentUserId, row: item }))}>
                    <AliasAvatar alias={sender.alias} size={36} />
                  </Pressable>
                  <View style={[styles.messageContent, bubbleCap]}>
                    <ChatMetaLine name={`${sender.alias} → ${alias}`} time={item.created_at ? formatChatHeader(item.created_at) : ''} textStyle={styles.messageAuthor} style={styles.authorRow} testID="chat-author-foreign" />
                    {federatedOrigin ? <FederatedOriginBadge origin={federatedOrigin} testID="chat-federated-badge-foreign" /> : null}
                    <MessageBubbleHost
                      pointer={pointer}
                      desktopProps={{ dataSet: { messageKey: msgKey(item), messagePart: 'sent' }, onMouseEnter: () => setHoverKey(`${msgKey(item)}:sent`), onMouseLeave: () => setHoverKey(null) }}
                      onLongPress={pointer ? undefined : () => openSelect(`${msgKey(item)}:sent`, { item, text: sentText ?? '', part: 'sent', author: sender.alias }, 'reply')}
                      style={styles.replyPressable}
                    >
                      {(() => { const foreignBody = stripRenderedAttachmentBoilerplate(hideGridImageLines(cleanAttachmentDebugText(sentQuoted.body || (sentQuoted.quote ? '' : '—')), sentGridNames), sentRenderedNames) || (sentQuoted.quote || sentRenderedNames.length > 0 ? '' : '—'); return (
                      <View style={[styles.bubble, styles.replyBubble,
                        (desktop || (Platform.OS !== 'web' && sentEnriched.some(a => a.needsAuth && a.isAudio))) && styles.replyBubbleDesktop,
                      ]} ref={bubbleRef(`${msgKey(item)}:sent`)}>
                        {pointer && hoverKey === `${msgKey(item)}:sent` && item.content ? (
                          <MessageHoverActions side="reply" styles={styles} onCopy={() => void copyMessage(sentText ?? '')} onMore={at => openMenuAt(at, { item, text: sentText ?? '', kind: 'reply', part: 'sent', author: sender.alias })} />
                        ) : null}
                        {foreignBody ? <MarkdownMessage foldLong>{foreignBody}</MarkdownMessage> : null}
                        {(() => { const att = renderAttachments(sentAttachmentViews(item, cfg.serverUrl), item); return !foreignBody && sentRenderedNames.length > 0 ? <View style={styles.attachOnlyTop}>{att}</View> : att; })()}
                      </View>
                      ); })()}
                      {sentQuoted.quote ? (
                        <View style={[styles.quoteChip, styles.quoteChipReply]} accessibilityLabel={t('chat.quote')}>
                          <Text style={styles.quoteChipText} numberOfLines={1}>{quoteLabel(sentQuoted.quote)}</Text>
                        </View>
                      ) : null}
                    </MessageBubbleHost>
                  </View>
                </View>
                ))
                ) : null}
                {peer ? (
                  <PeerTaskActivity
                    folded={folded}
                    key={item.task_id}
                    task={item}
                    outgoing={outgoing}
                    request={stripRenderedAttachmentBoilerplate(cleanAttachmentDebugText(sentQuoted.body), sentRenderedNames)}
                    result={stripRenderedAttachmentBoilerplate(cleanAttachmentDebugText(replyQuoted.body), replyRenderedNames)}
                  />
                ) : null}
                </>
                )}
                {!isRecalledTask(item) && !folded && (item.result || item.reply) ? (
                  wrapSelectableRow('reply', (
                  <View style={[styles.messageRow, styles.replyRow]}>
                    <Pressable accessibilityRole="button" accessibilityLabel={replyOutgoing ? outgoingReplyAuthor(item, alias) : alias} testID="chat-sender-avatar-reply" onPress={e => openSenderProfile(e, replyOutgoing ? outgoingReplyAuthor(item, alias) : alias, messageAvatarAuthor({ part: 'reply', outgoing: replyOutgoing, currentAlias: alias, currentUserId, row: item }))}>
                      <AliasAvatar alias={replyOutgoing ? outgoingReplyAuthor(item, alias) : alias} size={36} />
                    </Pressable>
                    <View style={[styles.messageContent, replyCap, item.late ? { borderLeftWidth: 3, borderLeftColor: colors.textMuted, paddingLeft: spacing.sm } : null]}>
                      {/* 2026-09-16 Vincent:「每条消息都展示下时间吧」—— 回复用完成时刻,没有就用创建时刻 */}
                      <ChatMetaLine name={`${replyOutgoing ? outgoingReplyAuthor(item, alias) : alias}${item._proactive ? t('chat.proactive') : ''}${item.late ? t('chat.lateReply') : ''}`} time={(item.completed_at ?? item.created_at) ? formatChatHeader(item.completed_at ?? item.created_at) : ''} textStyle={styles.messageAuthor} style={styles.authorRow} testID="chat-author-reply" />
                      {replyFederatedOrigin && (replyUnwrapped.unwrapped || item._proactive || replyOutgoing) ? <FederatedOriginBadge origin={replyFederatedOrigin} testID="chat-federated-badge-reply" /> : null}
                      {/* #5996 PR-B: 完成后自动收起的一行灰字「已思考 N 秒 · M 个步骤 ›」（重启缺失时显示「过程记录未保留」） */}
                      {(() => {
                        void processHistoryVer;
                        const doneProcess = !replyOutgoing && item.task_id
                          ? getProcessTurnHistory(localChatScope, alias, item.task_id)
                          : null;
                        return doneProcess ? <ChatProcessPanel turn={doneProcess} /> : null;
                      })()}
                      <MessageBubbleHost
                        pointer={pointer}
                        desktopProps={{ dataSet: { messageKey: msgKey(item), messagePart: 'reply' }, onMouseEnter: () => setHoverKey(`${msgKey(item)}:reply`), onMouseLeave: () => setHoverKey(null) }}
                        onLongPress={pointer ? undefined : () => openSelect(`${msgKey(item)}:reply`, { item, text: replyText, kind: 'reply', author: alias }, 'reply')}
                        accessible={providerDiag ? false : undefined}
                        style={styles.replyPressable}
                      >
                        <View style={[styles.bubble, styles.replyBubble, styles.replyBubbleDesktop, failure && !failure.partial && !replyViews.length && styles.providerReply]} ref={bubbleRef(`${msgKey(item)}:reply`)}>
                          {pointer && hoverKey === `${msgKey(item)}:reply` ? (
                            <MessageHoverActions side="reply" styles={styles} onCopy={() => void copyMessage(replyText)} onMore={at => openMenuAt(at, { item, text: replyText, kind: 'reply', author: alias })} />
                          ) : null}
                          {(() => {
                            const replyBody = failure?.partial ?? cleanedReply;
                            const att = renderAttachments(replyViews);
                            const replyWidth = Math.max(1, replyCap.maxWidth - 2 * spacing.lg - (item.late ? spacing.sm + 3 : 0));
                            const markdown = (body: string, width = replyWidth) => (
                              <MarkdownMessage foldLong contentWidth={width}
                                mouse={pointer || (Platform.OS === 'web' && globalThis.matchMedia?.('(pointer: fine)').matches)}>{body}</MarkdownMessage>
                            );
                            const plainReply = !replyOutgoing && !item._proactive && !item.late && !replyViews.length;
                            // A Hub withdrawal or handoff may have no CLI error prefix. Use the
                            // scoped receipt first, keeping old text recognition as a fallback.
                            const queueExit = plainReply && queue?.phase === 'not_started' && queueNotice;
                            const waitNotice = plainReply && !queueExit
                              ? codexWaitNotice(item, alias) ?? openCodeWaitNotice(item, alias) : null;
                            return (
                              <>
                                {secretCard ? (
                                  <ChatSecretCard
                                    cfg={cfg}
                                    alias={(targetNode?.node_id ?? wantedNodeId ?? null) === secretCard.nodeId ? alias : undefined}
                                    targetNodeId={targetNode?.node_id ?? wantedNodeId ?? null}
                                    request={secretCard}
                                    cardId={msgKey(item)}
                                    desktop={desktop}
                                    availableWidth={Math.max(1, replyCap.maxWidth - 2 * spacing.lg - (item.late ? spacing.sm + 3 : 0))}
                                    canWriteNode={
                                      (targetNode?.node_id ?? wantedNodeId ?? null)
                                      && (targetNode?.node_id ?? wantedNodeId ?? null) !== secretCard.nodeId
                                        ? false
                                        : targetNode?.node_id === secretCard.nodeId
                                          ? (targetNode.viewer_can?.permission_mode ?? null)
                                          : null
                                    }
                                    alreadySaved={secretSavedAfter(secretConfirmRows, secretCard.key, item.completed_at ?? item.created_at)}
                                    onSaved={sendPlainText}
                                  />
                                ) : queueExit ? queueExit : waitNotice ? (
                                  <ChatWaitNotice key={item.task_id} notice={waitNotice} original={item.result ?? item.reply ?? ''} />
                                ) : replyBody ? markdown(replyBody) : null}
                                {providerDiag && !queueExit && !waitNotice ? (
                                  <View style={replyBody ? { marginTop: spacing.sm } : undefined}>
                                    {renderProviderNotice(providerDiag, `reply-${msgKey(item)}`, failure ? markdown(failure.header, providerNoticeWidth) : null)}
                                  </View>
                                ) : null}
                                {!secretCard && !replyBody && replyRenderedNames.length > 0 ? <View style={styles.attachOnlyTop}>{att}</View> : att}
                              </>
                            );
                          })()}
                          {item._taskNotice && onOpenTask ? (
                            <Pressable
                              accessibilityRole="link"
                              accessibilityLabel={t('tasks.noticeOpenA11y')}
                              onPress={() => onOpenTask(item._taskNotice!.requirementId, item._taskNotice!.networkId)}
                              hitSlop={6}
                              style={styles.taskLink}
                              testID="chat-open-task"
                            >
                              <Text style={styles.taskLinkText}>{t('tasks.noticeOpen')}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                        {replyQuoted.quote ? (
                          <View style={[styles.quoteChip, styles.quoteChipReply]} accessibilityLabel={t('chat.quote')}>
                            <Text style={styles.quoteChipText} numberOfLines={1}>{quoteLabel(replyQuoted.quote)}</Text>
                          </View>
                        ) : replyQuote ? (
                          <Pressable accessibilityLabel={t('chat.quote')} accessibilityRole="button" hitSlop={4} onPress={() => goToMessage(replyQuote.targetKey)} style={({ pressed }) => [styles.quoteChip, styles.quoteChipReply, pressed && { opacity: 0.6 }]}>
                            <Text style={styles.quoteChipText} numberOfLines={1}>{quoteLabel(replyQuote)}</Text>
                          </Pressable>
                        ) : null}
                      </MessageBubbleHost>
                      {plugin?.features.review && !selectionMode && !secretCard && !replyOutgoing && !item._proactive && (item.result || item.reply) ? (
                        <DecisionAction key={plugin.revision + alias + msgKey(item)} cfg={cfg} active={plugin} scene="review"
                          exclude={alias} text={item.content || ''} evidence={item.result || item.reply || ''} />
                      ) : null}
                      {!selectionMode && !replyOutgoing && !item._proactive && item.task_id && taskTurnUsageMap[item.task_id] ? (
                        <TurnTokenUsageChip taskId={item.task_id} usage={taskTurnUsageMap[item.task_id]} compact={!desktop} />
                      ) : null}
                    </View>
                  </View>
                  ))
                ) : null}
                {exchange && (
                  <PeerExchangeToggle from={item.from_name!} to={item.to_name!}
                    time={item.completed_at ? formatChatHeader(item.completed_at) : ''}
                    expanded={!folded} onPress={() => {
                      if (highlight?.key === key) setHighlight(null);
                      setOpenExchanges(prev => {
                        const next = new Set(prev);
                        if (folded) next.add(key); else next.delete(key);
                        return next;
                      });
                    }} />
                )}
                </View>
                {item._restoredNoImage ? (
                  <Text style={styles.restoredNote}>{t('chat.restoredTextOnly')}</Text>
                ) : null}
                {item._pending ? (
                  <Text style={styles.pendingMark} testID={item._retrying ? 'chat-sending-retry' : undefined}>{t(item._retrying ? 'chat.sendingRetry' : 'chat.sending')}</Text>
                ) : item._failed ? (
                  isRetryableSendFailure(item._failReason) ? (
                    <Pressable onPress={() => retry(item)} hitSlop={8}>
                      {item._uploadError ? <Text style={styles.uploadErrorText}>{item._uploadError}</Text> : null}
                      <Text style={styles.failedMark}>{t('chat.notDelivered')}</Text>
                      {item._failReason ? <Text style={styles.failReasonText} testID="chat-fail-reason">{t(`chat.failReason.${item._failReason}`)}</Text> : null}
                    </Pressable>
                  ) : (
                    <View testID="chat-not-delivered-permanent">
                      {item._uploadError ? <Text style={styles.uploadErrorText}>{item._uploadError}</Text> : null}
                      <Text style={styles.failedMark}>{t('chat.notDeliveredNoRetry')}</Text>
                      {item._failReason ? <Text style={styles.failReasonText} testID="chat-fail-reason">{t(`chat.failReason.${item._failReason}`)}</Text> : null}
                    </View>
                  )
                ) : queueNotice && !(item.result ?? item.reply) ? queueNotice : sender.isCurrentUser && !(item.result ?? item.reply) && !isRecalledTask(item) ? (
                  (() => {
                    const rowKey = msgKey(item);
                    const isLatestRow = rowKey === latestWaitingKey;
                    const rowHasEarlierActive = hasEarlierActiveTaskInMessages(messages, item, waitingNowMs);
                    const rowTaskId = item.task_id ?? null;
                    const liveTurn = liveStreamEnabled && !isLocalChatNode ? remoteLiveProcessTurn : null;
                    const activeProcessTurn = resolveRowProcessTurn({
                      rowKey,
                      rowTaskId,
                      executingKey: activeExecutingKey,
                      executingTaskId: activeExecutingMsg?.task_id ?? null,
                      executingStage: executingWaitingState?.stage ?? null,
                      liveLocalProcess,
                      activeRemoteProcess: liveTurn ?? activeRemoteProcess,
                    }) ?? (
                      // A queued follow-up must not duplicate the executing row's stream.
                      liveTurn && (rowKey === liveFallbackKey
                        || (rowTaskId !== null && rowTaskId === liveTurn.taskId))
                        ? liveTurn : null
                    );
                    if (activeProcessTurn) {
                      const canHubInterrupt = turnCaps.interrupt && (interruptable(turnStatus) || interrupt.phase !== 'idle');
                      const stopRoute = resolveProcessStopRoute({
                        source: activeProcessTurn.source,
                        localIpcConnected,
                        canHubInterrupt,
                      });
                      const processStopHandler = stopRoute === 'local_ipc'
                        ? handleLocalProcessInterrupt
                        : stopRoute === 'remote_hub'
                          ? pressInterrupt
                          : undefined;
                      // #6049 — 当输入栏已提供固定顺手的停止按钮时，过程行尾部不再重复画第二个红「停止」。
                      const showProcessInlineStop = shouldShowProcessInlineStop({
                        stopRoute,
                        composerShowsStop: showComposerStop,
                      });
                      const processStopState: InterruptState | undefined = stopRoute === 'remote_hub'
                        ? interrupt
                        : undefined;
                      const processStopEnabled = stopRoute === 'remote_hub'
                        ? interruptable(turnStatus)
                        : true;
                      return (
                        <View style={[styles.messageRow, styles.replyRow]} testID="chat-process-running-row">
                          <AliasAvatar alias={alias} size={36} />
                          <View style={[styles.messageContent, replyCap]}>
                            <Text style={styles.messageAuthor} numberOfLines={1}>{alias}</Text>
                            <ChatProcessPanel
                              turn={activeProcessTurn}
                              nowMs={processNowMs}
                              onInterrupt={showProcessInlineStop ? processStopHandler : undefined}
                              interrupting={stopRoute === 'remote_hub' ? interruptBusy : processInterrupting}
                              stopState={processStopState}
                              stopEnabled={processStopEnabled}
                              controlHint={processControlHint}
                            />
                            {activeProcessTurn.streamedText ? (
                              <View style={[styles.bubble, styles.replyBubble, desktop && styles.replyBubbleDesktop]} testID="chat-process-stream-preview">
                                <MarkdownMessage>{activeProcessTurn.streamedText}</MarkdownMessage>
                              </View>
                            ) : null}
                          </View>
                        </View>
                      );
                    }
                    // PR3 要求2:「送达了但对方没回」≠「未送达」——前者灰字不可点(不用重试),
                    // 后者红字带重试。服务器行(无 _localId 标志)= hub 已收 = 已送达。
                    // #5998: 统一展示分阶段等待提示（已送达 → 节点已收到，正在启动 <AI>… → 正在思考… + 超 5 秒温和说明）。
                    const failedTaskDiag = detectChatItemProviderError(item);
                    if (failedTaskDiag) return (
                      <View style={styles.providerNotice}>{renderProviderNotice(failedTaskDiag, `task-${rowKey}`)}</View>
                    );
                    const queueFrontState = readTaskQueueFront(item, optimisticFrontIds);
                    const canBumpFront = !selectionMode && !item._localId && !item._proactive && !!item.task_id;
                    const queueFrontBusy = !!(item.task_id && bumpingTaskIds[item.task_id]);
                    const showQueueFrontStatus = queueFrontState.mode === 'front'
                      || (queueFrontState.mode === 'bumpable' && canBumpFront);
                    return (
                      <>
                        {showQueueFrontStatus ? (
                          queueFrontState.mode === 'front' ? (
                            <View testID="chat-waiting-stage-queued" style={{ alignItems: 'flex-end', marginTop: 3 }}>
                              <Text testID="chat-queue-front-status" numberOfLines={2} style={{ color: colors.textSecondary, fontSize: 11, textAlign: 'right' }}>
                                {t('chat.queueFront.movedToFront')}
                              </Text>
                            </View>
                          ) : (
                            <View testID="chat-waiting-stage-queued" style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', marginTop: 3 }}>
                              <Text style={{ color: colors.textSecondary, fontSize: 11, textAlign: 'right' }}>
                                {`${t('chat.queueFront.busyPrefix')} · `}
                              </Text>
                              <Pressable
                                testID={`chat-queue-front-btn-${item.task_id ?? 'row'}`}
                                accessibilityRole="button"
                                accessibilityLabel={t('chat.queueFront.actionA11y')}
                                disabled={queueFrontBusy}
                                onPress={() => { if (item.task_id) void bumpQueuedTaskToFront(item.task_id); }}
                                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                                style={({ pressed }) => [
                                  queueFrontBusy && { opacity: 0.55 },
                                  pressed && !queueFrontBusy && { opacity: 0.65 },
                                ]}
                              >
                                <Text style={{ color: colors.accent, fontSize: 11, fontWeight: weight.strong }}>
                                  {t(queueFrontBusy ? 'chat.queueFront.bumping' : 'chat.queueFront.action')}
                                </Text>
                              </Pressable>
                            </View>
                          )
                        ) : (
                          <TaskExecutionNotice task={item} chatMode runtime={targetRuntime} sessionStatus={sessionStatus} isLatestWaiting={rowKey === activeExecutingKey || isLatestRow} hasEarlierActiveTask={rowHasEarlierActive} nowMs={waitingNowMs} />
                        )}
                        {isLatestRow && item.task_id && latestWaitingState?.runtimeName === 'OpenCode'
                          && ['delivered', 'queued', 'submitted', 'awaiting'].includes(latestWaitingState.stage) ? (
                          <ChatReceiptCheck key={JSON.stringify([localChatScope, rowKey, latestWaitingState.stage, item.status])}
                            cfg={cfg} taskId={item.task_id} />
                        ) : null}
                      </>
                    );
                  })()
                ) : null}
              </View>
            );
          }}
        />
        {/* #6149 (87843) — 顶栏底边与滚动消息区的柔和过渡遮罩，避免白气泡在状态副标题正下方被生硬腰斩，同时保持暖光连续。 */}
        <View pointerEvents="none" style={styles.headerScrollFade} testID="chat-header-scroll-fade">
          <Svg width="100%" height={10} preserveAspectRatio="none" viewBox="0 0 10 10">
            <Defs>
              <SvgLinearGradient id={`chatHeaderFade_${scrollFadeGradId}`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor={colors.bg} stopOpacity={mobileGlowActive() || desktop || glass ? '0.52' : '0.82'} />
                <Stop offset="60%" stopColor={colors.bg} stopOpacity={mobileGlowActive() || desktop || glass ? '0.16' : '0.28'} />
                <Stop offset="100%" stopColor={colors.bg} stopOpacity="0" />
              </SvgLinearGradient>
            </Defs>
            <Rect x={0} y={0} width={10} height={10} fill={`url(#chatHeaderFade_${scrollFadeGradId})`} />
          </Svg>
        </View>
        </View>
      )}

      {selectionMode ? (
        <View style={styles.selectionBar}>
          <Pressable accessibilityLabel={t('chat.exitSelection')} hitSlop={8} onPress={exitSelectionMode} style={({ pressed }) => [styles.selectionCancel, pressed && { opacity: 0.6 }]}>
            <Text style={styles.selectionCancelText}>{t('chat.cancel')}</Text>
          </Pressable>
          <View style={styles.selectionActions}>
            {selectionBarActions(selectedKeys.length, true).map(action => (
              <Pressable
                key={action.key}
                accessibilityLabel={t(`chat.selection.${action.key}`, { count: selectedKeys.length })}
                onPress={() => onSelectionAction(action.key)}
                style={({ pressed }) => [styles.selectionAction, pressed && styles.actionItemPressed]}
              >
                <Text style={[styles.actionText, action.danger && styles.actionDanger]}>{t(`chat.selection.${action.key}`, { count: selectedKeys.length })}</Text>
              </Pressable>
            ))}
            {selectedKeys.length === 0 ? <Text style={styles.selectionHint}>{t('chat.selectMessages')}</Text> : null}
          </View>
        </View>
      ) : null}

      {copiedToastVisible(copiedAt, Date.now()) ? (
        <View
          style={[
            styles.jumpWrap,
            toolRailReserve > 0 ? { right: spacing.lg + toolRailReserve } : null,
            composerFooterTop > 0 ? { bottom: undefined, top: composerFooterTop - JUMP_PILL_CLEARANCE } : { bottom: 96 },
          ]}
          pointerEvents="none"
          accessibilityLiveRegion="polite"
        >
          <View style={styles.copiedToast}>
            <Ionicons name="checkmark-circle" size={14} color={colors.accent} />
            <Text style={styles.copiedToastText}>{t('chat.copied')}</Text>
          </View>
        </View>
      ) : null}
      {/* 更像微信·round-3: 滚离底部时的「回到最新 / N 条新消息」pill。
          admin 2026-11-21「这个也特别奇怪」(第一次):原来贴右边缘(`right: spacing.lg`),窄窗口 /
          右侧还有任务栏图标条时会被遮到只剩「…新 ↓」几个字。改成整行居中,胶囊自身宽度不变,
          不会再贴着右边缘跟旁边的图标条抢地方。
          admin 2026-11-21「这个地方也很奇怪了」(第二次,手机语音模式截图):居中之后,固定
          `bottom: 84` 又在"模型/思考档位/停止"那行多出来时盖住了输入区——那行的高度不是常量,
          处理中会多出"停止"等按钮。改成跟着实测的 composerFooterTop 走,输入区整体变高/变矮
          胶囊都跟着挪,不会再撞在一起;composerFooterTop 还没测出来(首次渲染)时退回旧的
          `bottom: 84`,不会闪一下跳到屏幕顶部。
          admin 2026-11-25「这个也很奇怪啊」(第三次,桌面展开右侧任务栏截图):
          1) `position: 'absolute'` 不受父容器 `paddingRight: toolRailReserve` 约束,右侧栏展开时
             胶囊按整窗居中、跨到任务栏分界线上;补 `right: spacing.lg + toolRailReserve` 留在聊天列居中。
          2) 桌面 `desktopComposerWrap` 漏了 `onLayout` 报 `composerFooterTop`,始终退回 `bottom: 84`
             被压在桌面输入卡后面;给 `desktopComposerWrap` 补上 `onLayout` 并给 `jumpWrap` 加 `zIndex: 5`。 */}
      {showJump ? (
        <View
          style={[
            styles.jumpWrap,
            toolRailReserve > 0 ? { right: spacing.lg + toolRailReserve } : null,
            composerFooterTop > 0 ? { bottom: undefined, top: composerFooterTop - JUMP_PILL_CLEARANCE } : null,
          ]}
          pointerEvents="box-none"
          testID="chat-jump-wrap"
        >
          <Pressable style={styles.jumpPill} onPress={jumpToLatest} hitSlop={8} testID="chat-jump-pill">
            <Text style={styles.jumpPillText}>{unread > 0 ? t('chat.newMessages', { count: unread }) : t('chat.latest')} ↓</Text>
          </Pressable>
        </View>
      ) : null}

      <IncomingShareBar target={{
        name: alias, draft, attached, busy: voiceBusy || sending,
        setText: text => { setInputMode('keyboard'); setDraft(text); setDraftCursor(text.length); },
        appendFiles: appendAttachments,
      }} />
      {attached.length && composerKind === 'chat' ? (
        <View style={styles.draftStrip} testID="composer-draft-strip">
          <View style={styles.draftStripHeader}>
            {album.available && draftImageCount(attached) > 0 ? (
              <View style={styles.albumSummary}>
                <Text style={styles.draftCount} testID="composer-draft-count">{t('album.total', { count: attached.length })}</Text>
                <Pressable accessibilityRole="button" onPress={album.openDraft} hitSlop={8} testID="composer-draft-preview">
                  <Text style={styles.draftHeaderEditText}>{t('album.preview', { count: draftImageCount(attached) })}</Text>
                </Pressable>
              </View>
            ) : <Text style={styles.draftCount} testID="composer-draft-count">{draftCountLabel(attached)}</Text>}
            {draftImageCount(attached) ? (
              <View style={styles.draftStripActions}>
                {attached.some(canAnnotateDraftItem) ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('annotator.editShort')}
                    hitSlop={8}
                    onPress={() => {
                      const first = attached.find(canAnnotateDraftItem);
                      if (first) setAnnotatingDraft(first);
                    }}
                    style={({ pressed }) => [styles.draftHeaderEditBtn, pressed && { opacity: 0.7 }]}
                    testID="composer-draft-edit-btn"
                  >
                    <Ionicons name="create-outline" size={14} color={colors.accent} />
                    <Text style={styles.draftHeaderEditText}>{t('annotator.editShort')}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: sendOriginal }}
                  aria-checked={sendOriginal}
                  accessibilityLabel={t('chat.original')}
                  hitSlop={8}
                  onPress={toggleSendOriginal}
                  style={styles.originalToggle}
                  testID="composer-original-toggle"
                >
                  <View style={[styles.originalBox, sendOriginal && styles.originalBoxOn]}>
                    {sendOriginal ? <Ionicons name="checkmark" size={11} color={colors.onAccent} /> : null}
                  </View>
                  <Text style={styles.originalLabel}>{t('chat.original')}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.draftStripRow}>
            {attached.map((item, index) => {
              const draftMaxBytes = isTauriDesktop() && isLocalChatNode && localProcessNodeId
                ? MAX_LOCAL_STAGE_BYTES
                : effectiveHubUploadMaxBytes(getHubStorageSnapshot());
              const draftLimitMb = Math.max(1, Math.round(draftMaxBytes / (1024 * 1024)));
              const tooBig = !willCompressLater(item) && !!oversizeMessage(item, draftMaxBytes);
              if (isDraftImage(item)) {
                return (
                  <View key={item.uri} style={[styles.draftThumbWrap, tooBig && styles.draftThumbTooBig]} testID="composer-draft-thumb">
                    <Pressable onPress={() => openViewer(attached.filter(isDraftImage).map(d => ({ key: d.uri, name: d.fileName, uri: d.uri, editable: canAnnotateDraftItem(d) })), item.uri)} accessibilityLabel={t('chat.previewName', { name: item.fileName })}>
                      <Image source={{ uri: item.uri }} style={styles.draftThumb} resizeMode="cover" resizeMethod="resize" />
                    </Pressable>
                    <View style={styles.draftIndex} pointerEvents="none"><Text style={styles.draftIndexText}>{index + 1}</Text></View>
                    {canAnnotateDraftItem(item) ? (
                      <Pressable
                        onPress={() => setAnnotatingDraft(item)}
                        hitSlop={10}
                        style={styles.draftEdit}
                        testID="composer-draft-edit"
                        accessibilityRole="button"
                        accessibilityLabel={t('annotator.editImage', { name: item.fileName })}
                      >
                        <Ionicons name="create-outline" size={14} color="#fff" />
                      </Pressable>
                    ) : null}
                    {tooBig ? <View style={styles.draftTooBigTag} pointerEvents="none"><Text style={styles.draftTooBigText}>{t('chat.tooLargeMb', { mb: draftLimitMb })}</Text></View> : null}
                    <Pressable onPress={() => removeAttachment(item.uri)} hitSlop={8} style={styles.draftRemove} accessibilityLabel={t('chat.removeName', { name: item.fileName })}>
                      <Text style={styles.draftRemoveText}>✕</Text>
                    </Pressable>
                  </View>
                );
              }
              if (isDraftVideo(item)) {
                return (
                  <DraftVideoTile
                    key={item.uri}
                    item={item}
                    tooBig={tooBig}
                    limitMb={draftLimitMb}
                    onRemove={() => removeAttachment(item.uri)}
                    testID="composer-draft-video"
                  />
                );
              }
              return (
                <View key={item.uri} style={[styles.draftFileChip, tooBig && styles.draftThumbTooBig]} testID="composer-draft-file">
                  <Text style={styles.attachName} numberOfLines={2}>📎 {item.fileName}</Text>
                  {tooBig ? <Text style={styles.draftTooBigText} numberOfLines={1}>{t('chat.tooLargeMb', { mb: draftLimitMb })}</Text> : null}
                  <Pressable onPress={() => removeAttachment(item.uri)} hitSlop={8} style={styles.draftRemove} accessibilityLabel={t('chat.removeName', { name: item.fileName })}>
                    <Text style={styles.draftRemoveText}>✕</Text>
                  </Pressable>
                </View>
              );
            })}
            {/* 有附件时右下角是「发送」,不是 ＋:继续加图/文件从草稿条末尾这一格进同一个 ＋ 面板。 */}
            {!desktop && ATTACH_ENABLED && remainingImageSlots(attached) > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('chat.addMore')}
                testID="composer-draft-add"
                onPress={() => plusEvent('toggle')}
                style={({ pressed }) => [styles.draftAddTile, pressed && { opacity: 0.6 }]}
              >
                <Ionicons name="add" size={26} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      ) : null}
      {composerNotice ? (() => {
        const noticeDiag = classifyChatProviderError({ source: 'banner', text: composerNotice });
        return (
          <View
            style={[styles.composerNotice, noticeDiag && styles.providerNotice]}
            pointerEvents={noticeDiag ? 'box-none' : 'none'}
            accessibilityLiveRegion="polite"
            testID="composer-notice"
          >
            {noticeDiag ? renderProviderNotice(noticeDiag, 'banner', <Text style={styles.composerNoticeText}>{composerNotice}</Text>)
              : <Text style={styles.composerNoticeText}>{desktop ? desktopVoiceNotice(composerNotice) : composerNotice}</Text>}
          </View>
        );
      })() : null}
      <VoiceSettingsPrompt voice={voice} onOpenSettings={onOpenVoiceSettings} />
      {sendNotice ? (
        <ActualRecipientNotice notice={sendNotice} onDismiss={() => setSendConfirmation(null)} />
      ) : null}
      {/* Android 返回手势 / 桌面 Esc 都走 Modal 的 onRequestClose(见 ImageViewer.tsx)。 */}
      <ImageViewer state={viewer}
        onClose={() => setViewer(null)}
        serverUrl={cfg.serverUrl}
        token={cfg.token}
        onEdit={img => {
          const matched = attachedRef.current.find(d => d.uri === img.key && canAnnotateDraftItem(d));
          if (matched) setAnnotatingDraft(matched);
        }}
      />
      <ImageAnnotatorModal
        image={presend.image ?? annotatingDraft}
        mode={presend.image ? 'presend' : 'draft'}
        primaryActionLabel={presend.image ? t('album.add', { count: 1 }) : undefined}
        onSend={presend.send}
        onClose={presend.image ? presend.close : () => setAnnotatingDraft(null)}
        onSave={replaceAttachment}
        {...album.modal}
      />

      {/* 0.2.78 Vincent:和微信对齐 —— 分组 + 分隔线,删除单独一组,没有「取消」行(Esc/点空白关)。
          桌面端落在光标处;触摸端仍是底部 action sheet。 */}
      <Modal visible={!!menuFor} transparent animationType="fade" onRequestClose={() => setMenuFor(null)}>
        <Pressable {...WEB_NON_INTERACTIVE_PRESSABLE_PROPS} style={[pointer && menuAt ? styles.menuBackdropAnchored : styles.menuBackdrop, WEB_DEFAULT_CURSOR_STYLE]} onPress={() => setMenuFor(null)}>
          <View
            style={pointer && menuAt
              ? [styles.actionMenuDesktop, { left: Math.max(8, Math.min(menuAt.x, menuWindowWidth - 188)), top: Math.max(8, Math.min(menuAt.y, menuWindowHeight - 340)), maxHeight: menuWindowHeight - 16 }]
              : [styles.actionSheet, sheetPad]}
          >
            {/* 弹窗规则(DialogFrame.tsx):面板有界、会长的内容可收缩地滚。横屏手机 8 行会超出屏幕。 */}
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} bounces={false}>
            {menuGroups.map((group, groupIndex) => (
              <View key={`menu-group-${groupIndex}`}>
                {groupIndex > 0 ? <View style={styles.actionGroupGap} /> : null}
                {group.map((item, itemIndex) => (
                  <View key={item.key}>
                    {itemIndex > 0 ? <View style={styles.actionSep} /> : null}
                    <Pressable
                      accessibilityLabel={t(`chat.menu.${item.key}`)}
                      style={({ pressed }) => [
                        pointer && menuAt ? styles.actionItemDesktop : styles.actionItem,
                        pressed && styles.actionItemPressed,
                      ]}
                      onPress={() => onMenuAction(item.key)}
                    >
                      <Text style={[styles.actionText, item.danger && styles.actionDanger]}>{t(`chat.menu.${item.key}`)}</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* 放大阅读:单条消息的全屏视图。气泡里读不完的长代码块用这个。 */}
      <Modal visible={!!expandFor} transparent animationType="fade" onRequestClose={() => setExpandFor(null)}>
        <Pressable {...WEB_NON_INTERACTIVE_PRESSABLE_PROPS} style={[styles.expandBackdrop, WEB_DEFAULT_CURSOR_STYLE, withBasePadding(dialogSafe, spacing.lg)]} onPress={() => setExpandFor(null)}>
          <Pressable {...WEB_NON_INTERACTIVE_PRESSABLE_PROPS} style={[styles.expandPanel, WEB_DEFAULT_CURSOR_STYLE]} onPress={() => {}} accessibilityLabel={t('chat.expand')}>
            <View style={styles.expandHeader}>
              <Text style={styles.expandTitle} numberOfLines={1}>{expandFor?.author ?? ''}</Text>
              <Pressable accessibilityLabel={t('chat.closeExpand')} hitSlop={8} onPress={() => setExpandFor(null)}>
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </Pressable>
            </View>
            {expandFor ? <SpeechPlayback cfg={cfg} inset={spacing.lg} text={cleanAttachmentDebugText(parseQuoted(expandFor.text).body || expandFor.text)} /> : null}
            <ScrollView style={styles.expandScroll} contentContainerStyle={styles.expandContent}>
              <MarkdownMessage>{cleanAttachmentDebugText(parseQuoted(expandFor?.text ?? '').body || (expandFor?.text ?? ''))}</MarkdownMessage>
            </ScrollView>
            <Pressable
              accessibilityLabel={t('chat.copy')}
              style={({ pressed }) => [styles.expandCopy, pressed && styles.actionItemPressed]}
              onPress={() => void copyMessage(expandFor?.text ?? '')}
            >
              <Ionicons name="copy-outline" size={15} color={colors.textSecondary} />
              <Text style={styles.expandCopyText}>{t('chat.copyAll')}</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* #537 触摸端长按:就地选区 + 微信式浮动菜单。桌面是鼠标拖选 + 右键菜单(上面的锚定菜单),不挂这一层。 */}
      {pointer ? null : <MessageSelectOverlay
        target={selectFor}
        selectionMode={selectionMode}
        canReedit={canReeditFor(selectFor?.selection)}
        canSideThread={!!sideThreadScopeFor(selectFor?.selection)}
        canRecall={recallCheckFor(selectFor?.selection).allowed}
        onAction={onSelectAction}
        onClose={() => setSelectFor(null)}
      />}

      <Modal visible={!!forwardFor && forwardUiOwner === conversationKeyFor} transparent animationType="fade" onRequestClose={() => setForwardFor(null)}>
        <ModalKeyboardAvoider scrim="rgba(0,0,0,0.38)">
        <Pressable {...WEB_NON_INTERACTIVE_PRESSABLE_PROPS} style={[styles.forwardBackdrop, WEB_DEFAULT_CURSOR_STYLE, withBasePadding(dialogSafe, spacing.xl)]} onPress={() => setForwardFor(null)}>
          <Pressable {...WEB_NON_INTERACTIVE_PRESSABLE_PROPS} style={[styles.forwardPanel, WEB_DEFAULT_CURSOR_STYLE]} onPress={() => {}}>
            <Text style={styles.forwardTitle}>{forwardBatch ? t('chat.forwardCount', { count: forwardBatch.length }) : t('chat.forwardTo')}</Text>
            {forwardProgress ? <Text style={styles.forwardEmpty}>{forwardProgress}</Text> : null}
            {forwardAmbiguous ? <Text style={styles.forwardEmpty}>{t('chat.noRepeat')}</Text> : null}
            {forwardAmbiguous && forwardOperationKeyRef.current ? (
              <Pressable onPress={() => Alert.alert(t('chat.clearUncertain'), t('chat.clearHint'), [
                { text: t('chat.cancel'), style: 'cancel' },
                { text: t('chat.clearOnly'), onPress: () => { resetForwardWithoutResend(forwardOperationKeyRef.current!); setForwardAmbiguous(false); } },
              ])}><Text style={styles.forwardEmpty}>{t('chat.clearNoResend')}</Text></Pressable>
            ) : null}
            <TextInput value={forwardQuery} onChangeText={setForwardQuery} placeholder={t('chat.searchAgent')} placeholderTextColor={colors.textMuted} style={styles.forwardSearch} />
            <FlatList
              style={styles.forwardList}
              data={forwardTargets.filter(target => target.alias.toLowerCase().includes(forwardQuery.trim().toLowerCase()))}
              keyExtractor={target => target.alias}
              renderItem={({ item: target }) => (
                <Pressable style={({ pressed }) => [styles.forwardTarget, pressed && styles.actionItemPressed]} onPress={() => forwardMessage(target.alias)} disabled={!!forwardingTo || forwardAmbiguous}>
                  <AliasAvatar alias={target.alias} size={32} />
                  <Text style={styles.forwardAlias} numberOfLines={1}>{target.alias}</Text>
                  {forwardingTo === target.alias ? <ActivityIndicator size="small" color={colors.accent} /> : null}
                </Pressable>
              )}
              ListEmptyComponent={<Text style={styles.forwardEmpty}>{t('chat.noAgent')}</Text>}
            />
          </Pressable>
        </Pressable>
        </ModalKeyboardAvoider>
      </Modal>

      {/* ⤢ 全屏编辑(手机/双栏):同一份草稿;Android 返回 / Esc 走 onRequestClose 收起,草稿保留。 */}
      <ComposerFullscreenEditor
        visible={!desktop && fullEditorOpen}
        alias={isFederatedChat ? fedPolicy.remoteAlias : alias}
        draft={draft}
        onChangeDraft={setDraft}
        sendDisabled={!canSend(draft, attached.length > 0, sending)}
        sendBlocked={!fedPolicy.canSendPlainText}
        onSend={() => { fullEditorEvent('sent'); void submit(); }}
        onClose={() => fullEditorEvent('back')}
      />

      {fedPolicy.showUpgradeNotice ? (
        <View
          testID="chat-federation-upgrade-banner"
          accessibilityRole="alert"
          style={styles.fedUpgradeBanner}
        >
          <Ionicons name="alert-circle-outline" size={16} color={colors.accent} style={{ marginTop: 1, flexShrink: 0 }} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.fedUpgradeTitle} testID="chat-federation-upgrade-title">
              {t('federation.humanChatUnsupportedTitle')}
            </Text>
            <Text style={styles.fedUpgradeBody} testID="chat-federation-upgrade-body">
              {t('federation.humanChatUnsupportedBody')}
            </Text>
          </View>
        </View>
      ) : null}


      {desktop ? (
        <>
        <View
          {...composerPan.panHandlers}
          accessibilityRole="adjustable"
          accessibilityLabel={t('chat.resize')}
          style={styles.composerDivider}
        >
          <View style={styles.composerDividerGrip} />
        </View>
{quote ? (
          <View style={styles.quoteStrip} accessibilityLabel={t('chat.quoting')}>
            <View style={styles.quoteStripBar} />
            <Text style={styles.quoteStripText} numberOfLines={1}>{quoteLabel(quote)}</Text>
            <Pressable accessibilityLabel={t('chat.cancelQuote')} onPress={() => setQuote(null)} hitSlop={8} style={styles.quoteStripClose}>
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </Pressable>
          </View>
        ) : null}
        <View style={styles.desktopComposerWrap} onLayout={event => setComposerFooterTop(event.nativeEvent.layout.y)} {...readEvents}>
        {parallelComposer}
        {suggestOpen ? (
          <View style={styles.composerSuggestAnchor} pointerEvents="box-none">
            <ComposerSuggest
              rows={suggestRows}
              active={suggestIndex}
              loading={!slashOpen && mentionLoading}
              loadingText={t('chat.mention.loading')}
              error={!slashOpen ? mentionError : null}
              onRetry={!slashOpen ? () => setMentionFetchTick(n => n + 1) : undefined}
              empty={slashOpen ? (slashSkillNote || t("chat.slash.empty")) : t("chat.mention.empty")}
              note={slashSkillBoundaryNote}
              onPick={pickSuggest}
            />
          </View>
        ) : null}
        {modelPaletteOverlay}
        {variantPickerModal}
        {emojiPickerModal}
        {showModelInfo && codexFallbackBanner && codexNodeId ? (
          <CodexQuotaFallbackBar
            banner={codexFallbackBanner}
            compact={compactCodexComposerFallback}
            variant="composer"
            onPress={() => openCodexSourcePicker('alternatives', '[data-testid="chat-codex-quota-fallback"]')}
            testID="chat-codex-quota-fallback"
          />
        ) : null}
        <View style={[styles.desktopComposer, { height: composerHeight, minHeight: undefined, maxHeight: undefined }]} testID="desktop-composer-card">
          {/* 内容高度量尺:同宽、同字号行高的隐形文字。不用 TextInput 的 onContentSizeChange —— web 上那是
              textarea.scrollHeight,永远 ≥ 自身高度,卡片只会长不会缩(删掉文字后回不去)。 */}
          <Text
            style={styles.desktopInputMeasure}
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onLayout={event => setComposerContentHeight(event.nativeEvent.layout.height)}
          >
            {`${draft}${draft.endsWith('\n') || !draft ? '\u200b' : ''}`}
          </Text>
          <TextInput
            ref={mainComposerRef}
            style={[styles.desktopInput, { maxHeight: inputMaxHeight(composerHeight) }, isFederatedChat && !fedPolicy.canSendPlainText && { opacity: 0.6 }]}
            placeholder={
              fedPolicy.showUpgradeNotice
                ? t('federation.humanChatUnsupportedTitle')
                : isFederatedChat && fedPolicy.capabilityLoading
                  ? t('federation.humanChatChecking')
                  : isFederatedChat
                    ? t('federation.chatPlaceholder', { alias: fedPolicy.remoteAlias })
                    : t('chat.messagePlaceholder', { alias })
            }
            placeholderTextColor={colors.textMuted}
            editable={!isFederatedChat || fedPolicy.canSendPlainText}
            value={draft}
            onChangeText={handleComposerChangeText}
            onSelectionChange={onComposerSelectionChange}
            selection={forcedSelection}
            onKeyPress={(event) => {
              const key = event.nativeEvent as typeof event.nativeEvent & { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; isComposing?: boolean; keyCode?: number; which?: number };
              if (onSuggestKey(key)) return;
            if (!shouldSendOnEnter(key, sendKey)) return;
              event.preventDefault?.();
              void submit();
            }}
            multiline
          />
          {/* 桌面语音(desktop-voice-bar-model.ts):录音中这一行整行换成录音条,不用手机的按住说话浮层。 */}
          {voiceSurface(desktop) === 'inlineBar' && showVoiceBar(voice.state.phase) ? (
            <DesktopVoiceBar voice={voice} onDone={desktopVoiceDone} onCancel={desktopVoiceCancel} hint={kbdVoice ? t(voice.state.phase === 'transcribing' ? 'voice.transcribing' : voice.state.phase === 'starting' ? 'voice.preparing' : kbdVoice.mode === 'hold' ? 'voice.releaseKeys' : 'voice.pressKeys', { keys: comboChips(kbdVoice.combo, isMacKeyboard()).join(isMacKeyboard() ? '' : '+') }) : undefined} target={alias} />
          ) : (
          <View style={styles.desktopToolbar} onLayout={event => setDesktopToolbarTop(event.nativeEvent.layout.y)}>
            {/* admin 2026-11-19「下面的交互都做好一点」：附件、模型、思考档位归到左边一组（同一种圆角 chip，带图标和悬停态）；
                右边只留运行时才出现的「停止」、快捷键提示、麦克风和发送。 */}
            {fedPolicy.allowAttachments ? (
              <Pressable accessibilityLabel={t('chat.addFile')} testID="composer-desktop-plus" style={({ pressed }) => [styles.desktopToolButton, pressed && { opacity: 0.6 }]} onPress={onPlusPress} hitSlop={6}>
                <Ionicons name="add-circle-outline" size={24} color={colors.textSecondary} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.emoji.open')}
              accessibilityState={{ expanded: emojiPickerOpen }}
              testID="composer-desktop-emoji"
              style={({ pressed, hovered }: any) => [styles.desktopEmojiButton, (hovered || emojiPickerOpen) && styles.desktopChipHover, pressed && { opacity: 0.6 }]}
              onPress={toggleEmojiPicker}
              hitSlop={6}
            >
              <Ionicons name="happy-outline" size={22} color={emojiPickerOpen ? colors.accent : colors.textSecondary} />
            </Pressable>
            {isFederatedChat ? (
              <Text selectable={false} numberOfLines={1} testID="composer-federation-plaintext-hint" style={styles.shortcutHint}>
                {t('federation.chatPlainTextHint')}
              </Text>
            ) : null}
                {showModelInfo ? <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={modelButtonLabel}
                  testID="composer-model-entry"
                  onPress={toggleModelPalette}
                  style={({ pressed }: any) => [styles.desktopPillTouch, pressed && { opacity: 0.7 }]}
                >
                  {({ hovered }: any) => (
                    <View style={[styles.desktopModelPill, persistentSelected && { maxWidth: 286 }, hovered && styles.desktopChipHover]}>
                      {modelButtonIcon}
                      <Text style={styles.desktopModelPillText} numberOfLines={1} ellipsizeMode="middle" testID="composer-model">
                        {codexUnifiedPickerEnabled ? composerModelLabel : (footerDisplayModel || footerModel ? footerShortModel : (modelFixedByNode ? t('chat.modelFixed') : t('chat.modelSelect')))}
                      </Text>
                      {persistentBadge}
                      <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
                    </View>
                  )}
                </Pressable> : null}
                {showVariantControl ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={composerVariantPillA11y(variantPillState)}
                  accessibilityState={{ expanded: variantPickerOpen, busy: activeWrite.kind === 'pending' }}
                  testID="composer-variant-entry"
                  onPress={openVariantPicker}
                  style={({ pressed }: any) => [styles.desktopVariantTouch, pressed && { opacity: 0.7 }]}
                >
                  {({ hovered }: any) => (
                    <View style={[styles.desktopVariantPill, hovered && styles.desktopChipHover]}>
                      {activeWrite.kind === 'pending' ? (
                        <ActivityIndicator size={12} color={pillAccentColor} testID="composer-variant-spinner" />
                      ) : null}
                      <Text
                        style={[
                          styles.desktopVariantPillText,
                          (variantPillState.kind === 'loading' || variantPillState.kind === 'unfetched') && styles.composerPillMuted,
                        ]}
                        numberOfLines={1}
                        testID="composer-variant"
                      >
                        {composerVariantPillText(variantPillState)}
                      </Text>
                      {composerVariantPillHasChevron(variantPillState) ? (
                        <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
                      ) : null}
                    </View>
                  )}
                </Pressable>
                ) : null}
                {showVariantInlineNotice && variantInlineNotice ? (
                  variantInlineNotice.kind === 'unconfirmed' || variantInlineNotice.kind === 'stale' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={variantInlineNotice.text}
                      accessibilityLiveRegion="polite"
                      testID={variantInlineNotice.kind === 'unconfirmed' ? 'composer-variant-refresh' : 'composer-variant-stale'}
                      onPress={() => { void handleRefreshVariantStatus(); }}
                      style={({ pressed, hovered }: any) => [styles.variantInlineStatusBtn, hovered && styles.desktopChipHover, pressed && { opacity: 0.7 }]}
                      {...(Platform.OS === 'web' ? { 'aria-live': 'polite', 'data-variant-state': variantInlineNotice.kind } as object : {})}
                    >
                      <Text style={styles.variantInlineStatusText} numberOfLines={1}>{variantInlineNotice.text}</Text>
                    </Pressable>
                  ) : (
                    <Text
                      style={styles.variantInlineStatusText}
                      numberOfLines={1}
                      testID="composer-variant-status"
                      accessibilityLiveRegion="polite"
                      {...(Platform.OS === 'web' ? { 'aria-live': 'polite', 'data-variant-state': variantInlineNotice.kind } as object : {})}
                    >
                      {variantInlineNotice.text}
                    </Text>
                  )
                ) : null}
                {showModelInlineNotice && modelInlineNotice ? (
                  modelInlineNotice.kind === 'unconfirmed' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={modelInlineNotice.text}
                      accessibilityLiveRegion="polite"
                      testID="composer-model-refresh"
                      onPress={() => { void handleRefreshVariantStatus(); }}
                      style={({ pressed, hovered }: any) => [styles.variantInlineStatusBtn, hovered && styles.desktopChipHover, pressed && { opacity: 0.7 }]}
                      {...(Platform.OS === 'web' ? { 'aria-live': 'polite', dataSet: { modelState: modelInlineNotice.kind } } as object : {})}
                    >
                      <Text style={styles.variantInlineStatusText} numberOfLines={1}>{modelInlineNotice.text}</Text>
                    </Pressable>
                  ) : (
                    <Text
                      style={styles.variantInlineStatusText}
                      numberOfLines={1}
                      testID="composer-model-status"
                      accessibilityLiveRegion="polite"
                      {...(Platform.OS === 'web' ? { 'aria-live': 'polite', dataSet: { modelState: modelInlineNotice.kind } } as object : {})}
                    >
                      {modelInlineNotice.text}
                    </Text>
                  )
                ) : null}
            {/* 左侧（＋ / 模型 / 思考档位）与右侧之间的弹性空白：＋ 仍是工具栏这一整行的直接子元素，
                录音条替换工具栏时 drive 以它的父元素（整行）量高度和左右边缘。 */}
            <View style={styles.desktopToolbarSpacer} />
            <View style={styles.desktopToolbarRight}>
              {/* ⚡ 优先 toggle hidden since 0.2.105 (chat-entry-flags.ts). */}
              {SHOW_BOLT_ENTRY ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={sendPriority === 'high' ? t('chat.cancelPriority') : t('chat.setPriority')}
                  accessibilityState={{ selected: sendPriority === 'high' }}
                  onPress={() => setSendPriority(value => value === 'high' ? 'normal' : 'high')}
                  style={({ pressed }) => [styles.priorityButton, sendPriority === 'high' && styles.priorityButtonActive, pressed && { opacity: 0.7 }]}
                >
                  <Text style={[styles.priorityButtonText, sendPriority === 'high' && styles.priorityButtonTextActive]}>{t('chat.priority')}</Text>
                </Pressable>
              ) : null}
              {/* 「停止」只在节点在跑、或打断还在进行 / 刚有结果时出现；空草稿隐藏「打断并发送 / 插话」不挂灰字废按钮（#6049）。 */}
              {showComposerStop ? <ComposerStopButton state={interrupt} enabled={interruptable(turnStatus)} desktop onPress={pressInterrupt} /> : null}
              {showInterruptSend ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('chat.steer.action')}
                  accessibilityHint={t('chat.steer.actionHint')}
                  testID="composer-interrupt-send"
                  onPress={() => void submit({ interruptFirst: true })}
                  disabled={interruptSending}
                  hitSlop={{ top: 6, bottom: 6 }}
                  style={({ pressed }) => [
                    styles.composerTurnAction,
                    interruptSending && { opacity: 0.5 },
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Ionicons name="flash-outline" size={12} color={colors.textSecondary} />
                  <Text style={styles.composerTurnActionText} numberOfLines={1}>{t('chat.steer.action')}</Text>
                </Pressable>
              ) : null}
              {showInject ? (
                <ComposerInjectButton
                  enabled
                  desktop
                  onPress={() => void submit({ inject: true })}
                />
              ) : null}
              {/* 聊天区窄(右侧边栏展开 / 小窗口)时先省掉快捷键提示,保证 🎤 和发送在。 */}
              {composerShowsShortcutHint(paneWidth) ? <Text style={styles.shortcutHint} testID="composer-shortcut-hint">{t(sendKey === 'modEnter' ? 'chat.shortcutMod' : 'chat.shortcutEnter', { modifier: isMacKeyboard() ? '⌘' : 'Ctrl' })}</Text> : null}
              {voice.available ? <DesktopMicButton voice={voice} onPress={desktopMicClick} /> : null}
              <Pressable
                style={({ pressed }) => [styles.desktopSend, !(fedPolicy.canSendPlainText && canSend(draft, fedPolicy.allowAttachments && attached.length > 0, sending)) && styles.desktopSendDisabled, pressed && { opacity: 0.7 }]}
                testID="desktop-composer-send"
                accessibilityRole="button"
                accessibilityLabel={t('chat.send')}
                onPress={() => void submit()}
                disabled={!(fedPolicy.canSendPlainText && canSend(draft, fedPolicy.allowAttachments && attached.length > 0, sending))}
              >
                <Ionicons name="arrow-up" size={15} color={fedPolicy.canSendPlainText && canSend(draft, fedPolicy.allowAttachments && attached.length > 0, sending) ? colors.onAccent : colors.textMuted} />
                <Text style={[styles.desktopSendText, !(fedPolicy.canSendPlainText && canSend(draft, fedPolicy.allowAttachments && attached.length > 0, sending)) && styles.sendTextDisabled]}>{t('chat.send')}</Text>
              </Pressable>
            </View>
          </View>
          )}
        </View>
        </View>
        </>
      ) : (
      <>
      {quote ? (
        <View style={styles.quoteStrip} accessibilityLabel={t('chat.quoting')}>
          <View style={styles.quoteStripBar} />
          <Text style={styles.quoteStripText} numberOfLines={1}>{quoteLabel(quote)}</Text>
          <Pressable accessibilityLabel={t('chat.cancelQuote')} onPress={() => setQuote(null)} hitSlop={8} style={styles.quoteStripClose}>
            <Ionicons name="close" size={16} color={colors.textMuted} />
          </Pressable>
        </View>
      ) : null}
      {/* 语音模式的草稿卡片:不弹软键盘的输入框 —— 点着放光标、长按 / 拖动选中,「按住 说话」插到这里的选区;
          ✕ 清空草稿;要打字点左边 ⌨(选区带过去)。叠放顺序:图片草稿条(#402)→ 引用条 → 这张卡片 →「按住 说话」行。 */}
      {showVoiceDraftCard(voiceMode, draft) ? (
        <VoiceDraftCard
          inputRef={draftCardRef}
          value={draftCardPreview ? draftCardPreview.value : draft}
          selection={draftCardPreview ? draftCardPreview.selection : forcedSelection}
          onChangeText={text => { if (!voiceBusy) setDraft(text); }}
          onSelectionChange={voiceBusy ? undefined : onComposerSelectionChange}
          busy={voiceBusy}
          onClear={() => { setDraft(''); selectionCaptureRef.current.reset(); }}
        />
      ) : null}
      <View style={styles.composerFooterBlock} onLayout={event => setComposerFooterTop(event.nativeEvent.layout.y)} {...readEvents}>
      {parallelComposer}
      {suggestOpen ? (
        <View style={styles.composerSuggestAnchor} pointerEvents="box-none">
          <ComposerSuggest
            rows={suggestRows}
            active={suggestIndex}
            loading={!slashOpen && mentionLoading}
            loadingText={t('chat.mention.loading')}
            error={!slashOpen ? mentionError : null}
            onRetry={!slashOpen ? () => setMentionFetchTick(n => n + 1) : undefined}
            empty={slashOpen ? (slashSkillNote || t("chat.slash.empty")) : t("chat.mention.empty")}
            note={slashSkillBoundaryNote}
            onPick={pickSuggest}
          />
        </View>
      ) : null}
      {modelPaletteOverlay}
      {variantPickerModal}
      {emojiPickerModal}
      {showModelInfo && codexFallbackBanner && codexNodeId ? (
        <CodexQuotaFallbackBar
          banner={codexFallbackBanner}
          compact={compactCodexComposerFallback}
          variant="composer"
          onPress={() => openCodexSourcePicker('alternatives', '[data-testid="chat-codex-quota-fallback"]')}
          testID="chat-codex-quota-fallback"
        />
      ) : null}
      {/* #6049 / #6159 — 移动/平板端输入栏上方工具栏：左右 12、控件间 8、距语音/输入区 ≥8，
          两颗外层按钮均 ≥44×44 且绝不相叠；优先保思考档位完整，模型过长中截，大字不足优雅换行。 */}
      {!isFederatedChat ? (
      <View style={styles.composerModelRow} testID="composer-model-row">
        <View style={styles.composerModelLeft}>
          {showModelInfo ? <Pressable
            accessibilityRole="button"
            accessibilityLabel={modelButtonLabel}
            onPress={toggleModelPalette}
            style={({ pressed }) => [styles.composerModelTouch, pressed && { opacity: 0.65 }]}
            testID="composer-model-entry"
          >
            <View style={styles.composerModelPill}>
              {modelButtonIcon}
              <Text style={styles.composerModelPillText} numberOfLines={1} ellipsizeMode="middle" testID="composer-model">
                {codexUnifiedPickerEnabled ? composerModelLabel : (footerDisplayModel || footerModel ? footerShortModel : (modelFixedByNode ? t('chat.modelFixed') : t('chat.modelSelect')))}
              </Text>
              {persistentBadge}
              <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
            </View>
          </Pressable> : null}
          {showVariantControl ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={composerVariantPillA11y(variantPillState)}
            accessibilityState={{ expanded: variantPickerOpen, busy: activeWrite.kind === 'pending' }}
            onPress={openVariantPicker}
            style={({ pressed }) => [styles.composerVariantTouch, pressed && { opacity: 0.65 }]}
            testID="composer-variant-entry"
          >
            <View style={styles.composerVariantPill}>
              {activeWrite.kind === 'pending' ? (
                <ActivityIndicator size={12} color={pillAccentColor} testID="composer-variant-spinner" />
              ) : null}
              <Text
                style={[
                  styles.composerVariantPillText,
                  (variantPillState.kind === 'loading' || variantPillState.kind === 'unfetched') && styles.composerPillMuted,
                ]}
                numberOfLines={1}
                testID="composer-variant"
              >
                {composerVariantPillText(variantPillState)}
              </Text>
              {composerVariantPillHasChevron(variantPillState) ? (
                <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
              ) : null}
            </View>
          </Pressable>
          ) : null}
        </View>
        {mobileTurnBarMode === 'inline' ? (
          <View style={styles.composerTurnInline} testID="composer-turn-row">
            {mobileTurnActions}
          </View>
        ) : null}
      </View>
      ) : null}
      {showVariantInlineNotice && variantInlineNotice ? (
        <View style={styles.mobileVariantStatusRow}>
          {variantInlineNotice.kind === 'unconfirmed' || variantInlineNotice.kind === 'stale' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={variantInlineNotice.text}
              accessibilityLiveRegion="polite"
              testID={variantInlineNotice.kind === 'unconfirmed' ? 'composer-variant-refresh' : 'composer-variant-stale'}
              onPress={() => { void handleRefreshVariantStatus(); }}
              style={({ pressed }) => [styles.variantInlineStatusBtn, pressed && { opacity: 0.7 }]}
              {...(Platform.OS === 'web' ? { 'aria-live': 'polite', 'data-variant-state': variantInlineNotice.kind } as object : {})}
            >
              <Text style={styles.variantInlineStatusText} numberOfLines={1}>{variantInlineNotice.text}</Text>
            </Pressable>
          ) : (
            <Text
              style={styles.variantInlineStatusText}
              numberOfLines={1}
              testID="composer-variant-status"
              accessibilityLiveRegion="polite"
              {...(Platform.OS === 'web' ? { 'aria-live': 'polite', 'data-variant-state': variantInlineNotice.kind } as object : {})}
            >
              {variantInlineNotice.text}
            </Text>
          )}
        </View>
      ) : null}
      {showModelInlineNotice && modelInlineNotice ? (
        <View style={styles.mobileVariantStatusRow}>
          {modelInlineNotice.kind === 'unconfirmed' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={modelInlineNotice.text}
              accessibilityLiveRegion="polite"
              testID="composer-model-refresh"
              onPress={() => { void handleRefreshVariantStatus(); }}
              style={({ pressed }) => [styles.variantInlineStatusBtn, pressed && { opacity: 0.7 }]}
              {...(Platform.OS === 'web' ? { 'aria-live': 'polite', dataSet: { modelState: modelInlineNotice.kind } } as object : {})}
            >
              <Text style={styles.variantInlineStatusText} numberOfLines={1}>{modelInlineNotice.text}</Text>
            </Pressable>
          ) : (
            <Text
              style={styles.variantInlineStatusText}
              numberOfLines={1}
              testID="composer-model-status"
              accessibilityLiveRegion="polite"
              {...(Platform.OS === 'web' ? { 'aria-live': 'polite', dataSet: { modelState: modelInlineNotice.kind } } as object : {})}
            >
              {modelInlineNotice.text}
            </Text>
          )}
        </View>
      ) : null}
      {mobileTurnBarMode === 'stacked' ? (
        <View style={styles.composerTurnRow} testID="composer-turn-row">
          {mobileTurnActions}
        </View>
      ) : null}
      <View style={[styles.inputRow, { alignItems: composerRowAlign(inputLines, voiceMode), paddingBottom: spacing.sm + (plusMenuOpen ? 0 : composerInset) }]} onLayout={event => setInputRowLocalTop(event.nativeEvent.layout.y)}>
        {!voiceMode && <View pointerEvents="none" testID="composer-input-surface" style={[
          styles.inputSurface, { bottom: spacing.xs + (plusMenuOpen ? 0 : composerInset) },
          composerFocused && { borderColor: colors.accent },
        ]} />}
        {/* 微信式(composer-row-layout.ts):左 🎤/⌨ 切换 | 中 输入框或「按住 说话」 | 右 ＋ ⇄「发送」。
            ⤢ 在左列顶上,只在输入超过 3 行时出现(左列靠 stretch 撑满整行高度,不压输入框)。 */}
        {voice.available || showExpand ? (
          <View style={styles.inputLeftCol}>
            {showExpand ? <ComposerExpandButton onPress={() => fullEditorEvent('expand')} /> : <View />}
            {voice.available ? <ComposerModeToggle mode={inputMode} onToggle={toggleInputMode} disabled={voiceBusy} /> : null}
          </View>
        ) : null}
        {/* ⚡ toggle hidden since 0.2.105 (chat-entry-flags.ts). */}
        {SHOW_BOLT_ENTRY ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sendPriority === 'high' ? t('chat.cancelPriority') : t('chat.setPriority')}
            accessibilityState={{ selected: sendPriority === 'high' }}
            onPress={() => setSendPriority(value => value === 'high' ? 'normal' : 'high')}
            style={({ pressed }) => [styles.mobilePriorityButton, sendPriority === 'high' && styles.priorityButtonActive, pressed && { opacity: 0.6 }]}
          >
            <Text style={[styles.mobilePriorityText, sendPriority === 'high' && styles.priorityButtonTextActive]}>⚡</Text>
          </Pressable>
        ) : null}
        {/* 语音模式:整条输入框换成「按住 说话」(插到草稿卡片的光标处);键盘模式:只有输入框 —— 语音的入口
            只有左边的 🔊/⌨ 切换(微信同款;框内小麦克风已去掉,owner:和左边的切换重复)。 */}
        <View style={styles.inputWrap}>
        {voiceMode ? <VoiceHoldBar voice={voice} handlers={voiceHandlersFor('holdBar')} /> : (
        <TextInput
          ref={mainComposerRef}
          style={[styles.input, styles.inputInWrap, !voice.available && !showExpand && { paddingLeft: spacing.md },
            isFederatedChat && !fedPolicy.canSendPlainText && { opacity: 0.6 },
            Platform.OS === 'web' && { height: webComposerInputHeight(inputLines), flexBasis: 'auto' }]}
          // Web only: a textarea without rows is 2 lines tall, not 1 (native TextInput starts at
          // one line). rows=1 + the explicit height above make the web export lay out like the
          // phone, so the Playwright alignment check measures the real geometry.
          {...(Platform.OS === 'web' ? { rows: 1 } : null)}
          placeholder={
            fedPolicy.showUpgradeNotice
              ? t('federation.humanChatUnsupportedTitle')
              : isFederatedChat && fedPolicy.capabilityLoading
                ? t('federation.humanChatChecking')
                : isFederatedChat
                  ? t('federation.chatPlaceholder', { alias: fedPolicy.remoteAlias })
                  : t('chat.messagePlaceholder', { alias })
          }
          placeholderTextColor={colors.textMuted}
          editable={!isFederatedChat || fedPolicy.canSendPlainText}
          value={draft}
          onChangeText={handleComposerChangeText}
          onSelectionChange={onComposerSelectionChange}
          selection={forcedSelection}
          onContentSizeChange={event => onInputContentSize(event.nativeEvent.contentSize.height)}
          onFocus={() => { setComposerFocused(true); plusEvent('inputFocus'); }}
          onBlur={() => setComposerFocused(false)}
          onKeyPress={(event) => {
            if (onSuggestKey(event)) return;
            if (!desktop) return;
            const key = event.nativeEvent as typeof event.nativeEvent & {
              ctrlKey?: boolean;
              metaKey?: boolean;
              shiftKey?: boolean;
              isComposing?: boolean;
              keyCode?: number;
              which?: number;
            };
            if (!shouldSendOnEnter(key, sendKey)) return;
            event.preventDefault?.();
            void submit();
          }}
          multiline
        />
        )}
        </View>
        <ComposerRightSlot
          embedded
          hidePlus={!fedPolicy.allowAttachments}
          slot={rightSlot}
          sendDisabled={!canSend(draft, attached.length > 0, sending)}
          sendBlocked={!fedPolicy.canSendPlainText}
          plusOpen={plusMenuOpen}
          onSend={() => void submit()}
          onPlus={() => plusEvent('toggle')}
        />
      </View>
      </View>
      {plusMenuOpen ? (
        // Inline, in the chat pane only (two-pane: never over the agent list). It is a
        // sibling after the input row inside the root column, so the inverted message
        // list (flex:1) shrinks by the panel height and the newest message stays visible.
        <View
          accessibilityLabel={t('chat.moreSend')}
          style={[styles.plusPanel, { height: plusHeight, paddingBottom: composerInset, paddingHorizontal: plusLayout.inset }]}
        >
          {showAlbumHint && <Text style={styles.albumHint}>{t('album.hint')}</Text>}
          <View style={[styles.plusGrid, { maxWidth: plusLayout.columns * 100, rowGap: plusLayout.compact ? 4 : 12 }]}>
            {plusItems.map(item => {
              const isCall = item.key === 'call' || item.key === 'videoCall';
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityLabel={t(`chat.plusHint.${item.key}`)}
                  testID={`composer-plus-${item.key}`}
                  style={({ pressed }) => [styles.plusCell, { width: `${100 / plusLayout.columns}%`, gap: plusLayout.compact ? 2 : 6,
                      justifyContent: album.available ? 'flex-start' : 'center' },
                    pressed && { opacity: 0.6 }]}
                  onPress={() => runPlusItem(item.key)}
                >
                  <View style={[styles.plusCellIcon, isCall && styles.plusCallIcon, plusLayout.compact && styles.plusMini]}>
                    {item.icon ? <Ionicons name={item.icon as any} size={plusLayout.compact ? 21 : 25} color={isCall ? colors.accent : colors.text} /> : <Text style={styles.plusCellBtw}>BTW</Text>}
                  </View>
                  <Text dense style={[styles.plusCellLabel, item.key === 'albumPreview' && { textAlign: 'center' }]} numberOfLines={item.key === 'albumPreview' && !plusLayout.compact ? 2 : 1}>{t(`chat.plus.${item.key}`)}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      </>
      )}
      {voiceSurface(desktop) === 'phoneOverlay' ? <VoiceRecordingOverlay voice={voice} bottom={88 + composerInset} hidden={holdOverlayOn} /> : null}
      {holdOverlayOn ? <VoiceHoldOverlay voice={voice} layout={holdLayout} /> : null}
      <View ref={originProbeRef} collapsable={false} pointerEvents="none" style={styles.originProbe} />
      <SideThreadDrawer
        cfg={cfg}
        alias={alias}
        desktop={desktop}
        launch={btwLaunch}
        scope={sideThreadScope}
        restoreFocusRef={mainComposerRef}
      />
      {desktop && dropActive ? (
        <View pointerEvents="none" style={[styles.dropOverlay, toolRailReserve > 0 ? { right: spacing.sm + toolRailReserve } : null]} testID="chat-drop-overlay">
          <Ionicons name="cloud-upload-outline" size={28} color={colors.accent} />
          <Text style={styles.dropOverlayText}>{t('chat.drop')}</Text>
        </View>
      ) : null}
      {showToolRail ? <ChatToolRail cfg={cfg} alias={alias} session={controlSession} state={toolRail} setState={setToolRail} dockedWidth={dockedPanelWidth(toolRail.width, rootWidth)} onJumpToTask={goToMessage} onOpenTask={onOpenTask} onOpenInfo={moreInToolRail ? () => setInfoOpen(true) : undefined} infoLabel={t('chat.info')} /> : null}
      {fedPolicy.allowNodeInfoPanel ? (
      <ChatInfoPanel
        visible={infoOpen}
        presentation={chatInfoPresentation({ desktop, hideBack })}
        groups={infoGroups}
        parallelSettings={infoOpen && foreground && matchedControlNodeId ? (
          <ParallelSettingsEntry placement="chat" cfg={cfg} nodeId={matchedControlNodeId} alias={alias} runtime={targetRuntime}
            preview={effectiveEntry?.stale ? undefined : knownCapacity}
            readConfig={readParallelConfig} rows={parallelRows} onLocate={id => { setInfoOpen(false); goToMessage(id); }} />
        ) : null}
        alias={alias}
        subtitle={subtitle}
        statusTone={chatInfoStatusTone}
        profileMeta={chatInfoProfileMeta}
        paneWidth={paneWidth}
        headerHeight={headerHeight}
        agyQuota={agyQuota}
        codexQuota={codexQuota}
        quotaSummary={codexView?.panelSummary ?? (grokView?.exhausted ? grokView.panelSummary : grokView?.headerText)}
        autoExpandCodexQuota={codexQuotaAutoExpand}
        onCodexQuotaAutoExpanded={() => setCodexQuotaAutoExpand(false)}
        onRefreshCodexQuota={refreshCodexQuota}
        codexModelSource={showModelInfo ? codexSourceProjection : null}
        codexFallbackBanner={showModelInfo ? codexFallbackBanner : null}
        onOpenCodexFallbackPicker={() => openCodexSourcePicker('alternatives', '[data-testid="chat-info-codex-quota-fallback-bar"]')}
        onSwitchCodexToOfficial={handleSwitchCodexToOfficial}
        codexOfficialExhausted={codexOfficialExhausted}
        canSwitchCodexToOfficial={canSwitchCodexSource && codexSourceProjection.switchCapable}
        codexSourceSwitchBusy={codexSourceWriteLocked || nodeWriteBlocked}
        grokQuota={grokQuota}
        autoExpandGrokQuota={grokQuotaAutoExpand}
        onGrokQuotaAutoExpanded={() => setGrokQuotaAutoExpand(false)}
        onRefreshGrokQuota={refreshGrokQuota}
        tokenUsage={chatTokenUsage}
        opencodeUsage={chatOpencodeUsage}
        runtime={targetRuntime}
        cfg={cfg}
        nodeId={chatNodeId}
        networkId={chatNetworkId}
        sessionControlTarget={backgroundTarget}
        onOpenAgyLogin={agyCapable ? () => { setInfoOpen(false); agyDialog.show(); } : undefined}
        onOpenContextDetails={openContextDetailsFromInfo}
        suppressDismiss={grokLoginOpen || codexSourcePickerOpen || ownerPickerOpen || fedModalOpen}
        onClose={() => setInfoOpen(false)}
        onDismiss={flushInfoReturnFocus}
        onRow={onInfoRow}
      />
      ) : null}
      <ChatContextPopover
        visible={contextPopoverOpen}
        cfg={cfg}
        nodeId={chatNodeId}
        networkId={chatNetworkId}
        alias={alias}
        opencodeUsage={chatOpencodeUsage}
        tokenUsage={chatTokenUsage}
        agyQuota={agyQuota}
        runtime={targetRuntime}
        headerHeight={headerHeight}
        desktop={desktop}
        anchorRect={contextPopoverAnchor}
        quota={usageQuota}
        sessionUsage={desktop ? sessionTurnUsage : null}
        onOpenQuota={provider => {
          setContextPopoverOpen(false);
          if (provider === 'codex') setCodexQuotaAutoExpand(true);
          else setGrokQuotaAutoExpand(true);
          setInfoOpen(true);
        }}
        onClose={() => setContextPopoverOpen(false)}
        onDismiss={flushContextReturnFocus}
        testID="chat-context-popover"
      />
      {senderProfile ? <MessageSenderInfo
        cfg={cfg} networkId={cfg.networkId || controlSession?.network_id || fallbackNetworkId || ''} author={senderProfile.author} currentAlias={alias}
        previewAlias={senderProfile.previewAlias} anchor={senderProfile.anchor}
        presentation={chatInfoPresentation({ desktop, hideBack })} paneWidth={paneWidth} headerHeight={headerHeight}
        onClose={() => setSenderProfile(null)} onMessage={onOpenSenderChat}
      /> : null}
      {deptPickerOpen && deptInfo ? (
        <NodeDepartmentPicker
          cfg={cfg}
          networkId={cfg.networkId || controlSession?.network_id || fallbackNetworkId || ''}
          nodeId={deptInfo.nodeId}
          org={deptInfo.org}
          departmentId={deptInfo.departmentId}
          onClose={() => setDeptPickerOpen(false)}
          onResult={(key, detail) => {
            setDeptPickerOpen(false);
            if (!key) {
              setDeptNote(t('nodeDepartment.saved'));
              // 重新取一次归属，侧栏分组也会随之变化（不靠本地猜测）。
              void fetchHubNodes(cfg, { light: true }).then(r => {
                const n = (r.nodes ?? []).find((x: any) => x.node_id === deptInfo.nodeId);
                setDeptInfo(prev => prev ? { ...prev, departmentId: n?.department_id ?? null, label: departmentDisplayLabel(prev.org, n?.department_id ?? null, t('nodeDepartment.unassigned')) } : prev);
              }).catch(() => {});
              return;
            }
            setDeptNote(detail ? `${t(key)}（Hub：${detail}）` : t(key));
            setInfoOpen(true);
          }}
        />
      ) : null}
      {ownerPickerOpen && ownerInfo && ownerInfo.nodeId ? (
        <NodeOwnerPickerModal
          cfg={cfg}
          networkId={ownerInfo.networkId}
          nodeId={ownerInfo.nodeId}
          ownerUserId={ownerInfo.ownerUserId}
          humans={ownerInfo.humans}
          onClose={() => {
            setOwnerPickerOpen(false);
            if (ownerReturnInfoRef.current) {
              ownerReturnInfoRef.current = false;
              setInfoOpen(true);
            }
          }}
          onSaved={(nextOwnerUserId, displayLabel) => {
            setOwnerPickerOpen(false);
            setOwnerInfo(prev => prev ? { ...prev, ownerUserId: nextOwnerUserId, label: displayLabel } : prev);
            setOwnerNote(t('nodePerm.simple.saved'));
            const refreshCfg = ownerInfo.networkId && ownerInfo.networkId !== cfg.networkId ? { ...cfg, networkId: ownerInfo.networkId } : cfg;
            void fetchHubNode(refreshCfg, { nodeId: ownerInfo.nodeId!, force: true }).catch(() => {});
            if (ownerReturnInfoRef.current) {
              ownerReturnInfoRef.current = false;
              setInfoOpen(true);
            }
          }}
        />
      ) : null}
      {fedModalOpen && fedInfo ? (
        <NodeFederationModal
          cfg={fedInfo.networkId && fedInfo.networkId !== cfg.networkId ? { ...cfg, networkId: fedInfo.networkId } : cfg}
          networkId={fedInfo.networkId}
          alias={alias}
          initialPeers={fedInfo.peers}
          onPeersUpdated={(nextPeers, saved) => {
            setFedInfo(prev => (prev ? { ...prev, peers: nextPeers } : prev));
            if (saved) setFedNote(t('federation.nodeRouteSaved'));
          }}
          onClose={() => {
            setFedModalOpen(false);
            if (fedReturnInfoRef.current) {
              fedReturnInfoRef.current = false;
              setInfoOpen(true);
            }
          }}
        />
      ) : null}
      {agyLoginOpen ? (
        <AgyLoginCard
          cfg={cfg}
          nodeId={agyDialog.nodeId}
          alias={alias}
          loginState={agyLoginState}
          account={agyAccount.account}
          hideTrigger
          open={agyLoginOpen}
          onClose={agyDialog.close}
          onDone={() => {
            if (effectiveScopeRef.current !== effectiveScope) return;
            if (agySnapshot) setAgySwitch({ scope: effectiveScope, observedAt: agySnapshot.observed_at });
            const wantedId = agyDialog.nodeId;
            void fetchHubNode(cfg, wantedId ? { nodeId: wantedId, force: true } : { alias, force: true }).then(({ node: n }) => {
              if (n && effectiveScopeRef.current === effectiveScope && (!wantedId || n.node_id === wantedId)) {
                setAgyNodeInfo({
                  scope: effectiveScope,
                  alias,
                  capable: hasAgyLoginCapability(n, null),
                  state: normalizeAgyLoginState(n.agy_login_state ?? n.config_snapshot?.agy_login_state),
                  nodeId: n.node_id ?? null,
                  quota: extractAgyQuota(n),
                });
              }
            }).catch(() => {});
            setControlAttempt(n => n + 1);
          }}
        />
      ) : null}
      {codexCapable && codexNodeId ? (
        <CodexLoginModal
          cfg={cfg}
          nodeId={codexNodeId}
          alias={alias}
          loginState={codexProjection.state}
          open={codexLoginOpen}
          onClose={() => setCodexLoginOpen(false)}
          onDone={() => {
            setCodexLoginOpen(false);
            void fetchHubNode(cfg, { nodeId: codexNodeId, force: true }).then(({ node: n }) => {
              if (n) {
                setCodexNodeInfo({
                  alias,
                  node: {
                    node_id: n.node_id,
                    runtime: n.runtime,
                    codex_login_capable: n.codex_login_capable,
                    codex_login_state: n.codex_login_state,
                    codex_account: n.codex_account,
                    codex_quota: n.codex_quota,
                    codex_provider_switch_capable: n.codex_provider_switch_capable,
                    codex_model_source: n.codex_model_source,
                    codex_models: n.codex_models,
                    codex_model_efforts: n.codex_model_efforts,
                    viewer_can: n.viewer_can,
                    config_snapshot: n.config_snapshot,
                  },
                });
              }
            }).catch(() => {});
            void loadScopedNodeConfig({ force: true, nodeIdOverride: codexNodeId });
            setControlAttempt(n => n + 1);
          }}
        />
      ) : null}
      {showModelInfo && codexSourceProjection.isCodex && codexNodeId ? (
        <CodexModelSourcePicker
          visible={codexSourcePickerOpen}
          desktop={desktop}
          safeBottom={composerInset}
          cfg={cfg}
          nodeId={codexNodeId}
          projection={codexSourceProjection}
          effectiveModel={codexDisplayedModel}
          officialModels={codexOfficialModels}
          codexQuota={codexQuota}
          rawQuota={codexRawQuota}
          authorized={canSwitchCodexSource}
          canManageHubProviders={canManageCodexHubProviders}
          initialFocusGroup={codexSourcePickerFocus}
          effortPending={codexWrite.pending}
          officialModelWarning={persistentSelected ? model => effortCatalog[model] && !effortCatalog[model].includes('persistent')
            ? t('chat.persist.incompatible') : null : undefined}
          renderEffort={effortView && showSourceEffort ? locked => (
            <CodexComposerEffort key={codexSourceScopeKey} write={codexWrite} id="codex-source-effort" view={effortView}
              model={effortModel} entries={effortEntries} previous={codexPrevious}
              hot={effortView.codex_hot_config_capable === true || effortNode?.codex_hot_config_capable === true}
              disabled={locked || !canSwitchCodexSource || nodeWriteBlocked} />
          ) : undefined}
          externalWriteLocked={nodeWriteBlocked}
          onOpenHubProviders={onOpenHubProviders}
          onSwitchOfficialModel={handleSwitchCodexOfficialModel}
          readSnapshot={readCodexSourceSnapshot}
          onConfirmed={onCodexSourceConfirmed}
          returnFocusSelector={codexSourceReturnSelector}
          onClose={() => setCodexSourcePickerOpen(false)}
        />
      ) : null}
      {grokCapable && grokNodeId ? (
        <GrokLoginModal
          key={grokBaseScope}
          cfg={cfg}
          nodeId={grokNodeId}
          alias={alias}
          loginState={grokProjection.state}
          account={grokProjection.account}
          desktop={desktop}
          open={grokLoginOpen}
          returnFocusSelector={
            grokLoginEntry === 'info'
              ? '[data-testid="chat-info-row-grokLogin"]'
              : '[data-testid="chat-grok-login-banner-action"]'
          }
          successFocusSelector={
            grokLoginEntry === 'info'
              ? '[data-testid="chat-info-row-grokLogin"]'
              : '[data-testid="chat-header-identity"], [data-testid="chat-header-title"]'
          }
          onClose={() => {
            setGrokLoginOpen(false);
          }}
          onDone={() => {
            const doneCfg = cfg;
            const doneAlias = alias;
            const doneNodeId = grokNodeId;
            const doneScope = grokScopeRef.current.scopeKey;
            const doneGen = grokReqGenRef.current;
            setGrokLoginOpen(false);
            void fetchHubNode(doneCfg, { nodeId: doneNodeId, force: true }).then(({ node: n }) => {
              if (
                grokReqGenRef.current !== doneGen
                || grokScopeRef.current.scopeKey !== doneScope
                || (grokScopeRef.current.nodeId && grokScopeRef.current.nodeId !== doneNodeId)
              ) {
                return;
              }
              if (n && n.node_id === doneNodeId) {
                setGrokNodeInfo({
                  scopeKey: grokConfigScopeKey(doneCfg, n.node_id, doneAlias),
                  alias: doneAlias,
                  nodeId: n.node_id,
                  node: {
                    node_id: n.node_id,
                    runtime: n.runtime,
                    grok_login_capable: n.grok_login_capable,
                    grok_login_state: n.grok_login_state,
                    grok_account: n.grok_account,
                    grok_quota: n.grok_quota,
                    grok_hot_config_capable: n.grok_hot_config_capable,
                    grok_hot_model_capable: n.grok_hot_model_capable,
                    grok_model_switch: n.grok_model_switch,
                    grok_reasoning_effort_switch: n.grok_reasoning_effort_switch,
                    grok_models: n.grok_models,
                    grok_model_efforts: n.grok_model_efforts,
                    grok_model_contexts: n.grok_model_contexts,
                    config_snapshot: n.config_snapshot,
                  },
                });
              }
            }).catch(() => {});
            void loadScopedNodeConfig({ force: true, nodeIdOverride: doneNodeId });
            setControlAttempt(n => n + 1);
          }}
        />
      ) : null}
      {forkOpenScope === composerModelScope ? <ChatForkPalette cfg={cfg} alias={alias} onChat={onOpenSenderChat} onClose={() => setForkOpenScope(null)} /> : null}
    </KeyboardAvoidingView>
  );
}

/**
 * 桌面端悬停气泡时的一对小按钮:复制 +「⋯ 更多操作」。「⋯」打开的就是右键那份锚定菜单,落在按钮正下方 ——
 * 右键不是唯一入口(触控板用户、不知道能右键的人都找得到)。`side` 决定贴气泡哪一边(与头像相反的那边)。
 */
function MessageHoverActions({ side, styles, onCopy, onMore }: {
  side: 'sent' | 'reply';
  styles: ReturnType<typeof makeStyles>;
  onCopy: () => void;
  onMore: (at: { x: number; y: number }) => void;
}) {
  const { colors } = useChatTheme();
  const moreRef = useRef<any>(null);
  const more = () => {
    const r = moreRef.current?.getBoundingClientRect?.();
    onMore(r ? { x: r.left, y: r.bottom + 4 } : { x: 0, y: 0 });
  };
  return (
    <View style={[styles.hoverActions, side === 'sent' ? styles.copyHoverSent : styles.copyHoverReply]} testID="message-hover-actions">
      <Pressable accessibilityLabel={t('chat.copy')} hitSlop={6} onPress={onCopy} style={({ pressed }) => [styles.copyHover, pressed && { opacity: 0.6 }]}>
        <Ionicons name="copy-outline" size={14} color={colors.textMuted} />
      </Pressable>
      <Pressable ref={moreRef} accessibilityLabel={t('chat.more')} testID="message-hover-more" hitSlop={6} onPress={more} style={({ pressed }) => [styles.copyHover, pressed && { opacity: 0.6 }]}>
        <Ionicons name="ellipsis-horizontal" size={14} color={colors.textMuted} />
      </Pressable>
    </View>
  );
}

const HEADER_MORE_WIDTH = 36;

// Bubble-chain layout comes from bubble-layout.ts (shared with DmChatScreen, run through Yoga by
// bubble-layout.test.ts); this file adds the paint.
const makeStyles = (colors = appColors, mode = themeMode(), B = bubbleLayout()) =>
  StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  historySkeleton: { flex: 1, justifyContent: 'flex-end', padding: spacing.lg, gap: spacing.md },
  skeletonBubble: { height: 36, borderRadius: radius.surface, backgroundColor: colors.subtleFill },
  loadRetry: { alignSelf: 'center', marginTop: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: colors.subtleFill },
  loadRetryText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.bg,
  },
  // Reserve the 44px hit target before usage data arrives, so the first message stays put.
  headerDesktop: { paddingVertical: spacing.sm, minHeight: 44 + 2 * spacing.sm + StyleSheet.hairlineWidth },
  headerMobile: {
    minHeight: PHONE_HEADER_MIN_HEIGHT,
    gap: PHONE_HEADER_GAP,
    paddingHorizontal: PHONE_HEADER_PAD_X,
    paddingVertical: 6,
  },
  // 桌面与移动整窗暖光（chat-glow.ts / MobileWindowGlow）：头部和输入区外围透明，让光透出来；卡片本身仍是实底。
  headerOverGlow: { backgroundColor: 'transparent' },
  headerBorderOverGlow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border + 'B3' },
  backBtn: { width: 32, height: 32, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center' },
  backBtnMobile: { width: Math.max(PHONE_HEADER_TOUCH_MIN, ds(PHONE_HEADER_TOUCH_MIN)), height: Math.max(PHONE_HEADER_TOUCH_MIN, ds(PHONE_HEADER_TOUCH_MIN)), flexShrink: 0 },
  title: { color: colors.text, fontSize: 16, fontWeight: '600' },
  titleMobile: { fontSize: PHONE_HEADER_TITLE_SIZE, lineHeight: PHONE_HEADER_TITLE_LINE_HEIGHT, fontWeight: '600' },
  subtitle: { color: colors.running, fontSize: 11, marginTop: 1 },
  subtitleMobile: { fontSize: PHONE_HEADER_SUBTITLE_SIZE, lineHeight: PHONE_HEADER_SUBTITLE_LINE_HEIGHT, marginTop: 0 },
  subtitleRow: { flexDirection: 'row', alignItems: 'center', minWidth: 0, marginTop: 1 },
  subtitleRowMobile: { marginTop: 2 },
  subtitleDesc: { flex: 1, minWidth: 0, fontSize: 11 },
  subtitleDescCentered: { flexShrink: 1, minWidth: 0, fontSize: 11 },
  // The single ⋯: a 36 dp target flush with the right padding on desktop; 44×44 on phone (#6149).
  headerMore: { width: 36, height: ds(34), borderRadius: radius.item, alignItems: 'center', justifyContent: 'center' },
  headerMoreMobile: { width: Math.max(PHONE_HEADER_TOUCH_MIN, ds(PHONE_HEADER_TOUCH_MIN)), height: Math.max(PHONE_HEADER_TOUCH_MIN, ds(PHONE_HEADER_TOUCH_MIN)), flexShrink: 0 },
  headerFocused: { borderWidth: 1.5, borderColor: colors.accent },
  listViewport: { flex: 1, position: 'relative' },
  headerScrollFade: { position: 'absolute', top: 0, left: 0, right: 0, height: 10, zIndex: 2 },
  // Model id chip: secondary, one line, never steals width from the name column.
  // #4130 follow-up：模型命令面板贴着输入卡片上沿浮出（OpenCode 风格），
  // 桌面挂在 desktopComposerWrap、手机挂在输入行 + 模型行所在块的上方。
  composerPaletteAnchor: { position: 'absolute', left: 0, right: 0, bottom: '100%', zIndex: 9999, elevation: 14, alignItems: 'center', paddingHorizontal: COMPOSER_CARD_INSET, paddingBottom: 8 },
  composerSuggestAnchor: { position: 'absolute', left: 0, right: 0, bottom: '100%', zIndex: 9998, elevation: 13, alignItems: 'flex-start', paddingHorizontal: COMPOSER_CARD_INSET, paddingBottom: 8 },
  // Keep one continuous surface under the controls, including the bottom
  // inset. No clipping: suggestions and the model picker open above it.
  composerFooterBlock: {
    position: 'relative', backgroundColor: colors.card, borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet, ...shadowOnly('raised'),
  },
  // The model toolbar starts at the footer edge when parallel sessions are off.
  // Keep its 44pt targets clear of the input row and the bottom gesture inset.
  composerModelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md },
  composerModelLeft: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  composerTurnInline: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 0 },
  composerTurnRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', columnGap: spacing.xs, paddingHorizontal: spacing.md },
  mobileTurnAction: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44, paddingHorizontal: spacing.xs },
  mobileTurnLabel: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  composerTurnAction: { flexDirection: 'row', alignItems: 'center', gap: ds(3), height: ds(26), paddingHorizontal: spacing.sm, borderRadius: radius.pill, backgroundColor: colors.subtleFill, flexShrink: 0 },
  composerTurnActionText: { fontSize: 11, lineHeight: 14, color: colors.textSecondary },
  composerModelTouch: { minHeight: 44, minWidth: 44, justifyContent: 'center', flexShrink: 1 },
  composerModelIcon: { width: 18, height: 18, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  composerModelPill: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1, minWidth: 0, minHeight: 32, paddingHorizontal: spacing.xs },
  composerModelPillText: { fontSize: 13, lineHeight: 18, fontWeight: weight.medium, color: colors.textSecondary, flexShrink: 1, minWidth: 0 },
  composerVariantTouch: { minHeight: 44, minWidth: 44, justifyContent: 'center', flexShrink: 0 },
  composerVariantPill: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0, height: 32, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.subtleFill },
  composerVariantPillText: { fontSize: ds(13), lineHeight: 18, fontWeight: '500', color: colors.text },
  composerPillMuted: { color: colors.textSecondary },
  mobileVariantStatusRow: { paddingHorizontal: spacing.md, marginBottom: spacing.xs },
  variantInlineStatusBtn: { minHeight: 32, paddingHorizontal: 8, borderRadius: radius.item, justifyContent: 'center', alignSelf: 'flex-start' },
  variantInlineStatusText: { fontSize: ds(12), lineHeight: 16, color: colors.textSecondary },
  // 头像+名字这一整块现在是一个可点的整体（见 chat-header-identity）：行容器接过原来
  // headerTitleCol 的 flex:1，自己内部再给名字列同样的 flex:1，布局比例和点不动时完全一样。
  headerIdentity: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1, minWidth: 0, borderRadius: radius.item },
  headerIdentityMobile: { gap: PHONE_HEADER_IDENTITY_GAP },
  headerIdentitySplit: { minHeight: 44, gap: 10, marginLeft: 4 },
  splitStatusDot: { width: 6, height: 6, borderRadius: radius.pill, marginRight: 5, flexShrink: 0 },
  headerIdentityCentered: { justifyContent: 'center' },
  headerTitleCol: { flex: 1, minWidth: 0 },
  headerTitleColCentered: { flexGrow: 0, flexShrink: 1, minWidth: 0 },
  headerTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 },
  beginning: {
    color: colors.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginVertical: spacing.md,
  },
  recalledRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  recalledText: { color: colors.textMuted, fontSize: 12 },
  recalledAction: { color: colors.accent, fontSize: 12, fontWeight: '500' },
  bubbleWrap: { marginBottom: spacing.lg, gap: spacing.xs },
  // app#166 —— 搜索定位后的临时高亮(2 s)
  bubbleHighlight: { backgroundColor: colors.accent + '22', borderRadius: radius.bubble, marginHorizontal: -spacing.xs, paddingHorizontal: spacing.xs },
  searchPanel: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, backgroundColor: colors.card, maxHeight: 320 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  searchInput: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: 6, paddingHorizontal: spacing.sm, backgroundColor: colors.bg, borderRadius: radius.control },
  searchCount: { color: colors.textMuted, fontSize: 12, minWidth: 36, textAlign: 'center' },
  searchNav: { paddingHorizontal: 4, paddingVertical: 4 },
  searchClose: { color: colors.accent, fontSize: 14 },
  searchHint: { color: colors.textMuted, fontSize: 12, paddingHorizontal: spacing.md, paddingBottom: spacing.sm, flexShrink: 1 },
  searchStateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  searchAction: { color: colors.accent, fontSize: 13, paddingHorizontal: spacing.sm },
  searchResults: { maxHeight: 240 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  resultRowCurrent: { backgroundColor: colors.accent + '14' },
  resultMeta: { color: colors.textMuted, fontSize: 11 },
  resultMetaRow: { marginBottom: 2 },
  resultSnippet: { color: colors.text, fontSize: 13 },
  messagePair: B.messagePair,
  messageRow: B.messageRow,
  sentRow: B.sentRow,
  foreignRow: B.replyRow,
  replyRow: B.replyRow,
  messageContent: B.messageContent,
  sentContent: B.sentContent,
  // #683: the author line is a row (ChatMetaLine) — name shrinks, time never does; the row carries the margin.
  messageAuthor: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
  authorRow: { marginBottom: 3 },
  bubblePressable: B.bubblePressable,
  // 2026-09-29:日期 / 时间分隔做成一枚小胶囊,不再是一行裸字。
  // #683(iOS「09:0」):胶囊是 View,时间 Text 在里面带按自身字符串算出的宽度下限(ChatTimePill)——
  // 不再是「Text 自己的测量宽度 = 盒子宽度」,测量短几个点也裁不掉最后一位。
  timePill: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: colors.subtleFill,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  timePillText: { color: colors.textMuted, fontSize: 11 },
  // 极简:气泡不描边。我发出的用 bubbleMine(#545 晴蓝实底),回复用卡片色——靠底色区分,不靠边框。
  bubble: { ...B.bubble, backgroundColor: colors.bubbleMine, borderRadius: radius.bubble },
  replyBubble: { ...B.replyBubble, backgroundColor: colors.card },
  // 本 agent 发给别的节点：发送侧、浅色强调底（气泡不描边，theme-minimal），正文用普通字色（不是「我」的实底蓝）。
  agentSentBubble: { backgroundColor: colors.card },
  replyBubbleDesktop: B.replyBubbleDesktop,
  bubbleText: { color: colors.text, fontSize: 14, lineHeight: 22 },
  // 微信式引用:气泡下方一条灰底小字「作者: 内容」(单行省略)
  quoteChip: { ...B.quoteChip, borderLeftColor: colors.border },
  quoteChipSent: B.quoteChipSent,
  quoteChipReply: B.quoteChipReply,
  quoteChipText: { color: colors.textMuted, fontSize: 12, lineHeight: 16 },
  // 输入框上方的「正在引用」条
  quoteStrip: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.md, marginTop: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: 6, backgroundColor: colors.border + '55', borderRadius: radius.item },
  quoteStripBar: { width: 3, alignSelf: 'stretch', borderRadius: radius.pill, backgroundColor: colors.accent },
  quoteStripText: { flex: 1, color: colors.textMuted, fontSize: 12 },
  quoteStripClose: { padding: 2 },
  restoredNote: { color: colors.textMuted, fontSize: 10, marginTop: 2, alignSelf: 'flex-end' },
  deliveredMark: { color: colors.textSecondary, fontSize: 11, marginTop: 2, alignSelf: 'flex-end' },
  pendingMark: { color: colors.textSecondary, fontSize: 11, alignSelf: 'flex-end' },
  typingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  typingText: { color: colors.textMuted, fontSize: 12 },
  attachmentLine: { color: colors.accent, fontSize: 12, marginTop: spacing.xs },
  attachOnlyTop: { marginTop: -spacing.sm },
  attachmentImage: { alignItems: 'flex-start' },
  thumb: {
    width: 180,
    height: 180,
    borderRadius: radius.thumb, overflow: 'hidden',
    marginTop: spacing.sm,
    backgroundColor: colors.inputBg,
  },
  // round-2 长按动作菜单(底部 action sheet)
  menuBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  actionSheet: {
    maxHeight: '85%',
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.surface,
    borderTopRightRadius: radius.surface,
    paddingBottom: spacing.xl,
    overflow: 'hidden',
    ...elevated('floating', 'top'),
  },
  actionItem: { paddingVertical: spacing.lg, alignItems: 'center' },
  actionItemPressed: { backgroundColor: colors.inputBg },
  actionText: { color: colors.text, fontSize: 16 },
  actionDanger: { color: colors.failed },
  // 0.2.78 桌面端:菜单落在光标处(微信桌面端形状),左对齐、行更紧。
  menuBackdropAnchored: { flex: 1, backgroundColor: 'transparent' },
  actionMenuDesktop: {
    position: 'absolute',
    width: 180,
    backgroundColor: colors.card,
    borderRadius: radius.control,
    paddingVertical: spacing.xs,
    overflow: 'hidden',
    ...elevated('floating'),
  },
  actionItemDesktop: { paddingVertical: 9, paddingHorizontal: spacing.md, alignItems: 'flex-start' },
  // 组与组之间是一段留白(不是发丝线),危险动作因此够不着常用动作。
  actionGroupGap: { height: spacing.sm, backgroundColor: colors.bg },
  // 放大阅读
  expandBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  expandPanel: { width: 760, maxWidth: '96%', height: '86%', borderRadius: radius.surface, backgroundColor: colors.card, overflow: 'hidden', ...elevated('floating') },
  expandHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  expandTitle: { flex: 1, minWidth: 0, color: colors.text, fontSize: 15, fontWeight: '600' },
  expandScroll: { flex: 1 },
  expandContent: { padding: spacing.lg },
  expandCopy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  expandCopyText: { color: colors.textSecondary, fontSize: 13 },
  // 多选
  selectRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  selectRowInteractive: { borderRadius: radius.control, paddingVertical: 4, paddingHorizontal: 4, marginHorizontal: -4 },
  selectRowHover: { backgroundColor: colors.rowHover },
  selectRowChecked: { backgroundColor: mixHex(colors.bg, colors.accent, 0.08) },
  selectBoxWrap: { paddingLeft: spacing.xs, paddingTop: 10 },
  selectBox: { width: 20, height: 20, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  selectBoxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  selectBody: { flex: 1, minWidth: 0 },
  selectionBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  selectionCancel: { paddingVertical: spacing.xs, paddingRight: spacing.sm },
  selectionCancelText: { color: colors.textSecondary, fontSize: 14 },
  selectionActions: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.md },
  selectionAction: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radius.item },
  selectionHint: { color: colors.textMuted, fontSize: 12 },
  plusPanel: { backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  albumHint: { color: colors.textSecondary, fontSize: 12, textAlign: 'center', paddingHorizontal: 10, marginVertical: 6 },
  plusGrid: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  plusCell: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  plusCellIcon: { width: 48, height: 48, borderRadius: radius.surface, backgroundColor: colors.subtleFill, alignItems: 'center', justifyContent: 'center' },
  plusCallIcon: { backgroundColor: colors.tonalBg },
  plusMini: { width: 32, height: 32, backgroundColor: 'transparent' },
  plusCellBtw: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  plusCellLabel: { color: colors.textSecondary, fontSize: 12 },
  forwardBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  forwardPanel: { width: 360, maxWidth: '92%', maxHeight: '100%', borderRadius: radius.surface, backgroundColor: colors.card, padding: spacing.lg, ...elevated('floating') },
  forwardTitle: { color: colors.text, fontSize: 17, fontWeight: '600', marginBottom: spacing.md },
  forwardSearch: { color: colors.text, backgroundColor: colors.inputBg, borderRadius: radius.control, paddingHorizontal: spacing.md, paddingVertical: 10, marginBottom: spacing.sm },
  forwardList: { maxHeight: 400, flexShrink: 1 },
  forwardTarget: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.sm, borderRadius: radius.item },
  forwardAlias: { flex: 1, minWidth: 0, color: colors.text, fontSize: 14, fontWeight: '600' },
  forwardEmpty: { color: colors.textMuted, textAlign: 'center', paddingVertical: spacing.xl },
  actionSep: { height: 1, backgroundColor: colors.border },
  // round-3 回到最新 pill
  // 拖文件进聊天区时整格一层虚线框 + 提示(不拦事件,drop 由 document 上的监听处理)。
  dropOverlay: { position: 'absolute', top: spacing.sm, left: spacing.sm, right: spacing.sm, bottom: spacing.sm, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.accent, borderRadius: radius.control, backgroundColor: colors.bg + 'E6', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  dropOverlayText: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  jumpWrap: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: 84, alignItems: 'center', zIndex: 5 },
  jumpPill: {
    backgroundColor: colors.card,
    borderRadius: radius.pill,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    ...elevated('floating'),
  },
  jumpPillText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  // 复制消息:桌面端悬停气泡时的右上角小按钮 + 底部「已复制」提示
  replyPressable: B.replyPressable,
  // #499 到期提醒气泡下的「查看任务 ›」,与私信气泡(DmChatScreen.taskLink)同一个样子。
  taskLink: { alignSelf: 'flex-start', marginTop: spacing.xs, minHeight: 24, justifyContent: 'center' },
  taskLinkText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  // 复制 + ⋯ 两个 24px 圆钮排成一行,整行挂在气泡上沿外侧(MessageHoverActions)。
  hoverActions: { position: 'absolute', top: -10, zIndex: 2, flexDirection: 'row', gap: 4 },
  copyHover: { width: 24, height: 24, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  copyHoverSent: { left: -12 },
  copyHoverReply: { right: -12 },
  copiedToast: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.card, ...elevated('floating') },
  copiedToastText: { color: colors.text, fontSize: 12 },
  attachPreviewList: { maxHeight: 112, paddingVertical: spacing.xs },
  // 多图草稿条(微信式):计数 + 原图开关一行,下面横向缩略图,每张右上 ✕、左下序号。
  draftStrip: { paddingTop: spacing.xs, paddingHorizontal: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  draftStripHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  albumSummary: { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, alignItems: 'center', columnGap: 10 },
  draftStripActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  draftHeaderEditBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.tonalBg },
  draftHeaderEditText: { color: colors.accent, fontSize: 12, fontWeight: '600' },
  draftCount: { color: colors.textSecondary, fontSize: 12 },
  originalToggle: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  originalBox: { width: 15, height: 15, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.textMuted, alignItems: 'center', justifyContent: 'center' },
  originalBoxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  originalLabel: { color: colors.text, fontSize: 12 },
  draftStripRow: { gap: 8, paddingTop: 6, paddingBottom: spacing.xs, paddingRight: 6 },
  draftThumbWrap: { width: 64, height: 64, borderRadius: radius.thumb, overflow: 'visible' },
  draftThumbTooBig: { borderWidth: 2, borderColor: colors.failed, borderRadius: radius.thumb },
  draftThumb: { width: 64, height: 64, borderRadius: radius.thumb, backgroundColor: colors.inputBg },
  draftIndex: { position: 'absolute', left: 3, bottom: 3, minWidth: 16, height: 16, borderRadius: radius.pill, paddingHorizontal: 3, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  draftIndexText: { color: colors.onAccent, fontSize: 10, fontWeight: '600' },
  draftEdit: { position: 'absolute', right: 2, bottom: 2, width: 24, height: 24, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.74)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.45)', alignItems: 'center', justifyContent: 'center' },
  draftTooBigTag: { position: 'absolute', left: 0, right: 0, top: 22, alignItems: 'center' },
  draftTooBigText: { color: '#fff', backgroundColor: colors.failed, fontSize: 10, paddingHorizontal: 3, borderRadius: radius.mark, overflow: 'hidden' },
  draftRemove: { position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.65)', alignItems: 'center', justifyContent: 'center' },
  draftRemoveText: { color: '#fff', fontSize: 10, lineHeight: 12 },
  draftFileChip: { width: 120, height: 64, borderRadius: radius.thumb, padding: 6, justifyContent: 'center', backgroundColor: colors.inputBg, borderWidth: 1, borderColor: colors.border },
  originProbe: { position: 'absolute', left: 0, top: 0, width: 0, height: 0 },
  composerNotice: { alignSelf: 'center', marginVertical: 4, paddingVertical: 5, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.card, maxWidth: '92%', ...elevated('floating') },
  composerNoticeText: { color: colors.text, fontSize: 12 },
  providerNotice: { width: 312, maxWidth: '100%', paddingHorizontal: spacing.lg, paddingVertical: 2, borderRadius: radius.bubble, backgroundColor: colors.card },
  providerReply: { paddingVertical: 2 },
  // 多图气泡:3 列方格(微信式),每格 84,间距 4
  imageGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: spacing.sm, maxWidth: 3 * 84 + 2 * 4 },
  gridCell: { width: 84, height: 84, borderRadius: radius.thumb, overflow: 'hidden', backgroundColor: colors.inputBg },
  gridCellFailed: { borderWidth: 2, borderColor: colors.failed },
  gridImage: { width: 84, height: 84 },
  gridOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', gap: 2 },
  gridOverlayFailed: { backgroundColor: 'rgba(160,20,20,0.55)' },
  gridOverlayText: { color: '#fff', fontSize: 10, textAlign: 'center' },
  gridRemove: { position: 'absolute', top: 2, right: 2, width: 18, height: 18, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center' },
  gridRemoveText: { color: '#fff', fontSize: 10, lineHeight: 12 },
  uploadErrorText: { color: colors.failed, fontSize: 11, textAlign: 'right', marginBottom: 2 },
  attachPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 3,
  },
  attachName: { color: colors.textSecondary, fontSize: 12, flexShrink: 1 },
  attachIndex: { color: colors.textMuted, fontSize: 10, marginLeft: 'auto' },
  attachRemove: { color: colors.textMuted, fontSize: 14 },
  failedMark: { color: colors.failed, fontSize: 11, alignSelf: 'flex-end', fontWeight: '600' },
  failReasonText: { color: colors.failed, fontSize: 11, textAlign: 'right', marginTop: 2 },
  // 左列:⤢(顶)+ 🎤/⌨(底);stretch 到整行高度,⤢ 才能落在左上角。
  inputLeftCol: { alignSelf: 'stretch', justifyContent: 'space-between', alignItems: 'center' },
  draftAddTile: { width: 64, height: 64, borderRadius: radius.thumb, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  // alignItems is set inline from composerRowAlign(): 'center' for one line / voice mode,
  // 'flex-end' (WeChat: buttons stay by the last line) once the input is multi-line.
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    paddingTop: spacing.sm,
  },
  inputSurface: {
    position: 'absolute', top: spacing.xs, left: spacing.sm, right: spacing.sm,
    borderRadius: radius.sheet, backgroundColor: mode === 'dark' ? colors.rowActive : colors.card,
    ...shadowOnly('raised'),
    borderWidth: 1, borderColor: 'transparent',
  },
  composerDivider: {
    height: 6,
    alignItems: 'center',
    justifyContent: 'center',
    // 透明：桌面聊天页底色带角落光斑，实底会在输入卡片上方切出一条横带（#1536 CI 截图）。
    backgroundColor: 'transparent',
    cursor: 'ns-resize',
    // 分隔条本身不可选(拖拽期间整页禁选由 lockDocumentSelection 负责)。
    userSelect: 'none',
  } as any,
  composerDividerGrip: { width: 36, height: 3, borderRadius: radius.pill, backgroundColor: colors.border },
  // 桌面:模型 + 档位两个下拉控件，外层按钮 ≥44×44（marginVertical:-5 保持工具栏严格 38 高与录音条齐平），视觉胶囊高 30/圆角 15/内距 10/间距 8（#6159）。
  desktopPillTouch: { minHeight: 44, minWidth: 44, marginVertical: -5, justifyContent: 'center', flexShrink: 1 },
  desktopVariantTouch: { minHeight: 44, minWidth: 44, marginVertical: -5, justifyContent: 'center', flexShrink: 0 },
  desktopModelPill: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: 220, flexShrink: 1, minWidth: 0, height: 30, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.subtleFill },
  desktopChipHover: { backgroundColor: colors.rowHover },
  desktopModelPillText: { fontSize: ds(13), lineHeight: 18, fontWeight: '500', color: colors.text, flexShrink: 1 },
  desktopVariantPill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.subtleFill },
  desktopVariantPillText: { fontSize: ds(13), lineHeight: 18, fontWeight: '500', color: colors.text },
  // 2026-09-29 Vincent 截图(0.2.137 Windows):输入区原是一整块贴边白板。现在是悬浮圆角卡片 ——
  // 左右下三边等距 COMPOSER_CARD_INSET,工具栏在卡片里;高度随内容长(composer-resize.ts)。
  desktopComposerWrap: { paddingHorizontal: COMPOSER_CARD_INSET, paddingBottom: COMPOSER_CARD_INSET, backgroundColor: 'transparent' },
  desktopComposer: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 4,
    overflow: 'hidden',
    ...elevated('raised'),
  },
  desktopInputMeasure: {
    position: 'absolute', left: 14, right: 14, top: 0, opacity: 0, pointerEvents: 'none',
    fontSize: 14, lineHeight: 21,
    whiteSpace: 'pre-wrap', wordBreak: 'break-word',
  } as any,
  desktopInput: {
    flex: 1,
    minHeight: 21,
    color: colors.text,
    fontSize: 14,
    lineHeight: 21,
    padding: 0,
    textAlignVertical: 'top',
    outlineStyle: 'none',
  } as any,
  desktopToolbar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: 4, height: 38 },
  desktopToolbarSpacer: { flex: 1, minWidth: 0 },
  desktopToolButton: { width: 34, height: 34, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center', marginLeft: -6 },
  desktopEmojiButton: { width: 34, height: 34, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center' },
  // flexShrink + minWidth 0:右侧边栏展开后聊天区可能只有 ~430,这一行要能收窄(模型名截断),不能把 🎤 / 发送挤出去。
  desktopToolbarRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexShrink: 0 },
  priorityButton: { height: 28, borderRadius: radius.item, borderWidth: 1, borderColor: 'transparent', paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  priorityButtonActive: { borderColor: colors.failed, backgroundColor: colors.inputBg },
  priorityButtonText: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  priorityButtonTextActive: { color: colors.failed },
  mobilePriorityButton: { width: composerControlSize(uiScale().densityFactor), height: composerControlSize(uiScale().densityFactor), borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  mobilePriorityText: { color: colors.textMuted, fontSize: 15 },
  shortcutHint: { color: colors.textMuted, fontSize: 10 },
  headerFedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
    maxWidth: 168,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: mixHex(colors.card, colors.accent, 0.12),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: mixHex(colors.border, colors.accent, 0.35),
  },
  headerFedBadgeText: {
    color: colors.accent,
    fontSize: typeScale.caption,
    fontWeight: weight.medium,
    flexShrink: 1,
  },
  fedUpgradeBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: mixHex(colors.card, colors.accent, 0.10),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: mixHex(colors.border, colors.accent, 0.35),
  },
  fedUpgradeTitle: {
    color: colors.text,
    fontSize: typeScale.caption + 1,
    fontWeight: weight.strong,
  },
  fedUpgradeBody: {
    color: colors.textSecondary,
    fontSize: typeScale.caption,
    lineHeight: 17,
  },
  desktopSend: { flexDirection: 'row', gap: 5, minWidth: ds(72), height: ds(32), borderRadius: radius.pill, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  desktopSendDisabled: { backgroundColor: colors.subtleFill },
  desktopSendText: { color: colors.onAccent, fontSize: 13, fontWeight: '600' },
  input: {
    flex: 1,
    backgroundColor: 'transparent',
    ...(Platform.OS === 'web' ? { outlineStyle: 'solid' as const, outlineWidth: 0 } : {}),
    borderColor: 'transparent',
    borderWidth: COMPOSER_INPUT_BORDER,
    borderRadius: radius.control,
    paddingHorizontal: 0,
    // One line is exactly the row control height (the ⌨ / ＋ buttons): border + pad + line + pad + border.
    paddingVertical: composerInputPadY(composerControlSize(uiScale().densityFactor), COMPOSER_LINE_HEIGHT * uiScale().fontMultiplier),
    minHeight: composerControlSize(uiScale().densityFactor),
    color: colors.text,
    fontSize: 14,
    // composer-row-layout.ts COMPOSER_LINE_HEIGHT — the ⤢ threshold counts lines in this unit.
    lineHeight: 20,
    maxHeight: 120,
  },
  inputWrap: { flex: 1, justifyContent: 'flex-end' },
  // 撤掉 input 的 flex:1:输入框在列方向的 inputWrap 里,flexBasis 0 会被压扁。用 flex:-1 不用 flex:0 ——
  // web 上 flex:0 = `0 1 0%`(flex-zero-rule.test.ts);-1 两个引擎都是 `0 1 auto`。
  inputInWrap: { flex: -1, alignSelf: 'stretch' },
  sendTextDisabled: { color: colors.textMuted },
  codexBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    minHeight: 44,
    borderRadius: radius.surface,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  codexBannerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  codexBannerText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: 18,
    color: colors.text,
    fontWeight: '500',
  },
  codexBannerAction: {
    flexShrink: 0,
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codexBannerActionText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.onAccent,
  },
  grokBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 2,
    minHeight: 48,
    borderRadius: radius.surface,
    backgroundColor: colors.subtleFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  grokBannerActionHit: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});

const useStyles = chatStyles(({ colors, mode }) => makeStyles(colors, mode));
let appStyles = makeStyles();
onThemeChange(() => {
  appStyles = makeStyles();
});
