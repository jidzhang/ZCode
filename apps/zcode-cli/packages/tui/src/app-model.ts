import type {
  AskUserQuestionAnnotation,
  AskUserQuestionInput,
  McpServerStatus,
  ModelUsageSummary,
  PermissionBrokerRequest,
  PermissionBrokerResult,
  TodoItem,
} from "@zcode/contracts";
import type {
  QueueDelivery,
  TuiClipboardImage,
  TuiOptions,
  TuiSelection,
  TuiSelectionInput,
  TuiSelectionPending,
} from "./types.js";
import type { ModifiedFileStat } from "./app-modified-files.js";
export type { ModifiedFileStat } from "./app-modified-files.js";

export type Message = {
  content: string;
  /** 经 Ctrl+Enter 插话（guide）注入当前轮的输入；回显时带标记，对齐 desktop "已引导对话"。 */
  guided?: boolean;
  id?: string;
  parts?: TranscriptPart[];
  role: "agent" | "system" | "timeline" | "user";
  streamProjected?: boolean;
  streaming?: boolean;
  timeline?: TimelineMessage;
};

export type TranscriptPart = TextTranscriptPart | ThoughtTranscriptPart | ToolTranscriptPart;

export type TimelineMessage = {
  attempt?: number;
  command?: string;
  maxAttempts?: number;
  messageId?: string;
  operationId: string;
  reason?: string;
  status: "started" | "retrying" | "skipped" | "completed" | "failed" | "interrupted";
  trigger?: string;
  type: "context_compaction";
};

export type TuiTextFormat = "markdown" | "plain";

export type TextTranscriptPart = {
  format?: TuiTextFormat;
  streamProjected?: boolean;
  text: string;
  type: "text";
};

export type ThoughtTranscriptPart = {
  contentCharCount: number;
  status: "thinking" | "thought";
  streamProjected?: boolean;
  text: string;
  type: "thought";
};

export type ToolTranscriptPart = {
  detailLines: string[];
  error?: string;
  output?: string;
  resultDisplay?: ToolResultDisplay;
  status: "pending" | "running" | "completed" | "failed";
  title?: string;
  toolCallId: string;
  toolName: string;
  type: "tool";
};

export type ToolResultDisplay = {
  diff?: string;
  filePath?: string;
  filetype?: string;
  lines: ToolResultDisplayLine[];
  structuredPatch?: ToolResultDisplayHunk[];
  title?: string;
  truncated?: boolean;
};

export type ToolResultDisplayLine = {
  text: string;
  tone: "addition" | "context" | "deletion" | "meta";
};

export type ToolResultDisplayHunk = {
  lines: string[];
  newLines: number;
  newStart: number;
  oldLines: number;
  oldStart: number;
};

export type DraftImageAttachment = {
  dataUrl: string;
  id: number;
  mediaType: TuiClipboardImage["mediaType"];
  placeholder: string;
  sizeBytes?: number;
  type: "image";
};

export type DraftFileAttachment = {
  id: number;
  path: string;
  placeholder: string;
  type: "file";
};

export type DraftAttachment = DraftFileAttachment | DraftImageAttachment;

export type QueuedInput = {
  /** 权威投递语义来自 TurnSteerQueued 事件；guide 在面板带「插话」标签并决定提示文案。 */
  delivery?: FollowupDelivery;
  id: string;
  /**
   * 已进 core runtime FIFO、等待作为下一回合执行的项（TUI 普通 Enter 排队 / 降级 guide）。
   * 回合结束时不清除（它即将启动），启动时按 TurnStarted.inputId 回显并移出面板。
   */
  nextTurn?: boolean;
  text: string;
};

export type ApprovalDecision = "allow_once" | "allow_project" | "deny";

export type QuestionPromptState = {
  annotations: Record<string, AskUserQuestionAnnotation>;
  answers: Record<string, string>;
  currentQuestionIndex: number;
  editingOther: boolean;
  input: AskUserQuestionInput;
  multiSelections: Record<string, string[]>;
  otherBuffer: string;
  otherText: Record<string, string>;
  reviewing: boolean;
  selectedOptionIndex: number;
};

export type ApprovalPrompt = {
  cleanup: () => void;
  questionState?: QuestionPromptState;
  reject: (error: Error) => void;
  request: PermissionBrokerRequest;
  resolve: (result: PermissionBrokerResult) => void;
  selectedDecision: ApprovalDecision;
};

export type ActiveSelectionPending = TuiSelectionPending & {
  command: string;
  itemId: string;
};

export type ActiveSelectionInput = TuiSelectionInput & {
  command: string;
  itemId: string;
  value: string;
};

export type SelectionState = TuiSelection & {
  filter: string;
  input?: ActiveSelectionInput;
  pending?: ActiveSelectionPending;
  selectedIndex: number;
};

/** busy 输入的投递意图：guide=插话（内联当前轮），queue=排队；与 core queueDelivery 同一联合类型。 */
export type FollowupDelivery = QueueDelivery;

export type SubmitValueOptions = {
  abortStatus?: string;
  /** busy 分支的投递意图（guide=插话）；仅 submitDuringActiveTurn 消费，空闲分支忽略。 */
  followupDelivery?: FollowupDelivery;
  preserveSelection?: boolean;
};

export type SlashCommand = NonNullable<TuiOptions["slashCommands"]>[number];

export type SlashSelectionState = {
  selectedIndex: number;
};

export type EffortCommandSelectionState = {
  selectedIndex: number;
};

export type ModelCommandSelectionState = {
  selectedIndex: number;
};

export type ModeCommandSelectionState = {
  selectedIndex: number;
};

export type NetworkRequest = {
  attempt?: number;
  completedAt?: string;
  durationMs?: number;
  error?: string;
  id: string;
  method: string;
  model?: string;
  provider?: string;
  requestId: string;
  source: string;
  startedAt: string;
  status: "pending" | "complete" | "error";
  statusCode?: number;
  updatedAt: string;
  url: string;
};

export type ContextUsage = {
  contextUsed?: number;
  contextWindow?: number;
};

export type CacheStats = {
  cachedMessages?: number;
  cacheReadTokens?: number;
  lastCacheHit?: boolean;
  totalMessages?: number;
};

export type McpSidebarState = {
  error?: string;
  loading: boolean;
  servers: Record<string, McpServerStatus>;
};

export type SidebarState = {
  activeTurnId?: string;
  busy: boolean;
  cacheStats?: CacheStats;
  contextUsage: ContextUsage;
  draft: string;
  lastError?: string;
  lastEvent: string;
  messageCount: number;
  mode: string;
  mcpStatus?: McpSidebarState;
  model: string;
  /**
   * 可上屏的 provider 名(providerDisplayLabel 结果)。缺省时侧栏回退为 model ref
   * 里的 providerId(providerDisplayLabel 同款回退,与 desktop 菜单一致);仅当
   * model 是不含 provider 段的裸 id 时,Provider 行才显示 "-"。
   */
  providerDisplay?: string;
  modifiedFiles: ModifiedFileStat[];
  networkRequests: NetworkRequest[];
  status: string;
  statusDetails: string[];
  thoughtLevel: string;
  todos: TodoItem[];
  traceId?: string;
  usage?: ModelUsageSummary;
  workspaceGitBranch?: string;
  workspaceDirectory?: string;
};

export { palette } from "./theme/index.js";

export const approvalDecisions: ApprovalDecision[] = ["allow_once", "allow_project", "deny"];
