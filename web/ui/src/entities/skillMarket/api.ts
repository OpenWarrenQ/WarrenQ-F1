// 技能市场批量封装：列表/分类/详情/我的/日志/分组/推荐/下载。
// 全经 server 单一入口转发（`skill` 族 → `{base}/assistant/v2/skill/*`），路径由本文件配置。
// token 默认用正式登录显式 token；缺头时由 server 内存会话兜底。
// （如 `entities/auth` 刚签发的 WarrenQ token）。

import {
  apiFetch,
  downloadBlob,
  requestJson,
  resolveAssetUrl,
  withQuery,
  type RequestOptions,
} from "../../shared/lib/io";
import { buildMediaPathUrl, isAbsoluteLocalPath } from "../../shared/lib/mediaUrl";
import type {
  InstallSkillResult,
  LocalSkillEntry,
  LocalSkillsResponse,
  MySkillVo,
  SkillCategoryGroupVo,
  SkillCategoryVo,
  SkillEnvelope,
  SkillInfoVo,
  SkillListPage,
  SkillListParams,
  SkillUpdateLogVo,
} from "./types";

const SKILL = "/api/upstream/skill";
const OPENSKILL = "/api/upstream/openSkill";

/** 解包上游 envelope：业务失败抛 message，成功返回 data。 */
export function unwrapSkillData<T>(body: unknown): T {
  const envelope = (body ?? {}) as SkillEnvelope<T>;
  if (!envelope.success || envelope.code !== 0) {
    throw new Error(envelope.message || "请求失败");
  }
  return envelope.data as T;
}

/** 技能读接口统一 `Bearer`（源 `skill-market-api.ts` 口径；下载保持 raw）。 */
function withBearer(opts: RequestOptions): RequestOptions {
  return { ...opts, tokenPrefix: opts.tokenPrefix ?? "Bearer " };
}

async function postSkill<T>(
  path: string,
  body: unknown,
  opts: RequestOptions,
): Promise<T> {
  const data = await requestJson<unknown>("POST", path, body, withBearer(opts));
  return unwrapSkillData<T>(data);
}

async function getSkill<T>(path: string, opts: RequestOptions): Promise<T> {
  const data = await requestJson<unknown>(
    "GET",
    path,
    undefined,
    withBearer(opts),
  );
  return unwrapSkillData<T>(data);
}

/** 规范化单个技能的图标字段（iconUrl + coverUrl），不可变。 */
function withSkillIcons(s: SkillInfoVo): SkillInfoVo {
  return {
    ...s,
    iconUrl: resolveAssetUrl(s.iconUrl),
    coverUrl: resolveAssetUrl(s.coverUrl),
  };
}

/** 技能列表（POST /skill/list）。 */
export async function fetchSkillList(
  params: SkillListParams,
  opts: RequestOptions = {},
): Promise<SkillListPage> {
  const data = await postSkill<SkillListPage>(`${SKILL}/list`, params, opts);
  return { ...data, records: data.records.map(withSkillIcons) };
}

/** 安装前查最新版（避免列表缓存导致 origin.json 记旧版本）。 */
export async function fetchSkillLatest(
  slug: string,
  opts: RequestOptions = {},
): Promise<SkillInfoVo | undefined> {
  const page = await fetchSkillList({ slug, current: 1, pageSize: 1 }, opts);
  return page.records?.[0];
}

/** 技能分类（GET /openSkill/categories）。 */
export function fetchSkillCategories(
  opts: RequestOptions = {},
): Promise<SkillCategoryVo[]> {
  return getSkill<SkillCategoryVo[]>(`${OPENSKILL}/categories?openApi=oss`, opts);
}

/** 技能详情（GET /skill/detail?slug=&version=）。 */
export async function fetchSkillDetail(
  slug: string,
  version: string,
  opts: RequestOptions = {},
): Promise<SkillInfoVo> {
  const data = await getSkill<SkillInfoVo>(
    withQuery(`${SKILL}/detail`, { slug, version }),
    opts,
  );
  return withSkillIcons(data);
}

/** 我的技能（POST /skill/myList，用于版本比对和下架检测）。 */
export function fetchMySkillList(
  slugs: string[],
  opts: RequestOptions = {},
): Promise<MySkillVo[]> {
  if (slugs.length === 0) return Promise.resolve([]);
  return postSkill<MySkillVo[]>(`${SKILL}/myList`, { slugs }, opts);
}

/** 更新日志（GET /skill/updateLog/{slug}）。 */
export function fetchSkillUpdateLog(
  slug: string,
  opts: RequestOptions = {},
): Promise<SkillUpdateLogVo[]> {
  return getSkill<SkillUpdateLogVo[]>(
    `${SKILL}/updateLog/${encodeURIComponent(slug)}`,
    opts,
  );
}

/** 按分类分组（POST /openSkill/list/grouped，搜索时带 name）。 */
export async function fetchSkillListGrouped(
  name?: string,
  opts: RequestOptions = {},
): Promise<SkillCategoryGroupVo[]> {
  const body = name?.trim()
    ? { name: name.trim(), openApi: "oss" }
    : { openApi: "oss" };
  const data = await postSkill<SkillCategoryGroupVo[]>(
    `${OPENSKILL}/list/grouped`,
    body,
    opts,
  );
  return data.map((g) => ({
    ...g,
    skills: (g.skills ?? []).map(withSkillIcons),
  }));
}

/** 按 slug 下载技能包（POST /skill/download/bySlug，返回 zip 二进制 Blob）。 */
export function downloadSkillBySlug(
  params: { slug: string; version?: string },
  opts: RequestOptions = {},
): Promise<Blob> {
  return downloadBlob(
    "POST",
    `${SKILL}/download/bySlug`,
    { slug: params.slug, version: params.version },
    opts,
  );
}

/**
 * 本地已安装技能。
 *
 * 不传 `root` 时扫描全局 `$WQCODE_HOME/skills` + 工作区 `.agents/skills` +
 * `$WQCODE_DOT_DIR/skills`（缺省 `.wqcode/skills`，工作区同名优先，`cwd` 必填）；
 * 传 `root:"global"` 时只扫全局目录，`cwd` 可省（技能广场走这条，不随工具区切换）。
 */
export function fetchLocalSkills(
  cwd?: string,
  { root, ...opts }: RequestOptions & { root?: string } = {},
): Promise<LocalSkillEntry[]> {
  return requestJson<LocalSkillsResponse>(
    "GET",
    withQuery("/api/skills/local", { cwd: cwd?.trim() || undefined, root }),
    undefined,
    opts,
  ).then((res) => res.items ?? []);
}

/** 读取本地列表返回的 SKILL.md，打开详情时获取当前文件内容。 */
export async function fetchLocalSkillMarkdown(path: string | undefined): Promise<string> {
  if (!path || !isAbsoluteLocalPath(path) || !/[\\/]skill\.md$/i.test(path)) {
    throw new Error("缺少有效的技能文件路径");
  }
  const response = await apiFetch(
    buildMediaPathUrl(path),
    { method: "GET", cache: "no-store" },
    { token: null },
  );
  return response.text();
}

/**
 * 安装/覆盖技能 zip（默认全局 `$WQCODE_HOME/skills`）。
 *
 * 市场安装先经 `downloadSkillBySlug` 取 Blob，再原样 POST 到这里；
 * 上传安装直接把 File 作为 Blob 传入。服务端负责安全解压、校验
 * `SKILL.md`、落盘全局 `$WQCODE_HOME/skills/<dir>`（显式 `root=agents/wqcode`
 * 才落工作区）和写 origin.json。
 */
export function installSkillZip(
  params: {
    /** `root=global` 时可省（技能广场不依赖工具区）。 */
    cwd?: string;
    blob: Blob;
    slug?: string;
    version?: string;
    dirName?: string;
    displayName?: string;
    /** `global`（默认）或 `agents` / `$WQCODE_DOT_DIR` 去点 id，透传后端 `SkillRoot::parse`。 */
    root?: string;
    source: "market" | "upload";
    force?: boolean;
  },
  opts: RequestOptions = {},
): Promise<InstallSkillResult> {
  const path = withQuery("/api/skills/install", {
    cwd: params.cwd?.trim() || undefined,
    slug: params.slug,
    version: params.version,
    dirName: params.dirName,
    displayName: params.displayName,
    root: params.root,
    source: params.source,
    force: params.force ? "true" : undefined,
  });
  return requestJson<InstallSkillResult>("POST", path, params.blob, {
    ...opts,
    headers: { "content-type": "application/zip", ...(opts.headers ?? {}) },
    timeoutMs: opts.timeoutMs ?? 120_000,
  });
}

/** 卸载工作区技能目录（只允许技能根下直接子目录）。 */
export function uninstallSkill(
  params: { cwd?: string; dirName: string; root?: string },
  opts: RequestOptions = {},
): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(
    "POST",
    "/api/skills/uninstall",
    { cwd: params.cwd, dirName: params.dirName, root: params.root },
    { ...opts, timeoutMs: opts.timeoutMs ?? 30_000 },
  );
}

/** 在系统文件管理器中打开技能安装目录（网关侧 explorer/open/xdg-open）。 */
export function openSkillFolder(
  params: { cwd?: string; dirName: string; root?: string },
  opts: RequestOptions = {},
): Promise<{ ok: boolean; path: string }> {
  return requestJson<{ ok: boolean; path: string }>(
    "POST",
    "/api/skills/openFolder",
    { cwd: params.cwd, dirName: params.dirName, root: params.root },
    { ...opts, timeoutMs: opts.timeoutMs ?? 15_000 },
  );
}

/** 按 slug 下载 SKILL.md（POST /skill/download/skillMd/bySlug，返回 markdown Blob）。 */
export function downloadSkillMdBySlug(
  params: { slug: string; version?: string },
  opts: RequestOptions = {},
): Promise<Blob> {
  return downloadBlob(
    "POST",
    `${SKILL}/download/skillMd/bySlug`,
    { slug: params.slug, version: params.version },
    opts,
  );
}
