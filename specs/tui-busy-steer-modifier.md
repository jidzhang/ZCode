# TUI busy 输入的 Ctrl+Enter 插话（busy steer modifier）

## 背景

插话/排队投递语义在 runtime 是 per-send 参数（`queueDelivery`，`PromptAdmissionOptions`），
不依赖全局状态：core admission 在 busy 时按该参数决定 steer（内联当前轮下一个边界）还是
排队等本轮结束。Desktop 经 v4 网关把会话级 `followupMode` 换算成该参数，并有 Ctrl+Enter
修饰键在发送瞬间取反（`resolveOppositeFollowupDelivery`）；fork 的 desktop 默认已是
guide（见 `validationAppSettings.ts` 默认值说明）。

TUI busy 时 `sendInput(delivery: "auto")` 不传 `queueDelivery`，输入落为 queue 语义
（`steering.ts` 消费侧 `delivery ?? "queue"`），永远排队——两端行为不一致。runtime 链路
完整支持插话，TUI 只是把模式传进去即可，不需要动 core/bootstrap。

## 产品规则

1. busy（回合运行中）时 `Ctrl+Enter` 发送当前草稿，投递意图为 guide（插话）：
   `sendInput(..., { queueDelivery: "guide" })`；是否真正内联由 core admission 裁定
   （turn steerable 且无附件 → steer；不满足则按 core 现有契约降级为 deferred 队列，
   投递权威仍透传 guide）。
2. busy 时普通 `Enter` 行为不变：`delivery: "auto"`、无 `queueDelivery`，即现有排队。
3. 空闲时 `Ctrl+Enter` 与普通 `Enter` 等价（空闲提交本就是开新轮，无投递语义差异）。
4. guide 意图被接受（receipt `kind: "queued"`）后状态行提示
   `Waiting to steer the current turn.`（多条时附 `(N pending)`），措辞对齐 desktop
   待插话文案 "Waiting to steer the current run…"；输入仍进入队列面板，drain 事件
   （`TurnSteerDrained`）到达后面板移除，并在 transcript 回显为 user 行（规则 4a），
   生命周期与既有排队输入共用。
4a. drain 回显：`TurnSteerDrained.drainedInputs[]` 每条非空文本追加为 user 行（对齐
   desktop v4 `onTurnSteerDrained`），`delivery: "guide"` 的行带 `guided` 标记，渲染为
   内容上方一行 muted 色「已引导对话 / Conversation steered」；状态行同步提示该文案。
   文本走 `redactSensitivePromptForTranscript`，按 `messageId` 幂等（事件重放不重复）。
   此前 drain 只清面板不回显，模型回应的输入在 transcript 不可见；普通 Enter 排队的输入
   同样受益。
4b. 面板标明投递语义与生效时机（`QueuedInput.delivery`）：权威值来自 `TurnSteerQueued`
   事件的 `delivery` 字段（普通 Enter 排队不带字段 = queue），receipt 路径只带用户意图、
   已有值时不覆盖；`TurnSteerDeliveryChanged`（core 把 guide 降级为 queue）同步改标签。
   guide 行在序号后加固定宽度「插话 / steer」列（queue 行留空对齐）；提示行按组成区分：
   全 guide「下一步开始时插话进当前回合」、全 queue「本轮结束后发送」、混合「插话项在
   下一步生效，其余本轮结束后发送」。原提示「下一次工具调用后提交」对两种投递都不准。
   插话的实际注入点由 core 决定（tool batch settle 后或 text-only step 收口，长 Bash
   转 backend 见 `steer-background-long-tools`），TUI 只负责如实标注。
10. TUI 排队走 runtime FIFO（独立 CLI 没有队列消费者）。
   - Bug 根因：TUI 普通 Enter 走 `delivery: "auto"` → core `admitPrompt` busy 分支 →
     pending 队列（`pendingSteerInputs`）。该队列唯一的消费者是桌面端协议服务器里的
     v4 auto-drain（`zcode-protocol/v4-bridge.ts`），独立 TUI 进程没有；回合一结束输入
     静默丢失（还留在持久化队列，以后用桌面端打开同一会话会突然跑出来）。开源起即如此。
   - 规则：busy 时普通 Enter 以 `busyQueue: "runtime_fifo"` 调 sendInput；core admission
     不进 pending 队列，而是把输入作为下一条 runtime 命令入 FIFO（`executeTurn` 同路，
     同优先级按入队顺序出队），立即返回 `queued` 回执，`pendingInputId` 即命令 `inputId`，
     当前回合结束后作为新回合串行执行。guide 无法内联（带附件 / 不可 steer）时同样入 FIFO。
     桌面端不传 `busyQueue`，行为零变化；`requireIdle`/`modelExecution` 的拒绝语义不变。
   - 降级 guide（Esc 中断 / 无注入点 / automation 上限）：core `fallbackPendingGuidesToQueue`
     对以 runtime_fifo 接纳的 guide 不落 queue 车道，而是按 `promoted` 从队列摘除
     （session_input 保留，供新回合 `persistUserPrompt` 提升）并以同一 `inputId` 入 FIFO。
   - TUI：FIFO 项标 `QueuedInput.nextTurn`，回合结束（`TurnComplete`/`TurnError`/本地 turn
     result）不清除；`TurnStarted.inputId` 命中时回显 user 行（`messageId` 幂等）、移出面板、
     把该项自己的 AbortController 交接给当前回合（Esc 中止的是排队回合，不是早已结束的
     上一回合；FIFO 项不能复用上一回合的 signal）。busy 的事实来源改为「本地提交窗口 ∪
     core 有非 controlOnly 活动回合」，core 自行启动的回合（FIFO 排队项、后台通知）TUI
     也正确显示 busy，Enter 走排队而不是空闲路径。
5. 键位只认 `ctrl`（`return` / `linefeed` 两个键名，对齐 textarea key bindings 的双名
   约定）；`shift+Enter` 保持换行，`meta/alt+Enter` 不占用（跨终端修饰键上报不齐，
   增强键盘协议缺失时 Ctrl+Enter 自然退化为普通 Enter，可接受）。
6. Ctrl+Enter 由全局键盘 hook 拦截（OpenTUI `InternalKeyHandler` 保证 global handler
   先于焦点 renderable 处理并可 `preventDefault`）。textarea 绑定表按修饰键精确匹配，
   ctrl+return 无绑定会被它直接丢弃（既不提交也不换行）；opentui 0.2.15 的
   `SubmitEvent` 为空接口，textarea `onSubmit` 也拿不到修饰键，因此不走 textarea 提交路径。
7. 提交文本与 textarea `onSubmit` 同源：读输入框编辑器当前缓冲
   （`promptEditorRef.current.plainText`，编辑器缺失时回退 React 草稿状态）。原因：草稿
   状态要等 React 重渲染才刷新，同一 stdin 批次内最后一个字符与 Ctrl+Enter 一起到达时
   按状态提交会截断草稿，且草稿随即清空无法找回。
8. @ 文件补全面板打开时，Ctrl+Enter 不先接受补全，直接提交当前完整草稿（与 desktop
   修改键提交 `handleModifiedEditorSubmit` 一致）；面板随草稿清空关闭。普通 Enter 仍由
   面板拦截为接受补全。

## 状态所有者与接口

- 唯一所有者不变：core `pendingInputs` / deferred 队列。TUI 不新增状态，只透传
  per-send 参数。
- 类型链：`TuiSendInput` 的 options（`tui/src/types.ts`，新增 `queueDelivery`，镜像
  bootstrap `SendInputOptions.queueDelivery`）→ `tui-prompt-handler` 原样转发
  → input-facade `admitPrompt({ ...options, delivery })` 展开 → core admission。
  cli/bootstrap/core 零代码改动。
- 排队去向（规则 10）：`busyQueue: "runtime_fifo"` 同样经 input-facade `...options` 透传到
  `PromptAdmissionOptions.busyQueue`；core 新增 `enqueueRuntimeFifoTurn`（prompt-admission.ts，
  `fallbackPendingGuidesToQueue` 复用）与 `runtimeFifoFallbackInputIds`（runtime 内部 Set，
  记录以 runtime_fifo 接纳的 guide）。`SessionControl` 当年修同类问题用的也是 core FIFO。
- TUI 内部：`SubmitValueOptions.followupDelivery` → busy 分支
  `submitDuringActiveTurn` → sendInput options。空闲分支忽略该字段。`registerQueuedTurnController`
  登记 FIFO 项控制器（app.tsx 持 Map），`onTurnStarted`/`onTurnFinished` 事件回调完成交接与清理。
- 键位判定收在纯函数（`app-keyboard-helpers.ts`），与 `workflowExpansionActionFor`
  同一模式，直接可测。hook 经 `promptEditorRef` 读编辑器缓冲（`app.tsx` 传入既有
  `inputEditorRef`，与 InputPane 共用同一实例）。

## 事件顺序

```
busy + Ctrl+Enter（全局 hook 先于 textarea 消费）
  → submitValue(draft, { followupDelivery: "guide" })
  → submitDuringActiveTurn → sendInput(..., { delivery: "auto", queueDelivery: "guide" })
  → core admission：steerable → steerTurn(delivery: guide)（pendingInputs，delivery=guide）
    不可 steer → enqueueDeferredInput(delivery: guide)（core 既有降级契约）
  → TurnSteerQueued 事件 → TUI 队列面板 upsert（事件与 receipt 双写同 id，幂等）
  → 下一个边界 drain：guide 内联当前轮（模型下一 step 可见）；TurnSteerDrained 移除面板项
    并把 drainedInputs 回显为 user 行（guide 带「已引导对话」标记）
```

## 验收场景

1. busy + 非空草稿 + Ctrl+Enter：sendInput 收到 `queueDelivery: "guide"`；状态行
   `Waiting to steer the current turn.`；草稿清空；输入进队列面板，不在 transcript
   本地插行。
2. busy + 普通 Enter：sendInput 不带 `queueDelivery`（回归现状）；状态行 `Input queued.`。
3. 空草稿 + Ctrl+Enter：进入空提示状态（与空 Enter 一致），不产生杂散换行。
4. 空闲 + Ctrl+Enter：等价普通提交（开新轮）。
5. guide 意图 + receipt queued：提交时 transcript 不本地插 user 行；drain 事件到达后
   回显为带「已引导对话」标记的 user 行，`/login <key>` 文本脱敏；同一 drain 事件重放
   不重复插行。普通排队输入 drain 后同样回显，但无标记。
6. `shift+Enter` 换行、`meta+Enter` 不触发插话（键位钉死测试）。
7. @ 补全面板打开 + Ctrl+Enter：sendInput 收到编辑器当前完整草稿（含未完成的 `@`
   片段），面板随草稿清空关闭。
8. 同一 stdin 批次内输入字符 + Ctrl+Enter：提交文本包含该字符（取编辑器缓冲，不依赖
   React 重渲染）。
9. 队列面板：guide 项带「插话」列，queue 项无；提示行随组成变化；`TurnSteerDeliveryChanged`
   后标签回到 queue。
10. busy + 普通 Enter：sendInput 收到 `busyQueue: "runtime_fifo"`（无 `queueDelivery`），
    abortSignal 是该项自己的控制器；当前回合结束后该输入作为新回合执行（真实 runtime 测试：
    model 第二次被调用且请求含该文本，`TurnStarted.inputId` 等于回执 id，pending 队列为空）。
11. FIFO 回合启动：面板项移出、transcript 回显 user 行、输入框显示 busy；`TurnComplete` 后
    恢复空闲。
12. Esc 中断带待插话 guide 的回合：guide 改投 FIFO 作为下一回合执行（真实 runtime 测试），
    面板项保留并标为下一回合，会话队列不残留。

## 已知边界（不随本 spec 修复）

`InputPane` 用 `[value]` effect 把 React 草稿同步到 textarea。若草稿从空到完整与 Enter
在同一个 stdin 批次到达，`setDraftValue(text)` 与 `setDraftValue("")` 被合并且与上次
提交值相同，effect 不触发：输入已提交/入队，但输入框未清空。人工打字每键独立批次
不会命中（上次提交值非空时 effect 照常触发）；只有 PTY 自动化/宏注入整段写入、或
不支持 bracketed paste 的终端粘贴带尾换行的文本时出现。后果是输入框残留、再次 Enter
会重复排队，输入本身不丢。

这是既有行为，与 Ctrl+Enter 无关（Enter 与 Ctrl+Enter 两条提交路径同样受影响）。不在
本 spec 修复：修法要同时改 `handleSubmit` 与全局 hook 两条路径，或改为每次 commit 同步，
而输入同步历史上多次出过回归。将来若引入 PTY 驱动的 TUI E2E，自动化侧应按真实按键
分开发送；真有用户命中再做针对性修复并补 `tui-input-sync` 回归。集成测试里 `act` 的
批量语义会确定性放大该边界，所以测试把打字与 Enter 分开 `act`，只在验证同批次插话
那一步故意合并。

## 上游合并热点

上游 TUI 无此交互。`tui/src/types.ts` 的 `TuiSendInput` options、`app-keyboard.ts`
hook（含 `promptEditorRef` 选项）、`app.tsx` 传入该 ref 的一行、`app-submit.ts`
状态文案、`app-events.ts` 的 drain 回显（`app-model.ts` `Message.guided`、
`app-transcript-components.tsx` 标记行）、`app-queued-inputs.tsx` 的插话标签与分组提示、
i18n `input.steeredMarker` / `queuedSteerTag` / `queuedSteerHint` / `queuedMixedHint`（及
`queuedSubmitHint` 改为「本轮结束后发送」）为 fork 增量；
上游若重排这些文件，冲突按"新增分支"合并即可，不改变上游既有行为。
`tui-events.test.ts` 原「tracks queued turn steering events outside transcript messages」
把不回显钉成行为，已改为回显断言。规则 10 的 core 侧：`prompt-admission.ts` 新增
`busyQueue` 分支与 `enqueueRuntimeFifoTurn`、`steering.ts` `fallbackPendingGuidesToQueue`
末尾的 FIFO 改投、`runtime/types.ts`/`internal.ts`/`agent-runtime.ts` 的字段；bootstrap
`app/types.ts` `SendInputOptions.busyQueue`；TUI `app-result.ts` 保留 nextTurn 项、`app.tsx`
的 busy 派生与控制器交接。均为新增分支，缺省路径不变。
