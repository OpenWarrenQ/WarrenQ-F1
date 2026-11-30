import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  decideCronWriteApproval,
  fetchCronWriteApprovals,
  type CronWriteApproval,
} from "../../entities/cron/api";
import { ApiError } from "../../shared/lib/io";
import { Button } from "../../shared/ui-kit/Button";
import "./approval-modal.css";

export function CronWriteApprovalModal() {
  const [pending, setPending] = useState<CronWriteApproval[]>([]);
  const refresh = useRef<() => void>(() => undefined);

  useEffect(() => {
    let timer: number;
    let request: AbortController | undefined;
    async function poll() {
      window.clearTimeout(timer);
      request?.abort();
      const current = new AbortController();
      request = current;
      try {
        const approvals = await fetchCronWriteApprovals(current.signal);
        if (!current.signal.aborted) setPending(approvals);
      } catch {
        // Retry after a transient connection failure.
      } finally {
        if (!current.signal.aborted) timer = window.setTimeout(() => void poll(), 1500);
      }
    }
    refresh.current = () => void poll();
    refresh.current();
    return () => {
      refresh.current = () => undefined;
      window.clearTimeout(timer);
      request?.abort();
    };
  }, []);

  const current = pending[0];
  if (!current) return null;
  return createPortal(
    <WriteApproval
      key={current.requestId}
      approval={current}
      total={pending.length}
      onHandled={() => {
        setPending((entries) => entries.filter((entry) => entry.requestId !== current.requestId));
        refresh.current();
      }}
    />,
    document.body,
  );
}

function WriteApproval({ approval, total, onHandled }: {
  approval: CronWriteApproval;
  total: number;
  onHandled: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(decision: "allow" | "deny") {
    setSubmitting(true);
    setError("");
    try {
      await decideCronWriteApproval(approval, decision);
      onHandled();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        onHandled();
      } else {
        setError("提交授权失败，请重试");
        setSubmitting(false);
      }
    }
  }

  return (
    <div className="exec-approval-overlay" style={{ zIndex: 1500 }} role="dialog" aria-modal="true" aria-labelledby="cron-write-approval-title">
      <div className="exec-approval-card">
        <div className="exec-approval-header">
          <div className="exec-approval-title" id="cron-write-approval-title">定时任务需要写入文件</div>
          {total > 1 && <div className="exec-approval-queue">{total} 项待处理</div>}
        </div>
        <div className="exec-approval-body">
          <div className="approval-node">
            <span className="node-label">任务</span>
            <span className="node-content">{approval.jobName}</span>
          </div>
          <div className="approval-node">
            <span className="node-label">写入位置</span>
            <span className="node-content">{approval.paths.join("\n")}</span>
          </div>
          {approval.reason && (
            <div className="approval-node">
              <span className="node-label">原因</span>
              <span className="node-content">{approval.reason}</span>
            </div>
          )}
        </div>
        {error && <div className="exec-approval-error" role="alert">{error}</div>}
        <div className="exec-approval-actions">
          <Button disabled={submitting} onClick={() => void submit("deny")}>拒绝</Button>
          <Button type="primary" disabled={submitting} onClick={() => void submit("allow")}>允许本次</Button>
        </div>
        <div className="exec-approval-hint">超时未处理将跳过本次写入。</div>
      </div>
    </div>
  );
}
