# 安装包不注册系统文件关联（safe-zcode fork 决策）

- 状态：生效（2026-12-15，合并上游 v4.2.0 时确立）
- 适用：桌面端打包配置与 Windows NSIS 安装包

## 背景

上游 v4.2.0 新增「用 ZCode 打开文件」功能：`packages/desktop/electron-builder.config.js`
通过 `fileAssociations: buildAttachmentFileAssociations(productName)` 向系统登记一组附件类型
（pdf、图片、视频、文本、Office、网页/配置等），意图是只作为备选打开程序出现在
「打开方式 / Open with」里。安装后这些扩展名的打开方式列表会默认多出 ZCode。

本 fork 的用户明确拒绝该行为：**安装包不得默认注册任何文件类型关联**。

## 规则

1. `packages/desktop/electron-builder.config.js` 不得声明 `fileAssociations`（electron-builder
   生成 NSIS 的注册段会写入 ProgID 与 `OpenWithProgids`，并出现在系统打开方式列表）。
2. NSIS 脚本（`packages/desktop/build/installer.nsh` 及打包补丁）不得写入任何
   `OpenWithProgids`、`Software\Classes` 扩展名关联或 ProgID。
3. 保留的资源管理器入口只有文件夹/驱动器右键「在 ZCode 中打开」（Main 运行时写 HKCU，
   `specs/desktop-explorer-context-menu.md`），与文件类型关联无关。
4. 上游主进程的附件打开逻辑（`desktopDeepLinkUrl.ts` / `handleOpenAttachmentPaths`）可以保留：
   它只在用户显式把文件交给 ZCode 时生效；没有系统登记时不会出现在默认打开方式里。
5. 回归守卫：`packages/desktop/test/desktopNoFileAssociations.test.ts` 静态检查打包配置与
   NSIS 脚本，禁止重新引入 `fileAssociations` / `OpenWithProgids` / `.ext` 注册。

## 验证

- 单测：`pnpm exec vitest run packages/desktop/test/desktopNoFileAssociations.test.ts`。
- 安装包：生成的 NSIS 安装脚本不包含 `fileAssociations` 相关注册；安装前后系统
  `HKCU\Software\Classes\.pdf` 等不应出现 ZCode 的 `OpenWithProgids` 项。
