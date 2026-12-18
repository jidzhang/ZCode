## What's new

- Synced with upstream ZCode 4.2.0.
- Chrome extension browser bridge: connect Chrome tabs to ZCode as an extra browser backend for browser-use tasks.
- Attachment preview side pane: preview PDF, Office, image and text attachments in a dedicated right-side pane without leaving the conversation.
- Managed worktrees: create, inspect and remove task worktrees from Settings and task controls; the built-in browser gains a new-tab launcher with recent visits and search.
- Data directory migration: move the ZCode data directory from Settings with startup verification and recovery checks.
- More providers and models: Google Gemini 4 / google-generative-ai / google-interactions, GLM-5.4, MiniMax M4 and TokenHub aggregator; new interface languages (Spanish, Hindi, Indonesian, Portuguese, Turkish).
- Mobile remote control: pull and export mobile logs, update the remote host from the phone, and improved task sync.
- Windows auto-update: Authenticode verification is enforced on the official channel; the self-hosted GitHub channel stays compatible with unsigned local release builds.
- Fork privacy defaults unchanged: telemetry and reporting off, no startup calls to official servers, conversation sharing disabled. The installer registers no file type associations (upstream v4.2.0's "Open with ZCode" registration is removed); the folder right-click "Open in ZCode" menu remains.
- Fixed manual "Auto-name task" failing with `session_title_source_changed` on sessions whose title was already auto-generated (`titleSource=generated`).
- `ZCode Sites` and `Image Search` official plugins are disabled by default; enable them in Settings → Plugins when you need cloud deploy or image search.

---

## 本次更新

- 同步上游 ZCode 4.2.0。
- Chrome 扩展浏览器桥：把 Chrome 标签页接入 ZCode，作为 browser-use 的额外浏览器后端。
- 右侧附件预览面板：PDF、Office、图片、文本等附件直接在独立侧栏预览，不必离开当前对话。
- 托管工作树：可在设置和任务工作区控件中创建、查看、移除任务 worktree；内置浏览器新增新标签启动页，支持最近访问与搜索。
- 数据目录迁移：设置中支持迁移 ZCode 数据目录，并在启动时做完整性核验与恢复检查。
- 更多 Provider 与模型：支持 Google Gemini 4 / google-generative-ai / google-interactions、GLM-5.4、MiniMax M4、TokenHub 聚合；新增西语、印地语、印尼语、葡语、土耳其语界面。
- 手机远控：支持拉取导出手机日志、手机端更新远端 Host，并改进任务同步。
- Windows 自动更新：official 通道启用安装包 Authenticode 验签；自托管 GitHub 通道继续兼容未签名的本地发布包。
- fork 隐私默认不变：遥测与埋点关闭、启动不联系官方服务器、会话分享禁用；安装包不注册任何文件类型关联（已移除上游 v4.2.0 的「用 ZCode 打开」注册），文件夹右键「在 ZCode 中打开」仍然保留。
- 修复手动「自动命名」在标题已是自动生成（`titleSource=generated`）时抛出 `session_title_source_changed` 的问题。
- 官方插件 `ZCode Sites` 与「搜图（Image Search）」默认关闭；需要云端部署或搜图时请在 设置 → 插件 中手动启用。

---

> 适用于 macOS 12（Monterey）。macOS 13 及以上请使用通用版 Release；正在用通用版的设备不要安装本版。本版无自动更新，升级请回到通用版 Release 手动下载；未签名，首开被拦请右键「打开」或执行 `xattr -d com.apple.quarantine /Applications/ZCode.app`。
