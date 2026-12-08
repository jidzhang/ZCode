import type { ModelUsageSummary, TodoItem, TurnId, UiSidebarPreference } from "@zcode/contracts";
import { getZCodeCopy } from "@zcode/i18n";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppView } from "./app-view.js";
import type { PromptInputEditor } from "./app-input-pane.js";
import { selectionCopyStatus, type SelectionCopyResult } from "./app-copy.js";
import { contextWindowForModel } from "./app-event-data.js";
import { useClipboardImagePaste } from "./app-clipboard-image.js";
import { useFileMentionController } from "./app-file-mentions.js";
import { useTuiKeyboardControls } from "./app-keyboard.js";
import { useTuiModeSwitcher } from "./app-mode.js";
import { createTuiPermissionRequester } from "./app-permission.js";
import { appendAgentResult, redactSensitivePromptForTranscript } from "./app-submit.js";
import { useSubmitValue } from "./app-submit-controller.js";
import { filterSlashCommands, reconcileSlashSelection } from "./app-input.js";
import { useEffortCommandController } from "./app-effort-command.js";
import { useInputHistory } from "./app-input-history.js";
import { useModeCommandController } from "./app-mode-command.js";
import { useModelCommandController } from "./app-model-command.js";
import { useSidebarController } from "./app-sidebar-layout.js";
import { createSelectionState } from "./app-selection-state.js";
import { resolveComposerSubmittedText } from "./app-submit-resolver.js";
import type {
  ApprovalPrompt,
  CacheStats,
  ContextUsage,
  DraftAttachment,
  Message,
  ModifiedFileStat,
  NetworkRequest,
  QueuedInput,
  SelectionState,
  SlashSelectionState,
} from "./app-model.js";
import { useTuiThemeSync } from "./app-theme-sync.js";
import type { TurnStartedFact } from "./app-events.js";
import { useSessionEventApplier } from "./app-session-event-handler.js";
import { useTuiWorkflowRuns } from "./app-workflow-controller.js";
import { useTuiApplyResult } from "./app-result.js";
import { useSubagents } from "./app-subagents.js";
import type { TuiOptions } from "./types.js";

/** 选区复制通知的自动消失延时;OpenCode 同款交互,足够读完一句话又不残留。 */
const COPY_NOTICE_MS = 2500;

type TuiAppProps = {
  copySelection: () => Promise<SelectionCopyResult>;
  hasCopyableSelection: () => boolean;
  options: TuiOptions;
  onExit: (code: number) => void;
};

export function TuiApp({
  copySelection,
  hasCopyableSelection,
  onExit,
  options,
}: TuiAppProps): React.ReactElement {
  // Startup sentinels are diagnostics, not user-visible transcript messages.
  const initialResult = options.initialResult;
  const initialLoginRequired = initialResult?.loginRequired ?? options.loginRequired ?? false;
  const initialLocale = options.locale ?? "en-US";
  const initialCopy = getZCodeCopy(initialLocale).tui;
  useTuiThemeSync(options);
  const [messages, setMessages] = useState<Message[]>(() =>
    initialResult
      ? appendAgentResult([], initialResult, { workspaceDirectory: options.workspaceDirectory })
      : [],
  );
  const [draft, setDraftState] = useState("");
  const [, setDraftAttachmentsState] = useState<DraftAttachment[]>([]);
  // busy 的事实来源是 core：本地提交窗口（submitIdleTurn 置位）∪ core 有非 controlOnly 的活动回合。
  // 修复原因：此前只看本地提交，FIFO 排队项 / 后台通知自行启动的回合 TUI 显示空闲，
  // Enter 会走空闲路径、Esc 找不到控制器（specs/tui-busy-steer-modifier.md 规则 10）。
  const [submitting, setBusy] = useState(false);
  const [coreTurnId, setCoreTurnId] = useState<TurnId | undefined>();
  const busy = submitting || coreTurnId !== undefined;
  const [mode, setMode] = useState(initialResult?.mode ?? options.initialMode ?? "build");
  const [model, setModel] = useState(initialResult?.model ?? options.initialModel ?? "unknown");
  const [thoughtLevel, setThoughtLevel] = useState(
    initialResult?.thoughtLevel ?? options.initialThoughtLevel ?? "",
  );
  const [locale, setLocale] = useState(initialLocale);
  const [lastEvent, setLastEvent] = useState("idle");
  const [lastError, setLastError] = useState<string | undefined>();
  const copy = useMemo(() => getZCodeCopy(locale), [locale]);
  const [loginRequired, setLoginRequired] = useState(initialLoginRequired);
  const [status, setStatus] = useState(
    initialResult?.selection?.prompt ??
      (initialLoginRequired ? initialCopy.loginRequired.status : initialCopy.status.ready),
  );
  const [statusDetails, setStatusDetails] = useState<string[]>([]);
  const [traceId, setTraceId] = useState<string | undefined>();
  const [activeTurnId, setActiveTurnId] = useState<TurnId | undefined>();
  // 启动即从完整模型清单推导真实窗口:会话启动没有事件携带 contextWindow,首轮
  // ModelComplete 之前侧栏分母只能靠 options.modelOptions(model.properties 真值,
  // 800K 等用户配置经 registry 解析后在这里),否则首屏显示未知、resume 旧会话
  // 还会被后续投影缺省污染。
  const initialContextWindow = contextWindowForModel(
    initialResult?.model ?? options.initialModel,
    initialResult?.modelOptions ?? options.modelOptions,
  );
  const [contextUsage, setContextUsage] = useState<ContextUsage>(
    initialContextWindow === undefined ? {} : { contextWindow: initialContextWindow },
  );
  const [cacheStats, setCacheStats] = useState<CacheStats | undefined>();
  const [usage, setUsage] = useState<ModelUsageSummary | undefined>();
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [networkRequests, setNetworkRequests] = useState<NetworkRequest[]>([]);
  const [modifiedFiles, setModifiedFiles] = useState<ModifiedFileStat[]>([]);
  const [liveModelText, setLiveModelText] = useState("");
  const [queuedInputs, setQueuedInputs] = useState<QueuedInput[]>([]);
  const [selection, setSelection] = useState<SelectionState | undefined>(() =>
    createSelectionState(initialResult?.selection),
  );
  const [slashSelection, setSlashSelection] = useState<SlashSelectionState | undefined>();
  const [approvalQueue, setApprovalQueue] = useState<ApprovalPrompt[]>([]);
  const [inputCursorToEndVersion, setInputCursorToEndVersion] = useState(0);
  // dwf 运行态镜像：共享 reducer 逐事件维护 + 冷启动一次性补种，无第二时钟。
  const workflowRuns = useTuiWorkflowRuns({ copy: copy.tui, options, setMessages });
  // useCallback 收敛引用:内联箭头会让 useSidebarController 的 toggleSidebar
  // 在每次渲染(每个按键/流式 token)重建,回调依赖均稳定,可保持引用不变。
  // oxlint 对 `options.persistSidebarPreference` 形式的依赖同时报 missing(options)
  // 与 unnecessary(options.o...)互相矛盾,解构出函数引用后依赖语义明确
  // (useSidebarController 的 onPreferenceChange 同款解法)。
  const { persistSidebarPreference } = options;
  const handleSidebarPreferenceChange = useCallback(
    (preference: UiSidebarPreference) => {
      // 写盘失败(配置文件损坏/只读 HOME/文件锁冲突)绝不能变成 unhandledRejection:
      // CLI 把未处理 rejection 视为致命(process-errors.ts),这里折进状态行,TUI 保持可用。
      // 内存偏好已切换不回滚;下次启动仍读旧值,写失败原因在状态行可见。
      void Promise.resolve(persistSidebarPreference?.(preference)).catch(
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          setStatus(copy.tui.sidebarPreference.persistFailed(message));
        },
      );
    },
    [copy, persistSidebarPreference, setStatus],
  );
  const sidebar = useSidebarController({
    initialPreference: options.sidebarPreference,
    // 持久化所有权留在 CLI(写用户级配置文件);TUI 只上报变化。
    onPreferenceChange: handleSidebarPreferenceChange,
  });
  const subagents = useSubagents(options);

  const abortControllerRef = useRef<AbortController | undefined>(undefined);
  // runtime FIFO 排队项的 AbortController（pendingInputId → controller）：启动时交接给 abortControllerRef，
  // 让 Esc 中止的是这条排队回合而不是早已结束的上一回合。
  const queuedTurnControllersRef = useRef(new Map<string, AbortController>());
  const activeQueuedTurnControllerRef = useRef<AbortController | undefined>(undefined);
  const draftRef = useRef("");
  const draftAttachmentsRef = useRef<DraftAttachment[]>([]);
  const inputEditorRef = useRef<PromptInputEditor | null>(null);
  const inputHistoryIndexRef = useRef(0);
  const inputHistoryDraftAttachmentsRef = useRef<DraftAttachment[] | undefined>(undefined);
  const inputHistoryDraftRef = useRef<string | undefined>(undefined);
  const nextAttachmentIdRef = useRef(1);
  const assistantMessageIdsByToolCallIdRef = useRef(new Map<string, string>());
  const modifiedFileToolCallIdsRef = useRef(new Set<string>());
  const toolNamesByIdRef = useRef(new Map<string, string>());

  const slashCommands = options.slashCommands ?? [];
  const [effortOptions, setEffortOptions] = useState<NonNullable<TuiOptions["effortOptions"]>>(
    () => initialResult?.effortOptions ?? options.effortOptions ?? [],
  );
  const filteredSlashCommands = useMemo(
    () => filterSlashCommands(draft, slashCommands),
    [draft, slashCommands],
  );
  const effortCommand = useEffortCommandController(draft, effortOptions);
  const modelCommand = useModelCommandController(draft, options);
  const modeCommand = useModeCommandController(draft);

  const setDraftAttachments = useCallback((action: React.SetStateAction<DraftAttachment[]>) => {
    const nextAttachments =
      typeof action === "function" ? action(draftAttachmentsRef.current) : action;
    draftAttachmentsRef.current = nextAttachments;
    setDraftAttachmentsState(nextAttachments);
  }, []);

  const setDraftValue = useCallback(
    (value: string) => {
      draftRef.current = value;
      setDraftState(value);
      setDraftAttachments((current) =>
        current.filter((attachment) => value.includes(attachment.placeholder)),
      );
      inputHistoryIndexRef.current = 0;
      inputHistoryDraftAttachmentsRef.current = undefined;
      inputHistoryDraftRef.current = undefined;
      const nextModelSelection = modelCommand.reconcileDraft(value);
      const nextEffortSelection = nextModelSelection
        ? undefined
        : effortCommand.reconcileDraft(value);
      const nextModeSelection =
        nextModelSelection || nextEffortSelection ? undefined : modeCommand.reconcileDraft(value);
      if (nextModelSelection) {
        effortCommand.setSelection(undefined);
        modeCommand.setSelection(undefined);
      } else if (nextEffortSelection) {
        modelCommand.setSelection(undefined);
        modeCommand.setSelection(undefined);
      } else if (nextModeSelection) {
        effortCommand.setSelection(undefined);
        modelCommand.setSelection(undefined);
      }
      setSlashSelection(
        nextModelSelection || nextEffortSelection || nextModeSelection
          ? undefined
          : reconcileSlashSelection(value, slashCommands),
      );
    },
    [effortCommand, modeCommand, modelCommand, setDraftAttachments, slashCommands],
  );

  const applyResult = useTuiApplyResult({
    fallback: { locale, loginRequired, mode, model },
    modifiedFileToolCallIds: modifiedFileToolCallIdsRef.current,
    setActiveTurnId,
    setCacheStats,
    setContextUsage,
    setEffortOptions,
    setLastEvent,
    setLiveModelText,
    setLocale,
    setLoginRequired,
    setMessages,
    setMode,
    setModel,
    setModelOptions: modelCommand.setModelOptions,
    setModifiedFiles,
    setNetworkRequests,
    setQueuedInputs,
    setSelection,
    setStatus,
    setThoughtLevel,
    setTodos,
    setTraceId,
    setUsage,
    workspaceDirectory: options.workspaceDirectory,
  });

  const registerQueuedTurnController = useCallback(
    (pendingInputId: string, controller: AbortController) => {
      queuedTurnControllersRef.current.set(pendingInputId, controller);
    },
    [],
  );

  const handleTurnStarted = useCallback((turn: TurnStartedFact) => {
    if (!turn.controlOnly && turn.turnId !== undefined) setCoreTurnId(turn.turnId);
    if (!turn.inputId) return;
    const controller = queuedTurnControllersRef.current.get(turn.inputId);
    // 不是 FIFO 排队项（普通提交 / 后台通知）：没有待交接的控制器，也不需要回显。
    if (!controller) return;
    queuedTurnControllersRef.current.delete(turn.inputId);
    abortControllerRef.current = controller;
    activeQueuedTurnControllerRef.current = controller;
    setQueuedInputs((current) => current.filter((input) => input.id !== turn.inputId));
    const text = redactSensitivePromptForTranscript(turn.input);
    if (text) {
      setMessages((current) => [
        ...current,
        { content: text, role: "user", ...(turn.messageId ? { id: turn.messageId } : {}) },
      ]);
    }
  }, []);

  const handleTurnFinished = useCallback((turnId: TurnId | undefined) => {
    setCoreTurnId((current) => (current === turnId ? undefined : current));
    if (
      activeQueuedTurnControllerRef.current &&
      abortControllerRef.current === activeQueuedTurnControllerRef.current
    ) {
      abortControllerRef.current = undefined;
    }
    activeQueuedTurnControllerRef.current = undefined;
  }, []);

  const applySessionEvent = useSessionEventApplier({
    subscribeSessionEvents: options.subscribeSessionEvents,
    observeSessionEvent: subagents.onEvent,
    copy: copy.tui,
    getMainSessionId: options.getMainSessionId,
    setActiveTurnId,
    setCacheStats,
    setContextUsage,
    setLastError,
    setLastEvent,
    setLiveModelText,
    setMessages,
    setModel,
    setThoughtLevel,
    setModifiedFiles,
    setNetworkRequests,
    setQueuedInputs,
    setStatus,
    setTodos,
    setUsage,
    onTurnFinished: handleTurnFinished,
    onTurnStarted: handleTurnStarted,
    setWorkflowMirror: workflowRuns.setMirror,
    assistantMessageIdsByToolCallId: assistantMessageIdsByToolCallIdRef.current,
    modifiedFileToolCallIds: modifiedFileToolCallIdsRef.current,
    toolNamesById: toolNamesByIdRef.current,
    workspaceDirectory: options.workspaceDirectory,
  });

  const requestPermission = useMemo(
    () => createTuiPermissionRequester({ setApprovalQueue, setStatus }),
    [],
  );
  const registerPermissionRequester = options.registerPermissionRequester;
  // 挂载期间审批入口一直有效：主会话回合之外的询问（后台会话、通知驱动的回合）也进同一队列。
  useEffect(
    () => registerPermissionRequester?.(requestPermission),
    [registerPermissionRequester, requestPermission],
  );

  const resolveSubmittedText = useCallback(
    (submittedValue: string) => {
      const modelOption = modelCommand.selectedOption(submittedValue);
      const effortOption = modelOption ? undefined : effortCommand.selectedOption(submittedValue);
      return resolveComposerSubmittedText({
        effortOption,
        modeOption:
          modelOption || effortOption ? undefined : modeCommand.selectedOption(submittedValue),
        modelOption,
        slashCommands: filteredSlashCommands,
        slashSelection,
        submittedValue,
      });
    },
    [effortCommand, filteredSlashCommands, modeCommand, modelCommand, slashSelection],
  );

  const submitValue = useSubmitValue({
    activeTurnId,
    applyResult,
    applySessionEvent,
    busy,
    draftAttachmentsRef,
    emptyPromptStatus: copy.tui.input.typePrompt,
    messageInsertIndex: messages.length,
    options,
    registerQueuedTurnController,
    resolveSubmittedText,
    resolveSubmittedModel: (value) => modelCommand.selectedOption(value)?.ref,
    setBusy,
    setDraftAttachments,
    setDraftValue,
    setLastError,
    setLiveModelText,
    setMessages,
    setQueuedInputs,
    setSelection,
    setSlashSelection,
    setStatus,
    setStatusDetails,
    turnRef: abortControllerRef,
  });

  const pasteClipboardImage = useClipboardImagePaste({
    abortControllerRef,
    busy,
    getDraftValue: () => draftRef.current,
    inputEditorRef,
    nextAttachmentIdRef,
    options,
    setDraftAttachments,
    setDraftValue,
    setStatus,
    setStatusDetails,
  });

  const { recallNextInput, recallPreviousInput } = useInputHistory({
    copy: copy.tui,
    draftAttachmentsRef,
    draftRef,
    inputHistoryDraftAttachmentsRef,
    inputHistoryDraftRef,
    inputHistoryIndexRef,
    nextAttachmentIdRef,
    options,
    setDraftAttachments,
    setDraftState,
    setDraftValue,
    setInputCursorToEndVersion,
    setSlashSelection,
    setStatus,
    setStatusDetails,
  });

  const fileMentions = useFileMentionController({
    busy,
    draft,
    editorRef: inputEditorRef,
    listWorkspacePathSuggestions: options.listWorkspacePathSuggestions,
    nextAttachmentIdRef,
    setDraftAttachments,
    setDraftValue,
    setSlashSelection,
    setStatus,
  });

  // 选区复制瞬时通知(OpenCode 风格):侧栏状态行在侧栏隐藏/窄终端时不可见,
  // 复制反馈必须不依赖侧栏。通知显示在输入框上方,常量延时后自动消失;
  // 连续复制时重置计时器,卸载时清理,避免对已卸载组件 setState。
  const [copyNotice, setCopyNotice] = useState<string | undefined>();
  const copyNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => clearTimeout(copyNoticeTimerRef.current),
    [],
  );
  const showCopyNotice = useCallback((message: string | undefined) => {
    if (message === undefined) return;
    setCopyNotice(message);
    clearTimeout(copyNoticeTimerRef.current);
    copyNoticeTimerRef.current = setTimeout(() => setCopyNotice(undefined), COPY_NOTICE_MS);
  }, []);

  // 状态行与瞬时通知共用同一份 kind→文案映射(selectionCopyStatus),
  // catch 路径构造 failed 结果复用同一函数,失败文案拼装只有一份。
  const applyCopyResult = useCallback(
    (result: SelectionCopyResult) => {
      const copyStatus = selectionCopyStatus(result, copy.tui.copy);
      if (copyStatus.status) setStatus(copyStatus.status);
      if (copyStatus.details) setStatusDetails(copyStatus.details);
      showCopyNotice(copyStatus.notice);
    },
    [copy, showCopyNotice],
  );
  const copyCurrentSelection = useCallback((): boolean => {
    if (!hasCopyableSelection()) return false;
    void copySelection()
      .then(applyCopyResult)
      .catch((error: unknown) => {
        // CLI 把未处理 rejection 视为致命(process-errors.ts),复制失败绝不能
        // 崩进程(spec:剪贴板失败只出状态文本)。正常路径 handler 已把错误折进
        // failed 结果,这里兜住链路外抛出(如选区超限的同步抛错)。
        const message = error instanceof Error ? error.message : String(error);
        applyCopyResult({ kind: "failed", message });
      });
    return true;
  }, [applyCopyResult, copySelection, hasCopyableSelection]);
  const switchMode = useTuiModeSwitcher({
    mode,
    setMode,
    setModeHandler: options.setMode,
    setStatus,
  });

  useTuiKeyboardControls({
    readOnlyView: subagents.selected ? { back: subagents.back } : undefined,
    abortControllerRef,
    approvalQueue,
    busy,
    copyCurrentSelection,
    effortSelection: effortCommand.selection,
    filteredEffortOptions: effortCommand.filteredOptions,
    filteredSlashCommands,
    filteredModeOptions: modeCommand.filteredOptions,
    filteredModelOptions: modelCommand.filteredOptions,
    handleFileMentionKey: fileMentions.handleKey,
    onExit,
    pasteClipboardImage,
    promptEditorRef: inputEditorRef,
    recallNextInput,
    recallPreviousInput,
    draftValue: draft,
    inputHistoryActive: inputHistoryDraftRef.current !== undefined,
    messages,
    modelSelection: modelCommand.selection,
    modeSelection: modeCommand.selection,
    selection,
    setApprovalQueue,
    setDraftAttachments,
    setDraftValue,
    setEffortSelection: effortCommand.setSelection,
    setModelSelection: modelCommand.setSelection,
    setModeSelection: modeCommand.setSelection,
    setSelection,
    setSlashSelection,
    setStatus,
    slashSelection,
    submitValue,
    switchMode,
    workflowExpansion: workflowRuns.expansion,
    toggleSidebar: sidebar.toggleSidebar,
    toggleSidebarSection: sidebar.toggleSidebarSection,
  });

  return React.createElement(AppView, {
    subagents,
    toggleSidebar: sidebar.toggleSidebar,
    activeTurnId,
    approvalQueue,
    busy,
    cacheStats,
    contextUsage,
    copy: copy.tui,
    copyCurrentSelection,
    copyNotice,
    draft,
    editorRef: inputEditorRef,
    inputCursorToEndVersion,
    lastError,
    lastEvent,
    loginRequired,
    liveModelText,
    mode,
    model,
    messages,
    modifiedFiles,
    networkRequests,
    options,
    queuedInputs,
    selection,
    fileMention: fileMentions.state,
    setDraftValue,
    sidebarLayout: sidebar.layout,
    sidebarSections: sidebar.sections,
    effortOptions: effortCommand.filteredOptions,
    effortSelection: effortCommand.selection,
    modelOptions: modelCommand.filteredOptions,
    modelSelection: modelCommand.selection,
    modeOptions: modeCommand.filteredOptions,
    modeSelection: modeCommand.selection,
    slashCommands: filteredSlashCommands,
    slashSelection,
    status,
    statusDetails,
    submitValue,
    thoughtLevel,
    todos,
    toggleSidebarSection: sidebar.toggleSidebarSection,
    traceId,
    terminalWidth: sidebar.terminalWidth,
    usage,
    workflowCardsByToolCallId: workflowRuns.cardsByToolCallId,
    expandedWorkflowRunIds: workflowRuns.expandedRunIds,
  });
}
