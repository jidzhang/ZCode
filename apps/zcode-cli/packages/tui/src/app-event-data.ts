import { createModelUsageSummary, type ModelUsageSummary } from "@zcode/contracts";
import type { CacheStats, ContextUsage } from "./app-model.js";
import { asRecord, booleanField, numberField, stringField } from "./state.js";

type ModelNetworkRequestTarget = {
  model?: string;
  provider?: string;
  url: string;
};

/**
 * turn result 投影只采信 contextUsed:projection.contextWindow 是旧 reducer 的
 * 硬编码缺省 200000(会话启动没有事件携带真实窗口),不是模型真值。真实窗口由
 * SessionCreated/ModelComplete payload 携带;照抄投影值会在每轮结果落地时把
 * ModelComplete 刚写入的正确分母覆写回 200000——2026-12-07 实测:compact 按
 * 用户配置的 800000 触发,侧栏却恒显 x/200000。
 */
export function mergeProjectionContextUsage(
  current: ContextUsage,
  projection: ContextUsage,
): ContextUsage {
  const contextUsed = validTokenCount(projection.contextUsed);
  return {
    ...current,
    ...(contextUsed !== undefined ? { contextUsed } : {}),
  };
}

export function contextWindowFromPayload(payload: Record<string, unknown>): number | undefined {
  return validTokenCount(numberField(payload, "contextWindow"));
}

/**
 * 首轮 ModelComplete 到达前的侧栏分母:从完整模型清单推导当前选型的真实窗口。
 * 会话启动没有任何事件携带真实窗口(投影停在 reducer 缺省 200000),而
 * modelOptions[].contextWindow 来自 registry 解析(model.properties),是启动时
 * 唯一可用的模型真值来源。推导不出(清单缺选型/无窗口)返回 undefined,显示为
 * 未知,不合成缺省分母。
 */
export function contextWindowForModel(
  model: string | undefined,
  modelOptions:
    | readonly {
        contextWindow?: number;
        ref: { modelId: string; providerId: string };
      }[]
    | undefined,
): number | undefined {
  if (!model) return undefined;
  const option = modelOptions?.find(
    (candidate) => `${candidate.ref.providerId}/${candidate.ref.modelId}` === model,
  );
  const contextWindow = option?.contextWindow;
  return typeof contextWindow === "number" && Number.isFinite(contextWindow) && contextWindow > 0
    ? contextWindow
    : undefined;
}

export function usageFromPayload(payload: Record<string, unknown>): ModelUsageSummary | undefined {
  const usage = asRecord(payload.usage);
  if (Object.keys(usage).length === 0) return undefined;
  const modelRequestCount = numberField(usage, "modelRequestCount");
  if (modelRequestCount !== undefined) {
    return {
      cacheReadTokens: numberField(usage, "cacheReadTokens") ?? 0,
      cacheWriteTokens: numberField(usage, "cacheWriteTokens") ?? 0,
      inputTokens: numberField(usage, "inputTokens") ?? 0,
      modelRequestCount,
      outputTokens: numberField(usage, "outputTokens") ?? 0,
      reasoningTokens: numberField(usage, "reasoningTokens") ?? 0,
      source: "provider",
      totalTokens: numberField(usage, "totalTokens") ?? 0,
      webFetchRequests: numberField(usage, "webFetchRequests") ?? 0,
      webSearchRequests: numberField(usage, "webSearchRequests") ?? 0,
    };
  }

  const serverToolUse = asRecord(usage.serverToolUse);
  return createModelUsageSummary([
    {
      cacheReadTokens: numberField(usage, "cacheReadTokens"),
      cacheWriteTokens: numberField(usage, "cacheWriteTokens"),
      inputTokens: numberField(usage, "inputTokens"),
      outputTokens: numberField(usage, "outputTokens"),
      reasoningTokens: numberField(usage, "reasoningTokens"),
      serverToolUse: {
        webFetchRequests: numberField(serverToolUse, "webFetchRequests"),
        webSearchRequests: numberField(serverToolUse, "webSearchRequests"),
      },
      totalTokens: numberField(usage, "totalTokens"),
    },
  ]);
}

export function cacheStatsFromPayload(payload: Record<string, unknown>): CacheStats | undefined {
  const stats = asRecord(payload.cacheStats);
  if (Object.keys(stats).length === 0) return undefined;

  const next: CacheStats = {
    cachedMessages: numberField(stats, "cachedMessages"),
    cacheReadTokens: numberField(stats, "cacheReadTokens"),
    lastCacheHit: booleanField(stats, "lastCacheHit"),
    totalMessages: numberField(stats, "totalMessages"),
  };

  return Object.values(next).some((value) => value !== undefined) ? next : undefined;
}

export function formatEventError(payload: Record<string, unknown>): string {
  const error = asRecord(payload.error);
  return (
    stringField(error, "message") ??
    stringField(payload, "message") ??
    stringField(payload, "reason") ??
    "Unknown error"
  );
}

export function modelNetworkRequestTargetFromPayload(
  payload: Record<string, unknown>,
): ModelNetworkRequestTarget {
  const model = asRecord(payload.model);
  const providerRecord = asRecord(payload.provider);
  const connection = asRecord(payload.connection);
  const provider =
    stringField(model, "providerId") ??
    stringField(payload, "providerId") ??
    stringField(providerRecord, "providerId") ??
    stringField(providerRecord, "id") ??
    stringField(connection, "providerId");
  const modelId =
    stringField(model, "modelId") ??
    stringField(model, "model") ??
    stringField(model, "id") ??
    stringField(payload, "modelId");
  const url =
    stringUrlField(payload, "baseURL") ??
    stringUrlField(payload, "baseUrl") ??
    stringUrlField(payload, "url") ??
    stringUrlField(providerRecord, "baseURL") ??
    stringUrlField(providerRecord, "baseUrl") ??
    stringUrlField(providerRecord, "url") ??
    stringUrlField(connection, "baseURL") ??
    stringUrlField(connection, "baseUrl") ??
    stringUrlField(connection, "url") ??
    modelNetworkTargetFallback(provider, modelId);

  return {
    model: modelId,
    provider,
    url,
  };
}

function validTokenCount(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function stringUrlField(record: Record<string, unknown>, key: string): string | undefined {
  const value = stringField(record, key);
  return value && value !== "model" ? value : undefined;
}

function modelNetworkTargetFallback(
  provider: string | undefined,
  model: string | undefined,
): string {
  if (provider && model) return `${provider}/${model}`;
  return provider ?? model ?? "model";
}
