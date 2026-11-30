//! 调度器：常驻后台 tick → 到期即跑 → 回写状态/日志。
//!
//! 对旧项目 `cron/service/{ops,timer,store}.ts` 的裁剪实现：
//! - 每秒 tick，挑 `enabled && !running && nextRunAtMs <= now` 的任务，每任务独立 tokio 任务跑
//!   （同 job 串行，不同 job 可并行；在途集合防重入）。
//! - `nextRunAtMs` 每次落盘后重算；跑完一律保留任务体（`deleteAfterRun` 兼容保留但不再自删）；`at` 过期后无下次（保留任务体）。
//! - 交易日闸门：`tradingDayOnly=true` 时先走 WarrenQ 日历主判、不可用时兜底双休日
//!   （对旧项目 `trading-calendar` + `trading-calendar-gate` 的移植）；
//!   `run_now` 为 force 跳过（与旧项目 `skipTradingDayGate` 一致），但保留超时；通过后再查监控时段。
//! - 失败告警：`failureAlert.to=http(s)` 且连续失败数首次达到 `after`（缺省 2）时 POST 一次。

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::RwLock;

use super::calendar::TradingCalendar;
use super::executor::{execute_job, ExecutorContext};
use super::schedule::{active_hours_gate_reason, compute_next_run, gate_reason, now_ms};
use super::store::{CronStore, RunLogStore};
use super::types::{
    CreateJob, CronJob, DeliveryStatus, ExecutionOutcome, JobState, Payload, RunLogEntry,
    RunStatus, RunTrigger, SessionTarget, UpdateJob,
};

/// 无显式 `timeoutSeconds` 的任务在 stale 回收时用的兜底上限（24h）。
const DEFAULT_STALE_TIMEOUT_MS: i64 = 24 * 60 * 60_000;
/// stale 回收宽限：超过「执行超时 + 该宽限」才认定执行轮已死，避免误杀慢任务。
const STALE_GRACE_MS: i64 = 5 * 60_000;

pub struct CronScheduler {
    store: Arc<CronStore>,
    runs: Arc<RunLogStore>,
    ctx: ExecutorContext,
    calendar: Arc<TradingCalendar>,
    running: RwLock<HashSet<String>>,
}

struct RunInvocation {
    id: String,
    trigger: RunTrigger,
    started: i64,
}

impl RunInvocation {
    fn new(trigger: RunTrigger) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            trigger,
            started: now_ms(),
        }
    }

    fn entry(&self, job: &CronJob, outcome: ExecutionOutcome, ended: i64) -> RunLogEntry {
        RunLogEntry {
            job_id: job.id.clone(),
            job_name: job.name.clone(),
            run_at_ms: self.started,
            run_id: Some(self.id.clone()),
            trigger: Some(self.trigger),
            monitor_status: outcome.monitor_status,
            status: outcome.status,
            summary: outcome.summary,
            error: outcome.error,
            duration_ms: Some(ended.saturating_sub(self.started)),
            delivered: outcome.delivered,
            delivery_status: outcome.delivery_status,
            delivery_error: outcome.delivery_error,
            output_text: outcome.output_text,
            session_id: outcome.session_id,
            turn_id: outcome.turn_id,
            cwd: outcome.cwd,
        }
    }
}

impl CronScheduler {
    pub fn new(
        cron_file: PathBuf,
        ctx: ExecutorContext,
        gildata_front_base: Option<String>,
        gildata_session: Arc<RwLock<Option<crate::infra::state::GildataSession>>>,
    ) -> Arc<Self> {
        let calendar = Arc::new(TradingCalendar::new(
            ctx.http_client.clone(),
            gildata_front_base,
            gildata_session,
        ));
        Arc::new(Self {
            store: Arc::new(CronStore::new(cron_file.clone())),
            runs: Arc::new(RunLogStore::new(&cron_file)),
            ctx,
            calendar,
            running: RwLock::new(HashSet::new()),
        })
    }

    pub fn store(&self) -> &Arc<CronStore> {
        &self.store
    }

    pub fn runs(&self) -> &Arc<RunLogStore> {
        &self.runs
    }

    async fn next_run_with_calendar(&self, job: &CronJob, now_ms: i64) -> Option<i64> {
        let base = compute_next_run(
            &job.schedule,
            job.created_at_ms,
            now_ms,
            job.valid_from.as_deref(),
            job.valid_to.as_deref(),
        );
        if job.schedule.trading_day_only() {
            return self
                .calendar
                .adjust_to_trading_day(base, job.schedule.market())
                .await;
        }
        base
    }

    /// 启动时重算所有 enabled 任务的 `nextRunAtMs`（缺失/过期即补，日历精确到交易日）。
    /// 顺带清理上次 panic/杀进程残留的 `runningAtMs`，避免重启后一直卡“运行中”。
    pub async fn initial_recompute(&self) {
        let jobs = self.store.list().await;
        for mut job in jobs {
            if job.state.running_at_ms.is_some() {
                job.state.running_at_ms = None;
            }
            if !job.enabled {
                // 停用任务也清掉残留运行态，避免详情页误显示执行中。
                let _ = self.store.replace(job).await;
                continue;
            }
            let now = now_ms();
            job.state.next_run_at_ms = self.next_run_with_calendar(&job, now).await;
            let _ = self.store.replace(job).await;
        }
    }

    /// 起后台 tick 循环（每秒）。调用方持有 Arc 即可。
    pub fn spawn(self: &Arc<Self>) {
        let me = Arc::clone(self);
        tokio::spawn(async move {
            loop {
                me.tick_once().await;
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        });
    }

    async fn tick_once(self: &Arc<Self>) {
        let now = now_ms();
        let jobs = self.store.list().await;
        // 快照在跑的集合（避免在循环里反复加锁，也避免持锁跨 await）。
        let running_now: HashSet<String> = self.running.read().await.clone();
        self.reclaim_stale(&jobs, &running_now, now).await;
        let due: Vec<CronJob> = jobs
            .iter()
            .filter(|j| {
                j.enabled
                    && !running_now.contains(&j.id)
                    && j.state.next_run_at_ms.is_some_and(|n| n <= now)
            })
            .cloned()
            .collect();
        for job in due {
            let me = Arc::clone(self);
            tokio::spawn(async move {
                let _ = me
                    .execute_and_finalize(&job.id, RunTrigger::Scheduled)
                    .await;
            });
        }
    }

    /// stale 回收：执行任务被硬杀（panic/杀进程/上游连接异常终止）时 `runningAtMs`
    /// 会永远留着，导致该任务再也跑不起来、详情页一直显示「执行中」。
    ///
    /// 判定条件：`runningAtMs` 早于「本任务超时 + 宽限」**且**内存里没有它在跑。
    /// 命中则清 `runningAtMs`、记 `lastError`、重算 `nextRunAtMs`，并补一条 error 运行记录
    /// （用户在时间轴里看得到「被中断」而不是凭空消失）。
    async fn reclaim_stale(&self, jobs: &[CronJob], running_now: &HashSet<String>, now: i64) {
        for job in jobs {
            let Some(started) = job.state.running_at_ms else {
                continue;
            };
            if running_now.contains(&job.id) {
                continue;
            }
            let timeout_ms = super::executor::job_timeout_ms(job)
                .map(|v| v.min(i64::MAX as u64) as i64)
                .unwrap_or(DEFAULT_STALE_TIMEOUT_MS);
            let limit = timeout_ms.saturating_add(STALE_GRACE_MS);
            if now.saturating_sub(started) <= limit {
                continue;
            }
            tracing::warn!(
                "cron job {} stale runningAtMs={started} reclaimed after {}ms",
                job.id,
                now.saturating_sub(started)
            );
            let mut fixed = job.clone();
            fixed.state.running_at_ms = None;
            fixed.state.last_run_at_ms = Some(started);
            fixed.state.last_run_status = Some(RunStatus::Error);
            fixed.state.last_error = Some(format!(
                "执行被中断（超过 {} 秒未收尾，已自动回收运行状态）",
                (timeout_ms + STALE_GRACE_MS) / 1000
            ));
            fixed.state.consecutive_errors = fixed.state.consecutive_errors.saturating_add(1);
            fixed.state.next_run_at_ms = self.next_run_with_calendar(&fixed, now).await;
            fixed.updated_at_ms = now;
            let _ = self.store.replace(fixed.clone()).await;
            self.runs
                .append(RunLogEntry {
                    job_id: fixed.id.clone(),
                    job_name: fixed.name.clone(),
                    run_at_ms: started,
                    run_id: None,
                    trigger: None,
                    monitor_status: None,
                    status: RunStatus::Error,
                    summary: None,
                    error: fixed.state.last_error.clone(),
                    duration_ms: Some(now.saturating_sub(started)),
                    delivered: false,
                    delivery_status: DeliveryStatus::NotRequested,
                    delivery_error: None,
                    output_text: None,
                    session_id: None,
                    turn_id: None,
                    cwd: None,
                })
                .await;
        }
    }

    /// 手动立即跑一次（force：跳过闸门），同步等结果。
    ///
    /// HTTP/MCP 调用方一律用 [`Self::run_now_detached`]（浏览器超时会取消 handler）；
    /// 这里保留给「需要拿到完整 RunLogEntry 的同步调用方 / 测试」。
    #[allow(dead_code)]
    pub async fn run_now(&self, id: &str) -> Result<RunLogEntry, String> {
        self.execute_and_finalize(id, RunTrigger::Manual).await
    }

    /// 手动触发一次，**立即返回**：真正执行放进独立 tokio 任务。
    ///
    /// 为什么必须 detached：HTTP handler `await` 执行过程时，浏览器 10s 超时/关页面
    /// 会取消 handler future，`running` 集合与 `runningAtMs` 的收尾代码再也执行不到，
    /// 于是该任务永久「已在运行」→ 之后每次点运行都 409。放进独立任务后客户端断开
    /// 不影响执行，收尾也一定跑到。
    pub async fn run_now_detached(
        self: &Arc<Self>,
        id: &str,
        trigger: RunTrigger,
    ) -> Result<String, String> {
        let job = self
            .store
            .get(id)
            .await
            .ok_or_else(|| format!("cron job {id} not found"))?;
        if !self.mark_running(id).await {
            return Err(format!("cron job {id} is already running"));
        }
        let me = Arc::clone(self);
        let invocation = RunInvocation::new(trigger);
        let run_id = invocation.id.clone();
        tokio::spawn(async move {
            if let Err(error) = me.execute_inner(&job.id, &invocation).await {
                tracing::warn!("cron run_now({}) failed: {error}", job.id);
                let outcome = ExecutionOutcome {
                    status: RunStatus::Error,
                    error: Some(error),
                    ..Default::default()
                };
                me.runs
                    .append(invocation.entry(&job, outcome, now_ms()))
                    .await;
            }
            me.clear_running(&job.id).await;
        });
        Ok(run_id)
    }

    /// 占坑；已在跑返回 `false`。
    async fn mark_running(&self, id: &str) -> bool {
        let mut running = self.running.write().await;
        if running.contains(id) {
            return false;
        }
        running.insert(id.to_string());
        true
    }

    /// 放开坑位（成功/失败/提前 Err 都必须调用）。
    async fn clear_running(&self, id: &str) {
        self.running.write().await.remove(id);
    }

    async fn execute_and_finalize(
        &self,
        id: &str,
        trigger: RunTrigger,
    ) -> Result<RunLogEntry, String> {
        if !self.mark_running(id).await {
            return Err(format!("cron job {id} is already running"));
        }
        let result = self.execute_inner(id, &RunInvocation::new(trigger)).await;
        // 无条件清理：提前 Err（如任务被删）也要放开，否则该 id 永远 409。
        self.clear_running(id).await;
        result
    }

    async fn execute_inner(&self, id: &str, run: &RunInvocation) -> Result<RunLogEntry, String> {
        let started = run.started;
        let scheduled = run.trigger == RunTrigger::Scheduled;
        let mut claimed = false;
        let job = self
            .store
            .modify(id, |current| {
                // tick 的快照可能已被同时完成的运行或用户编辑更新。
                if scheduled
                    && (!current.enabled
                        || current
                            .state
                            .next_run_at_ms
                            .is_none_or(|next| next > started))
                {
                    return false;
                }
                current.state.running_at_ms = Some(started);
                current.state.last_error = None;
                claimed = true;
                true
            })
            .await?
            .ok_or_else(|| format!("cron job {id} not found"))?;
        if !claimed {
            return Err(format!("cron job {id} is no longer due"));
        }

        // 手动运行和强制测试跳过自动调度闸门。
        // `tradingDayOnly=true` 先走 WarrenQ 日历主判、不可用时兜底双休日；通过后再查监控时段。
        let outcome = if scheduled {
            if job.schedule.trading_day_only() {
                let cal = self
                    .calendar
                    .is_trading_day(started, Some(job.schedule.market()))
                    .await;
                if !cal.is_trading_day {
                    let reason = cal.reason.unwrap_or_else(|| "非交易日".to_string());
                    super::types::ExecutionOutcome {
                        status: RunStatus::Skipped,
                        error: Some(format!("交易日闸门: {reason}")),
                        ..Default::default()
                    }
                } else if let Some(reason) = active_hours_gate_reason(&job.schedule, started) {
                    super::types::ExecutionOutcome {
                        status: RunStatus::Skipped,
                        error: Some(reason),
                        ..Default::default()
                    }
                } else {
                    self.execute_for_job(&job, run).await
                }
            } else if let Some(reason) = gate_reason(&job.schedule, started) {
                super::types::ExecutionOutcome {
                    status: RunStatus::Skipped,
                    error: Some(reason),
                    ..Default::default()
                }
            } else {
                self.execute_for_job(&job, run).await
            }
        } else {
            self.execute_for_job(&job, run).await
        };
        let ended = now_ms();

        let duration = ended.saturating_sub(started);
        let next_run = if scheduled {
            self.next_run_with_calendar(&job, ended).await
        } else {
            None
        };
        // 只回写运行态，保留执行期间已经落盘的会话绑定和用户编辑。
        let updated = self
            .store
            .modify(id, |current| {
                let state = &mut current.state;
                state.running_at_ms = None;
                state.last_run_at_ms = Some(started);
                state.last_run_status = Some(outcome.status);
                state.last_error = outcome.error.clone();
                state.last_duration_ms = Some(duration);
                state.last_delivery_status = outcome.delivery_status;
                state.last_delivery_error = outcome.delivery_error.clone();
                state.last_delivered = outcome.delivered;
                state.consecutive_errors = if outcome.status == RunStatus::Error {
                    state.consecutive_errors.saturating_add(1)
                } else {
                    0
                };
                // 强制执行不消耗计划轮次，即使测试期间跨过原计划时间。
                if scheduled && current.updated_at_ms == job.updated_at_ms {
                    state.next_run_at_ms = next_run;
                    current.updated_at_ms = ended;
                }
                true
            })
            .await;
        let entry = run.entry(&job, outcome, ended);
        self.runs.append(entry.clone()).await;
        match updated {
            Ok(Some(job)) if entry.status == RunStatus::Error => {
                self.maybe_failure_alert(&job).await
            }
            Err(error) => {
                tracing::warn!("cron job {id} could not persist its final state: {error}")
            }
            _ => {}
        }
        Ok(entry)
    }

    async fn execute_for_job(&self, job: &CronJob, run: &RunInvocation) -> ExecutionOutcome {
        let existing = match &job.session_target {
            SessionTarget::Session(id) => Some(id.clone()),
            _ => match &job.state.session_id {
                Some(id) => Some(id.clone()),
                None => self.runs.latest_session_for_job(&job.id).await,
            },
        };
        let kind = if job.schedule.is_monitor() {
            "monitor"
        } else {
            "regular"
        };
        let client_user_message_id = format!(
            "cron:{}:{kind}:{}:{}",
            run.trigger.as_str(),
            run.id,
            run.started
        );
        execute_job(
            job,
            &self.ctx,
            &self.store,
            existing.as_deref(),
            &client_user_message_id,
            &run.id,
        )
        .await
    }

    async fn maybe_failure_alert(&self, job: &CronJob) {
        let alert = match job.failure_alert.as_ref() {
            Some(a) => a,
            None => return,
        };
        let after = alert.after.unwrap_or(2).max(1);
        if job.state.consecutive_errors + 1 != after {
            return;
        }
        let url = match alert.to.as_deref() {
            Some(u) if u.starts_with("http://") || u.starts_with("https://") => u,
            _ => return,
        };
        let body = serde_json::json!({
            "jobId": job.id,
            "jobName": job.name,
            "consecutiveErrors": job.state.consecutive_errors + 1,
            "lastError": job.state.last_error,
            "atMs": now_ms(),
        });
        let _ = self
            .ctx
            .http_client
            .post(url)
            .json(&body)
            .timeout(Duration::from_secs(10))
            .send()
            .await;
    }

    // ── CRUD（handlers 用） ────────────────────────────────

    pub async fn create(&self, req: CreateJob) -> Result<CronJob, String> {
        validate_spec(&req.schedule, &req.session_target, &req.payload)?;
        let name = req.name.trim();
        if name.is_empty() {
            return Err("name is required".to_string());
        }
        let now = now_ms();
        let job = CronJob {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.to_string(),
            description: req.description,
            enabled: req.enabled.unwrap_or(true),
            delete_after_run: req.delete_after_run,
            created_at_ms: now,
            updated_at_ms: now,
            schedule: req.schedule,
            session_target: req.session_target,
            wake_mode: req.wake_mode,
            payload: req.payload,
            delivery: req.delivery,
            failure_alert: req.failure_alert,
            valid_from: req.valid_from,
            valid_to: req.valid_to,
            cwd: req.cwd,
            state: JobState::default(),
        };
        let mut job = job;
        job.state.next_run_at_ms = self.next_run_with_calendar(&job, now).await;
        self.store.insert(job.clone()).await?;
        Ok(job)
    }

    pub async fn update(&self, id: &str, patch: UpdateJob) -> Result<CronJob, String> {
        let mut job = self
            .store
            .get(id)
            .await
            .ok_or_else(|| format!("cron job {id} not found"))?;
        let changes_name = patch.name.is_some();
        if let Some(name) = patch.name {
            if name.trim().is_empty() {
                return Err("name is required".to_string());
            }
            job.name = name.trim().to_string();
        }
        if let Some(d) = patch.description {
            job.description = d;
        }
        if let Some(e) = patch.enabled {
            job.enabled = e;
        }
        if let Some(d) = patch.delete_after_run {
            job.delete_after_run = d;
        }
        if let Some(s) = patch.schedule {
            job.schedule = s;
        }
        let changes_session_target = patch.session_target.is_some();
        if let Some(t) = patch.session_target {
            job.session_target = t;
        }
        if let Some(w) = patch.wake_mode {
            job.wake_mode = w;
        }
        if let Some(p) = patch.payload {
            job.payload = p;
        }
        if let Some(d) = patch.delivery {
            job.delivery = d;
        }
        if let Some(f) = patch.failure_alert {
            job.failure_alert = f;
        }
        if let Some(v) = patch.valid_from {
            job.valid_from = v;
        }
        if let Some(v) = patch.valid_to {
            job.valid_to = v;
        }
        if let Some(c) = patch.cwd {
            job.cwd = c;
        }
        validate_spec(&job.schedule, &job.session_target, &job.payload)?;
        let now = now_ms();
        job.updated_at_ms = now;
        let next_run = self.next_run_with_calendar(&job, now).await;
        self.store
            .modify(id, |current| {
                if !changes_name {
                    job.name = current.name.clone();
                }
                if !changes_session_target {
                    job.session_target = current.session_target.clone();
                }
                job.state = current.state.clone();
                job.state.next_run_at_ms = next_run;
                *current = job;
                true
            })
            .await?
            .ok_or_else(|| format!("cron job {id} not found"))
    }

    pub async fn status_snapshot(&self) -> serde_json::Value {
        let jobs = self.store.list().await;
        let running = self.running.read().await;
        let enabled = jobs.iter().filter(|j| j.enabled).count();
        let next = jobs
            .iter()
            .filter(|j| j.enabled)
            .filter_map(|j| j.state.next_run_at_ms)
            .min();
        serde_json::json!({
            "jobs": jobs.len(),
            "enabled": enabled,
            "running": running.iter().cloned().collect::<Vec<_>>(),
            "nextRunAtMs": next,
        })
    }
}

/// 建/改任务时的规格校验（非法 cron 表达式、间隔、错配组合直接 400）。
fn validate_spec(
    schedule: &super::types::Schedule,
    target: &SessionTarget,
    payload: &Payload,
) -> Result<(), String> {
    use super::schedule::parse_cron_expr;
    match schedule {
        super::types::Schedule::At { at, .. } => {
            let at_ms =
                super::schedule::parse_at_ms(at).ok_or_else(|| format!("invalid at time: {at}"))?;
            // 过期单次任务建了也永远不会触发（`compute_next_run` 对 `t <= now` 返回 None），
            // 表现是「建了但一直是空的 nextRunAtMs」，用户以为是 bug 所以在这里直接拦住。
            if at_ms <= super::schedule::now_ms() {
                return Err(format!("单次执行时间已过期（{at}），请选择将来的时间"));
            }
        }
        super::types::Schedule::Every { every_ms, .. } => {
            if *every_ms <= 0 {
                return Err("everyMs must be > 0".to_string());
            }
        }
        super::types::Schedule::Cron { expr, .. } => {
            parse_cron_expr(expr).map_err(|e| format!("invalid cron expr: {}", e.0))?;
        }
    }
    match (target, payload) {
        (SessionTarget::Main, Payload::AgentTurn { .. }) => {
            Err("main job requires payload.kind=\"systemEvent\"".to_string())
        }
        (
            SessionTarget::Isolated | SessionTarget::Current | SessionTarget::Session(_),
            Payload::SystemEvent { .. },
        ) => Err("isolated job requires payload.kind=agentTurn".to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cron::executor::AGENT_TURN_SAFETY_TIMEOUT_MS;
    use crate::cron::types::{Schedule, WakeMode};

    fn test_scheduler(dir: &std::path::Path) -> Arc<CronScheduler> {
        let channels = Arc::new(crate::channels::ChannelManager::new(
            dir.join("channel-bindings.json"),
            "ws://127.0.0.1:1/unused".to_string(),
            reqwest::Client::new(),
            dir.to_path_buf(),
        ));
        CronScheduler::new(
            dir.join("web-cron.json"),
            ExecutorContext {
                upstream_ws: "ws://127.0.0.1:1/unused".to_string(),
                http_client: reqwest::Client::new(),
                channels,
                codex_home: dir.to_path_buf(),
                titles: Arc::default(),
                approvals: Arc::default(),
            },
            None,
            Arc::new(RwLock::new(None)),
        )
    }

    fn sample_job(id: &str, running_at_ms: Option<i64>) -> CronJob {
        CronJob {
            id: id.to_string(),
            name: "t".to_string(),
            description: None,
            enabled: true,
            delete_after_run: false,
            created_at_ms: 0,
            updated_at_ms: 0,
            schedule: Schedule::Cron {
                expr: "0 9 * * *".to_string(),
                tz: None,
                stagger_ms: None,
                mode: Default::default(),
                trading_day_only: false,
                market: None,
                active_hours: None,
            },
            session_target: SessionTarget::Isolated,
            wake_mode: WakeMode::Now,
            payload: Payload::AgentTurn {
                message: "hi".to_string(),
                model: None,
                thinking: None,
                timeout_seconds: None,
                tools_allow: None,
                light_context: None,
            },
            delivery: None,
            failure_alert: None,
            valid_from: None,
            valid_to: None,
            cwd: None,
            state: JobState {
                running_at_ms,
                ..Default::default()
            },
        }
    }

    /// 过期单次必须直接拒绝（建了也永远不会触发）。
    #[test]
    fn validate_spec_rejects_past_at() {
        let sched = Schedule::At {
            at: "2020-01-01T00:00:00+08:00".to_string(),
            mode: Default::default(),
            trading_day_only: false,
            market: None,
            active_hours: None,
        };
        let payload = Payload::AgentTurn {
            message: "x".to_string(),
            model: None,
            thinking: None,
            timeout_seconds: None,
            tools_allow: None,
            light_context: None,
        };
        let err = validate_spec(&sched, &SessionTarget::Isolated, &payload)
            .expect_err("past at must be rejected");
        assert!(err.contains("已过期"), "unexpected error: {err}");
    }

    /// 将来的单次时间应通过校验。
    #[test]
    fn validate_spec_accepts_future_at() {
        let future = chrono::Local::now() + chrono::Duration::hours(2);
        let sched = Schedule::At {
            at: future.to_rfc3339(),
            mode: Default::default(),
            trading_day_only: false,
            market: None,
            active_hours: None,
        };
        let payload = Payload::AgentTurn {
            message: "x".to_string(),
            model: None,
            thinking: None,
            timeout_seconds: None,
            tools_allow: None,
            light_context: None,
        };
        validate_spec(&sched, &SessionTarget::Isolated, &payload).expect("future at must pass");
    }

    /// stale 回收：`runningAtMs` 远早于超时且内存里没在跑 → 清运行态并补一条 error 记录。
    #[tokio::test]
    async fn reclaim_stale_clears_ghost_running() {
        let dir = tempfile::tempdir().expect("tempdir");
        let sched = test_scheduler(dir.path());
        let now = now_ms();
        let ghost_started = now - (AGENT_TURN_SAFETY_TIMEOUT_MS + STALE_GRACE_MS + 60_000);
        let job = sample_job("ghost", Some(ghost_started));
        sched.store().insert(job.clone()).await.expect("insert");

        let running: HashSet<String> = HashSet::new();
        sched.reclaim_stale(&[job.clone()], &running, now).await;

        let fixed = sched.store().get("ghost").await.expect("job still exists");
        assert!(
            fixed.state.running_at_ms.is_none(),
            "runningAtMs must be cleared"
        );
        assert_eq!(fixed.state.last_run_status, Some(RunStatus::Error));
        assert_eq!(fixed.state.consecutive_errors, 1);
        let runs = sched.runs().list_for_job("ghost", 10).await;
        assert_eq!(runs.len(), 1, "reclaim must leave an auditable run entry");
        assert_eq!(runs[0].status, RunStatus::Error);
    }

    /// 刚启动没多久的任务不能被误回收。
    #[tokio::test]
    async fn reclaim_stale_keeps_fresh_running() {
        let dir = tempfile::tempdir().expect("tempdir");
        let sched = test_scheduler(dir.path());
        let now = now_ms();
        let job = sample_job("fresh", Some(now - 30_000));
        sched.store().insert(job.clone()).await.expect("insert");

        let mut running = HashSet::new();
        running.insert("fresh".to_string());
        sched.reclaim_stale(&[job.clone()], &running, now).await;

        let kept = sched.store().get("fresh").await.expect("job");
        assert_eq!(kept.state.running_at_ms, Some(now - 30_000));
        assert!(sched.runs().list_for_job("fresh", 10).await.is_empty());
    }

    /// 占坑/释放：已在跑再占返回 false（对应 HTTP 409），清掉后可再占。
    #[tokio::test]
    async fn mark_and_clear_running_guard() {
        let dir = tempfile::tempdir().expect("tempdir");
        let sched = test_scheduler(dir.path());
        assert!(sched.mark_running("j1").await);
        assert!(!sched.mark_running("j1").await, "second mark must fail");
        sched.clear_running("j1").await;
        assert!(
            sched.mark_running("j1").await,
            "clear must release the slot"
        );
    }

    #[tokio::test]
    async fn test_run_logs_failure_without_consuming_due_slot(
    ) -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let sched = test_scheduler(dir.path());
        let due = now_ms() - 10_000;
        let mut job = sample_job("test", None);
        job.state.next_run_at_ms = Some(due);
        sched.store().insert(job).await?;
        let run_id = sched.run_now_detached("test", RunTrigger::Test).await?;

        tokio::time::timeout(Duration::from_secs(5), async {
            while sched.running.read().await.contains("test") {
                tokio::task::yield_now().await;
            }
        })
        .await?;

        let current = sched.store().get("test").await.ok_or("missing task")?;
        assert_eq!(current.state.next_run_at_ms, Some(due));
        let logs = sched.runs().list_for_job("test", 1).await;
        let log = logs.first().ok_or("missing terminal run record")?;
        assert_eq!(log.run_id.as_deref(), Some(run_id.as_str()));
        assert_eq!(log.trigger, Some(RunTrigger::Test));
        assert_eq!(log.status, RunStatus::Error);
        Ok(())
    }
}
