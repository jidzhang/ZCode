import assert from "node:assert/strict";
import test from "node:test";
import type { KeyEvent } from "@mbears/opentui-core";
import { SessionEventType, type SessionEvent } from "@zcode/contracts";
import { testRender } from "@mbears/opentui-react/test-utils";
import React, { act } from "react";
import { TuiApp } from "../src/app.js";
import { steerSubmitDeliveryFor } from "../src/app-keyboard-helpers.js";
import { submitDuringActiveTurn } from "../src/app-submit.js";
import type { Message, QueuedInput } from "../src/app-model.js";
import type { TuiOptions, TuiSendInput, TuiSendInputResult } from "../src/types.js";

function key(name: string | undefined, overrides: Partial<KeyEvent> = {}): KeyEvent {
  return {
    ctrl: false,
    meta: false,
    name,
    raw: name ?? "",
    shift: false,
    ...overrides,
  } as KeyEvent;
}

// 键位钉死（specs/tui-busy-steer-modifier.md）：只有 ctrl + return/linefeed 是插话。
// shift+Enter 是换行；meta/alt 跨终端修饰键上报不齐，不占用；普通 Enter 归 textarea 排队。
test("ctrl+enter maps to guide delivery", () => {
  assert.equal(steerSubmitDeliveryFor({ key: key("return", { ctrl: true }) }), "guide");
  assert.equal(steerSubmitDeliveryFor({ key: key("linefeed", { ctrl: true }) }), "guide");
});

test("plain/shift/meta enter and other ctrl combos never claim steer", () => {
  assert.equal(steerSubmitDeliveryFor({ key: key("return") }), undefined);
  assert.equal(steerSubmitDeliveryFor({ key: key("return", { shift: true }) }), undefined);
  assert.equal(steerSubmitDeliveryFor({ key: key("return", { meta: true }) }), undefined);
  assert.equal(steerSubmitDeliveryFor({ key: key("a", { ctrl: true }) }), undefined);
});

type SendInputCapture = {
  input: unknown;
  options: Parameters<TuiSendInput>[1] | undefined;
};

function createBusySteerHarness(sendResult: TuiSendInputResult): {
  captures: SendInputCapture[];
  messages: Message[];
  queuedInputs: QueuedInput[];
  readStatus: () => string;
  run: (
    followupDelivery?: "guide",
    registerQueuedTurnController?: (id: string, controller: AbortController) => void,
  ) => Promise<void>;
} {
  const captures: SendInputCapture[] = [];
  const messages: Message[] = [];
  const queuedInputs: QueuedInput[] = [];
  let status = "";
  const options: TuiOptions = {
    noColor: true,
    stderr: process.stderr,
    stdin: process.stdin,
    stdout: process.stdout,
    submitPrompt: async () => ({ response: "unused" }),
    sendInput: async (input, sendOptions) => {
      captures.push({ input, options: sendOptions });
      return sendResult;
    },
  };

  const run = (
    followupDelivery?: "guide",
    registerQueuedTurnController?: (id: string, controller: AbortController) => void,
  ) =>
    submitDuringActiveTurn({
      activeTurnId: "turn-1" as never,
      applyResult: () => {
        throw new Error("queued input should not start a turn result");
      },
      applySessionEvent: () => {},
      draftAttachments: [],
      ...(followupDelivery ? { followupDelivery } : {}),
      messageInsertIndex: 0,
      options,
      registerQueuedTurnController,
      setDraftValue: () => {},
      setLastError: () => {},
      // queued 路径不该碰 transcript；万一碰到，deepEqual(messages, []) 能看到。
      setMessages: (updater) => {
        const next = typeof updater === "function" ? updater(messages) : updater;
        messages.length = 0;
        messages.push(...next);
      },
      setQueuedInputs: (updater) => {
        const next = typeof updater === "function" ? updater(queuedInputs) : updater;
        queuedInputs.length = 0;
        queuedInputs.push(...next);
      },
      setStatus: (value) => {
        status = value;
      },
      text: "先停下，改一下方向",
    });

  return { captures, messages, queuedInputs, readStatus: () => status, run };
}

// guide 意图端到端：queueDelivery 透传 + 状态文案 + 队列面板 + 不进 transcript 本地插行。
test("busy steer submit passes queueDelivery and reports waiting-to-steer status", async () => {
  const harness = createBusySteerHarness({
    kind: "queued",
    pendingInputId: "pending-guide-1",
    queueLength: 1,
    turnId: "turn-1" as never,
  });

  await harness.run("guide");

  assert.equal(harness.captures.length, 1);
  assert.equal(harness.captures[0]?.options?.queueDelivery, "guide");
  assert.equal(harness.captures[0]?.options?.delivery, "auto");
  assert.deepEqual(harness.messages, []);
  assert.equal(harness.queuedInputs.length, 1);
  assert.equal(harness.queuedInputs[0]?.id, "pending-guide-1");
  assert.equal(harness.queuedInputs[0]?.text, "先停下，改一下方向");
  // receipt 路径带用户意图，面板据此标「插话」。
  assert.equal(harness.queuedInputs[0]?.delivery, "guide");
  assert.equal(harness.readStatus(), "Waiting to steer the current turn.");
});

test("waiting-to-steer status counts pending inputs like plain queueing", async () => {
  const harness = createBusySteerHarness({
    kind: "queued",
    pendingInputId: "pending-guide-2",
    queueLength: 2,
    turnId: "turn-1" as never,
  });

  await harness.run("guide");

  assert.equal(harness.readStatus(), "Waiting to steer the current turn (2 pending).");
});

// 普通排队（无 followupDelivery）：进 core runtime FIFO，不携带 queueDelivery；自己持 AbortController。
test("plain busy submit goes to the runtime fifo with its own abort controller", async () => {
  const harness = createBusySteerHarness({
    kind: "queued",
    pendingInputId: "pending-plain-1",
    queueLength: 1,
    turnId: "turn-1" as never,
  });
  const registered: Array<[string, AbortSignal]> = [];

  await harness.run(undefined, (id, controller) => registered.push([id, controller.signal]));

  assert.equal(harness.captures.length, 1);
  assert.equal(harness.captures[0]?.options?.queueDelivery, undefined);
  assert.equal(harness.captures[0]?.options?.busyQueue, "runtime_fifo");
  assert.equal(harness.captures[0]?.options?.delivery, "auto");
  // 交接登记：Esc 中止的是排队回合自己的控制器，不是上一回合的 signal。
  assert.equal(registered.length, 1);
  assert.equal(registered[0]?.[0], "pending-plain-1");
  assert.equal(harness.captures[0]?.options?.abortSignal, registered[0]?.[1]);
  assert.deepEqual(harness.queuedInputs, [
    { delivery: "queue", id: "pending-plain-1", nextTurn: true, text: "先停下，改一下方向" },
  ]);
  assert.equal(harness.readStatus(), "Input queued.");
});

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}

// 真实键盘链路：stdin → OpenTUI 解析 → 全局 hook → submitValue → sendInput。
// submitPrompt 悬置让首个回合保持 busy。
async function renderBusyApp(
  sendInput: TuiSendInput,
  extra: Partial<TuiOptions> = {},
): Promise<{
  view: Awaited<ReturnType<typeof testRender>> | undefined;
  close: () => Promise<void>;
  resolveFirstTurn: () => Promise<void>;
}> {
  const pendingTurn = deferred<TuiOptions["initialResult"]>();
  let view: Awaited<ReturnType<typeof testRender>> | undefined;
  const options: TuiOptions = {
    noColor: true,
    sendInput,
    stderr: process.stderr,
    stdin: process.stdin,
    stdout: process.stdout,
    submitPrompt: async () => (await pendingTurn.promise) ?? { response: "done" },
    ...extra,
  };
  await act(async () => {
    view = await testRender(
      React.createElement(TuiApp, {
        copySelection: async () => ({ kind: "empty" }),
        hasCopyableSelection: () => false,
        onExit: () => undefined,
        options,
      }),
      {
        height: 24,
        kittyKeyboard: true,
        otherModifiersMode: true,
        width: 100,
      },
    );
    await view.renderOnce();
  });
  const resolveFirstTurn = async () => {
    pendingTurn.resolve({ response: "done" });
    await act(async () => {
      await Promise.resolve();
      await view?.renderOnce();
    });
  };
  return {
    view,
    close: async () => {
      await resolveFirstTurn();
      await act(async () => {
        view?.renderer.destroy();
      });
    },
    resolveFirstTurn,
  };
}

async function typeAndPress(
  view: Awaited<ReturnType<typeof testRender>> | undefined,
  text: string,
): Promise<void> {
  // 真实终端里每个按键是独立 stdin 批次；act 会把整个回调合进一个 React 批次，
  // 所以打字与 Enter 分开提交，只在下面专门验证同批次插话时合并。
  await act(async () => {
    assert.ok(view);
    await view.mockInput.typeText(text);
    await Promise.resolve();
    await view.renderOnce();
  });
  await act(async () => {
    assert.ok(view);
    view.mockInput.pressEnter();
    await Promise.resolve();
    await view.renderOnce();
  });
}

test("busy Ctrl+Enter sends the live editor buffer as guide; plain Enter still queues", async () => {
  const captures: SendInputCapture[] = [];
  const { view, close } = await renderBusyApp(async (input, sendOptions) => {
    captures.push({ input, options: sendOptions });
    return {
      kind: "queued",
      pendingInputId: `pending-${captures.length}`,
      queueLength: 1,
      turnId: "turn-1" as never,
    };
  });

  try {
    await typeAndPress(view, "first prompt");
    // 首个提示走 submitPrompt（悬置中），不经过 sendInput。
    assert.equal(captures.length, 0);

    // 普通 Enter 不携带 queueDelivery，保持排队语义。
    await typeAndPress(view, "plain queue");
    assert.equal(captures.length, 1);
    assert.equal(captures[0]?.input, "plain queue");
    assert.equal(captures[0]?.options?.queueDelivery, undefined);
    assert.equal(captures[0]?.options?.delivery, "auto");

    // 同一批次内输入与 Ctrl+Enter 之间没有渲染：React 草稿状态尚未刷新（仍为空），
    // 提交文本必须取编辑器缓冲（specs/tui-busy-steer-modifier.md 规则 7）。
    await act(async () => {
      assert.ok(view);
      await view.mockInput.typeText("steer this");
      view.mockInput.pressEnter({ ctrl: true });
      await Promise.resolve();
      await view.renderOnce();
    });
    assert.equal(captures.length, 2);
    assert.equal(captures[1]?.input, "steer this");
    assert.equal(captures[1]?.options?.queueDelivery, "guide");
    assert.equal(captures[1]?.options?.delivery, "auto");
  } finally {
    await close();
  }
});

test("a core-started fifo turn is echoed, leaves the queue panel and keeps the TUI busy", async () => {
  let sink: ((event: SessionEvent) => void) | undefined;
  const { view, close, resolveFirstTurn } = await renderBusyApp(
    async () => ({
      kind: "queued",
      pendingInputId: "pending-2",
      queueLength: 1,
      turnId: "turn-1" as never,
    }),
    {
      subscribeSessionEvents: (next) => {
        sink = next;
        return () => {};
      },
    },
  );

  const inject = async (event: SessionEvent) => {
    await act(async () => {
      assert.ok(sink);
      sink(event);
      await Promise.resolve();
    });
    // React 在 act 结束时提交；OpenTUI 测试渲染器需再显式出一帧。
    await act(async () => {
      await view?.renderOnce();
    });
  };

  try {
    await typeAndPress(view, "first prompt");
    await typeAndPress(view, "plain queue");
    // 本地提交窗口结束（mock 不会发 TurnComplete），core 视角上一回合已结束。
    await resolveFirstTurn();

    // core 从 FIFO 启动排队回合：TurnStarted.inputId 对上面板项 → 回显 user 行、面板移出、busy 跟随。
    await inject({
      id: "event-turn-2-started",
      payload: { input: "plain queue", inputId: "pending-2", messageId: "msg-2", turnNumber: 2 },
      sequenceNumber: 2,
      sessionId: "session-1",
      timestamp: new Date(0),
      traceId: "trace-1",
      turnId: "turn-2",
      type: SessionEventType.TurnStarted,
    } as unknown as SessionEvent);
    const running = view!.captureCharFrame();
    assert.equal(running.includes("Queue (1)"), false);
    assert.equal(running.split("plain queue").length - 1, 1);
    assert.equal(running.includes("Type to queue input"), true);

    await inject({
      id: "event-turn-2-complete",
      payload: { response: "" },
      sequenceNumber: 3,
      sessionId: "session-1",
      timestamp: new Date(0),
      traceId: "trace-1",
      turnId: "turn-2",
      type: SessionEventType.TurnComplete,
    } as unknown as SessionEvent);
    assert.equal(view!.captureCharFrame().includes("Type a prompt"), true);
  } finally {
    await close();
  }
});
