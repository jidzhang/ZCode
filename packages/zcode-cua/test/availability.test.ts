import { describe, expect, it } from "vitest";
import { createComputerUseRuntime } from "../index.js";
import { callBrokerMethod } from "../broker.js";
import { startInProcessComputerUseBroker } from "../broker-in-process.js";
import {
  BROKER_SOCKET_ENV,
  IN_PROCESS_BROKER_SOCKET,
  mintBrokerSocketPath,
  resolveBrokerSocketPath,
} from "../broker-socket-path.js";

describe("Computer Use placeholder", () => {
  it("执行入口明确报告不可用，且不触发真实 broker 准备", async () => {
    let prepared = false;
    const runtime = createComputerUseRuntime({
      ensureBrokerAvailable: async () => {
        prepared = true;
      },
    });
    await expect(
      runtime.execute({
        toolName: "computer_use",
        arguments: {},
        context: { sessionId: "example", runtimeScope: "main", workspaceKey: "example" },
      }),
    ).resolves.toMatchObject({ isError: true });
    expect(prepared).toBe(false);
    await runtime.dispose();
  });

  it("broker 方法拒绝执行真实系统能力", async () => {
    await expect(
      callBrokerMethod({ method: "example", socketPath: "unused" }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("进程内 broker 入口明确报告不可用，socketPath 入口保留独立 CLI 需要的常量", async () => {
    await expect(startInProcessComputerUseBroker()).rejects.toMatchObject({
      code: "helper_unavailable",
    });
    expect(BROKER_SOCKET_ENV).toBe("ZCODE_CUA_PERMISSION_BROKER_SOCKET");
    expect(IN_PROCESS_BROKER_SOCKET).toBe("in-process");
    // fork 保留 win32 命名空间约束（见下一条用例），故这里不再断言 .sock 后缀。
    if (process.platform !== "win32") {
      expect(mintBrokerSocketPath()).toMatch(/\.sock$/u);
    }
  });

  it.runIf(process.platform === "win32")(
    "win32 socket 路径落在 zcode-cua-helper 命名空间（真实客户端硬校验）",
    () => {
      // 真实 CUA 客户端只接受 \\.\pipe\zcode-cua-helper-(8+ hex|default)；
      // 曾按 POSIX 临时路径 mint 导致 helper 永不拉起（not accepting 永久重试）。
      const pattern = /^\\\\.\\pipe\\zcode-cua-helper-(?:[0-9a-f]{8,}|default)$/;
      expect(mintBrokerSocketPath()).toMatch(pattern);
      expect(resolveBrokerSocketPath({ env: {} })).toMatch(pattern);
      expect(resolveBrokerSocketPath({ env: {} })).toBe("\\\\.\\pipe\\zcode-cua-helper-default");
    },
  );
});
