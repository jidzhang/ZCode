import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isTuiPackageResolvable,
  loadNodeTuiRuntime,
} from "../src/tui-runtime-loader";

const moduleNotFoundError = (specifier: string): Error =>
  Object.assign(new Error(`Cannot find module '${specifier}'`), {
    code: "ERR_MODULE_NOT_FOUND",
  });

const loaderOf = (results: Map<string, Promise<unknown>>) => (specifier: string) => {
  const result = results.get(specifier);
  if (!result) throw new Error(`unexpected specifier: ${specifier}`);
  return result;
};

// 解析探测注入:返回 true 表示包在,抛错表示包缺失。键与生产探测一致,
// 是 "<name>/package.json" 形式。
const resolverOf = (installed: Map<string, boolean>) => (specifier: string) => {
  if (installed.get(specifier)) return {};
  throw moduleNotFoundError(specifier);
};

const workspaceInstalled = resolverOf(new Map([["@zcode/tui/package.json", true]]));
const workspaceMissing = resolverOf(new Map([["@zcode/tui/package.json", false]]));

test("workspace TUI runtime resolves first and the published fallback is never loaded", async () => {
  const workspaceModule = { runTui: async () => {} };
  let publishedLoaded = false;
  const module_ = await loadNodeTuiRuntime((specifier) => {
    if (specifier === "@zcode/tui") return Promise.resolve(workspaceModule);
    publishedLoaded = true;
    return Promise.resolve({});
  }, workspaceInstalled);
  assert.equal(module_, workspaceModule);
  assert.equal(publishedLoaded, false);
});

test("unresolvable workspace package falls back to the published package", async () => {
  const publishedModule = { runTui: async () => {} };
  const module_ = await loadNodeTuiRuntime(
    loaderOf(
      new Map([["@dc99-tech/zcode-tui", Promise.resolve(publishedModule)]]),
    ),
    workspaceMissing,
  );
  assert.equal(module_, publishedModule);
});

test("workspace load failures propagate without touching the fallback when the package is installed", async () => {
  // 包在但加载失败(原生绑定损坏、任意运行时错误):这是 TUI 安装损坏,
  // 必须原样上抛,不得静默换发行包。
  const nativeFailure = Object.assign(new Error("binding closed"), { code: "ERR_DLOPEN_FAILED" });
  let publishedLoaded = false;
  await assert.rejects(
    loadNodeTuiRuntime((specifier) => {
      if (specifier === "@zcode/tui") return Promise.reject(nativeFailure);
      publishedLoaded = true;
      return Promise.resolve({});
    }, workspaceInstalled),
    (error: unknown) => error === nativeFailure,
  );
  assert.equal(publishedLoaded, false);
});

test("transitive module-not-found inside an installed workspace package propagates without fallback", async () => {
  // @zcode/tui 解析成功但其传递依赖缺失时,Node 抛 ERR_MODULE_NOT_FOUND 且
  // message 指名子包——解析探测不读错误文本,包在即视为安装损坏并上抛。
  const transitiveFailure = Object.assign(
    new Error(
      "Cannot find package '@mbears/opentui-core' imported from /x/node_modules/@zcode/tui/dist/index.js",
    ),
    { code: "ERR_MODULE_NOT_FOUND" },
  );
  let publishedLoaded = false;
  await assert.rejects(
    loadNodeTuiRuntime((specifier) => {
      if (specifier === "@zcode/tui") return Promise.reject(transitiveFailure);
      publishedLoaded = true;
      return Promise.resolve({ runTui: async () => {} });
    }, workspaceInstalled),
    (error: unknown) => error === transitiveFailure,
  );
  assert.equal(publishedLoaded, false);
});

test("both runtimes unavailable aggregates the detection and published failures", async () => {
  const publishedFailure = moduleNotFoundError("@dc99-tech/zcode-tui");
  await assert.rejects(
    loadNodeTuiRuntime(
      loaderOf(new Map([["@dc99-tech/zcode-tui", Promise.reject(publishedFailure)]])),
      workspaceMissing,
    ),
    (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.match(error.message, /@zcode\/tui/);
      assert.match(error.message, /@dc99-tech\/zcode-tui/);
      assert.match(error.errors[0].message, /is not installed/);
      assert.equal(error.errors[1], publishedFailure);
      return true;
    },
  );
});

test("a resolved runtime without a runTui export fails with a named diagnostic", async () => {
  await assert.rejects(
    loadNodeTuiRuntime((specifier) => {
      if (specifier === "@zcode/tui") return Promise.resolve({});
      throw new Error(`unexpected specifier: ${specifier}`);
    }, workspaceInstalled),
    /TUI runtime package "@zcode\/tui" has no runTui export/,
  );
});

test("isTuiPackageResolvable only trusts successful manifest resolution", () => {
  assert.equal(isTuiPackageResolvable(() => ({}), "@zcode/tui"), true);
  assert.equal(
    isTuiPackageResolvable(() => {
      throw moduleNotFoundError("@zcode/tui/package.json");
    }, "@zcode/tui"),
    false,
  );
  assert.equal(
    isTuiPackageResolvable(() => {
      throw Object.assign(new Error("broken exports"), { code: "ERR_INVALID_MODULE_SPECIFIER" });
    }, "@zcode/tui"),
    false,
  );
});
