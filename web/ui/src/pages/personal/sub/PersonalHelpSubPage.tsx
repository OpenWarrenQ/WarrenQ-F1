// personal 子页：帮助与反馈（React 重写，对标源 help-feedback.ts 全量：描述计数+截图增删重试+联系人校验+日志勾选+进度+提交+遮罩）。
// 样式原样复用源 helpFeedbackStyle（见 help-feedback.css），类名/DOM 不变，不省略。
// 日志采集：自有后端 `GET /api/feedback/logs/collect` 只收当天日志 + `POST /api/feedback/logs/upload`
// 单文件超 2MB 裁尾、总量超 5MB 按采集顺序从旧到新丢弃（静默截断，toast 提示已截取最近部分）。
import { useRef, useState } from "react";
import { fetchAccountInfo } from "../../../entities/account/api";
import {
  MAX_FEEDBACK_LOGS_TOTAL_BYTES,
  MAX_FEEDBACK_LOG_BYTES,
  collectFeedbackLogs,
  submitFeedback,
  uploadFeedbackImage,
  uploadFeedbackLog,
  type FeedbackLogEntry,
} from "../../../entities/feedback/api";
import { MAX_FEEDBACK_IMAGES, MAX_IMAGE_SIZE_BYTES, isValidContact } from "../../../entities/feedback/types";
import { showConfirmModal } from "../../../shared/ui-kit";
import "../help-feedback.css";

interface ImageItem {
  id: string;
  file: File;
  fileName?: string;
  fileSize?: number;
  previewUrl: string;
  status: "uploading" | "done" | "error";
  url?: string;
}

const LOG_UPLOAD_CONCURRENCY = 2;

async function runPool<T>(
  tasks: ReadonlyArray<() => Promise<T>>,
  limit: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Array<{ ok: true; value: T } | { ok: false; error: unknown }>> {
  const total = tasks.length;
  const results: Array<{ ok: true; value: T } | { ok: false; error: unknown }> = new Array(total);
  let next = 0;
  let done = 0;
  const worker = async (): Promise<void> => {
    while (next < total) {
      const index = next++;
      try {
        results[index] = { ok: true, value: await tasks[index]() };
      } catch (error) {
        results[index] = { ok: false, error };
      }
      done++;
      onProgress?.(done, total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, total) }, () => worker()));
  return results;
}

export function PersonalHelpSubPage() {
  const [description, setDescription] = useState("");
  const [contact, setContact] = useState("");
  const [contactInvalid, setContactInvalid] = useState(false);
  const [images, setImages] = useState<ImageItem[]>([]);
  const [uploadLogs, setUploadLogs] = useState(true);
  const [logProgress, setLogProgress] = useState<{ done: number; total: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const enqueueUploads = (files: File[]): void => {
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (files.length > imageFiles.length) {
      setToast("仅支持上传图片文件");
    }
    if (imageFiles.length === 0) return;
    const oversized = imageFiles.filter((f) => f.size > MAX_IMAGE_SIZE_BYTES);
    if (oversized.length > 0) {
      setToast("单张图片不能超过3M");
    }
    const within = imageFiles.filter((f) => f.size <= MAX_IMAGE_SIZE_BYTES);
    const remaining = MAX_FEEDBACK_IMAGES - images.length;
    const accepted = within.slice(0, Math.max(remaining, 0));
    if (within.length > accepted.length) {
      setToast("最多可上传 3 张图");
    }
    const items = accepted.map((file) => ({
      id: `feedback-img-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      file,
      fileName: file.name,
      fileSize: file.size,
      previewUrl: URL.createObjectURL(file),
      status: "uploading" as const,
    }));
    if (items.length === 0) return;
    setImages((prev) => [...prev, ...items]);
    for (const item of items) void uploadItem(item.id, item.file);
  };

  const uploadItem = async (id: string, file: File): Promise<void> => {
    try {
      const result = await uploadFeedbackImage(file);
      setImages((prev) => prev.map((img) => (img.id === id ? { ...img, status: "done", url: result.url } : img)));
    } catch {
      setImages((prev) => prev.map((img) => (img.id === id ? { ...img, status: "error" } : img)));
    }
  };

  const handleRetry = (id: string): void => {
    const item = images.find((img) => img.id === id);
    if (!item || item.status !== "error") return;
    setImages((prev) => prev.map((img) => (img.id === id ? { ...img, status: "uploading" } : img)));
    void uploadItem(id, item.file);
  };

  const handleRemove = (id: string): void => {
    const item = images.find((img) => img.id === id);
    if (!item) return;
    URL.revokeObjectURL(item.previewUrl);
    setImages((prev) => prev.filter((x) => x.id !== id));
  };

  const resolveLogUsername = async (): Promise<string> => {
    try {
      const info = await fetchAccountInfo();
      const cands = [info.userName, info.userId];
      for (const c of cands) {
        const v = (c ?? "").trim();
        if (/^[\w-]+$/.test(v)) return v;
      }
    } catch {
      // ignore：落到 unknown，保证其余 4 类不依赖 username 的日志仍可采集
    }
    return "unknown";
  };

  const pickLogEntries = (entries: FeedbackLogEntry[]): { picked: FeedbackLogEntry[]; dropped: boolean } => {
    let kept = 0;
    const picked: FeedbackLogEntry[] = [];
    let dropped = false;
    for (const e of entries) {
      const need = Math.min(e.size, MAX_FEEDBACK_LOG_BYTES);
      if (kept + need > MAX_FEEDBACK_LOGS_TOTAL_BYTES) {
        dropped = true;
        continue;
      }
      kept += need;
      picked.push(e);
      if (e.truncated) dropped = true;
    }
    return { picked, dropped };
  };

  const uploadCollectedLogs = async (): Promise<unknown[]> => {
    const username = await resolveLogUsername();
    const entries = await collectFeedbackLogs(username);
    if (entries.length === 0) {
      setLogProgress({ done: 0, total: 0 });
      return [];
    }
    const { picked, dropped } = pickLogEntries(entries);
    if (picked.length === 0) {
      setLogProgress({ done: 0, total: entries.length });
      setToast("当日日志过大，已跳过日志直接提交");
      return [];
    }
    if (dropped) {
      setToast("部分日志过大，已截取最近部分上传");
    }
    setLogProgress({ done: 0, total: picked.length });
    const tasks = picked.map((e) => async () => {
      const r = await uploadFeedbackLog({
        username,
        logType: e.logType,
        filename: e.filename,
        candidateIndex: e.candidateIndex,
      });
      return r.fileId;
    });
    const outcomes = await runPool(tasks, LOG_UPLOAD_CONCURRENCY, (done, t) =>
      setLogProgress({ done, total: t }),
    );
    return outcomes.filter((o) => o.ok).map((o) => (o as { ok: true; value: string }).value);
  };

  const handleSubmit = (): void => {
    if (!description.trim() || submitting) return;
    if (contact.trim() && !isValidContact(contact.trim())) {
      setToast("联系方式格式不正确，请填写手机号或邮箱");
      return;
    }
    void doSubmit();
  };

  const doSubmit = async (): Promise<void> => {
    setSubmitting(true);
    try {
      let logFileIds: unknown[] = [];
      if (uploadLogs) {
        try {
          logFileIds = await uploadCollectedLogs();
        } catch (e) {
          setToast(`日志采集失败，已仅提交描述+截图：${e instanceof Error ? e.message : String(e)}`);
          logFileIds = [];
        }
      }
      const payloadImages = images
        .filter((img) => img.status === "done" && img.url)
        .map((img) => ({ url: img.url as string, fileSize: img.fileSize, fileName: img.fileName }));
      const result = await submitFeedback({
        uploadLog: uploadLogs,
        description: description.trim(),
        contact,
        logs: logFileIds,
        images: payloadImages,
        osInfo: typeof navigator !== "undefined" ? navigator.userAgent : "",
      });
      if (result?.success && result?.code === 0) {
        resetForm();
        showConfirmModal({
          mode: "info",
          title: "反馈已提交",
          message: "感谢您的反馈",
          confirmText: "确定",
          showCancelButton: false,
          closeOnConfirm: false,
          onConfirm: async () => true,
        });
      } else {
        setToast(`提交失败：${result?.message || "未知错误"}`);
      }
    } catch (e) {
      setToast(`提交失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSubmitting(false);
      setLogProgress(null);
    }
  };

  const resetForm = (): void => {
    for (const img of images) URL.revokeObjectURL(img.previewUrl);
    setImages([]);
    setDescription("");
    setContact("");
    setContactInvalid(false);
    setUploadLogs(true);
  };

  const progressPct = !logProgress || logProgress.total === 0 ? 100 : Math.round((logProgress.done / logProgress.total) * 100);

  return (
    <div className="help-feedback">
      {/* 源用 Lit ?inert 整表单阻断；React 侧用 aria-disabled + 遮罩承担，属性经 ref 透传 */}
      <div
        className="help-feedback__body"
        aria-disabled={submitting}
        ref={(el) => {
          if (el) (el as unknown as { inert: boolean }).inert = submitting;
        }}
      >
        <header className="help-feedback__header">
          <h2 className="help-feedback__title">帮助与反馈</h2>
        </header>
        <section className="help-feedback__section">
          <label className="help-feedback__label">描述<span className="help-feedback__required">*</span></label>
          <p className="help-feedback__hint">请提供详细使用场景描述+必要的截图，帮助我们理解问题、为您提供支持~</p>
          <div className="help-feedback__textarea-wrap">
            <textarea
              className="help-feedback__textarea"
              placeholder="请输入详细描述或粘贴相关截图"
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onPaste={(e) => {
                const items = e.clipboardData?.items;
                if (!items) return;
                const files: File[] = [];
                for (let i = 0; i < items.length; i++) {
                  const item = items[i];
                  if (item.kind === "file" && item.type.startsWith("image/")) {
                    const f = item.getAsFile();
                    if (f) files.push(f);
                  }
                }
                if (files.length > 0) {
                  e.preventDefault();
                  enqueueUploads(files);
                }
              }}
            />
            {description.length > 0 && <span className="help-feedback__counter">{description.length}/1000</span>}
          </div>
          <div className="help-feedback__upload">
            <div className="help-feedback__thumbs">
              {images.map((img) => (
                <div key={img.id} className={`help-feedback__thumb help-feedback__thumb--${img.status}`} onClick={() => handleRetry(img.id)}>
                  <img className="help-feedback__thumb-img" src={img.previewUrl} alt={img.file.name} />
                  {img.status === "uploading" && <div className="help-feedback__thumb-mask">上传中…</div>}
                  {img.status === "error" && <div className="help-feedback__thumb-mask">点击重试</div>}
                  <button
                    type="button"
                    className="help-feedback__thumb-remove"
                    aria-label="删除图片"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemove(img.id);
                    }}
                  >×</button>
                </div>
              ))}
              {images.length < MAX_FEEDBACK_IMAGES && (
                <button type="button" className="help-feedback__add-btn" aria-label="添加图片" onClick={() => fileRef.current?.click()}>+</button>
              )}
            </div>
            <p className="help-feedback__upload-hint">支持jpg/jpeg/png/gif/webp等图片格式，最多上传3张，且单张大小不超过3M</p>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="help-feedback__file-input"
              style={{ display: "none" }}
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                enqueueUploads(files);
              }}
            />
          </div>
        </section>
        <section className="help-feedback__section">
          <label className="help-feedback__label">联系方式</label>
          <p className="help-feedback__hint">请填写手机号或常用邮箱，任选其一</p>
          <input
            type="text"
            className={`help-feedback__contact-input${contactInvalid ? " help-feedback__contact-input--error" : ""}`}
            placeholder="请输入手机号或邮箱"
            value={contact}
            onChange={(e) => {
              const v = e.target.value;
              setContact(v);
              setContactInvalid(v.trim() !== "" && !isValidContact(v.trim()));
            }}
          />
        </section>
        <label className="help-feedback__checkbox-row">
          <input
            type="checkbox"
            className="help-feedback__checkbox"
            checked={uploadLogs}
            onChange={(e) => setUploadLogs(e.target.checked)}
          />
          <span className="help-feedback__checkbox-text">上传日志，帮助排查问题</span>
        </label>
        {logProgress && (
          <div className="help-feedback__log-progress">
            <div className="help-feedback__log-progress-track">
              <div className="help-feedback__log-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <span className="help-feedback__log-progress-text">日志上传中 {logProgress.done}/{logProgress.total}</span>
          </div>
        )}
        <div className="help-feedback__actions">
          <button
            type="button"
            className="help-feedback__submit"
            disabled={!description.trim() || submitting}
            onClick={handleSubmit}
          >
            {submitting ? (logProgress ? "日志上传中" : "提交中") : "提交"}
          </button>
        </div>
      </div>
      {submitting && (
        <div className="help-feedback__mask">
          <span className="help-feedback__mask-text">
            {logProgress ? `日志上传中 ${logProgress.done}/${logProgress.total}` : "提交中"}
          </span>
        </div>
      )}
      {toast && <p className="help-feedback__hint">{toast}</p>}
      <p className="help-feedback__hint">勾选后将自动采集当日日志一并提交（超限自动截取最近部分）。</p>
    </div>
  );
}
