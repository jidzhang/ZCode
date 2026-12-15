import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const desktopDir = resolve(import.meta.dirname, "..");
const workspaceRoot = resolve(desktopDir, "../..");

function readDesktopFile(...segments: string[]): string {
  return readFileSync(resolve(desktopDir, ...segments), "utf8");
}

// safe-zcode fork 决策（2026-12-15）：安装包不向系统登记任何文件类型关联。
// 上游 v4.2.0 的 fileAssociations 会让安装后大量扩展名的「打开方式」默认出现 ZCode，
// 用户明确拒绝；这里用静态守卫防止合并上游时被重新带回。见 specs/desktop-no-file-associations.md。
describe("desktop installer never registers file associations", () => {
  it("electron-builder config does not declare fileAssociations", () => {
    const config = readDesktopFile("electron-builder.config.js");
    expect(config).not.toMatch(/\bfileAssociations\s*:/);
    expect(config).not.toMatch(/buildAttachmentFileAssociations\s*\(/);
    expect(config).not.toMatch(/attachment-file-associations/);
  });

  it("Windows NSIS custom script does not write file association registries", () => {
    const nsh = readDesktopFile("build/installer.nsh");
    expect(nsh).not.toMatch(/OpenWithProgids/i);
    expect(nsh).not.toMatch(/WriteRegStr[^\n]*\\Classes\\\./i);
    expect(nsh).not.toMatch(/WriteRegStr[^\n]*ShellNew/i);
  });

  it("packaging scripts do not inject file associations from the upstream helper", () => {
    const builderConfig = readDesktopFile("electron-builder.config.js");
    const banner = resolve(
      workspaceRoot,
      "packages/desktop/scripts/attachment-file-associations.mjs",
    );
    // 模块本身可保留给主进程 argv 解析，但打包配置不得引用它。
    expect(builderConfig).not.toContain("attachment-file-associations");
    expect(readFileSync(banner, "utf8")).toContain("hasAttachmentFileAssociationExtension");
  });
});
