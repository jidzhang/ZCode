import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mergeVirtualTerminalMode,
  prepareWindowsTuiConsole,
  shouldPrepareWindowsConsole,
} from "../src/windows-console-utf8";

test("console UTF-8 init only applies to win32 TTY sessions", () => {
  assert.equal(shouldPrepareWindowsConsole("win32", true), true);
  assert.equal(shouldPrepareWindowsConsole("win32", false), false);
  assert.equal(shouldPrepareWindowsConsole("darwin", true), false);
  assert.equal(shouldPrepareWindowsConsole("linux", true), false);
});

test("VT mode merge keeps existing console flags and is idempotent", () => {
  // ENABLE_VIRTUAL_TERMINAL_PROCESSING = 0x0004;其余位必须原样保留。
  assert.equal(mergeVirtualTerminalMode(0x0001 | 0x0002), 0x0007);
  assert.equal(mergeVirtualTerminalMode(0x0004), 0x0004);
  assert.equal(mergeVirtualTerminalMode(0), 0x0004);
});

test("prepareWindowsTuiConsole is a safe no-op outside win32 TTY (piped test runner)", async () => {
  // node --test 的 stdout 是管道,直接调用应无副作用且不抛错;重复调用走幂等缓存。
  await prepareWindowsTuiConsole();
  await prepareWindowsTuiConsole();
});
