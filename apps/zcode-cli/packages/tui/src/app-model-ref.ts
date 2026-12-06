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
 * provider 名的上屏规则,与 desktop 对齐(useWorkflowSubagentModelProviderName):
 * providerId 绝不上屏——团队套餐的它是 UUID,自定义 provider 的它是随手起名。
 * 返回空串表示没有可上屏的名字,调用方折叠该段或显示 "-"。
 * (bootstrap 侧 providerLabel 缺省回退为 providerId,所以等于 id 也视为没有。)
 */
export function providerDisplayLabel(
  option: Pick<TuiModelOption, "ref" | "providerLabel"> | undefined,
): string {
  const label = option?.providerLabel?.trim();
  if (!label || label === option?.ref.providerId.trim()) return "";
  return label;
}
