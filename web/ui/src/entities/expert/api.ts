// 专家智库数据层：分类/列表走开放接口 `/api/upstream/openExperts/*`（GET + `openApi=oss`），
//   vite 代理到 :9021 并 rewrite 前缀 `/openExperts`；召唤/近期/安装等仍走本地源 `/api/experts/*`。
// - 开放：`GET /api/upstream/openExperts/categories|list?openApi=oss`（Bearer + envelope 解包）。
// - 本地：`GET /api/experts/recent|agentsMd + POST /api/experts/summon|markSummoned|install|uninstall|enable`。
// - 参数口径对标源：前端 `expertName` → 开放接口 `keyword`；头像相对路径归一。

import {
  ApiError,
  requestJson,
  resolveAssetUrl,
  withQuery,
  type RequestOptions,
} from "../../shared/lib/io";
import type {
  ExpertCategory,
  ExpertInfo,
  LocalExpertRecord,
  SkillMatchResult,
} from "./types";

const LOCAL = "/api/experts";
const OPEN_EXPERTS = "/api/upstream/openExperts";
/** 开放接口统一默认参数：oss 来源标识（参照 skillMarket 的 openSkill 口径）。 */
const OPEN_API_PARAM = { openApi: "oss" } as const;

interface ExpertEnvelope<T> {
  success: boolean;
  code: number;
  message?: string;
  data?: T;
}

/** 解包上游 envelope：业务失败抛 message，成功返回 data。 */
function unwrapExpertData<T>(body: unknown): T {
  const envelope = (body ?? {}) as ExpertEnvelope<T>;
  if (!envelope.success || envelope.code !== 0) {
    throw new Error(envelope.message || "请求失败");
  }
  return envelope.data as T;
}

/** 专家读接口统一 `Bearer`（源 `expert-api.ts` 口径，仅上游用；本地走 server auth）。 */
function withBearer(opts: RequestOptions): RequestOptions {
  return { ...opts, tokenPrefix: opts.tokenPrefix ?? "Bearer " };
}

/**
 * 专家字段归一：上游开放接口 `/openExperts/list` 的 `id`/`expertTypeId` 可能是 JSON number
 * （类型标 string 但运行时是 number），不归一会炸掉 `.trim()` 与 `===` 严格比较，统一转 string。
 */
function normalizeExpert(e: ExpertInfo): ExpertInfo {
  return {
    ...e,
    id: String(e.id ?? ""),
    expertTypeId: String(e.expertTypeId ?? ""),
    expertPictureUrl: resolveAssetUrl(e.expertPictureUrl),
  };
}

// 分类内存缓存：`staleTime` 5min，切换分类不闪分类栏。
let categoriesCache: { at: number; data: ExpertCategory[] } | null = null;
const CATEGORIES_STALE_MS = 5 * 60 * 1000;

export function clearExpertCategoriesCache(): void {
  categoriesCache = null;
}

/** 分类列表：`GET /api/upstream/openExperts/categories?openApi=oss`（开放接口，5min 缓存）。 */
export async function fetchExpertCategories(
  opts: RequestOptions = {},
): Promise<ExpertCategory[]> {
  const now = Date.now();
  if (categoriesCache && now - categoriesCache.at < CATEGORIES_STALE_MS) {
    return categoriesCache.data;
  }
  try {
    const data = await requestJson<unknown>(
      "GET",
      withQuery(`${OPEN_EXPERTS}/categories`, OPEN_API_PARAM),
      undefined,
      withBearer(opts),
    );
    const list = unwrapExpertData<ExpertCategory[]>(data);
    categoriesCache = { at: now, data: list ?? [] };
    return list ?? [];
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    if (e instanceof Error && e.name === "AbortError") throw e;
    categoriesCache = null;
    return [];
  }
}

export interface FetchExpertsParams {
  expertTypeId?: string | null;
  expertName?: string;
  cwd?: string | null;
  /** 只返本地已安装且启用（输入框下拉用，后端跳过云端合并）。 */
  installedOnly?: boolean;
}

/**
 * 专家列表：默认 `GET /api/upstream/openExperts/list?openApi=oss&...`（开放接口，GET + query，专家改造）。
 * `installedOnly=true` 时走本地 `GET /api/experts/list` 只返已安装，失败直接置空不回退云端（防回归）。
 * 支持 `AbortSignal` 取消过期请求；检索口径 `expertName → keyword`、`expertTypeId` 原样。
 */
export async function fetchExpertList(
  params: FetchExpertsParams = {},
  opts: RequestOptions = {},
): Promise<ExpertInfo[]> {
  const query: Record<string, string | undefined | null> = { ...OPEN_API_PARAM };
  if (params.expertName?.trim()) query.keyword = params.expertName.trim();
  if (params.expertTypeId) query.expertTypeId = params.expertTypeId;
  // installedOnly=true（输入框下拉/`/`专家 Tab）：只显示本地已安装，走 LOCAL/list，失败直接置空不回退云端（防回归，保留本地链路）。
  if (params.installedOnly) {
    const localQuery: Record<string, string | undefined | null> = {};
    if (params.cwd) localQuery.cwd = params.cwd;
    if (params.expertTypeId) localQuery.expertTypeId = params.expertTypeId;
    if (params.expertName?.trim()) localQuery.expertName = params.expertName.trim();
    localQuery.installedOnly = "true";
    try {
      const localData = await requestJson<ExpertInfo[]>(
        "GET",
        withQuery(`${LOCAL}/list`, localQuery),
        undefined,
        opts,
      );
      return (localData ?? []).map(normalizeExpert);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      if (e instanceof Error && e.name === "AbortError") throw e;
      return [];
    }
  }
  // 默认走开放接口（专家改造）：`GET /api/upstream/openExperts/list?openApi=oss`。
  const data = await requestJson<unknown>(
    "GET",
    withQuery(`${OPEN_EXPERTS}/list`, query),
    undefined,
    withBearer(opts),
  );
  const list = unwrapExpertData<ExpertInfo[]>(data);
  return (list ?? []).map(normalizeExpert);
}

/**
 * 按 slug/id 取本地已安装专家（补 `installPath/agentsMdPath` 用）。
 * 与输入框下拉同口径（`installedOnly=true`），失败返回 null 不挡主流程。
 */
export async function fetchLocalExpert(
  slugOrId: string,
  cwd?: string | null,
  opts: RequestOptions = {},
): Promise<ExpertInfo | null> {
  const key = slugOrId?.trim();
  if (!key) return null;
  try {
    const list = await fetchExpertList({ cwd: cwd ?? null, installedOnly: true }, opts);
    return list.find((e) => e.expertSlug === key || e.id === key) ?? null;
  } catch {
    return null;
  }
}

/** 按本地专家包和当前工作区核对技能状态。 */
export async function fetchExpertSkills(
  expertSlug: string,
  cwd: string,
  disabledSkills: string[],
): Promise<SkillMatchResult[]> {
  return requestJson<SkillMatchResult[]>("POST", `${LOCAL}/summon`, {
    expertId: expertSlug,
    cwd,
    disabledSkills,
    prepare: true,
  });
}

/** 近期专家：本地 `GET /api/experts/recent`（无远端对等，直接返回空数组兜底）。 */
export async function fetchRecentExperts(
  opts: RequestOptions = {},
): Promise<LocalExpertRecord[]> {
  try {
    const data = await requestJson<LocalExpertRecord[]>(
      "GET",
      `${LOCAL}/recent`,
      undefined,
      opts,
    );
    return data ?? [];
  } catch {
    return [];
  }
}

/** 写近期：本地 `POST /api/experts/markSummoned`（失败静默，前端 toast 不挡主流程）。 */
export async function markExpertSummoned(
  params: { id: string; name?: string; slug?: string; pictureUrl?: string },
  opts: RequestOptions = {},
): Promise<LocalExpertRecord[]> {
  try {
    const data = await requestJson<LocalExpertRecord[]>(
      "POST",
      `${LOCAL}/markSummoned`,
      params,
      opts,
    );
    return data ?? [];
  } catch {
    return [];
  }
}

/** 取 `AGENTS.md` 全文（首轮注入用，前端缓存；失败返回空串）。 */
const agentsMdCache = new Map<string, { at: number; text: string }>();

/** 召唤时查询本地专家，绕过会话用的 AGENTS.md 缓存。 */
export async function isExpertInstalled(slug: string): Promise<boolean> {
  try {
    await requestJson("GET", withQuery(`${LOCAL}/agentsMd`, { slug }));
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return false;
    throw error;
  }
}

export async function fetchExpertAgentsMd(
  slug: string,
  opts: RequestOptions = {},
): Promise<string> {
  const key = slug.trim();
  if (!key) return "";
  const hit = agentsMdCache.get(key);
  if (hit && Date.now() - hit.at < CATEGORIES_STALE_MS) return hit.text;
  try {
    const data = await requestJson<{ slug: string; agentsMd: string }>(
      "GET",
      withQuery(`${LOCAL}/agentsMd`, { slug: key }),
      undefined,
      opts,
    );
    const text = data?.agentsMd ?? "";
    agentsMdCache.set(key, { at: Date.now(), text });
    return text;
  } catch {
    return hit?.text ?? "";
  }
}

/** 安装专家：`POST /api/experts/install{expertSlug,expertVersion?,force?}`（云端下载+原子替换+注册表）。 */
export async function installExpert(
  params: { expertSlug: string; expertVersion?: string; force?: boolean },
  opts: RequestOptions = {},
): Promise<{ ok: boolean; slug: string; agentId: string; requiredSkills: string[] }> {
  const data = await requestJson<{
    ok: boolean;
    slug: string;
    agentId: string;
    requiredSkills: string[];
  }>("POST", `${LOCAL}/install`, params, opts);
  agentsMdCache.delete(data.slug);
  return data;
}

/** 卸载专家：`POST /api/experts/uninstall{slug}`（删目录+注册表，可恢复备份）。 */
export async function uninstallExpert(
  slug: string,
  opts: RequestOptions = {},
): Promise<{ ok: boolean; removed: boolean }> {
  const data = await requestJson<{ ok: boolean; removed: boolean }>(
    "POST",
    `${LOCAL}/uninstall`,
    { slug },
    opts,
  );
  agentsMdCache.delete(slug.trim());
  return data;
}

/** 启用开关：`POST /api/experts/enable{slug,enabled}`（summon 403 门禁同源）。 */
export async function setExpertEnabled(
  params: { slug: string; enabled: boolean },
  opts: RequestOptions = {},
): Promise<unknown> {
  const data = await requestJson<unknown>("POST", `${LOCAL}/enable`, params, opts);
  clearExpertCategoriesCache();
  return data;
}

/** 示例提问兜底（后端未下发 prompts/expertTestSampleList 时用，保持上一期 mock 样本）。 */
export function pickMockPrompts(id: string | undefined, slug: string | undefined): string[] {
  void id;
  void slug;
  return ["今日市场有哪些值得关注的事件？", "帮我梳理近期的主线逻辑", "当前时点最值得关注的标的有哪些？"];
}
