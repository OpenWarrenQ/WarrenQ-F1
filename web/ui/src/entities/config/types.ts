// 模型配置域线形类型：对标源 `model-config.ts`（6家预设+自定义，不放 JSX）。
import { field } from "../../api/types";

export interface ModelProvider {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  maskedKey?: string;
  raw: unknown;
}

export function normalizeModelProvider(row: unknown): ModelProvider {
  const o = (row ?? {}) as Record<string, unknown>;
  return {
    id: String(field<string | number>(o, "id") ?? ""),
    name: String(field<string>(o, "name") ?? ""),
    baseUrl: String(field<string>(o, "baseUrl", "base_url") ?? ""),
    model: String(field<string>(o, "model") ?? ""),
    hasApiKey: field<boolean>(o, "hasApiKey", "has_api_key") ?? false,
    maskedKey: field<string>(o, "maskedKey", "masked_key"),
    raw: row,
  };
}

export interface PresetProvider {
  key: string;
  label: string;
  baseUrl: string;
}

/** 源 `model-config.ts` 6家预设原样（baseUrl；api 统一 Responses 兼容）。 */
export const PRESET_PROVIDERS: PresetProvider[] = [
  { key: "deepseek", label: "深度求索/DeepSeek", baseUrl: "https://api.deepseek.com" },
  { key: "zhipu", label: "智谱开放平台/GLM API", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
  { key: "qwen", label: "通义千问/Qwen", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  { key: "doubao", label: "豆包/Doubao", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" },
  { key: "minimax", label: "MiniMax中国版/MiniMaxChina", baseUrl: "https://api.minimax.chat/v1" },
  { key: "moonshot", label: "Kimi 中国版/Kimi China", baseUrl: "https://api.moonshot.cn/v1" },
];

export const PROVIDER_DOC_URLS: Record<string, string> = {
  deepseek: "https://api-docs.deepseek.com/zh-cn/",
  zhipu: "https://docs.bigmodel.cn/cn/guide/start/quick-start",
  qwen: "https://bailian.console.aliyun.com/cn-beijing#/api-key",
  doubao: "https://www.volcengine.com/docs/82379/1399008?lang=zh",
  minimax: "https://platform.minimaxi.com/docs/guides/models-intro",
  moonshot: "https://platform.kimi.com/docs/api/overview",
};

export function isValidProviderId(id: string): boolean {
  return /^[a-z0-9][a-z0-9-_]{0,63}$/.test(id.trim());
}

/** 与后端 `slugify` 对齐：小写、非 ASCII 落掉、`-/_/空格` 折成 `-`，截断 64，空则回 `custom`。 */
export function slugifyProviderId(name: string): string {
  let out = "";
  for (const c of name.trim().toLowerCase()) {
    if ((c >= "a" && c <= "z") || (c >= "0" && c <= "9")) {
      out += c;
    } else if (c === "-" || c === "_" || c === " ") {
      out += "-";
    }
    if (out.length >= 64) break;
  }
  const t = out.replace(/^-+/, "").replace(/-+$/, "");
  return t || "custom";
}
