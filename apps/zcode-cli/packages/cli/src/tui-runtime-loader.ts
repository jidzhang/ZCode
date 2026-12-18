import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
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

// AGENTS.md 错误处理规则:不依赖错误文本做流程判断。Node 对"@zcode/tui 本身
// 缺失"和"其传递依赖缺失"都抛 ERR_MODULE_NOT_FOUND,且 message 措辞随 Node
// 版本漂移过("Cannot find module"→"Cannot find package"),拿 message 区分
// 两类错误是脆弱判断。改用显式解析探测:manifest 可解析 = 包已安装,之后
// import 的任何失败都是安装损坏,原样上抛;解析失败 = 包不在(npm 渠道全局
// 树),才回退发行包。两个 TUI 包的 exports 均声明 "./package.json" 供探测。
type TuiPackageResolver = (specifier: string) => unknown;

// createRequire 以本模块为解析起点:tar.gz 渠道从 agent/node_modules、npm 渠道
// 从全局 node_modules 解析,与动态 import 的查找范围一致。
// 修复原因：CLI 由 esbuild 打成 CJS（zcode.cjs），CJS 输出里 import.meta 是空对象，
// createRequire(import.meta.url) 实际等于 createRequire(undefined)：不仅触发 esbuild
// empty-import-meta 警告，还会让 isTuiPackageResolvable 永远吞错返回 false。
// CJS 产物使用 __filename；源码被 tsx 以 ESM 直接运行时退回当前工作目录。
const defaultTuiPackageResolver: TuiPackageResolver = (specifier) =>
  createRequire(
    typeof __filename === "string" ? __filename : join(process.cwd(), "package.json"),
  )(specifier);

export const isTuiPackageResolvable = (
  resolvePackage: TuiPackageResolver,
  name: string,
): boolean => {
  try {
    resolvePackage(`${name}/package.json`);
    return true;
  } catch {
    return false;
  }
};

// 包解析成功但缺 runTui 导出(损坏/截断的安装、发错内容)时给出指名包的诊断,
// 而不是让 tui-command 深处抛无上下文的 "runTui is not a function" TypeError。
const assertTuiRuntimeModule = (specifier: string, module: unknown): TuiRuntimeModule => {
  if (typeof (module as TuiRuntimeModule | undefined)?.runTui !== "function") {
    throw new Error(`TUI runtime package "${specifier}" has no runTui export.`);
  }
  return module as TuiRuntimeModule;
};

// 非 SEA 的 Node 运行时:workspace/tar.gz/桌面渠道里 @zcode/tui 始终安装,保持
// 首选且任何加载失败原样上抛(现有渠道零变化);仅当包本身不在时才回退发行包,
// 不把 TUI 自身的运行时故障吞进回退。loader 与 resolver 均可注入供单元测试。
export const loadNodeTuiRuntime = async (
  loadModule: TuiModuleLoader = defaultTuiModuleLoader,
  resolvePackage: TuiPackageResolver = defaultTuiPackageResolver,
): Promise<TuiRuntimeModule> => {
  if (isTuiPackageResolvable(resolvePackage, workspaceTuiPackageName)) {
    return assertTuiRuntimeModule(
      workspaceTuiPackageName,
      await loadModule(workspaceTuiPackageName),
    );
  }

  const workspaceError = new Error(
    `${workspaceTuiPackageName} is not installed in this distribution.`,
  );
  try {
    return assertTuiRuntimeModule(
      publishedTuiPackageName,
      await loadModule(publishedTuiPackageName),
    );
  } catch (publishedError) {
    // 两个运行时都不可用:两个失败都要留在错误里,只留其一会让首个故障不可诊断。
    throw new AggregateError(
      [workspaceError, publishedError],
      `Neither ${workspaceTuiPackageName} nor ${publishedTuiPackageName} could be loaded as the TUI runtime.`,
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
