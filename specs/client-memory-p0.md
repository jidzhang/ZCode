# 客户端内存 P0：renderer 缓存上界与遗留订阅释放

状态：**已确认，按本 spec 实现**

## 背景

`LOCAL-PLAN-AGENT-QUALITY.md` 实测单窗口 ~1.04 GB / 14 进程；`docs/analysis/memory-leak-audit-2026-09-03.md`
指出 renderer 无上限缓存、legacy 订阅钉死驻留池、main 监听/缓存泄漏。本 spec 只收口零产品改动的
P0 项，不改 Agent 协议语义、不新增进程、不改任务/会话状态 owner。

## 1. Renderer 缓存上界

### Owner

- Shiki 高亮缓存：`packages/ui/src/lib/shikiHighlighter.ts` 模块级 owner，只服务渲染展示。
- Task snapshot 内存缓存：`packages/ui/src/hooks/useZCodeTaskService.ts` 的 per-service proxy owner；
  持久层缓存合同不变。

### 规则

1. Shiki `tokensCache` 改为 LRU：最多 `128` 条、缓存源码总字符数最多 `1_000_000`。
2. 命中刷新 LRU 顺序；写入时淘汰最旧条目直到满足上界；单条源码超过总字符预算时跳过缓存
   （仍正常返回高亮结果并通知订阅者）。
3. Task snapshot 内存缓存改为 LRU：每个 service 最多 `20` 条、按序列化快照字节数合计最多 `8 MiB`；
   命中刷新 LRU 顺序；单条超过内存预算时仍正常返回但只写持久层规则允许的部分。
4. 保持既有可见行为：`highlightCode` 命中仍异步回调、未命中语义不变；snapshot 未命中仍带
   `if-none-match` 请求并在 `notModified` 时回用缓存/重新拉取；内存淘汰不回写删除持久层。
5. 内存诊断计数器字段保持不变：`shiki.tokensCache`、`shiki.highlighters`、
   `taskSnapshotCache.entries`、`taskSnapshotCache.persisted`。

### 验收

- 单元：超出条数/字符预算淘汰最旧；命中刷新顺序；超大单条不占缓存但回调正常。
- 单元：snapshot 内存缓存超出条数/字节上限淘汰最旧；命中刷新顺序；持久层缓存不受内存淘汰影响。

## 2. Legacy session 订阅释放

### Owner

- CLI protocol server record（`legacyStreamSubscribed` / 新增订阅计数）是唯一事实源。
- Host services `onDynamicSessionEvent(params)` 的每次监听拥有自己的一次订阅/退订配对。

### 事件顺序

```text
Host listener attach
  -> session/subscribe 成功（CLI count+1，flag=true）
  -> listener dispose
      -> session/unsubscribe（CLI count-1，0 时 flag=false）
  -> 若 dispose 发生在 subscribe 返回前：返回后立即补发一次 session/unsubscribe
CLI disconnect
  -> 清空本连接的全部 legacy 订阅计数/flag
CLI resident pool rebalance
  -> 无其他 blocking owner 且 count=0 的 session 进入 IDLE_WARM，按 TTL/LRU 去激活
```

- 协议新增 `session/unsubscribe`（params `{ sessionId }` strict，result `{}` strict）；旧 CLI 不认识
  该 RPC 时 Host 忽略错误（仅 debug 日志），不重试、不影响 dispose。
- 重复 unsubscribe 幂等（count 下限 0）；不存在 session 仍按现有 `requireSession` 报错。
- 会话仍被真实 V4 subscriber、turn/queue/pending/后台任务/operation lease 占用时不得去激活，
  既有闸门原样保留。

### 验收

- CLI：subscribe → flag/count 生效；两次 subscribe 需两次 unsubscribe 才清 flag；unsubscribe 幂等。
- CLI：连接断开清空 legacy 订阅态；legacy 订阅清除后驻留池可按既有 TTL/LRU 去激活。
- Host service：成功 subscribe 的 listener dispose 时恰好发一次 `session/unsubscribe`；subscribe
  返回前 dispose 也会补发一次；从未成功订阅或旧 CLI 报错不重试不抛错。

## 3. Main 进程确定泄漏

### Owner

- `BrowserGuestManager` 拥有 guest `will-download` 监听；`TaskRealtimeBus` 拥有 lease/streamBatch。

### 规则

1. `setupDownloadTracking` 捕获 `guest.session` 引用；`detachGuest` 无论 guest 是否已销毁都尝试
   用该引用 `removeListener("will-download")`，单次 try/catch，随后清空 `downloadCleanup`。
2. `TaskRealtimeBus.releaseLease` / `releaseLeasesForHost` 在 flush 后删除对应 stream batch 并清掉
   pending timer；`unregisterHost` 额外清理该 host 遗留的全部 stream batch（按 `ownerHostId`）。
   其他 host 的 batch 不受影响。

### 验收

- `TaskRealtimeBus` 单测：发布非终态 stream op 后释放 lease / 注销 host，`streamBatches` 归零且
  timer 不再触发；其他 host 的 batch 保留。
- `BrowserGuestManager`：guest 已销毁时 detach 仍调用捕获到的 session 的 `removeListener`，不因
  `guest.session` 访问抛错而跳过清理。
