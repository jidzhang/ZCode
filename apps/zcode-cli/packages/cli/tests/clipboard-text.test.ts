import assert from "node:assert/strict";
import test from "node:test";
import { createNodeClipboardTextWriter } from "../src/clipboard-text.js";

type CapturedWriteStream = {
  output: () => string;
  write: (chunk: string) => boolean;
};

const createWriteStream = (): CapturedWriteStream => {
  let output = "";

  return {
    output: () => output,
    write: (chunk: string): boolean => {
      output += chunk;
      return true;
    },
  };
};

test("text clipboard writer emits OSC 52 and falls back to native commands", async () => {
  const stdout = createWriteStream();
  const attemptedCommands: string[] = [];
  const writer = createNodeClipboardTextWriter({
    platform: "linux",
    runCommand: async (file, _args, options) => {
      attemptedCommands.push(`${file}:${options.input}`);
      return { exitCode: -1 };
    },
    stdout,
  });

  await writer("hello");

  assert.equal(stdout.output(), "\x1b]52;c;aGVsbG8=\x07");
  assert.deepEqual(attemptedCommands, ["wl-copy:hello", "xclip:hello", "xsel:hello"]);
});

test("text clipboard writer can use native clipboard without stdout", async () => {
  let copiedInput = "";
  const writer = createNodeClipboardTextWriter({
    platform: "darwin",
    runCommand: async (file, args, options) => {
      assert.equal(file, "pbcopy");
      assert.deepEqual(args, []);
      copiedInput = options.input;
      return { exitCode: 0 };
    },
  });

  await writer("from native");

  assert.equal(copiedInput, "from native");
});

test("windows clipboard command decodes piped stdin as UTF-8, not the console code page", async () => {
  // 回归:中文 Windows console 输入代码页默认 GBK,UTF-8 管道字节按 GBK 解码后
  // 剪贴板得到 "鍦ㄣ€?" 乱码(2026-12-07 实测复现)。修复:读 stdin 前先把
  // [Console]::InputEncoding 切到 UTF-8,断言锁定该前缀必须存在。
  let capturedArgs: string[] = [];
  const writer = createNodeClipboardTextWriter({
    platform: "win32",
    runCommand: async (_file, args) => {
      capturedArgs = args;
      return { exitCode: 0 };
    },
  });

  await writer("在。中文");

  const command = capturedArgs[capturedArgs.indexOf("-Command") + 1];
  assert.ok(
    command.includes("[Console]::InputEncoding = [System.Text.Encoding]::UTF8"),
    `clipboard command must force UTF-8 stdin decoding, got: ${command}`,
  );
  assert.ok(command.includes("Set-Clipboard"), "clipboard command must call Set-Clipboard");
});
