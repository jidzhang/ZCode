import {
  createChildTraceContext,
  createQueryId,
  createTurnId,
  traceContextToLogContext,
} from "../deps.js";
import type { QueryId, TurnId, TurnInputIntentMetadata } from "../deps.js";
import type { PromptRuntimeCommand } from "../command-queue.js";
import { createRuntimeCommandId } from "../command-queue.js";
import type { AgentRuntimeInternal } from "../internal.js";
import { enqueueCancellableRuntimeCommand } from "./runtime-command-submit.js";
import { acceptSubmissionModelSelection, captureHighspeedFallbackSelection } from "./turn-model.js";
import type {
  ActiveTurnStartReservation,
  ExecuteTurnOptions,
  PromptAdmissionOptions,
  PromptAdmissionReceipt,
  TurnResult,
} from "../types.js";
import type { TurnSteerResult } from "@zcode/contracts";

/**
 * 把一条输入作为下一条 runtime 命令入 FIFO（与 executeTurn 同路），立即返回排队回执。
 * 回合结果经既有 turn 事件投影到客户端；这里不等待 completion，失败/取消同样经事件，
 * 吞掉 rejection 避免 unhandled。
 */
export async function enqueueRuntimeFifoTurn(
  this: AgentRuntimeInternal,
  input: {
    abortSignal?: AbortSignal;
    attachments?: Parameters<AgentRuntimeInternal["executeTurn"]>[1];
    input: string;
    inputId?: string;
    intent?: PromptAdmissionOptions["intent"];
    traceContext?: PromptAdmissionOptions["traceContext"];
  },
): Promise<TurnSteerResult> {
  const targetTurnId = this.activeTurn?.turnId ?? ("deferred" as TurnId);
  const pendingInputId = input.inputId ?? this.createPendingInputId(targetTurnId);
  const queueLength =
    this.runtimeCommandQueue.snapshot().filter((command) => command.mode === "prompt").length +
    1;
  const completion = this.executeTurn(input.input, input.attachments, {
    abortSignal: input.abortSignal,
    inputId: pendingInputId,
    intent: input.intent,
    traceContext: input.traceContext ?? this.rootTraceContext,
  });
  void completion.catch(() => undefined);
  this.logger?.debug("Prompt enqueued into runtime command FIFO", {
    ...traceContextToLogContext(input.traceContext ?? this.rootTraceContext),
    event: "turn.runtime_fifo.queued",
    inputId: pendingInputId,
    module: "core.runtime",
    queueLength,
    status: "waiting",
    targetTurnId,
  });
  return { kind: "queued", pendingInputId, queueLength, turnId: targetTurnId };
}

/**
 * 每个 AgentRuntime 自己完成 prompt 的 admission：检查 busy 边界、建立 reservation、
 * 把 command 放进该 runtime 的 FIFO。Bootstrap 不应把这些步骤拆开，否则 reservation
 * 建立前的异步窗口会让同一 session 产生第二条 turn。
 */
export async function admitPrompt(
  this: AgentRuntimeInternal,
  input: string,
  attachments?: Parameters<AgentRuntimeInternal["executeTurn"]>[1],
  options?: PromptAdmissionOptions,
): Promise<PromptAdmissionReceipt> {
  if (options?.requireQueue === true) {
    // Bug 根因：Highspeed 临时 provider 只能在独立 turn 的提升边界安装。如果仅依据
    // Bootstrap 的 busy 快照决定是否排队，状态在跨层 await 期间转为空闲会误用普通模型启动。
    return await this.enqueueDeferredInput({
      attachments,
      automationId: options.automationId,
      commandKind: options.commandKind,
      delivery: "queue",
      input,
      inputId: options.inputId,
      intent: admissionIntent(options.intent, "queue"),
      modelSelectionScope: options.modelExecution?.selectionScope,
      highspeedFallbackSelection: options.modelExecution?.selectionFallback?.target,
      queryId: options.queryId,
      toolDisallowlist: options.toolDisallowlist,
      traceContext: options.traceContext,
    });
  }
  const promotionLeaseOnly =
    options?.requireIdle === true &&
    this.foregroundPromotionLease !== undefined &&
    this.activeForegroundExecution === undefined &&
    this.runtimeCommandDrainActive === false &&
    this.runtimeCommandQueue.hasPending() === false &&
    this.activeTurn === undefined &&
    this.activeTurnStartReservation === undefined;
  const busy = this.hasActiveOrQueuedTurnWork() && !promotionLeaseOnly;
  if (busy) {
    if (options?.requireIdle === true || options?.modelExecution !== undefined) {
      return {
        activeTurnId: this.activeTurn?.turnId,
        kind: "rejected",
        reason: this.activeTurn ? "turn_not_steerable" : "no_active_turn",
      };
    }

    const activeTurn = this.activeTurn;
    const runtimeFifo = options?.busyQueue === "runtime_fifo";
    const enqueueFifo = () =>
      enqueueRuntimeFifoTurn.call(this, {
        abortSignal: options?.abortSignal,
        attachments,
        input,
        intent: admissionIntent(options?.intent, "queue"),
        inputId: options?.inputId,
        traceContext: options?.traceContext,
      });
    // 独立 CLI 没有 v4 auto-drain 消费者：普通输入（无 queueDelivery）不能进 pending 队列，
    // 直接作为下一条 runtime 命令入 FIFO，当前回合结束后串行执行。
    if (runtimeFifo && options?.queueDelivery === undefined) return await enqueueFifo();
    const canSteer =
      attachments === undefined &&
      activeTurn?.steerable === true &&
      (options?.queueDelivery === "guide" ||
        options?.delivery === "auto" ||
        options?.delivery === "steer_active_turn") &&
      options?.queueDelivery !== "queue";
    if (canSteer) {
      const delivery = options?.queueDelivery === "guide" ? "guide" : undefined;
      const steered = await this.steerTurn({
        automationId: options?.automationId,
        commandKind: options?.commandKind,
        delivery,
        expectedTurnId: options?.expectedTurnId,
        input,
        inputPresentation:
          options?.inputPresentation ?? (!options?.inputSource ? "user_steer" : undefined),
        inputId: options?.inputId,
        intent: admissionIntent(options?.intent, delivery ?? "queue"),
        queryId: options?.queryId,
        toolDisallowlist: options?.toolDisallowlist,
        traceContext: options?.traceContext,
      });
      // 独立 CLI 没有 v4 auto-drain：guide 被降级（turn 被中断 / 无注入点）时不能落进
      // 无人提升的 queue 车道，记下来让 fallbackPendingGuidesToQueue 改投 runtime FIFO。
      if (runtimeFifo && steered.kind === "queued") {
        this.runtimeFifoFallbackInputIds.add(steered.pendingInputId);
      }
      return steered;
    }

    if (runtimeFifo) {
      // Bug 根因：独立 CLI（TUI）的排队输入进 pending 队列后没有任何消费者（v4 auto-drain
      // 只存在于桌面端协议服务器），回合结束即静默丢失。guide 无法内联（带附件 / 不可 steer）
      // 时同样改投 core runtime command FIFO。
      return await enqueueFifo();
    }

    const delivery =
      options?.queueDelivery === "guide" && attachments === undefined ? "guide" : "queue";
    return await this.enqueueDeferredInput({
      attachments,
      automationId: options?.automationId,
      commandKind: options?.commandKind,
      delivery,
      input,
      inputPresentation:
        options?.inputPresentation ?? (!options?.inputSource ? "user_steer" : undefined),
      inputId: options?.inputId,
      intent: admissionIntent(options?.intent, delivery),
      queryId: options?.queryId,
      toolDisallowlist: options?.toolDisallowlist,
      traceContext: options?.traceContext,
    });
  }

  const queryId = options?.queryId ?? (options?.inputId as QueryId | undefined) ?? createQueryId();
  const turnId = createTurnId();
  const turnTraceContext = createChildTraceContext(options?.traceContext ?? this.rootTraceContext, {
    queryId,
    sessionId: this.sessionId,
    turnId,
    attributes: { turnNumber: this.turnNumber },
  });
  const reservation: ActiveTurnStartReservation = {
    kind: "regular",
    traceContext: turnTraceContext,
    turnId,
  };
  this.reserveTurnStart(turnId, turnTraceContext, "regular");
  let selectionAccepted = Promise.resolve();

  if (options?.modelExecution) {
    options = {
      ...options,
      modelExecution: captureHighspeedFallbackSelection(this, options.modelExecution),
    };
  }
  const executeOptions = options as ExecuteTurnOptions | undefined;
  const completion = enqueueCancellableRuntimeCommand<TurnResult, PromptRuntimeCommand>(this, {
    abortSignal: options?.abortSignal,
    onCommandCancelled: () => this.releaseTurnStart(turnId),
    onCommandAccepted: () => {
      selectionAccepted = acceptSubmissionModelSelection(
        this,
        options?.intent,
        turnTraceContext,
        options?.modelExecution,
      );
    },
    createCommand: ({ reject, resolve }) => ({
      attachments,
      createdAt: new Date(),
      id: createRuntimeCommandId(),
      input,
      mode: "prompt",
      options: {
        ...executeOptions,
        queryId,
        traceContext: options?.traceContext ?? this.rootTraceContext,
      },
      priority: "next",
      reject,
      resolve,
      startReservation: reservation,
      traceContext: turnTraceContext,
    }),
  });
  // admission 已经完成；执行失败由现有 turn 事件/调用方消费，不制造 unhandled rejection。
  void completion.catch(() => undefined);
  await selectionAccepted;
  return { completion, kind: "started", turnId };
}

function admissionIntent(
  intent: TurnInputIntentMetadata | undefined,
  admittedDelivery: "guide" | "queue",
): TurnInputIntentMetadata | undefined {
  return intent ? { ...intent, admittedDelivery } : undefined;
}
