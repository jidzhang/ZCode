#!/usr/bin/env node
// npm 发布渠道打包:产出 @dc99-tech/zcode-cli(主包)与 @dc99-tech/zcode-tui(TUI 运行时闭包)。
// 与 tar.gz 渠道(scripts/build-zcode.mjs)并行,共用 CLI 的默认发行构建产物。
// 平台原生件不自建子包:依赖上游 npm optionalDependencies 机制只装本平台二进制。
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire, isBuiltin } from "node:module";
import { dirname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import {
  executableFileMode,
  readRootPackageVersion,
} from "../apps/zcode-cli/packages/cli/scripts/build.mjs";

const root = resolve(import.meta.dirname, "..");
const defaultOutDir = resolve(root, "dist", "zcode", "npm");
const npmScope = "@dc99-tech";
const mainPackageName = `${npmScope}/zcode-cli`;
const tuiPackageName = `${npmScope}/zcode-tui`;
const repositoryUrl = "git+https://github.com/jidzhang/ZCode.git";
const nodeEngineRange = ">=22";
const cliEntryBundle = "apps/zcode-cli/packages/cli/dist/zcode.cjs";
const tuiEntryBundle = "apps/zcode-cli/packages/tui/dist/index.js";

// TUI 闭包 = tar.gz 渠道 stageTuiRuntime 的 workspace 包集合(sea-tui-assets 种子
// 递归 dependencies 的结果)。第三方运行时依赖全部保持 external 并声明为 npm 依赖:
// shiki 动态加载语法、web-tree-sitter 加载 wasm、opentui/koffi 运行时选平台 native,
// 内联任何一个都会破坏运行时资产解析。
export const tuiClosurePackages = [
  { specifier: "@zcode/tui", directory: "apps/zcode-cli/packages/tui" },
  { specifier: "@zcode/contracts", directory: "apps/zcode-cli/packages/contracts" },
  { specifier: "@zcode/i18n", directory: "apps/zcode-cli/packages/i18n" },
  { specifier: "@zcode/shared", directory: "packages/shared" },
  { specifier: "@zcode/model-option-map", directory: "packages/model-option-map" },
  { specifier: "@zcode/session-control", directory: "packages/session-control" },
];
export const tuiExternalDependencies = [
  "@mbears/opentui-core",
  "@mbears/opentui-react",
  "@napi-rs/keyring",
  "react",
  "react-devtools-core",
  "shiki",
  "web-tree-sitter",
  "ws",
  "zod",
].sort();
// 主包 external(cli build.mjs resolveBuildExternal 的四个)+ 发行 TUI 包。
// koffi 必须显式声明:它不在 CLI workspace dependencies 里,过去只靠 pnpm
// hoisted 布局从 @mbears/opentui-core 的 optionalDependencies 隐式解析到。
const mainDependencyNames = ["@napi-rs/keyring", "koffi", "playwright-core"];

const usage = `Usage:
  pnpm build:npm
  node scripts/build-npm-release.mjs --skip-build

Options:
  --skip-build        Reuse existing CLI/TUI workspace build outputs.
  --out-dir <path>    Output directory. Defaults to dist/zcode/npm.
  --help, -h          Show this help.
`;

function readArgValue(argv, arg, index) {
  if (arg.includes("=")) {
    return { nextIndex: index, value: arg.slice(arg.indexOf("=") + 1) };
  }
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${arg}`);
  }
  return { nextIndex: index + 1, value };
}

function parseArgs(argv) {
  const options = { help: false, outDir: defaultOutDir, skipBuild: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--skip-build") {
      options.skipBuild = true;
      continue;
    }
    if (arg === "--out-dir" || arg.startsWith("--out-dir=")) {
      const { nextIndex, value } = readArgValue(argv, arg, index);
      options.outDir = resolve(root, value);
      index = nextIndex;
      continue;
    }
    throw new Error(`Unknown option "${arg}". Run with --help for usage.`);
  }
  return options;
}

function run(command, args) {
  console.log(`[npm-release] ${[command, ...args].join(" ")}`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    // Windows 下 spawnSync 不带 shell 无法解析 pnpm.CMD(CreateProcess 只认可执行
    // 映像,新版 Node 对 .cmd/.bat 直接 EINVAL)。参数无空格,shell 合并安全。
    ...(process.platform === "win32" ? { shell: true } : {}),
  });
  if (result.status !== 0) {
    throw new Error(`${[command, ...args].join(" ")} failed`);
  }
}

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function assertFile(file, label) {
  const fileStat = await stat(file).catch(() => null);
  if (!fileStat?.isFile()) {
    throw new Error(
      `Missing ${label}: ${file}\nRun the workspace build first (omit --skip-build).`,
    );
  }
}

// 从 package.json exports 推导 @zcode/* 别名。必须枚举全部子路径:esbuild 按
// 前缀改写 alias,漏加子路径曾反复导致入口文件被误当成目录(cli build 同教训);
// 通用 "." 排最后。shared 的 exports 指向 src/*.ts,闭包是 esbuild 现场编译 TS。
export const deriveWorkspaceAliases = async ({
  workspaceRoot = root,
  packages = tuiClosurePackages,
} = {}) => {
  const aliases = {};
  for (const { specifier, directory } of packages) {
    const manifest = await readJson(resolve(workspaceRoot, directory, "package.json"));
    const entries = Object.entries(manifest.exports ?? { ".": manifest.main });
    for (const [subpath, target] of entries) {
      const resolved = typeof target === "string" ? target : (target?.import ?? target?.default);
      if (typeof resolved !== "string") continue;
      aliases[subpath === "." ? specifier : `${specifier}${subpath.slice(1)}`] = resolve(
        workspaceRoot,
        directory,
        resolved,
      );
    }
  }
  return Object.fromEntries(
    // 更深的子路径别名排前面,通用入口排最后(esbuild 按前缀匹配 alias,
    // 与 cli build.mjs 的排序意图一致)。
    Object.entries(aliases).sort(([a], [b]) => b.split("/").length - a.split("/").length),
  );
};

// 通过入口文件回溯定位已安装包:部分上游包(exports 不含 "./package.json",
// 如 @mbears/opentui-core、web-tree-sitter)不能 require("<name>/package.json")。
// 必须从消费者上下文解析版本:hoisted 布局下多版本并存,根 node_modules 的
// 版本可能不是闭包实际解析到的(实测 shiki 根为 v3、tui 上下文为 v4)。
export const resolveInstalledPackage = (requireFrom, name) => {
  const req = createRequire(requireFrom);
  const entry = req.resolve(name);
  let directory = dirname(entry);
  for (;;) {
    try {
      const manifest = JSON.parse(readFileSync(resolve(directory, "package.json"), "utf8"));
      if (manifest.name === name) {
        return { root: directory, version: manifest.version };
      }
    } catch {
      // 继续向上找包根。
    }
    const parent = dirname(directory);
    if (parent === directory) {
      throw new Error(`Cannot locate installed package root for ${name} from ${entry}`);
    }
    directory = parent;
  }
};

export const resolveDependencyVersions = ({ requireFrom, names }) =>
  Object.fromEntries(
    names.map((name) => {
      const { version } = resolveInstalledPackage(requireFrom, name);
      if (typeof version !== "string" || version === "") {
        throw new Error(`Installed package ${name} has no version.`);
      }
      return [name, version];
    }),
  );

// koffi 版本必须与 @mbears/opentui-core 的 optionalDependencies 对齐,否则 npm
// 会装出两份 koffi,主包与 opentui 的 native 绑定可能错位。
export const assertKoffiAlignment = ({
  tuiRequireFrom,
  koffiVersion,
  opentuiSpecifier = "@mbears/opentui-core",
}) => {
  const { root: opentuiRoot } = resolveInstalledPackage(tuiRequireFrom, opentuiSpecifier);
  const optional = readFileSync(resolve(opentuiRoot, "package.json"), "utf8");
  const pinned = JSON.parse(optional).optionalDependencies?.koffi;
  if (typeof pinned !== "string") {
    throw new Error(`${opentuiSpecifier} does not pin koffi in optionalDependencies.`);
  }
  const normalize = (value) => value.replace(/^[^0-9]*/, "");
  if (normalize(pinned) !== normalize(koffiVersion)) {
    throw new Error(
      `koffi version mismatch: published ${koffiVersion}, ${opentuiSpecifier} pins ${pinned}.`,
    );
  }
};

export const assertTuiBundleExternals = (metafile, { allowed = tuiExternalDependencies } = {}) => {
  const output = Object.values(metafile.outputs).find((candidate) => candidate.entryPoint);
  if (!output) throw new Error("TUI bundle metafile has no entry output.");
  const externalImports = new Set(
    output.imports.filter((candidate) => candidate.external).map((candidate) => candidate.path),
  );
  for (const specifier of externalImports) {
    // Node 内建模块(裸名与 node: 前缀)不进 dependencies,保持 external。
    if (isBuiltin(specifier)) continue;
    if (!allowed.includes(specifier)) {
      throw new Error(`TUI bundle keeps unexpected external import: ${specifier}`);
    }
  }
  // 单向约束:保留的外部导入 ⊆ 声明集合即可。manifest 声明完整集合(超集),
  // 覆盖运行时懒加载路径;个别依赖可能不可达(如 keyring 所在模块不在闭包内),
  // 多声明只是多装一个包,不会出错。
};

export const assertTuiBundleInputs = (
  metafile,
  { workspaceRoot = root, packages = tuiClosurePackages } = {},
) => {
  const allowedDirectories = packages.map(({ directory }) => resolve(workspaceRoot, directory));
  for (const input of Object.keys(metafile.inputs)) {
    const absoluteInput = resolve(workspaceRoot, input);
    if (
      !allowedDirectories.some(
        (directory) =>
          absoluteInput.startsWith(`${directory}${sep}`) || absoluteInput === directory,
      )
    ) {
      throw new Error(`TUI bundle pulled in a file outside the closure: ${input}`);
    }
  }
};

export const buildMainPackageManifest = ({ version, dependencyVersions }) => ({
  name: mainPackageName,
  version,
  description: "ZCode coding agent CLI: terminal TUI and headless runtime.",
  license: "Apache-2.0",
  bin: { zcode: "dist/zcode.cjs" },
  files: ["dist"],
  // scoped 包默认按私有收费:首次 publish 无 --access public 会 E402
  // (2026-12-07 v4.0.1 首发实测),publishConfig 在清单级固化公开语义。
  publishConfig: { access: "public" },
  engines: { node: nodeEngineRange },
  repository: { type: "git", url: repositoryUrl },
  dependencies: {
    [tuiPackageName]: version,
    ...Object.fromEntries(mainDependencyNames.map((name) => [name, dependencyVersions[name]])),
  },
});

export const buildTuiPackageManifest = ({ version, dependencyVersions }) => ({
  name: tuiPackageName,
  version,
  description: `Terminal UI runtime bundle for ${mainPackageName}.`,
  license: "Apache-2.0",
  type: "module",
  main: "./dist/index.js",
  // "./package.json" 供 CLI 的 tui-runtime-loader 解析探测回退判定用,
  // 与 workspace 包 @zcode/tui 的 exports 保持一致。
  exports: { ".": { import: "./dist/index.js" }, "./package.json": "./package.json" },
  // scoped 包公开发布语义,同主包(见 buildMainPackageManifest)。
  publishConfig: { access: "public" },
  files: ["dist"],
  engines: { node: nodeEngineRange },
  repository: { type: "git", url: repositoryUrl },
  dependencies: Object.fromEntries(
    tuiExternalDependencies.map((name) => [name, dependencyVersions[name]]),
  ),
});

export const buildTuiClosureBundle = async ({ workspaceRoot = root, outfile }) => {
  const entryFile = resolve(workspaceRoot, tuiEntryBundle);
  if (!existsSync(entryFile)) {
    throw new Error(
      `Missing TUI entry bundle: ${entryFile}\nRun the workspace build first (omit --skip-build).`,
    );
  }
  const result = await build({
    absWorkingDir: workspaceRoot,
    alias: await deriveWorkspaceAliases({ workspaceRoot }),
    bundle: true,
    // 第三方闭包保持 external(声明进 npm dependencies):opentui-core 含 Bun 风格
    // 的 import type "file" 属性,esbuild 解析直接报错;且 shiki/tree-sitter/koffi
    // 都依赖包内资产按相对路径加载,内联必坏。
    external: tuiExternalDependencies,
    entryPoints: [entryFile],
    format: "esm",
    keepNames: true,
    legalComments: "none",
    logLevel: "info",
    metafile: true,
    minify: true,
    outfile,
    platform: "node",
    sourcemap: false,
    target: "node22",
  });
  const metafile = result.metafile;
  if (!metafile) {
    throw new Error("esbuild did not return a metafile for the TUI closure bundle.");
  }
  assertTuiBundleExternals(metafile);
  assertTuiBundleInputs(metafile, { workspaceRoot });
  return metafile;
};

// 发布渠道必须内嵌生产 provider 配置:stageBuiltinProviderConfig 按 ZCODE_ENV
// 在生产/测试配置间选择,本地默认构建会内嵌测试配置(实测深比较证实),发出去
// 会把测试供应商配置交付给用户。这里与生产配置深比较,两种构建模式都兜住。
const assertProductionProviderConfig = async (providerFile) => {
  const staged = await readJson(providerFile);
  const production = await readJson(resolve(root, "config/provider/zcode-builtin.json"));
  if (JSON.stringify(staged) !== JSON.stringify(production)) {
    throw new Error(
      `Staged provider config does not match production (${providerFile}). Rebuild the CLI with ZCODE_ENV=production.`,
    );
  }
};

const stageMainPackage = async ({ stagingRoot, version, dependencyVersions }) => {
  const cliDist = resolve(root, "apps/zcode-cli/packages/cli/dist");
  const packageRoot = resolve(stagingRoot, "zcode-cli");
  await assertFile(resolve(cliDist, "zcode.cjs"), "CLI bundle");
  await assertFile(resolve(cliDist, "provider/zcode-builtin.json"), "Agent provider config");
  await assertFile(resolve(cliDist, "THIRD-PARTY-NOTICES.md"), "third-party notices");
  await assertProductionProviderConfig(resolve(cliDist, "provider/zcode-builtin.json"));

  await rm(packageRoot, { force: true, recursive: true });
  await mkdir(packageRoot, { recursive: true });
  // 按发行白名单拷贝(与上方三个 assertFile 一致),不做整目录 cp:--skip-build
  // 复用旧 dist 时,coverage 构建残留的 .map 等调试产物会被整目录拷贝带进发布包,
  // 白名单让非发行产物根本进不来,也不需要事后逐类清理。
  const stagedDist = resolve(packageRoot, "dist");
  await mkdir(stagedDist, { recursive: true });
  await cp(resolve(cliDist, "zcode.cjs"), resolve(stagedDist, "zcode.cjs"));
  await cp(resolve(cliDist, "provider"), resolve(stagedDist, "provider"), { recursive: true });
  await cp(resolve(cliDist, "THIRD-PARTY-NOTICES.md"), resolve(stagedDist, "THIRD-PARTY-NOTICES.md"));
  await chmod(resolve(stagedDist, "zcode.cjs"), executableFileMode);
  await writeFile(
    resolve(packageRoot, "package.json"),
    `${JSON.stringify(buildMainPackageManifest({ version, dependencyVersions }), null, 2)}\n`,
  );
  return packageRoot;
};

const stageTuiPackage = async ({ stagingRoot, version, dependencyVersions }) => {
  const packageRoot = resolve(stagingRoot, "zcode-tui");
  await rm(packageRoot, { force: true, recursive: true });
  await mkdir(resolve(packageRoot, "dist"), { recursive: true });
  await buildTuiClosureBundle({
    outfile: resolve(packageRoot, "dist", "index.js"),
  });
  await writeFile(
    resolve(packageRoot, "package.json"),
    `${JSON.stringify(buildTuiPackageManifest({ version, dependencyVersions }), null, 2)}\n`,
  );
  return packageRoot;
};

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
    return;
  }
  if (!options.skipBuild) {
    run("pnpm", ["--filter", "@zcode/cli...", "build"]);
  }

  // 版本轴与桌面/发布 tag 同线(根 package.json),保证 npm 包、tag、桌面安装器
  // 三处版本一致;apps/zcode-cli 的独立版本线不再用于发布。
  const version = await readRootPackageVersion({ root });
  const tuiRequireFrom = resolve(root, tuiEntryBundle);
  const cliRequireFrom = resolve(root, cliEntryBundle);
  const tuiDependencyVersions = resolveDependencyVersions({
    requireFrom: tuiRequireFrom,
    names: tuiExternalDependencies,
  });
  const cliDependencyVersions = resolveDependencyVersions({
    requireFrom: cliRequireFrom,
    names: mainDependencyNames,
  });
  if (cliDependencyVersions["@napi-rs/keyring"] !== tuiDependencyVersions["@napi-rs/keyring"]) {
    throw new Error(
      `@napi-rs/keyring resolves to different versions for the CLI (${cliDependencyVersions["@napi-rs/keyring"]}) and the TUI closure (${tuiDependencyVersions["@napi-rs/keyring"]}).`,
    );
  }
  assertKoffiAlignment({ tuiRequireFrom, koffiVersion: cliDependencyVersions.koffi });
  const dependencyVersions = { ...cliDependencyVersions, ...tuiDependencyVersions };

  const stagingRoot = resolve(options.outDir, version);
  await rm(stagingRoot, { force: true, recursive: true });
  await mkdir(stagingRoot, { recursive: true });
  const mainPackageRoot = await stageMainPackage({ stagingRoot, version, dependencyVersions });
  const tuiPackageRoot = await stageTuiPackage({ stagingRoot, version, dependencyVersions });

  const bundleSize = (await stat(resolve(tuiPackageRoot, "dist", "index.js"))).size;
  console.log(`[npm-release] version: ${version}`);
  console.log(`[npm-release] main package: ${mainPackageRoot}`);
  console.log(
    `[npm-release] tui package: ${tuiPackageRoot} (bundle ${(bundleSize / 1048576).toFixed(1)} MiB)`,
  );
  console.log(
    "[npm-release] publish with: cd <package> && npm publish --registry https://registry.npmjs.org",
  );
}

const entryPath = process.argv[1];
if (entryPath && import.meta.url === pathToFileURL(entryPath).href) {
  await main();
}
