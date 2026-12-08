import type { TuiCopy } from "@zcode/i18n";
import React from "react";
import { DEFAULT_TUI_COPY } from "./app-locale.js";
import type { QueuedInput } from "./app-model.js";
import { palette } from "./app-model.js";
import { displayWidth, truncateDisplay } from "./app-terminal-width.js";

const h = React.createElement as (
  type: React.ElementType | string,
  props?: Record<string, unknown> | null,
  ...children: React.ReactNode[]
) => React.ReactElement;

const QUEUED_INPUT_VISIBLE_COUNT = 3;
const QUEUED_INPUT_PANEL_CHROME_ROWS = 2;
const QUEUED_INPUT_HINT_ROWS = 1;
const QUEUED_INPUT_ROW_HEIGHT = 1;
const QUEUED_INPUT_INDEX_WIDTH = 4;
const QUEUED_INPUT_FALLBACK_CONTENT_WIDTH = 80;
const QUEUED_INPUT_MIN_CONTENT_WIDTH = 12;

/**
 * 面板提示按组成区分（导出为纯函数以便直接测试）：
 * - 全部 guide：下一步开始时插话进当前回合；
 * - 全部 queue：本轮结束后作为新回合发送；
 * - 混合：两者都说明。
 * 修复原因：原提示「下一次工具调用后提交」对两种投递都不准，用户无法从面板判断插话何时生效。
 */
export function queuedSubmitHintFor(inputs: readonly QueuedInput[], copy: TuiCopy): string {
  const guideCount = inputs.filter((input) => input.delivery === "guide").length;
  if (guideCount === 0) return copy.input.queuedSubmitHint;
  if (guideCount === inputs.length) return copy.input.queuedSteerHint;
  return copy.input.queuedMixedHint;
}

export function QueuedInputPanel({
  contentWidth,
  copy = DEFAULT_TUI_COPY,
  inputs,
}: {
  contentWidth?: number;
  copy?: TuiCopy;
  inputs: QueuedInput[];
}): React.ReactElement | null {
  if (inputs.length === 0) return null;

  const visible = inputs.slice(0, QUEUED_INPUT_VISIBLE_COUNT);
  const hiddenCount = Math.max(0, inputs.length - visible.length);
  const rowContentWidth = normalizeQueuedInputContentWidth(contentWidth);

  return h(
    "box",
    {
      title: copy.input.queuedTitle(inputs.length),
      style: {
        backgroundColor: palette.panel,
        border: true,
        borderColor: palette.border,
        flexDirection: "column",
        height: queuedInputPanelHeight(inputs.length),
        marginBottom: 1,
        paddingLeft: 1,
        paddingRight: 1,
        width: "100%",
      },
    },
    h("text", { key: "hint", style: { fg: palette.muted } }, queuedSubmitHintFor(inputs, copy)),
    ...visible.map((input, index) =>
      h(QueuedInputRow, {
        contentWidth: rowContentWidth,
        copy,
        input,
        key: input.id,
        position: index + 1,
      }),
    ),
    hiddenCount > 0
      ? h("text", { key: "more", style: { fg: palette.muted } }, copy.input.queuedMore(hiddenCount))
      : null,
  );
}

export function upsertQueuedInput(
  current: QueuedInput[],
  input: QueuedInput,
  options: { preserveExistingDelivery?: boolean; preserveExistingText?: boolean } = {},
): QueuedInput[] {
  const existingIndex = current.findIndex((item) => item.id === input.id);
  if (existingIndex === -1) return [...current, input];

  const existing = current[existingIndex]!;
  const delivery =
    options.preserveExistingDelivery && existing.delivery ? existing.delivery : input.delivery;
  const nextInput: QueuedInput = {
    ...existing,
    ...input,
    text: options.preserveExistingText && existing.text ? existing.text : input.text,
  };
  // 不留 undefined 键：既有调用方与测试按 { id, text } 形状比较。
  if (delivery) nextInput.delivery = delivery;
  else delete nextInput.delivery;
  if (
    existing.id === nextInput.id &&
    existing.text === nextInput.text &&
    existing.delivery === nextInput.delivery
  )
    return current;

  return [
    ...current.slice(0, existingIndex),
    nextInput,
    ...current.slice(existingIndex + 1),
  ];
}

export function removeQueuedInputs(current: QueuedInput[], ids: readonly string[]): QueuedInput[] {
  if (ids.length === 0) return current;
  const idsToRemove = new Set(ids);
  return current.filter((input) => !idsToRemove.has(input.id));
}

/**
 * 回合结束只清掉属于该回合 steer 队列的面板项；已进 runtime FIFO 的排队项（nextTurn）
 * 即将作为下一回合启动，必须保留到 TurnStarted 回显。本地 turn result 与事件路径共用。
 */
export function retainNextTurnQueuedInputs(current: QueuedInput[]): QueuedInput[] {
  const kept = current.filter((input) => input.nextTurn === true);
  return kept.length === current.length ? current : kept;
}

function queuedInputPanelHeight(inputCount: number): number {
  const visibleCount = Math.min(Math.max(0, inputCount), QUEUED_INPUT_VISIBLE_COUNT);
  const hiddenRows = inputCount > visibleCount ? 1 : 0;
  return (
    QUEUED_INPUT_PANEL_CHROME_ROWS +
    QUEUED_INPUT_HINT_ROWS +
    visibleCount * QUEUED_INPUT_ROW_HEIGHT +
    hiddenRows
  );
}

function QueuedInputRow({
  contentWidth,
  copy,
  input,
  position,
}: {
  contentWidth: number;
  copy: TuiCopy;
  input: QueuedInput;
  position: number;
}): React.ReactElement {
  const indexLabel = `${position}.`;
  // guide 行在序号后加固定宽度「插话」列，queue 行留空同宽，保证文本列对齐。
  const tagWidth = displayWidth(copy.input.queuedSteerTag) + 1;
  const textWidth = Math.max(
    QUEUED_INPUT_MIN_CONTENT_WIDTH,
    contentWidth - QUEUED_INPUT_INDEX_WIDTH - tagWidth,
  );
  const text = truncateDisplay(input.text, textWidth);

  return h(
    "box",
    {
      style: {
        alignItems: "center",
        flexDirection: "row",
        height: QUEUED_INPUT_ROW_HEIGHT,
        width: "100%",
      },
    },
    h(
      "text",
      {
        style: {
          fg: palette.accent,
          flexShrink: 0,
          width: QUEUED_INPUT_INDEX_WIDTH,
        },
      },
      indexLabel.padEnd(QUEUED_INPUT_INDEX_WIDTH),
    ),
    h(
      "text",
      {
        style: {
          fg: input.delivery === "guide" ? palette.accent : palette.muted,
          flexShrink: 0,
          width: tagWidth,
        },
      },
      // 按显示宽度补空格（padEnd 按 UTF-16 单元计，CJK 会补多）。
      padDisplayWidth(input.delivery === "guide" ? copy.input.queuedSteerTag : "", tagWidth),
    ),
    h(
      "text",
      {
        style: {
          fg: palette.text,
          flexShrink: 1,
          minWidth: 1,
          width: displayWidth(text),
        },
      },
      text,
    ),
  );
}

function padDisplayWidth(value: string, width: number): string {
  return value + " ".repeat(Math.max(0, width - displayWidth(value)));
}

function normalizeQueuedInputContentWidth(contentWidth?: number): number {
  if (contentWidth === undefined || !Number.isFinite(contentWidth)) {
    return QUEUED_INPUT_FALLBACK_CONTENT_WIDTH;
  }
  return Math.max(QUEUED_INPUT_MIN_CONTENT_WIDTH, Math.floor(contentWidth));
}
