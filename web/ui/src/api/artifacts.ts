// 工作区最近产物（B 方案）：以后端文件系统为准，前端只做合并展示。
// - 触发点只在打开对话后 1 次 + `turn/completed` 后 1 次（见 `ChatView`），不轮询；
// - `sinceMs` 增量口径：首次不传（取 Top50），之后用 `lastScannedAt - 5s` 重叠防时钟 skew。

import { requestJson, withQuery } from "../shared/lib/io";

export interface RecentArtifactFile {
  path: string;
  size: number;
  mtimeMs: number;
}

export interface RecentArtifactsResponse {
  files: RecentArtifactFile[];
  scannedAt: number;
}

/** 拉取工作区最近产物；`signal` 供切线程取消旧请求。 */
export async function fetchRecentArtifacts(
  workspaceId: string,
  sinceMs?: number,
  limit = 50,
  signal?: AbortSignal,
): Promise<RecentArtifactsResponse> {
  const path = withQuery(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/files/recent`,
    { sinceMs, limit },
  );
  const res = await requestJson<RecentArtifactsResponse>("GET", path, undefined, {
    signal,
    timeoutMs: 8000,
  });
  const files = Array.isArray(res.files) ? res.files : [];
  return {
    files: files.filter((f) => typeof f?.path === "string" && f.path.trim() !== ""),
    scannedAt: typeof res.scannedAt === "number" ? res.scannedAt : Date.now(),
  };
}
