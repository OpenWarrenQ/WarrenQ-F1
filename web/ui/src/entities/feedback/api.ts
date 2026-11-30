// 反馈域：截图/提交走 `platform` 族透传（`{base}/platform/v2/userFeedback/*`），日志走自有后端。
// 口径对标源 `help-feedback-api.ts` + gateway `user-feedback-rpc.ts`：
// - 截图：源 UI→gateway 传 base64 JSON，gateway 转 FormData file 后发 WarrenQ；
//   目标无 gateway 中转，前端直传 FormData file（`requestJson` 透传 multipart，server 原样转发），上游同一接口。
// - 日志：`GET /api/feedback/logs/collect?username=` 只收当天非空 `YYYY-MM-DD.log`（白名单 5 目录）；
//   `POST /api/feedback/logs/upload` 白名单读文件（超 2MB 裁尾）转 multipart 上游 `/platform/v2/userFeedback/log/upload`。
// - 提交：`{uploadLog,description,contact,logs,images:{url,fileSize,fileName}[],osInfo}` JSON（源 `_doSubmit` 口径原样）。
import { requestJson, type RequestOptions } from "../../shared/lib/io";

const PLATFORM = "/api/upstream/platform";

function withBearer(opts: RequestOptions): RequestOptions {
  return { ...opts, tokenPrefix: opts.tokenPrefix ?? "Bearer " };
}

function unwrapEnvelope<T>(body: unknown): T {
  const envelope = (body ?? {}) as { success?: boolean; code?: number; message?: string; data?: unknown; url?: unknown };
  if (envelope.success === false) throw new Error(envelope.message || "请求失败");
  if (envelope.code !== undefined && envelope.code !== 0 && envelope.code !== 200) {
    throw new Error(envelope.message || "请求失败");
  }
  return (envelope.data ?? envelope) as T;
}

/** 上传反馈截图：直传 FormData file，返回远端 url（上游同一接口，gateway 版转 base64 只是中转形态不同）。 */
export async function uploadFeedbackImage(file: File, opts: RequestOptions = {}): Promise<{ url: string }> {
  const form = new FormData();
  form.append("file", file, file.name);
  const data = await requestJson<unknown>("POST", `${PLATFORM}/userFeedback/image/upload`, form, {
    ...withBearer(opts),
    timeoutMs: opts.timeoutMs ?? 30_000,
  });
  const unwrapped = unwrapEnvelope<{ url?: string }>(data);
  const url = typeof unwrapped.url === "string" ? unwrapped.url : "";
  if (!url) throw new Error("上传失败，未返回图片地址");
  return { url };
}

export interface FeedbackImagePayload {
  url: string;
  fileSize?: number;
  fileName?: string;
}

export interface FeedbackLogEntry {
  logType: string;
  filename: string;
  size: number;
  candidateIndex: number;
  truncated: boolean;
}

/** 采集当天日志清单（只收当天非空 `YYYY-MM-DD.log`，白名单 5 目录）。 */
export async function collectFeedbackLogs(
  username: string,
  opts: RequestOptions = {},
): Promise<FeedbackLogEntry[]> {
  const data = await requestJson<{ logs?: FeedbackLogEntry[] }>(
    "GET",
    `/api/feedback/logs/collect?username=${encodeURIComponent(username)}`,
    undefined,
    { ...withBearer(opts), timeoutMs: opts.timeoutMs ?? 15_000 },
  );
  return Array.isArray(data.logs) ? data.logs : [];
}

/** 上传单个日志文件（超 2MB 服务端裁尾），返回 `fileId`。 */
export async function uploadFeedbackLog(
  body: { username: string; logType: string; filename: string; candidateIndex?: number },
  opts: RequestOptions = {},
): Promise<{ fileId: string; truncated: boolean }> {
  const data = await requestJson<{ fileId?: string; truncated?: boolean }>(
    "POST",
    "/api/feedback/logs/upload",
    body,
    { ...withBearer(opts), timeoutMs: opts.timeoutMs ?? 30_000 },
  );
  const fileId = typeof data.fileId === "string" ? data.fileId : "";
  if (!fileId) throw new Error("上传失败，未返回fileId");
  return { fileId, truncated: data.truncated === true };
}

/** 单文件上限 2MB（与后端 `MAX_SINGLE_BYTES` 同口径，前端做总量取舍用）。 */
export const MAX_FEEDBACK_LOG_BYTES = 2 * 1024 * 1024;
/** 单次反馈日志总量上限 5MB：超限按采集顺序从旧到新丢弃（优先保 `GATEWAY_ERROR/INFO`）。 */
export const MAX_FEEDBACK_LOGS_TOTAL_BYTES = 5 * 1024 * 1024;

/** 提交反馈（源 `_doSubmit` 口径：uploadLog/description/contact/logs/images/osInfo）。 */
export async function submitFeedback(
  body: {
    uploadLog: boolean;
    description: string;
    contact: string;
    logs: unknown[];
    images: FeedbackImagePayload[];
    osInfo?: string;
  },
  opts: RequestOptions = {},
): Promise<{ success?: boolean; code?: number; message?: string; data?: unknown }> {
  const data = await requestJson<unknown>(
    "POST",
    `${PLATFORM}/userFeedback/submit`,
    { ...body, osInfo: body.osInfo ?? (typeof navigator !== "undefined" ? navigator.userAgent : "") },
    withBearer(opts),
  );
  const envelope = (data ?? {}) as { success?: boolean; code?: number; message?: string; data?: unknown };
  if (envelope.success !== true || envelope.code !== 0) {
    throw new Error(envelope.message || "提交失败");
  }
  return envelope;
}
