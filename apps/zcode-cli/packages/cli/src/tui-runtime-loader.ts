import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, platform, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { runTui } from "@zcode/tui";

declare const __CLI_VERSION__: string;

type TuiRuntimeModule = {
  runTui: typeof runTui;
};

type SeaModule = typeof import("node:sea");

type SeaTuiRuntimeFile = {
  mode?: number;
  path: string;
  sha256: string;
};

type SeaTuiRuntimeManifest = {
  files: SeaTuiRuntimeFile[];
  hash: string;
  target: string;
  version: 1;
};

const assetPrefix = "zcode-tui-runtime/";
const manifestAssetKey = `${assetPrefix}manifest.json`;
const packageEntryPath = "node_modules/@zcode/tui/dist/index.js";
const manifestFileName = "manifest.json";
// TUI 运行时两套包名:workspace/tar.gz/桌面渠道始终安装 workspace 包,保持首选;
// npm 渠道只发布闭包打包后的发行包。回退包名必须是变量形式的动态 import:
// 字面量会让 esbuild 在打包期解析这个 workspace 里不存在的包并直接失败。
const workspaceTuiPackageName = "@zcode/tui";
const publishedTuiPackageName = "@dc99-tech/zcode-tui";

type TuiModuleLoader = (specifier: string) => Promise<unknown>;

const defaultTuiModuleLoader: TuiModuleLoader = (specifier) => import(specifier);

export const isModuleNotFoundError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND";

// 非 SEA 的 Node 运行时:先解析 workspace 包(现有渠道零变化),仅当抛出
// ERR_MODULE_NOT_FOUND(npm 全局树里没有 @zcode/tui)才回退发行包;其余错误
// 原样上抛,不把 TUI 自身的运行时故障吞进回退。loader 可注入供单元测试。
export const loadNodeTuiRuntime = async (
  loadModule: TuiModuleLoader = defaultTuiModuleLoader,
): Promise<TuiRuntimeModule> => {
  try {
    return (await loadModule(workspaceTuiPackageName)) as TuiRuntimeModule;
  } catch (error) {
    if (!isModuleNotFoundError(error)) throw error;
  }

  try {
    return (await loadModule(publishedTuiPackageName)) as TuiRuntimeModule;
  } catch (publishedError) {
    throw new Error(
      `Neither ${workspaceTuiPackageName} nor ${publishedTuiPackageName} could be loaded as the TUI runtime.`,
      { cause: publishedError },
    );
  }
};

export const loadTuiRuntime = async (): Promise<TuiRuntimeModule> => {
  const sea = await import("node:sea");

  if (!sea.isSea()) {
    return await loadNodeTuiRuntime();
  }

  const runtimeDirectory = await ensureSeaTuiRuntime(sea);
  return await import(pathToFileURL(join(runtimeDirectory, packageEntryPath)).href);
};

const ensureSeaTuiRuntime = async (sea: SeaModule): Promise<string> => {
  const manifest = readManifest(sea);
  const cacheDirectory = join(
    cacheBaseDirectory(),
    __CLI_VERSION__,
    manifest.target,
    manifest.hash,
  );
  const markerPath = join(cacheDirectory, manifestFileName);

  if (await isCacheCurrent(markerPath, manifest)) {
    return cacheDirectory;
  }

  const temporaryDirectory = `${cacheDirectory}.tmp-${process.pid}-${Date.now()}`;
  await rm(temporaryDirectory, {
    force: true,
    recursive: true,
  });
  await mkdir(temporaryDirectory, {
    recursive: true,
  });

  for (const file of manifest.files) {
    const asset = sea.getRawAsset(`${assetPrefix}${file.path}`);
    const bytes = Buffer.from(asset);
    const actualHash = createHash("sha256").update(bytes).digest("hex");
    if (actualHash !== file.sha256) {
      throw new Error(`SEA TUI asset hash mismatch for ${file.path}`);
    }

    const outputPath = join(temporaryDirectory, file.path);
    await mkdir(dirname(outputPath), {
      recursive: true,
    });
    await writeFile(outputPath, bytes);
    await chmod(outputPath, file.mode ?? modeForPath(file.path));
  }

  await writeFile(markerPathForDirectory(temporaryDirectory), JSON.stringify(manifest, null, 2));
  await rm(cacheDirectory, {
    force: true,
    recursive: true,
  });
  await mkdir(dirname(cacheDirectory), {
    recursive: true,
  });
  await rename(temporaryDirectory, cacheDirectory);
  return cacheDirectory;
};

const readManifest = (sea: SeaModule): SeaTuiRuntimeManifest => {
  const raw = sea.getAsset(manifestAssetKey, "utf8");
  const manifest = JSON.parse(raw) as SeaTuiRuntimeManifest;
  if (manifest.version !== 1 || !manifest.hash || !Array.isArray(manifest.files)) {
    throw new Error("Invalid SEA TUI runtime manifest.");
  }
  return manifest;
};

const isCacheCurrent = async (
  markerPath: string,
  expected: SeaTuiRuntimeManifest,
): Promise<boolean> => {
  if (!existsSync(markerPath)) return false;

  try {
    const current = JSON.parse(await readFile(markerPath, "utf8")) as SeaTuiRuntimeManifest;
    return current.hash === expected.hash && current.target === expected.target;
  } catch {
    return false;
  }
};

const cacheBaseDirectory = (): string => {
  const home = homedir();
  if (platform() === "darwin" && home) {
    return join(home, "Library", "Caches", "zcode", "sea-assets");
  }
  if (platform() === "win32") {
    return join(
      process.env.LOCALAPPDATA ?? join(home || tmpdir(), "AppData", "Local"),
      "zcode",
      "Cache",
      "sea-assets",
    );
  }
  return join(
    process.env.XDG_CACHE_HOME ?? join(home || tmpdir(), ".cache"),
    "zcode",
    "sea-assets",
  );
};

const markerPathForDirectory = (directory: string): string => join(directory, manifestFileName);

const modeForPath = (filePath: string): number =>
  /\.(?:dll|dylib|node|so)$/i.test(filePath) ? 0o755 : 0o644;
