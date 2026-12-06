import type { TuiModelOption } from "./types.js";

const MODEL_REF_SEPARATOR = "/";
export const UNKNOWN_MODEL_FIELD = "-";

type ModelDisplayParts = {
  model: string;
  provider: string;
};

export function modelDisplayParts(modelSelection: string): ModelDisplayParts {
  const value = modelSelection.trim();
  if (!value) {
    return {
      model: UNKNOWN_MODEL_FIELD,
      provider: UNKNOWN_MODEL_FIELD,
    };
  }

  const separatorIndex = value.indexOf(MODEL_REF_SEPARATOR);
  if (separatorIndex <= 0) {
    return {
      model: value,
      provider: UNKNOWN_MODEL_FIELD,
    };
  }

  return {
    model: value.slice(separatorIndex + MODEL_REF_SEPARATOR.length).trim() || UNKNOWN_MODEL_FIELD,
    provider: value.slice(0, separatorIndex).trim() || UNKNOWN_MODEL_FIELD,
  };
}

/** Display only; model commands carry ref directly instead of parsing this value. */
export function modelOptionValue(model: TuiModelOption): string {
  return `${model.ref.providerId}/${model.ref.modelId}`;
}

/**
 * provider 名的上屏规则,与 desktop 模型菜单分组一致(modelSelectionGroups):
 * `providerName || providerId`——providerName(bootstrap 派生为 providerLabel)
 * 存在显示名字,缺失回退 providerId。不要采用"id 绝不上屏"的特殊场景规则
 * (useWorkflowSubagentModelProviderName,仅限 workflow 子代理展示)。
 */
export function providerDisplayLabel(
  option: Pick<TuiModelOption, "ref" | "providerLabel"> | undefined,
): string {
  return option?.providerLabel?.trim() || option?.ref.providerId.trim() || "";
}
