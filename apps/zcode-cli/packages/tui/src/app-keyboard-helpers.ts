import type { KeyEvent } from "@mbears/opentui-core";
import { clampIndex } from "./app-input.js";
import { modelOptionValue } from "./app-model-ref.js";
import type {
  EffortCommandSelectionState,
  FollowupDelivery,
  ModeCommandSelectionState,
  ModelCommandSelectionState,
  SlashCommand,
  SlashSelectionState,
} from "./app-model.js";
import type { TuiEffortOption, TuiModeOption, TuiModelOption } from "./types.js";

export function completeSlashCommand(
  commands: readonly SlashCommand[],
  slashSelection: SlashSelectionState | undefined,
  setDraftValue: (value: string) => void,
): boolean {
  if (!slashSelection || commands.length === 0) return false;
  const command = commands[clampIndex(slashSelection.selectedIndex, commands.length)];
  if (!command) return false;
  setDraftValue(`/${command.name} `);
  return true;
}

export function completeModelCommand(
  models: readonly TuiModelOption[],
  modelSelection: ModelCommandSelectionState | undefined,
  setDraftValue: (value: string) => void,
): boolean {
  if (!modelSelection || models.length === 0) return false;
  const model = models[clampIndex(modelSelection.selectedIndex, models.length)];
  if (!model) return false;
  setDraftValue(`/model ${modelOptionValue(model)}`);
  return true;
}

export function completeEffortCommand(
  efforts: readonly TuiEffortOption[],
  effortSelection: EffortCommandSelectionState | undefined,
  setDraftValue: (value: string) => void,
): boolean {
  if (!effortSelection || efforts.length === 0) return false;
  const effort = efforts[clampIndex(effortSelection.selectedIndex, efforts.length)];
  if (!effort) return false;
  setDraftValue(`/effort ${effort.id}`);
  return true;
}

export function completeModeCommand(
  modes: readonly TuiModeOption[],
  modeSelection: ModeCommandSelectionState | undefined,
  setDraftValue: (value: string) => void,
): boolean {
  if (!modeSelection || modes.length === 0) return false;
  const mode = modes[clampIndex(modeSelection.selectedIndex, modes.length)];
  if (!mode) return false;
  setDraftValue(`/mode ${mode.id}`);
  return true;
}

export function shouldHandleInputHistoryNavigation({
  draftValue,
  inputHistoryActive,
}: {
  draftValue: string;
  inputHistoryActive: boolean;
}): boolean {
  // model streaming output still leaves the composer editable; blocking
  // on busy made history recall unavailable exactly when users queue followups.
  return inputHistoryActive || draftValue.length === 0;
}

export function isModeSwitchKey(key: KeyEvent): boolean {
  return key.name === "tab" && key.shift;
}

/**
 * busy 插话键位判定（Ctrl+Enter），导出为纯函数以便直接测试。
 * 只认 ctrl + return/linefeed（双键名对齐 PROMPT_TEXTAREA_KEY_BINDINGS 的约定）；
 * shift 是换行、meta/alt 跨终端上报不齐，一律不认。全局 hook 必须先于 textarea
 * 消费该组合（OpenTUI InternalKeyHandler 保证）：textarea 绑定表按修饰键精确匹配，
 * ctrl+return 无绑定会被它直接丢弃（既不提交也不换行）；opentui 0.2.15 SubmitEvent
 * 为空接口，textarea onSubmit 也拿不到修饰键，所以插话提交不走 textarea 路径
 * （specs/tui-busy-steer-modifier.md）。
 */
export function steerSubmitDeliveryFor({ key }: { key: KeyEvent }): FollowupDelivery | undefined {
  if (!key.ctrl || key.meta) return undefined;
  if (key.name === "return" || key.name === "linefeed") return "guide";
  return undefined;
}

/**
 * `+` / `-` 展开/收起全部 workflow 卡的**完整**判定（键位 + 两层闸门），导出为纯函数以便直接测试。
 * 键位：无修饰键的裸 `+` / `-`；Ctrl/Meta 组合另有归属，一律不认。
 * 闸门：草稿必须为空，且至少有一张 workflow 卡——否则这两个键必须照常打进草稿
 * （粘一段 diff 时第一个字符就是 +/-，吃掉它就是把输入弄坏）。
 */
export function workflowExpansionActionFor({
  key,
  draftValue,
  hasCards,
}: {
  key: KeyEvent;
  draftValue: string;
  hasCards: boolean;
}): "expand" | "collapse" | undefined {
  if (key.ctrl || key.meta) return undefined;
  if (draftValue.length > 0 || !hasCards) return undefined;
  const char = key.name ?? key.raw;
  if (char === "+") return "expand";
  if (char === "-") return "collapse";
  return undefined;
}

export const PROMPT_DRAFT_CLEARED_STATUS = "Ready.";
export const CTRL_C_EXIT_PROMPT = "Press Ctrl-C again to exit.";
export const CTRL_C_EXIT_CONFIRMATION_WINDOW_MS = 2_000;

export function shouldClearPromptDraftOnCtrlC(draftValue: string): boolean {
  return draftValue.length > 0;
}

export type CtrlCExitGuard = {
  lastPressAtMs: number | undefined;
};

type CtrlCExitIntent = "confirm_exit" | "show_prompt";

export function createCtrlCExitGuard(): CtrlCExitGuard {
  return { lastPressAtMs: undefined };
}

export function resolveCtrlCExitIntent(
  guard: CtrlCExitGuard,
  nowMs: number,
  windowMs = CTRL_C_EXIT_CONFIRMATION_WINDOW_MS,
): CtrlCExitIntent {
  const lastPressAtMs = guard.lastPressAtMs;
  const elapsedMs = lastPressAtMs === undefined ? undefined : nowMs - lastPressAtMs;
  if (elapsedMs !== undefined && elapsedMs >= 0 && elapsedMs <= windowMs) {
    guard.lastPressAtMs = undefined;
    return "confirm_exit";
  }

  guard.lastPressAtMs = nowMs;
  return "show_prompt";
}

export function resetCtrlCExitGuard(guard: CtrlCExitGuard): void {
  guard.lastPressAtMs = undefined;
}
