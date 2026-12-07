import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  assertKoffiAlignment,
  assertTuiBundleExternals,
  assertTuiBundleInputs,
  buildMainPackageManifest,
  buildTuiPackageManifest,
  deriveWorkspaceAliases,
  resolveDependencyVersions,
  resolveInstalledPackage,
  tuiClosurePackages,
  tuiExternalDependencies,
} from "./build-npm-release.mjs";

const root = resolve(import.meta.dirname, "..");
const tuiRequireFrom = resolve(root, "apps/zcode-cli/packages/tui/package.json");

test("workspace aliases cover every closure package with exact export targets", async () => {
  const aliases = await deriveWorkspaceAliases({ workspaceRoot: root });
  assert.ok(aliases["@zcode/tui"].endsWith(resolve(root, "apps/zcode-cli/packages/tui/dist/index.js")));
  assert.ok(
    aliases["@zcode/shared/sqlite-migrations"].endsWith(
      resolve(root, "packages/shared/src/sqlite-migrations/index.ts"),
    ),
  );
  assert.ok(aliases["@zcode/model-option-map"].endsWith(resolve(root, "packages/model-option-map/src/index.ts")));
  assert.ok(
    aliases["@zcode/session-control/contracts"].endsWith(
      resolve(root, "packages/session-control/src/contract.ts"),
    ),
  );
  assert.ok(aliases["@zcode/contracts"].endsWith(resolve(root, "apps/zcode-cli/packages/contracts/dist/index.js")));
  for (const { specifier } of tuiClosurePackages) {
    assert.ok(
      Object.keys(aliases).some((key) => key === specifier || key.startsWith(`${specifier}/`)),
      `missing aliases for ${specifier}`,
    );
  }
  // esbuild 按前缀匹配 alias:子路径别名必须排在通用入口之前。
  assert.ok(
    Object.keys(aliases).indexOf("@zcode/shared/sqlite-migrations") <
      Object.keys(aliases).indexOf("@zcode/shared"),
  );
});

test("resolveInstalledPackage walks to the package root for exports without ./package.json", () => {
  const opentui = resolveInstalledPackage(tuiRequireFrom, "@mbears/opentui-core");
  assert.equal(opentui.version, "0.2.15");
  assert.ok(opentui.root.includes("node_modules"));
  const treeSitter = resolveInstalledPackage(tuiRequireFrom, "web-tree-sitter");
  assert.equal(treeSitter.version, "0.25.10");
});

test("dependency versions resolve from the consumer context, not the hoisted root", () => {
  const versions = resolveDependencyVersions({
    requireFrom: tuiRequireFrom,
    names: tuiExternalDependencies,
  });
  assert.equal(versions["@mbears/opentui-core"], "0.2.15");
  assert.match(versions.shiki, /^4\./);
  assert.match(versions.react, /^19\./);
  assert.equal(versions.zod, "4.6.5");
  for (const name of tuiExternalDependencies) {
    assert.match(versions[name], /^\d+\.\d+\.\d+/, `${name} must resolve to an exact version`);
  }
});

test("TUI bundle external assertions keep imports within the declared set", () => {
  const good = {
    outputs: {
      "index.js": {
        entryPoint: "entry",
        imports: [
          ...tuiExternalDependencies.filter((name) => name !== "zod").map((path) => ({ path, external: true })),
          { path: "node:path", external: true },
          { path: "async_hooks", external: true },
        ],
      },
    },
    inputs: {},
  };
  // 保留的外部导入是声明集合的真子集也必须通过(manifest 按完整集合声明)。
  assertTuiBundleExternals(good);

  assert.throws(
    () =>
      assertTuiBundleExternals({
        outputs: {
          "index.js": {
            entryPoint: "entry",
            imports: [...good.outputs["index.js"].imports, { path: "@zcode/tui", external: true }],
          },
        },
        inputs: {},
      }),
    /unexpected external import: @zcode\/tui/,
  );

  assert.throws(
    () =>
      assertTuiBundleExternals({
        outputs: {
          "index.js": {
            entryPoint: "entry",
            imports: [{ path: "some-undeclared-package", external: true }],
          },
        },
        inputs: {},
      }),
    /unexpected external import: some-undeclared-package/,
  );
});

test("TUI bundle input assertions reject files outside the closure", () => {
  const inputs = Object.fromEntries(
    ["apps/zcode-cli/packages/tui/dist/index.js", "packages/shared/src/index.ts"].map((input) => [input, {}]),
  );
  assertTuiBundleInputs({ inputs }, { workspaceRoot: root });
  assert.throws(
    () => assertTuiBundleInputs({ inputs: { ...inputs, "packages/server/src/entry-http.ts": {} } }, { workspaceRoot: root }),
    /outside the closure: packages\/server/,
  );
});

test("main package manifest pins the published TUI package and declares koffi explicitly", () => {
  const manifest = buildMainPackageManifest({
    version: "0.19.0",
    dependencyVersions: { "@napi-rs/keyring": "2.1.2", koffi: "2.15.6", "playwright-core": "1.59.1" },
  });
  assert.equal(manifest.name, "@dc99-tech/zcode-cli");
  assert.equal(manifest.version, "0.19.0");
  assert.deepEqual(manifest.bin, { zcode: "dist/zcode.cjs" });
  assert.deepEqual(manifest.files, ["dist"]);
  assert.deepEqual(manifest.engines, { node: ">=22" });
  assert.equal(manifest.license, "Apache-2.0");
  assert.equal(manifest.dependencies["@dc99-tech/zcode-tui"], "0.19.0");
  assert.equal(manifest.dependencies.koffi, "2.15.6");
  assert.ok(!("private" in manifest), "published manifest must not be private");
});

test("TUI package manifest declares exactly the external runtime set", () => {
  const versions = Object.fromEntries(tuiExternalDependencies.map((name) => [name, "1.0.0"]));
  const manifest = buildTuiPackageManifest({ version: "0.19.0", dependencyVersions: versions });
  assert.equal(manifest.name, "@dc99-tech/zcode-tui");
  assert.equal(manifest.type, "module");
  // "./package.json" 供 CLI loader 解析探测回退判定,与 workspace 包 exports 一致。
  assert.deepEqual(manifest.exports, {
    ".": { import: "./dist/index.js" },
    "./package.json": "./package.json",
  });
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), [...tuiExternalDependencies]);
  assert.ok(!("private" in manifest), "published manifest must not be private");
});

test("koffi alignment fails loudly on version drift", () => {
  assert.doesNotThrow(() => assertKoffiAlignment({ tuiRequireFrom, koffiVersion: "2.15.6" }));
  assert.throws(
    () => assertKoffiAlignment({ tuiRequireFrom, koffiVersion: "9.9.9" }),
    /koffi version mismatch/,
  );
});
