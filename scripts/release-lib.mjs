// Release channel scripts (build-zcode.mjs tar.gz / build-npm-release.mjs npm)
// share these helpers. They used to be copy-pasted per script and had already
// drifted (error wrapping differed), so this module is the single source.
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { stat } from "node:fs/promises";

export function readArgValue(argv, arg, index) {
  if (arg.includes("=")) {
    return {
      nextIndex: index,
      value: arg.slice(arg.indexOf("=") + 1),
    };
  }
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${arg}`);
  }
  return {
    nextIndex: index + 1,
    value,
  };
}

export function commandText(command, args) {
  return [command, ...args].join(" ");
}

export function run(command, args, { logPrefix = "[zcode]", ...spawnOptions } = {}) {
  console.log(`${logPrefix} ${commandText(command, args)}`);
  const result = spawnSync(command, args, {
    stdio: "inherit",
    // Windows 下 spawnSync 不带 shell 无法解析 pnpm.CMD（CreateProcess 只认可执行映像，
    // 新版 Node 对 .cmd/.bat 直接 EINVAL）。参数均为无空格的简单 token，shell 合并是安全的。
    ...(process.platform === "win32" ? { shell: true } : {}),
    ...spawnOptions,
  });
  if (result.error) {
    throw new Error(`${commandText(command, args)} failed: ${result.error.message}`, {
      cause: result.error,
    });
  }
  if (result.status !== 0) {
    throw new Error(`${commandText(command, args)} failed`);
  }
}

export async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

export async function assertFile(file, label, hint) {
  const fileStat = await stat(file).catch(() => null);
  if (!fileStat?.isFile()) {
    throw new Error(hint ? `Missing ${label}: ${file}\n${hint}` : `Missing ${label}: ${file}`);
  }
}
