import assert from "node:assert/strict";
import { test } from "node:test";
import { isModuleNotFoundError, loadNodeTuiRuntime } from "../src/tui-runtime-loader";

const moduleNotFoundError = (specifier: string): Error =>
  Object.assign(new Error(`Cannot find module '${specifier}'`), {
    code: "ERR_MODULE_NOT_FOUND",
  });

const loaderOf = (results: Map<string, Promise<unknown>>) => (specifier: string) => {
  const result = results.get(specifier);
  if (!result) throw new Error(`unexpected specifier: ${specifier}`);
  return result;
};

test("workspace TUI runtime resolves first and the published fallback is never loaded", async () => {
  const workspaceModule = { runTui: async () => {} };
  let publishedLoaded = false;
  const module_ = await loadNodeTuiRuntime((specifier) => {
    if (specifier === "@zcode/tui") return Promise.resolve(workspaceModule);
    publishedLoaded = true;
    return Promise.resolve({});
  });
  assert.equal(module_, workspaceModule);
  assert.equal(publishedLoaded, false);
});

test("module-not-found on the workspace package falls back to the published package", async () => {
  const publishedModule = { runTui: async () => {} };
  const module_ = await loadNodeTuiRuntime(
    loaderOf(
      new Map([
        ["@zcode/tui", Promise.reject(moduleNotFoundError("@zcode/tui"))],
        ["@dc99-tech/zcode-tui", Promise.resolve(publishedModule)],
      ]),
    ),
  );
  assert.equal(module_, publishedModule);
});

test("non-not-found workspace failures propagate without touching the fallback", async () => {
  const nativeFailure = Object.assign(new Error("binding closed"), { code: "ERR_DLOPEN_FAILED" });
  let publishedLoaded = false;
  await assert.rejects(
    loadNodeTuiRuntime((specifier) => {
      if (specifier === "@zcode/tui") return Promise.reject(nativeFailure);
      publishedLoaded = true;
      return Promise.resolve({});
    }),
    (error: unknown) => error === nativeFailure,
  );
  assert.equal(publishedLoaded, false);
});

test("both runtimes unavailable reports the published package failure as primary", async () => {
  const publishedFailure = moduleNotFoundError("@dc99-tech/zcode-tui");
  await assert.rejects(
    loadNodeTuiRuntime(
      loaderOf(
        new Map([
          ["@zcode/tui", Promise.reject(moduleNotFoundError("@zcode/tui"))],
          ["@dc99-tech/zcode-tui", Promise.reject(publishedFailure)],
        ]),
      ),
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /@zcode\/tui/);
      assert.match(error.message, /@dc99-tech\/zcode-tui/);
      assert.equal((error as { cause?: unknown }).cause, publishedFailure);
      return true;
    },
  );
});

test("isModuleNotFoundError matches only ERR_MODULE_NOT_FOUND", () => {
  assert.equal(isModuleNotFoundError(moduleNotFoundError("@zcode/tui")), true);
  assert.equal(isModuleNotFoundError(new Error("plain")), false);
  assert.equal(isModuleNotFoundError(Object.assign(new Error("x"), { code: "ERR_DLOPEN_FAILED" })), false);
  assert.equal(isModuleNotFoundError(null), false);
  assert.equal(isModuleNotFoundError(undefined), false);
  assert.equal(isModuleNotFoundError("ERR_MODULE_NOT_FOUND"), false);
});
