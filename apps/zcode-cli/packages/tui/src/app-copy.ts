import type { TuiWriteClipboardText } from "./types.js";
import type { TuiCopy } from "@zcode/i18n";

export type SelectionCopyResult =
  | {
      characterCount: number;
      kind: "copied";
    }
  | {
      kind: "empty";
    }
  | {
      kind: "unavailable";
    }
  | {
      kind: "failed";
      message: string;
    };

type SelectionCopyHandlerOptions = {
  clearSelection: () => void;
  getSelectionText: () => string | null | undefined;
  writeClipboardText?: TuiWriteClipboardText;
};

export function createSelectionCopyHandler({
  clearSelection,
  getSelectionText,
  writeClipboardText,
}: SelectionCopyHandlerOptions): () => Promise<SelectionCopyResult> {
  return async () => {
    const text = getSelectionText();
    if (!hasCopyableSelectionText(text)) {
      clearSelection();
      return { kind: "empty" };
    }
    if (!writeClipboardText) {
      clearSelection();
      return { kind: "unavailable" };
    }

    try {
      await writeClipboardText(text);
      return {
        // 按码点计数:text.length 是 UTF-16 单元数,选区含 emoji 等星形平面
        // 字符时会报出两倍的可见长度。
        characterCount: [...text].length,
        kind: "copied",
      };
    } catch (error) {
      return {
        kind: "failed",
        message: error instanceof Error ? error.message : String(error),
      };
    } finally {
      clearSelection();
    }
  };
}

export function hasCopyableSelectionText(text: string | null | undefined): text is string {
  return typeof text === "string" && text.trim().length > 0;
}

/**
 * 复制结果的唯一 kind→文案映射:状态行(status/details)与输入框上方瞬时通知
 * (notice,OpenCode 风格)共用,新增结果 kind 只需改这一处,两路展示不会漂移。
 * 侧栏状态行在侧栏隐藏/窄终端时不可见,notice 不依赖侧栏;空选区两路都不提示。
 */
export function selectionCopyStatus(
  result: SelectionCopyResult,
  copy: TuiCopy["copy"],
): {
  details?: string[];
  notice?: string;
  status?: string;
} {
  if (result.kind === "copied") {
    return {
      details: [],
      notice: copy.copied(result.characterCount),
      status: copy.copied(result.characterCount),
    };
  }
  if (result.kind === "unavailable") {
    return {
      details: [],
      notice: copy.unavailable,
      status: copy.unavailable,
    };
  }
  if (result.kind === "failed") {
    return {
      details: [result.message],
      notice: result.message ? `${copy.failed} ${result.message}` : copy.failed,
      status: copy.failed,
    };
  }
  return {};
}
