// Composer 编辑态状态条（docs/ui/composer-edit-mode.md）：渲染在输入框卡片内顶部，
// 说明正在编辑哪条消息，并提供「对话 + 文件重置」（仅编辑最后一条消息）、「纠错」
// （仅用户消息，specs/text-proofread-in-edit.md）与「取消」。
// 发送按钮、Enter 与工具栏都保持原样，不在这里重复。
import { FileClockIcon, PencilIcon, SpellCheckIcon } from "lucide-react";
import {
  TID_V4_COMPOSER_EDIT_BAR,
  TID_V4_COMPOSER_EDIT_CANCEL,
  TID_V4_EDIT_PROOFREAD,
  TID_V4_EDIT_REWIND_WORKSPACE,
  testId,
} from "@zcode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { Checkbox } from "@/components/ui/checkbox.js";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { Spinner } from "@/components/ui/spinner.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type {
  ComposerEditInvalidReason,
  ComposerEditTarget,
  ComposerEditWorkspaceRewind,
} from "./contract.js";

export interface ComposerEditBarProofreadAction {
  /** 请求进行中：按钮显示 spinner 并禁用（重复点击在等待态被挡）。 */
  busy: boolean;
  /** 手动触发一次独立辅助纠错调用；字数不足等静默条件由宿主 handler 裁决。 */
  onProofread: () => void;
}

export interface ComposerEditBarProps {
  target: ComposerEditTarget;
  invalidReason: ComposerEditInvalidReason | null;
  workspaceRewind?: ComposerEditWorkspaceRewind;
  /**
   * 「纠错」入口（specs/text-proofread-in-edit.md）：仅编辑用户消息时由宿主注入；
   * 队列项编辑不提供（与旧版行内编辑窗范围一致）。
   */
  proofread?: ComposerEditBarProofreadAction;
  submitting: boolean;
  rewindSelected: boolean;
  onRewindChange: (checked: boolean) => void;
  onCancel: () => void;
}

export function ComposerEditBar({
  target,
  invalidReason,
  workspaceRewind,
  proofread,
  submitting,
  rewindSelected,
  onRewindChange,
  onCancel,
}: ComposerEditBarProps) {
  const { intl } = useZCodeIntl();
  const targetId = target.kind === "userQuery" ? String(target.rowId) : target.queueItemId;
  const label = invalidReason
    ? intl.formatMessage({ id: `chat.composerEdit.invalid.${invalidReason}` })
    : intl.formatMessage({
        id:
          target.kind === "userQuery"
            ? "chat.composerEdit.editingUserQuery"
            : "chat.composerEdit.editingQueueItem",
      });
  const showRewind = target.kind === "userQuery" && invalidReason === null;
  const showProofread = proofread !== undefined && target.kind === "userQuery" && invalidReason === null;
  const proofreadLabel = intl.formatMessage({ id: "chat.edit.proofread" });
  const rewindDisabled = submitting || workspaceRewind?.enabled !== true;
  const rewindLabel = intl.formatMessage({ id: "chat.edit.resetConversationAndFiles" });
  return (
    <div
      data-testid={TID_V4_COMPOSER_EDIT_BAR}
      data-edit-target-kind={target.kind}
      data-edit-target-id={targetId}
      data-edit-state={invalidReason ? "invalid" : "editing"}
      {...(invalidReason ? { "data-edit-invalid-reason": invalidReason } : {})}
      className="flex w-full min-w-0 items-center gap-2 rounded-md bg-surface px-2 py-1"
    >
      <PencilIcon className="size-3.5 shrink-0 text-foreground-subtle" aria-hidden />
      <span role="status" className="min-w-0 flex-1 truncate text-ui-sm text-foreground-subtle">
        {label}
      </span>
      {showRewind ? (
        <ControlHintTooltip
          title={intl.formatMessage({ id: "chat.edit.resetConversationAndFiles.tooltip" })}
          description={
            workspaceRewind?.reason === "available"
              ? undefined
              : intl.formatMessage({
                  id: `chat.edit.resetConversationAndFiles.${workspaceRewind?.reason ?? "noFiles"}`,
                })
          }
        >
          <label className="inline-flex items-center gap-1.5 py-1 text-ui-sm has-[:disabled]:text-foreground-subtle">
            <Checkbox
              className="disabled:pointer-events-none"
              disabled={rewindDisabled}
              checked={workspaceRewind?.enabled === true && rewindSelected}
              onCheckedChange={(value) => onRewindChange(value === true)}
              data-testid={testId(TID_V4_EDIT_REWIND_WORKSPACE, targetId)}
              aria-label={rewindLabel}
            />
            {rewindLabel}
          </label>
        </ControlHintTooltip>
      ) : null}
      {showProofread && proofread ? (
        <ControlHintTooltip title={proofreadLabel}>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            // 纠错只建议不代发：busy（请求中）与 submitting（编辑提交中）都锁入口，
            // 其余编辑交互不受影响（specs/text-proofread-in-edit.md 等待态）。
            disabled={proofread.busy || submitting}
            data-testid={testId(TID_V4_EDIT_PROOFREAD, targetId)}
            aria-label={proofreadLabel}
            onClick={proofread.onProofread}
          >
            {proofread.busy ? <Spinner className="size-3.5" /> : <SpellCheckIcon />}
            <span className="text-ui-sm">{proofreadLabel}</span>
          </Button>
        </ControlHintTooltip>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        data-testid={TID_V4_COMPOSER_EDIT_CANCEL}
        onClick={onCancel}
      >
        <span className="text-ui-sm">{intl.formatMessage({ id: "common.cancel" })}</span>
      </Button>
    </div>
  );
}
