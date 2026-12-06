# ZCode unified Node distribution

## Product rules

- The Node distribution is named `zcode`, with executable `bin/zcode.mjs` and installed command `zcode`.
- `zcode` starts the existing terminal UI. All arguments except a leading `--web` are forwarded unchanged to the existing CLI (including `tui`, prompt, login, resume and internal protocol commands).
- `zcode --web` starts the existing local HTTP/WebSocket server with bundled Web assets and Agent. Existing Web flags remain available: `--workspace`, `--host`, `--port`, `--open`, `--no-open`, `--token`, `--no-token`.
- Only a leading `--web` selects Web mode; a prompt value containing `--web` must remain CLI input. CLI parsing, locale, permissions and sessions keep their existing owner.
- `zcode --help` includes the Web invocation plus existing CLI help; `zcode --web --help` describes Web flags. `zcode --version` reports the distribution version.
- Web keeps localhost binding, automatic port selection and non-loopback token defaults. TUI inherits the real terminal in the same process; the launcher must not consume its stdin or print Web status.

## Ownership and boundaries

The release scripts own archive assembly and installation. They reuse the CLI's existing `collectSeaTuiAssets` build API for the TUI dependency closure, workspace export rewriting, dependency-version placement, native libraries and workers. This build API is not a new runtime service dependency. Root release scripts are outside the runtime module roots in `architecture-policy.yaml`; the referenced CLI module is legacy and has no module contract.

TUI assets are placed under `agent/node_modules`, preserving package-relative paths and keeping their dependency versions separate from server dependencies. The CLI's built `provider/` config and third-party notices accompany `agent/zcode.cjs`; its external Playwright runtime is also included. Assets for the existing six SEA targets are combined; duplicate paths must have identical hashes or packaging fails. Required missing assets fail the build, including with `--skip-build`.

The launcher imports the existing Agent CLI entry in the same process, setting `process.argv[1]` to that entry so self-spawned CLI workers continue to use the canonical Agent. It introduces no session state, persistence, queue, replay or lease owner. The existing Web server owns its Agent process; the launcher forwards shutdown and observes child exit/error.

```mermaid
sequenceDiagram
    participant User
    participant Launcher as zcode launcher
    participant CLI as Existing CLI / TUI
    participant Server as Existing Web server
    participant Agent as Agent app-server
    User->>Launcher: argv
    alt no leading --web
        Launcher->>CLI: import Agent entry with original arguments and terminal
        CLI->>CLI: existing runtime admission and persistence
    else leading --web
        Launcher->>Server: spawn with workspace, static root and Agent command
        Server->>Agent: existing app-server --stdio lifecycle
        User->>Launcher: shutdown
        Launcher->>Server: SIGTERM
    end
```

## Packaging and migration

- Build with `pnpm build:zcode`; output is `dist/zcode/releases/<version>/zcode-<version>.tar.gz`, plus checksum, `latest.json` and `install.sh`.
- Node remains required, at the version pinned in `mise.toml`. The archive includes TUI assets for macOS, Linux and Windows (arm64/x64); native functionality must be verified per platform rather than inferred from asset presence.
- The archive ships one shared `node-pty` JS tree for every platform, so `@lydell/node-pty-*` prebuilds may only fill platforms the official `node-pty` package does not ship. They must never overwrite the official darwin/win32 prebuilds, because the platform packages are a different version (resize takes 5 arguments, the official JS passes 3). Linux has no official prebuild, so Linux terminal resize in this shared tree still pairs mismatched JS and native; this is a known limit until the shared `node-pty` version changes.
- The default CLI build is the release shape: esbuild minifies the bundle, keeps function/class names, and does not emit a sourcemap. `ZCODE_E2E_COVERAGE=1` is the only debug exception, preserving original symbols and the sourcemap for coverage. `pnpm build:zcode` packages this default output.
- Build download URL: `--base-url` overrides `ZCODE_DIST_BASE_URL`; environment overrides `.env.local`, which overrides `.env`. Missing URL fails before building. Installer `ZCODE_DIST_BASE_URL` overrides its embedded default.
- Installer `ZCODE_DIST_HOME` overrides `~/.zcode/runtime`; `ZCODE_DIST_BIN_DIR` overrides `~/.local/bin`. These release-only variables do not change CLI/session data directories. Installation writes the `zcode` launcher and preserves existing user data.
- The former Lite distribution (`pnpm build:lite`, `scripts/build-zcode-lite.mjs`, `dist/zcode-lite`) has been fully removed from the repo; `pnpm build:zcode` is the single distribution build. Do not automatically delete old Lite installations on user machines.
- The npm channel publishes two packages from the same CLI build: `@dc99-tech/zcode-cli` (bin `zcode`; ships the minified `dist/zcode.cjs` with its `provider/` config and third-party notices) and `@dc99-tech/zcode-tui` (one minified ESM bundle of the six workspace TUI closure packages, with their third-party dependencies declared and kept external). Both take the root `package.json` version — the same line that names desktop release tags and `v*` tags, so npm packages, tags and desktop installers share one version axis. The CLI bundle's `--version` banner also reads this line since the npm-channel alignment (2026-12-06); the `apps/zcode-cli` version line no longer drives runtime display.
- Platform-native binaries are never re-packaged for npm: the upstream optionalDependencies mechanism installs only the current platform's files (`@mbears/opentui-core-<platform>-<arch>`, `koffi`, `unsafe-pointer`, `@napi-rs/keyring`). `koffi` must be explicitly declared in the published manifest; it is absent from the CLI workspace dependencies and previously resolved only through the pnpm hoisted layout.
- The TUI loader resolves `@zcode/tui` first (workspace, tar.gz and desktop channels unchanged) and falls back to `@dc99-tech/zcode-tui` only when that import cannot be resolved (npm installs).
- The npm packages ship the CLI only: `--web` (web/server dist plus launcher) and remote-session resources (the shared `node-pty` tree and friends) remain tar.gz-channel-only. `engines` requires Node >= 22, matching the bundle target.
- Publishing is owned by the release workflow: a `publish-npm` job in `release.yml` runs on `v*` tags behind the same publish gate, skips versions already present on the registry, and authenticates with the `NPM_TOKEN` repository secret.

## Acceptance and validation

1. Launcher process tests prove default CLI routing, unchanged CLI arguments, help/version, exit-code propagation and no Web startup in TUI mode.
2. Web process tests prove leading flag routing, workspace/static-root/Agent configuration, invalid arguments, help and shutdown behavior without requiring a model or network service.
3. Installer test uses a local fixture archive to prove the installed command is `zcode` and defaults to CLI while forwarding `--web`.
4. Build a real release, extract outside the repository, unset workspace module fallbacks, import its TUI/native runtime and interact with it through a pseudo-terminal. Verify first render and clean keyboard exit without sending a model prompt.
5. Start the same extracted release with `--web`; verify HTML, `/api/server-info`, workspace and WebSocket connection, then stop it.
6. Run root typecheck, lint and architecture checks. Report actual platform and any unexecuted cross-platform or model-call paths.
7. Inspect `agent/zcode.cjs`: it is minified and no sourcemap is shipped; `zcode --version` still works.
8. Build both npm packages, install the packed tarballs offline into an isolated prefix, and verify `zcode --version`, resolution of `@dc99-tech/zcode-tui` and the current-platform opentui package inside the installed tree, and a headless `--help` run. Re-run the tar.gz smoke to prove the loader still prefers `@zcode/tui`. Interactive TUI render on the npm install is verified in a real terminal and recorded as such, with anything unexecuted stated explicitly.

## Recorded validation (2026-09-20, open-source branch)

- `node --test scripts/zcode-distribution.test.mjs`: 5 process/installer tests passed.
- `pnpm build:zcode --base-url https://downloads.example.com/zcode/`: complete CLI, server and Web build passed. Final assembly was repeated with `--skip-build` after adding the CLI sidecar config.
- `node scripts/zcode-distribution-smoke.mjs dist/zcode/releases/3.14.0/zcode-3.14.0.tar.gz`: passed on macOS arm64, Node 24.14.0, outside the repository with an isolated data directory. Covers native TUI import, initialized screen, keyboard exit, Web HTML, server-info, workspace, WebSocket and shutdown. Exit code 0; no model prompt sent.
- Root `pnpm typecheck`, `pnpm lint` and `pnpm architecture:check --changed` passed; lint retains existing repository warnings.
- Cross-platform assets were collected, but Linux, Windows and macOS x64 execution were not tested. WebSocket connectivity is checked; an authenticated model conversation and browser GUI E2E are outside this packaging smoke test.
- Third-party notice freshness check passed after regenerating the root package manifest hash; the repository still reports 14 pre-existing material-review items, so this is not a strict release-compliance approval.

## Recorded validation (2026-09-24, closed repository `closed/infra-absorb`)

- `node --test scripts/zcode-distribution.test.mjs`: 5 process/installer tests passed.
- `pnpm build:zcode --base-url http://downloads.example.invalid/zcode/`: CLI, server and Web builds passed; assembly first failed because `@zcode/shared` has no build script and its `dist/` only exists after root `pnpm typecheck` (`tsc -b` emit). After `pnpm typecheck`, assembly with `--skip-build` passed. Running `pnpm typecheck` after the server build overwrites `packages/server/dist/entry-http.js` with the unbundled `tsc` output, so rebuild the server before assembling.
- The server HTTP bundle inlined `yauzl` and crashed on load (`Dynamic require of "fs" is not supported`); `yauzl` is now external and declared by `@zcode/server`, and both this distribution and `build:lite` copy it.
- `node scripts/zcode-distribution-smoke.mjs dist/zcode/releases/3.14.3/zcode-3.14.3.tar.gz`: passed on macOS arm64, Node 24.14.0 (native TUI import, initialized render, keyboard exit, Web HTML, server-info, workspace, WebSocket, shutdown). The TUI readiness check now strips terminal control sequences because the renderer interleaves them between characters.
- Linux, Windows and macOS x64 execution were not tested.

## Recorded validation (2026-12-06, npm channel, Windows 10 x64)

- `node --test scripts/zcode-npm-release.test.mjs`: 8 tests passed (alias derivation incl. subpath ordering, consumer-context version resolution, external/input assertions, both manifests, koffi alignment).
- `node scripts/build-npm-release.mjs` with `ZCODE_ENV=production`: full workspace CLI rebuild plus TUI closure bundle (1.1 MiB, minified ESM, target node22) staged both packages at `dist/zcode/npm/0.18.0/`. The production provider guard failed the first staging attempt as designed (locally built `dist/provider/zcode-builtin.json` deep-equals the test config without `ZCODE_ENV=production`); the production rerun passed with staged config deep-equal to `config/provider/zcode-builtin.json`.
- `npm pack` produced `dc99-tech-zcode-cli-0.18.0.tgz` and `dc99-tech-zcode-tui-0.18.0.tgz`.
- `npm install --global --prefix .scratch/npm-smoke <two tarballs>` on npm 12.2.3, Node 24.21.0: 78 packages in 46s. Only `@mbears/opentui-core-win32-x64` was installed — no darwin/linux native packages — confirming optionalDependencies platform gating. `unsafe-pointer`'s `node-gyp-build` install script was blocked by the local `allow-scripts` policy; runtime impact was not exercised (optional dependency of opentui-core).
- `<prefix>/zcode.cmd --version` printed `0.18.0`; `--help` rendered headless; `import("@dc99-tech/zcode-tui")` from the installed tree resolved and exported `runTui` (the loader fallback target works in the real install layout, dependencies nested under the package per npm 12 global layout).
- CLI loader fallback (`feat(cli)` commit): `tests/tui-runtime-loader.test.ts` 5/5; rebuilt `dist/zcode.cjs` keeps the variable-form dynamic import and `@zcode/tui` first; CLI turbo typecheck 34/34; root lint and `pnpm architecture:check --changed` passed.
- Interactive TUI render from the npm install in a real terminal was not tested (no TTY in the automation environment); Linux and macOS npm installs were not tested; the `publish-npm` workflow job has not run against a tag yet (first real `npm publish` pending); the tar.gz channel smoke was not re-run (loader preference for `@zcode/tui` is covered by unit tests and the workspace path is unchanged).
