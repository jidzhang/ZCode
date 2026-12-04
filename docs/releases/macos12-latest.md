## What's new

- Synced with upstream ZCode 4.0.0.
- Preinstalled tools for document work: Python, qpdf, pandoc, poppler and LibreOffice install on demand from Settings → Resource manager, with download progress, update and remove; document plugins use them automatically.
- New "Reply language" setting: the agent replies in the language you enter; leave it empty to follow the conversation language.
- When the window crashes, the error page offers "Restart app" instead of leaving you to kill the process.
- Closing the window while sessions are still running now asks for confirmation, so work is not silently lost.
- Skill changes (added, removed, renamed, enabled or disabled) take effect in the session you already have open.
- Plugins shipped inside a project folder must be trusted before they load, and trusted again if their declaration changes.
- Fixed the white flash when opening plugin panels (PDF, presentations) in dark theme.
- The `@` / `$` / `#` / `/` candidate panel keeps your scroll position when the list refreshes in the background.
- Settings additions: always run subagents in the background, and a token budget reminder.
- Headless browser tasks started from the CLI can now reuse a saved login state.

---

## 本次更新

- 同步上游 ZCode 4.0.0。
- 文档处理新增预装工具：Python、qpdf、pandoc、poppler、LibreOffice，可在 设置 → 资源管理 中按需下载，支持进度显示、更新和删除；文档插件会自动使用这些工具。
- 新增「回复语言」设置：Agent 用你填写的语言回复，留空时跟随对话语言。
- 界面崩溃时错误页提供「重启应用」，不必自己去结束进程。
- 还有会话在运行时关闭窗口会先确认，不再静默丢掉正在跑的任务。
- 新增、删除、改名、启用或停用 skill 后，当前打开的会话直接生效，不用另开新会话。
- 项目目录里自带的插件需要先手动信任才会加载，声明变化后会要求重新确认。
- 修复深色主题下打开插件面板（PDF、演示文稿）时的白闪。
- 输入框 `@`、`$`、`#`、`/` 的候选面板在后台刷新时保持原有滚动位置。
- 设置项新增：子智能体总在后台运行、Token 预算提醒。
- CLI 无头浏览器任务可以复用已保存的登录态。

---

> 适用于 macOS 12（Monterey）。macOS 13 及以上请使用通用版 Release；正在用通用版的设备不要安装本版。本版无自动更新，升级请回到本 Release 手动下载；未签名，首开被拦请右键「打开」或执行 `xattr -d com.apple.quarantine /Applications/ZCode.app`。
