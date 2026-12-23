import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostResponseTypes } from "@zcode/shared";

vi.mock("../src/main/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
}));

import { TaskRealtimeBus } from "../src/main/taskRealtimeBus.js";

class FakeHostProcess extends EventEmitter {
  postMessage = vi.fn();
}

const WORKSPACE_PATH = "/work/app";
const TARGET = {
  workspacePath: WORKSPACE_PATH,
  workspaceKey: WORKSPACE_PATH,
  taskId: "task-1",
  runId: "trace-1",
  traceId: "trace-1",
};

function registerHost(bus: TaskRealtimeBus, hostId: string, child: FakeHostProcess): void {
  bus.registerHost({
    hostId,
    windowId: 1,
    child: child as never,
    workspaceKeys: [WORKSPACE_PATH],
  });
}

function acquireLease(child: FakeHostProcess, leaseRequestId = "lease-1"): void {
  child.emit("message", {
    type: HostResponseTypes.TaskRunLeaseAcquire,
    request: { ...TARGET, leaseRequestId },
  });
}

function publishNonTerminalStreamOp(child: FakeHostProcess): void {
  child.emit("message", {
    type: HostResponseTypes.TaskStreamOpPublish,
    target: TARGET,
    op: {
      kind: "stream_event",
      event: {
        type: "agent_message_chunk",
        taskId: TARGET.taskId,
        traceId: TARGET.traceId,
        content: "partial",
      },
    },
  });
}

const silentLogger = { info: vi.fn(), warn: vi.fn() };

afterEach(() => {
  vi.useRealTimers();
});

describe("TaskRealtimeBus stream batch cleanup", () => {
  it("drops a non-terminal stream batch after the owner releases its lease", () => {
    vi.useFakeTimers();
    const bus = new TaskRealtimeBus({ logger: silentLogger });
    const host = new FakeHostProcess();
    registerHost(bus, "host-a", host);

    acquireLease(host);
    publishNonTerminalStreamOp(host);
    expect(bus.collectMemoryDiagnostics()).toMatchObject({ leases: 1, streamBatches: 1 });
    expect(vi.getTimerCount()).toBe(1);

    host.emit("message", {
      type: HostResponseTypes.TaskRunLeaseRelease,
      target: TARGET,
    });

    expect(bus.collectMemoryDiagnostics()).toMatchObject({ leases: 0, streamBatches: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops residual batches owned by a host when the host unregisters", () => {
    vi.useFakeTimers();
    const bus = new TaskRealtimeBus({ logger: silentLogger });
    const host = new FakeHostProcess();
    registerHost(bus, "host-a", host);

    acquireLease(host);
    publishNonTerminalStreamOp(host);
    expect(bus.collectMemoryDiagnostics()).toMatchObject({ leases: 1, streamBatches: 1 });

    bus.unregisterHost("host-a");

    expect(bus.collectMemoryDiagnostics()).toMatchObject({ leases: 0, streamBatches: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps another host's stream batch when a different host unregisters", () => {
    vi.useFakeTimers();
    const bus = new TaskRealtimeBus({ logger: silentLogger });
    const owner = new FakeHostProcess();
    const observer = new FakeHostProcess();
    registerHost(bus, "host-a", owner);
    registerHost(bus, "host-b", observer);

    acquireLease(owner);
    publishNonTerminalStreamOp(owner);
    expect(bus.collectMemoryDiagnostics()).toMatchObject({ leases: 1, streamBatches: 1 });

    bus.unregisterHost("host-b");

    expect(bus.collectMemoryDiagnostics()).toMatchObject({ leases: 1, streamBatches: 1 });
  });
});
