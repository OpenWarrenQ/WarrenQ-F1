// 模型配置域：统一IO `requestJson` 同源 `/api/model-providers` CRUD。
// 信封 `{ok,data,error}` + configPath（沿用 `entities/mcp/api.ts` 口径）；鉴权走 server auth（默认放行）。
import { requestJson } from "../../shared/lib/io";
import { normalizeModelProvider, type ModelProvider } from "./types";

const API_BASE = "/api/model-providers";

async function modelApi<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const json = await requestJson<{ ok?: boolean; data?: unknown; error?: string }>(
    method,
    `${API_BASE}${path}`,
    body,
  );
  if (!json.ok) throw new Error(json.error || "请求失败");
  return json.data as T;
}

/** 列表（含 configPath）。 */
export async function fetchModelProviders(): Promise<{ providers: ModelProvider[]; configPath?: string }> {
  const data = await modelApi<{ providers?: unknown[]; configPath?: string }>("", "GET");
  return { providers: (data.providers ?? []).map(normalizeModelProvider), configPath: data.configPath };
}

/** 单个详情。 */
export function fetchModelProvider(id: string): Promise<ModelProvider> {
  return modelApi<unknown>(`/${encodeURIComponent(id)}`, "GET").then(normalizeModelProvider);
}

export interface SaveModelProviderBody {
  id?: string;
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
}

/** 新增（返回含写穿信息，需重启 app-server 生效）。 */
export function createModelProvider(body: SaveModelProviderBody): Promise<{ id: string; tomlPath?: string; requiresRestart?: boolean }> {
  return modelApi<{ id: string; tomlPath?: string; requiresRestart?: boolean }>("", "POST", body);
}

/** 更新（含 key 轮换；apiKey 为空串表示不改？本实现空串=清空，编辑页不改则不传）。 */
export function updateModelProvider(id: string, body: Partial<SaveModelProviderBody>): Promise<{ id: string; tomlPath?: string; requiresRestart?: boolean }> {
  return modelApi<{ id: string; tomlPath?: string; requiresRestart?: boolean }>(
    `/${encodeURIComponent(id)}`,
    "PUT",
    body,
  );
}

/** 删除（含上游 toml 同删）。 */
export function deleteModelProvider(id: string): Promise<{ success: boolean; tomlPath?: string }> {
  return modelApi<{ success: boolean; tomlPath?: string }>(`/${encodeURIComponent(id)}`, "DELETE");
}
