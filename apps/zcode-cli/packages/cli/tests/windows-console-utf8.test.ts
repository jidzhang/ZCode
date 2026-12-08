import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareWindowsTuiConsole, shouldPrepareWindowsConsole } from "../src/windows-console-utf8";

test("console UTF-8 init only applies to win32 TTY sessions", () => {
  assert.equal(shouldPrepareWindowsConsole("win32", true), true);
  assert.equal(shouldPrepareWindowsConsole("win32", false), false);
  assert.equal(shouldPrepareWindowsConsole("darwin", true), false);
  assert.equal(shouldPrepareWindowsConsole("linux", true), false);
});

test("prepareWindowsTuiConsole is a safe no-op outside win32 TTY (piped test runner)", async () => {
  // node --test 的 stdout 是管道,直接调用应无副作用且不抛错;重复调用走幂等缓存。
  await prepareWindowsTuiConsole();
  await prepareWindowsTuiConsole();
});
