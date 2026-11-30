// Home 定时任务面板（React 重写，对标源 ui/src/ui/views/home/cron/）。
// 源：home-cron-list.ts（header 今日统计 + 更多；>2 简略 2 列网格，≤2 详细卡；
//   点击卡片/更多跳 /home/cron?jobId=；悬停 300ms 浮窗预览运行日志）
//   + home-cron-empty.ts（空态 4 固定模板，文本与 TEMPLATE_CARDS 同源，前 4 个）。
// 数据走 entities/cron（后端 /api/cron/jobs；标签/状态复用 cardScheduleLabel/
// cardStatusText/isCronJobInvalid，与 CronPage 同口径）。
// 与源的差异（小Q 后端能力边界，见文件内 GRADIENT 注释与空态注释）：
//   - 无 bulk 运行日志接口：今日统计按 job.state 回退口径（与源 fallback 分支一致）；
//     排序按 state，详细卡和悬停预览展示最近三条运行结果，文件由本机网关定位。
//   - 空态模板点击带 template 跳 #/home/cron（对标源 handleCronTemplateSelect→initUseTaskTemp），
//     CronPage 消费后自动 openCreate(card.draft()) 预填表单；更多/有任务卡片仍直跳列表。
// 禁止事项遵守：不引 lit，不手写 codex-protocol/（生成目录，禁止手改）。
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import {
  fetchCronJobs,
  fetchCronRunsWithArtifacts,
} from "../../../entities/cron/api";
import type { CronJob, CronRunWithArtifacts, RunLogEntry } from "../../../entities/cron/types";
import {
  cardScheduleLabel,
  cardStatusText,
  isCronJobInvalid,
} from "../../../entities/cron/types";
import { CRON_TEMPLATES } from "../../cron/cronTemplates";
import { CronRunFiles } from "../../cron/components/CronRunFiles";
import { navigate, navigateCronJob, navigateCronWithTemplate } from "../../../app/routing";
import "../home-cron.css";

const EMPTY_GRADIENTS: Record<string, { bg: string; hover: string }> = {
  // 源 home-cron-empty.ts GRADIENT_MAP 原样（Figma 5126:44978）。
  "daily-report": {
    bg: "linear-gradient(73deg, rgba(252,231,187,1) 0%, rgba(254,244,231,1) 100%)",
    hover: "linear-gradient(73deg, rgba(255,228,153,1) 0%, rgba(254,244,231,1) 100%)",
  },
  "post-market-analysis": {
    bg: "linear-gradient(69deg, rgba(204,224,255,1) 0%, rgba(234,242,253,1) 98%)",
    hover: "linear-gradient(69deg, rgba(135,183,255,1) 0%, rgba(234,242,253,1) 98%)",
  },
  "anomaly-monitoring": {
    bg: "linear-gradient(75deg, rgba(241,226,250,1) 0%, rgba(247,242,252,1) 100%)",
    hover: "linear-gradient(75deg, rgba(234,215,252,1) 0%, rgba(247,242,252,1) 100%)",
  },
  "event-monitoring": {
    bg: "linear-gradient(87deg, rgba(224,227,255,1) 0%, rgba(239,240,254,1) 100%)",
    hover: "linear-gradient(87deg, rgba(184,190,255,1) 0%, rgba(239,240,254,1) 100%)",
  },
};

function TimerIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.111 1.334L1.333 3.112" stroke="#1C1F21" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M4.072 11.928L2.444 13.555" stroke="#1C1F21" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M11.928 11.928L13.556 13.555" stroke="#1C1F21" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M8 5.111V8L10.444 9.556" stroke="#1C1F21" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.995 2.439C4.927 2.439 2.44 4.927 2.44 7.994C2.44 11.062 4.927 13.55 7.995 13.55C11.063 13.55 13.55 11.062 13.55 7.994" stroke="#1C1F21" strokeWidth="1.333" strokeLinecap="round" />
      <path d="M14.141 3.769L13.019 3.395L12.644 2.272C12.523 1.909 11.923 1.909 11.801 2.272L11.427 3.395L10.304 3.769C10.123 3.829 10 3.999 10 4.19C10 4.381 10.123 4.551 10.304 4.612L11.427 4.986L11.801 6.108C11.861 6.29 12.032 6.412 12.223 6.412C12.414 6.412 12.584 6.29 12.645 6.108L13.02 4.986L14.142 4.612C14.324 4.551 14.446 4.381 14.446 4.19C14.446 3.999 14.323 3.829 14.141 3.769Z" fill="#1C1F21" />
    </svg>
  );
}

function ScheduleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.111 1.334L1.333 3.112" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4.072 11.928L2.444 13.555" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11.928 11.928L13.556 13.555" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 5.111V8L10.444 9.556" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.995 2.439C4.927 2.439 2.44 4.927 2.44 7.994C2.44 11.062 4.927 13.55 7.995 13.55C11.063 13.55 13.55 11.062 13.55 7.994" stroke="#8E9091" strokeWidth="1.333" strokeLinecap="round" />
      <path d="M14.141 3.769L13.019 3.395L12.644 2.272C12.523 1.909 11.923 1.909 11.801 2.272L11.427 3.395L10.304 3.769C10.123 3.829 10 3.999 10 4.19C10 4.381 10.123 4.551 10.304 4.612L11.427 4.986L11.801 6.108C11.861 6.29 12.032 6.412 12.223 6.412C12.414 6.412 12.584 6.29 12.645 6.108L13.02 4.986L14.142 4.612C14.324 4.551 14.446 4.381 14.446 4.19C14.446 3.999 14.323 3.829 14.141 3.769Z" fill="#8E9091" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path fillRule="evenodd" clipRule="evenodd" d="M3.431 10.817C3.255 10.642 3.255 10.357 3.431 10.181L7.613 5.999L3.431 1.817C3.255 1.642 3.255 1.357 3.431 1.181C3.607 1.005 3.892 1.005 4.067 1.181L8.567 5.681C8.652 5.765 8.699 5.88 8.699 5.999C8.699 6.119 8.652 6.233 8.567 6.317L4.067 10.817C3.892 10.993 3.607 10.993 3.431 10.817Z" fill="#4D4E4F" />
    </svg>
  );
}

function goCron() {
  navigate("cron");
}

/** 空态模板卡点击：对标源 handleCronTemplateSelect，带模板 value 跳定时任务页预填表单。 */
function goCronTemplate(value: string) {
  navigateCronWithTemplate(value);
}

function activate(open: () => void) {
  return (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  };
}

/** 源 getSortedJobs（去 entries 版）：失效沉底 → 有执行记录按最近倒序 → 无记录按下次升序 → 创建倒序，截断 6。 */
function sortJobs(jobs: CronJob[]): CronJob[] {
  const nowMs = Date.now();
  const sorted = [...jobs].sort((a, b) => {
    const aInvalid = isCronJobInvalid(a, nowMs);
    const bInvalid = isCronJobInvalid(b, nowMs);
    if (aInvalid !== bInvalid) return aInvalid ? 1 : -1;
    const aHas = a.state?.lastRunAtMs != null;
    const bHas = b.state?.lastRunAtMs != null;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (aHas && bHas) {
      const d = (b.state?.lastRunAtMs ?? 0) - (a.state?.lastRunAtMs ?? 0);
      if (d !== 0) return d;
      if (a.createdAtMs !== b.createdAtMs) return b.createdAtMs - a.createdAtMs;
      return a.id.localeCompare(b.id);
    }
    const aNext = a.state?.nextRunAtMs;
    const bNext = b.state?.nextRunAtMs;
    const aHasNext = aNext != null;
    const bHasNext = bNext != null;
    if (aHasNext !== bHasNext) return aHasNext ? -1 : 1;
    if (aHasNext && bHasNext && aNext !== bNext) return (aNext ?? 0) - (bNext ?? 0);
    if (a.createdAtMs !== b.createdAtMs) return b.createdAtMs - a.createdAtMs;
    return a.id.localeCompare(b.id);
  });
  return sorted.slice(0, 6);
}

/** 源 computeTodayStats 回退分支：按 state.lastRunAtMs/lastStatus 统计今日（与源无 entries 时一致）。 */
function todayStats(jobs: CronJob[]): { total: number; ok: number; error: number } {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let total = 0;
  let ok = 0;
  let error = 0;
  for (const j of jobs) {
    const last = j.state?.lastRunAtMs;
    if (last != null && last >= todayStart) {
      total++;
      if (j.state?.lastRunStatus === "ok") ok++;
      else error++;
    }
  }
  return { total, ok, error };
}

function formatDateTime(ts?: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function runSummary(r: RunLogEntry): string {
  if (r.outputText && r.outputText.trim()) return r.outputText.trim().slice(0, 60);
  if (r.summary && r.summary.trim()) return r.summary.trim().slice(0, 60);
  if (r.error && r.error.trim()) return r.error.trim().slice(0, 60);
  if (r.status === "ok") return "对话结果";
  if (r.status === "error") return "执行失败";
  return "暂无执行结果";
}

function HomeCronEmpty(props: { loading: boolean }) {
  const templates = CRON_TEMPLATES.slice(0, 4);
  return (
    <section className="home-cron-empty" aria-label="定时任务空状态">
      <div className="home-cron-empty__header">
        <span className="home-cron-empty__icon" aria-hidden="true">
          <TimerIcon />
        </span>
        <span className="home-cron-empty__title">定时任务</span>
        <span className="home-cron-empty__subtitle">
          {props.loading ? "加载中…" : "选择模版，快速开始"}
        </span>
        <button type="button" className="home-cron-empty__more" aria-label="更多定时任务" onClick={goCron}>
          <span>更多</span>
          <span className="home-cron-empty__more-icon" aria-hidden="true">
            <MoreIcon />
          </span>
        </button>
      </div>
      <div className="home-cron-empty__cards" role="list">
        {templates.map((tpl) => {
          const g = EMPTY_GRADIENTS[tpl.value];
          return (
            <div
              key={tpl.value}
              className="home-cron-empty__card"
              role="listitem"
              tabIndex={0}
              aria-label={tpl.title}
              style={
                g
                  ? ({
                      "--card-bg": g.bg,
                      "--card-bg-hover": g.hover,
                      background: "var(--card-bg)",
                    } as CSSProperties)
                  : undefined
              }
              onClick={() => goCronTemplate(tpl.value)}
              onKeyDown={activate(() => goCronTemplate(tpl.value))}
            >
              <div className="home-cron-empty__card-body">
                <div className="home-cron-empty__card-title">{tpl.title}</div>
                <div className="home-cron-empty__card-desc">{tpl.description}</div>
                <div className="home-cron-empty__card-tags">
                  {tpl.tags.map((t) => (
                    <span key={t} className="home-cron-empty__tag">
                      {t}
                    </span>
                  ))}
                </div>
              </div>
              <span className="home-cron-empty__card-icon" aria-hidden="true">
                <img src={tpl.icon} alt="" width={48} height={48} />
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

interface CronCardProps {
  job: CronJob;
  previewId: string;
  expanded: boolean;
}

function SimpleCard({ job, previewId, expanded }: CronCardProps) {
  let schedule = "定时任务";
  try {
    schedule = cardScheduleLabel(job);
  } catch {
    /* 保持兜底 */
  }
  let status = "--";
  try {
    status = cardStatusText(job, Date.now());
  } catch {
    /* 保持兜底 */
  }
  return (
    <div
      className="home-cron-simple-card"
      role="button"
      tabIndex={0}
      aria-label={job.name}
      aria-expanded={expanded}
      aria-controls={expanded ? previewId : undefined}
      onClick={goCron}
      onKeyDown={activate(goCron)}
    >
      <div className="home-cron-simple-card__title">{job.name}</div>
      <div className="home-cron-simple-card__meta">
        <span className="home-cron-simple-card__schedule">
          <span aria-hidden="true">
            <ScheduleIcon />
          </span>
          <span>{schedule}</span>
        </span>
        <span className="home-cron-simple-card__status">{status}</span>
      </div>
    </div>
  );
}

function DetailCard({ job, previewId, expanded, runs }: CronCardProps & { runs: CronRunWithArtifacts[] }) {
  let schedule = "定时任务";
  try {
    schedule = cardScheduleLabel(job);
  } catch {
    /* 保持兜底 */
  }
  let status = "--";
  try {
    status = cardStatusText(job, Date.now());
  } catch {
    /* 保持兜底 */
  }
  return (
    <div className="home-cron-detail-card" onClick={goCron}>
      <button
        type="button"
        className="home-cron-detail-card__header"
        aria-label={job.name}
        aria-expanded={expanded}
        aria-controls={expanded ? previewId : undefined}
      >
        <span className="home-cron-detail-card__title">{job.name}</span>
        <span className="home-cron-detail-card__meta">
          <span className="home-cron-detail-card__schedule">
            <span aria-hidden="true">
              <ScheduleIcon />
            </span>
            <span>{schedule}</span>
          </span>
          <span className="home-cron-simple-card__status">{status}</span>
        </span>
      </button>
      <div className="home-cron-detail-card__entries">
        {runs.length === 0 ? (
          <div className="home-cron-detail-item home-cron-detail-item--empty">暂无执行结果</div>
        ) : (
          runs.map((r) => {
            const tagText = r.status === "ok" ? "成功" : r.status === "error" ? "失败" : "跳过";
            const tagClass =
              r.status === "ok"
                ? "home-cron-detail-item__tag--ok"
                : r.status === "error"
                  ? "home-cron-detail-item__tag--error"
                  : "home-cron-detail-item__tag--ok";
            const key = r.runId ?? r.runAtMs;
            const meta = (
              <>
                <span className="home-cron-detail-item__meta">{formatDateTime(r.runAtMs)}</span>
                <span className={`home-cron-detail-item__tag ${tagClass}`}>{tagText}</span>
              </>
            );
            if (r.artifacts?.length) {
              return (
                <div key={key} className="home-cron-detail-item home-cron-detail-item--files">
                  <CronRunFiles run={r} />
                  {meta}
                </div>
              );
            }
            const name = runSummary(r);
            return (
              <button
                key={key}
                type="button"
                className="home-cron-detail-item"
                onClick={(event) => {
                  event.stopPropagation();
                  navigateCronJob(job.id);
                }}
              >
                <span className="home-cron-detail-item__left">
                  <span className="home-cron-detail-item__name" title={name}>
                    {name}
                  </span>
                </span>
                {meta}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function CronRunPreview({ id, job, anchor }: { id: string; job: CronJob; anchor: HTMLDivElement }) {
  const [runs, setRuns] = useState<CronRunWithArtifacts[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [placement, setPlacement] = useState<{ above: boolean; style: CSSProperties }>();

  useEffect(() => {
    const controller = new AbortController();
    void fetchCronRunsWithArtifacts(job.id, 3, controller.signal)
      .then((entries) => { if (!controller.signal.aborted) setRuns(entries); })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [job.id]);

  useLayoutEffect(() => {
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(360, window.innerWidth - 16);
      const spaceAbove = rect.top - 16;
      const spaceBelow = window.innerHeight - rect.bottom - 16;
      const above = spaceBelow < 300 && spaceAbove > spaceBelow;
      setPlacement({
        above,
        style: {
          left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
          top: above ? "auto" : rect.bottom + 8,
          bottom: above ? window.innerHeight - rect.top + 8 : "auto",
          width,
          maxHeight: Math.min(440, above ? spaceAbove : spaceBelow),
          visibility: rect.top >= window.innerHeight || rect.bottom < 0 ? "hidden" : undefined,
        },
      });
    };
    const updateOnScroll = (event: Event) => {
      if (event.target instanceof Element && !event.target.contains(anchor)) return;
      update();
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", updateOnScroll, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", updateOnScroll, true);
    };
  }, [anchor]);

  if (!placement) return null;
  return (
    <section
      id={id}
      className={`home-cron-popover home-cron-popover--${placement.above ? "top" : "bottom"}`}
      style={placement.style}
      aria-label={`${job.name}最近三条运行日志`}
    >
      <div className="home-cron-popover__header">
        <span className="home-cron-popover__jobname" title={job.name}>{job.name}</span>
        <span className="home-cron-popover__count">最近三条运行日志</span>
      </div>
      {loadError && <div className="home-cron-popover__empty" role="alert">加载失败，请重新悬停</div>}
      {runs === null && !loadError && <div className="home-cron-popover__empty" role="status">加载中…</div>}
      {runs?.length === 0 && <div className="home-cron-popover__empty">暂无运行日志</div>}
      {runs && runs.length > 0 && (
        <div className="home-cron-popover__timeline">
          {runs.map((run) => (
            <div className="home-cron-popover__node" key={run.runId ?? run.runAtMs}>
              <div className="home-cron-popover__node-head">
                <span className="home-cron-popover__dot" aria-hidden="true" />
                <span className={`home-cron-popover__tag home-cron-popover__tag--${run.status === "error" ? "error" : "ok"}`}>
                  {run.status === "ok" ? "成功" : run.status === "error" ? "失败" : "跳过"}
                </span>
                <time className="home-cron-popover__meta" dateTime={new Date(run.runAtMs).toISOString()}>
                  {formatDateTime(run.runAtMs)}
                </time>
              </div>
              <div className="home-cron-popover__body">
                <span className="home-cron-popover__line" aria-hidden="true" />
                <div className="home-cron-popover__content">
                  {run.artifacts?.length ? (
                    <CronRunFiles run={run} />
                  ) : (
                    <button
                      type="button"
                      className="home-cron-popover__summary"
                      title="查看定时任务详情"
                      onClick={() => navigateCronJob(job.id)}
                    >
                      {runSummary(run)}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function CronCard({ job, runs, expanded, setPreview }: {
  job: CronJob;
  runs?: CronRunWithArtifacts[];
  expanded: boolean;
  setPreview: (id: string, expanded: boolean) => void;
}) {
  const previewId = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  return (
    <div
      ref={anchor}
      role="listitem"
      className={runs ? "home-cron-detail-card-wrap" : "home-cron-simple-card-wrap"}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") {
          hoverTimer.current = setTimeout(() => setPreview(job.id, true), 300);
        }
      }}
      onPointerLeave={(event) => {
        clearTimeout(hoverTimer.current);
        if (!event.currentTarget.contains(document.activeElement)) setPreview(job.id, false);
      }}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) setPreview(job.id, true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPreview(job.id, false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !expanded) return;
        event.stopPropagation();
        event.currentTarget.querySelector<HTMLElement>("[aria-expanded]")?.focus();
        clearTimeout(hoverTimer.current);
        setPreview(job.id, false);
      }}
    >
      {runs
        ? <DetailCard job={job} previewId={previewId} expanded={expanded} runs={runs} />
        : <SimpleCard job={job} previewId={previewId} expanded={expanded} />}
      {expanded && anchor.current && <CronRunPreview id={previewId} job={job} anchor={anchor.current} />}
    </div>
  );
}

const EMPTY_RUNS: CronRunWithArtifacts[] = [];

export function HomeCronList() {
  const [jobs, setJobs] = useState<CronJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [runsByJob, setRunsByJob] = useState<Record<string, CronRunWithArtifacts[]>>({});
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);

  function setPreview(id: string, expanded: boolean) {
    setPreviewJobId((current) => expanded ? id : current === id ? null : current);
  }

  useEffect(() => {
    let alive = true;
    setError(null);
    fetchCronJobs()
      .then((list) => {
        if (!alive) return;
        setJobs(list);
      })
      .catch((e) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : String(e));
        setJobs((prev) => prev ?? []);
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const sorted = useMemo(() => (jobs ? sortJobs(jobs) : []), [jobs]);
  const stats = useMemo(() => todayStats(jobs ?? []), [jobs]);
  // 详细卡（≤2）拉最近 3 条运行记录；依赖 id 拼接避免引用抖动（pitfall R4D8KQ）。
  const detailIds = useMemo(
    () => (jobs && sorted.length > 0 && sorted.length <= 2 ? sorted.map((j) => j.id).join(",") : ""),
    [jobs, sorted],
  );

  useEffect(() => {
    if (!detailIds) return;
    const controller = new AbortController();
    const ids = detailIds.split(",");
    void Promise.all(ids.map((id) => fetchCronRunsWithArtifacts(id, 3, controller.signal).catch(() => []))).then(
      (lists) => {
        if (controller.signal.aborted) return;
        setRunsByJob(() => {
          const next: Record<string, CronRunWithArtifacts[]> = {};
          ids.forEach((id, i) => {
            next[id] = (lists[i] ?? []).slice(0, 3);
          });
          return next;
        });
      },
    );
    return () => controller.abort();
  }, [detailIds]);

  if (jobs === null) return <HomeCronEmpty loading />;
  if (sorted.length === 0) {
    return (
      <div>
        {error && (
          <div className="home-cron-list__error" role="alert">
            <span>定时任务加载失败：{error}</span>
            <button type="button" onClick={() => setReloadKey((k) => k + 1)}>
              重试
            </button>
          </div>
        )}
        <HomeCronEmpty loading={false} />
      </div>
    );
  }

  const isSimple = sorted.length > 2;
  return (
    <section className="home-cron-list" aria-label="定时任务">
      <div className="home-cron-list__header">
        <div className="home-cron-list__header-left">
          <span className="home-cron-list__header-icon" aria-hidden="true">
            <TimerIcon />
          </span>
          <span className="home-cron-list__title">定时任务</span>
          <span className="home-cron-list__stats">
            今天执行 <b>{stats.total}</b>次，成功 <b>{stats.ok}</b>次，失败{" "}
            <b className="fail">{stats.error}</b>次
          </span>
        </div>
        <button
          type="button"
          className="home-cron-list__header-right"
          aria-label="更多定时任务"
          onClick={goCron}
        >
          <span className="home-cron-list__more">更多</span>
          <span className="home-cron-list__more-icon" aria-hidden="true">
            <MoreIcon />
          </span>
        </button>
      </div>
      {error && (
        <div className="home-cron-list__error" role="alert">
          <span>部分数据加载失败：{error}</span>
          <button type="button" onClick={() => setReloadKey((k) => k + 1)}>
            重试
          </button>
        </div>
      )}
      {isSimple ? (
        <div className="home-cron-simple-grid" role="list">
          {sorted.map((j) => (
            <CronCard key={j.id} job={j} expanded={previewJobId === j.id} setPreview={setPreview} />
          ))}
        </div>
      ) : (
        <div
          className={`home-cron-detail-row${sorted.length === 1 ? " home-cron-detail-row--single" : ""}`}
          role="list"
        >
          {sorted.map((j) => (
            <CronCard
              key={j.id}
              job={j}
              runs={runsByJob[j.id] ?? EMPTY_RUNS}
              expanded={previewJobId === j.id}
              setPreview={setPreview}
            />
          ))}
        </div>
      )}
    </section>
  );
}
