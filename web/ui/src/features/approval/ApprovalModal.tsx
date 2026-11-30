import { useEffect, useState } from "react";
import { getWsClient } from "../../api/ws-client";
import { XIAOQ_WS_URL } from "../../api/types";
import { useWebStore } from "../../app/store";
import { Button } from "../../shared/ui-kit/Button";
import "./approval-modal.css";

// Server->client approval methods (app-server-protocol):
// - "item/commandExecution/requestApproval" (availableDecisions: string|object[])
// - "item/fileChange/requestApproval"
// - "item/permissions/requestApproval"
// - "item/tool/requestUserInput" -> respond {answers: {qid: {answers: [...]}}}
// - "mcpServer/elicitation/request" -> respond {action, content}
// - "applyPatchApproval" / "execCommandApproval" (legacy v1) -> {decision: approved|denied}
// Wire answer shape is `{id, result}` (rpc.rs).
//
// 样式对标源站 openClaw `exec-approval` + `clarify-question`（见 approval-modal.css 头注）：
// overlay 0.8 + blur、540 卡、header + queue 徽标、tips、body 灰底 approval-node（label 64px + 蓝 tag）、
// actions 右对齐 + 拒绝 danger / 仅本次 primary split 下拉、提问走 clarify-option A/B/C + 自定义输入。
// 未复用 shared Modal：阻塞式不允许 overlay/Esc 关闭，且需 queue + split 菜单，语义不对；按钮复用共享 Button。

const COMMAND_DECISIONS = ["accept", "acceptForSession", "decline", "cancel"] as const;

type ApprovalDecision = string | Record<string, unknown>;

function decisionKey(d: ApprovalDecision, index: number): string {
  if (typeof d === "string") return d;
  if (d && typeof d === "object") {
    const k = Object.keys(d)[0];
    if (k) return `${k}:${index}`;
  }
  return `decision:${index}`;
}

function label(d: ApprovalDecision): string {
  if (typeof d !== "string") {
    if (d && typeof d === "object") {
      if ("acceptWithExecpolicyAmendment" in d) return "允许并记住规则";
      if ("applyNetworkPolicyAmendment" in d) {
        const inner = (d as Record<string, unknown>).applyNetworkPolicyAmendment as
          | Record<string, unknown>
          | undefined;
        const amendment = inner?.network_policy_amendment as Record<string, unknown> | undefined;
        const host = typeof amendment?.host === "string" ? (amendment.host as string) : "";
        return host ? `允许网络: ${host}` : "允许网络并记住";
      }
      const k = Object.keys(d)[0];
      return k ?? "允许";
    }
    return "允许";
  }
  switch (d) {
    case "accept":
      return "仅本次";
    case "acceptForSession":
      return "本会话允许";
    case "decline":
      return "拒绝";
    case "cancel":
      return "拒绝并中断";
    default:
      return d;
  }
}

function isNegative(d: ApprovalDecision): boolean {
  return d === "decline" || d === "cancel";
}

function tipsFor(method: string): string {
  if (method.includes("permissions")) return "助手希望执行插件操作，请确认是否放行";
  if (method.includes("commandExecution")) return "助手希望执行文件操作，请确认是否放行";
  if (method.includes("fileChange")) return "助手希望执行文件操作，请确认是否放行";
  return "助手希望继续执行，请确认是否放行";
}

function titleFor(method: string, questionCount: number, isUserInput: boolean, isElicitation: boolean): string {
  if (isUserInput) return questionCount > 0 ? "需要你的回答" : "需要输入";
  if (isElicitation) return "外部服务需要确认";
  if (method.includes("permissions")) return "操作需要授权";
  void method;
  return "操作需要授权";
}

interface UserInputQuestion {
  id: string;
  header: string;
  question: string;
  isSecret?: boolean;
  options?: { label: string; description: string }[];
}

export function ApprovalModal() {
  const { pendingApprovals, resolveApproval } = useWebStore();
  const current = pendingApprovals[0];
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [elicitText, setElicitText] = useState("");
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setAnswers({});
    setElicitText("");
    setSendErr(null);
    setMenuOpen(false);
  }, [current?.id, current?.method]);

  if (!current) return null;

  const isUserInput = current.method.includes("requestUserInput");
  const isElicitation = current.method.includes("elicitation");
  const params = (current.params ?? {}) as Record<string, unknown>;
  const rawAvailable = params.availableDecisions ?? params.available_decisions;
  const available: ApprovalDecision[] = Array.isArray(rawAvailable)
    ? (rawAvailable as ApprovalDecision[])
    : [...COMMAND_DECISIONS];
  const rawJson = JSON.stringify(current.params, null, 2).slice(0, 3000);
  const queueCount = pendingApprovals.length;

  function sendResult(result: unknown): boolean {
    const ok = getWsClient(XIAOQ_WS_URL).respondToServer(current!.id, result);
    if (ok) {
      resolveApproval(current!.id);
    } else {
      setSendErr("发送失败：WS 未连接，请确认 web/server 与 app-server 运行后再试");
    }
    return ok;
  }

  function decide(decision: ApprovalDecision) {
    setSendErr(null);
    const legacy =
      current.method === "applyPatchApproval" || current.method === "execCommandApproval";
    let mapped: unknown = decision;
    if (legacy) {
      // Legacy expects ReviewDecision strings; amendment objects never occur
      // here (no availableDecisions) — coerce defensively instead of echoing
      // an object the server will reject.
      mapped =
        decision === "accept" || decision === "acceptForSession" ? "approved" : "denied";
      if (typeof decision === "object") mapped = "approved";
    }
    sendResult({ decision: mapped });
  }

  function submitUserInput() {
    setSendErr(null);
    const p = (current.params ?? {}) as Record<string, unknown>;
    const rawQ = (p.questions ?? []) as unknown[];
    const out: Record<string, { answers: string[] }> = {};
    for (const q of rawQ) {
      const o = q as Record<string, unknown>;
      const id = typeof o.id === "string" ? o.id : null;
      if (!id) continue;
      const v = (answers[id] ?? "").trim();
      if (!v) {
        setSendErr(`请填写问题 ${id} 的答案`);
        return;
      }
      out[id] = { answers: [v] };
    }
    if (Object.keys(out).length === 0) {
      setSendErr("没有可提交的问题");
      return;
    }
    sendResult({ answers: out });
  }

  function decideElicitation(action: "accept" | "decline" | "cancel") {
    setSendErr(null);
    if (action !== "accept") {
      sendResult({ action, content: null });
      return;
    }
    let content: unknown = null;
    const t = elicitText.trim();
    if (t) {
      try {
        content = JSON.parse(t);
      } catch {
        content = { text: t };
      }
    }
    sendResult({ action, content });
  }

  const questions: UserInputQuestion[] = isUserInput
    ? (Array.isArray(params.questions) ? (params.questions as unknown[]) : []).map((q) => {
        const o = (q ?? {}) as Record<string, unknown>;
        return {
          id: typeof o.id === "string" ? o.id : "",
          header: typeof o.header === "string" ? o.header : "",
          question: typeof o.question === "string" ? o.question : "",
          isSecret: o.isSecret === true || o.is_secret === true,
          options: Array.isArray(o.options)
            ? (o.options as unknown[]).map((op) => {
                const oo = (op ?? {}) as Record<string, unknown>;
                return {
                  label: typeof oo.label === "string" ? oo.label : "",
                  description: typeof oo.description === "string" ? oo.description : "",
                };
              })
            : undefined,
        };
      }).filter((q) => q.id)
    : [];

  const p = params;
  const command =
    (p.command as string | undefined) ??
    ((p.parsedCmd as unknown[]) ?? (p.parsed_cmd as unknown[]))?.map(String).join(" ") ??
    "";
  const kind = (p.kind as string | undefined) ?? "";
  const reason = (p.reason as string | undefined) ?? (p.intent as string | undefined) ?? (p.purpose as string | undefined) ?? "";
  const cwd = typeof p.cwd === "string" ? p.cwd : "";
  const files = p.file_changes as Record<string, unknown> | undefined;
  const fileList = files ? Object.keys(files).slice(0, 20).join("\n") : "";

  const positives = available.filter((d) => !isNegative(d));
  const negatives = available.filter((d) => isNegative(d));
  const mainAccept: ApprovalDecision | undefined =
    positives.find((d) => d === "accept") ?? positives[0];
  const extraAccepts = positives.filter((d) => d !== mainAccept);

  const title = titleFor(current.method, questions.length, isUserInput, isElicitation);
  const tips = isUserInput
    ? "助手需要你补充信息后才能继续"
    : isElicitation
      ? "外部服务请求确认，请检查后放行"
      : tipsFor(current.method);

  return (
    <div className="exec-approval-overlay" role="dialog" aria-live="polite" aria-label={title}>
      <div className="exec-approval-card">
        <div className="exec-approval-header">
          <div className="exec-approval-title">{title}</div>
          {queueCount > 1 ? <div className="exec-approval-queue">{queueCount} 项待处理</div> : null}
        </div>

        <div className="exec-approval-tips">{tips}</div>

        <div className="exec-approval-body">
          {isUserInput ? (
            <>
              {questions.map((q) => {
                const opts = q.options ?? [];
                const cur = answers[q.id] ?? "";
                const customSelected =
                  cur !== "" && !opts.some((o) => o.label === cur);
                return (
                  <div key={q.id} className="clarify-question">
                    <div className="clarify-question__text">
                      {q.header ? <b>{q.header}</b> : null}
                      {q.header && q.question ? " · " : null}
                      {q.question || q.id}
                    </div>
                    {opts.length > 0 ? (
                      <div className="clarify-question__options">
                        {opts.map((op, idx) => {
                          const marker = String.fromCharCode(65 + idx);
                          const selected = cur === op.label;
                          return (
                            <label
                              key={op.label || idx}
                              className={`clarify-option${selected ? " clarify-option--selected" : ""}`}
                              title={op.description || undefined}
                            >
                              <input
                                type="radio"
                                name={`clarify-q-${q.id}`}
                                value={op.label}
                                checked={selected}
                                onChange={() => setAnswers((a) => ({ ...a, [q.id]: op.label }))}
                                className="clarify-option__input"
                              />
                              <span className="clarify-option__marker">
                                <span className="clarify-option__dot" />
                              </span>
                              <span className="clarify-option__value">
                                {marker}. {op.label}
                              </span>
                            </label>
                          );
                        })}
                        <label
                          className={`clarify-option${customSelected ? " clarify-option--selected" : ""}`}
                        >
                          <input
                            type="radio"
                            name={`clarify-q-${q.id}`}
                            checked={customSelected}
                            onChange={() => setAnswers((a) => ({ ...a, [q.id]: "" }))}
                            className="clarify-option__input"
                          />
                          <span className="clarify-option__marker">
                            <span className="clarify-option__dot" />
                          </span>
                          <span className="clarify-option__value">自定义输入</span>
                          <input
                            className="clarify-custom-input"
                            type={q.isSecret ? "password" : "text"}
                            placeholder="请输入自定义内容"
                            value={customSelected ? cur : ""}
                            onFocus={() => {
                              if (!customSelected) setAnswers((a) => ({ ...a, [q.id]: "" }));
                            }}
                            onChange={(e) =>
                              setAnswers((a) => ({ ...a, [q.id]: e.target.value }))
                            }
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="clarify-custom-row">
                        <span className="clarify-custom-label">回答</span>
                        <input
                          className="clarify-custom-input"
                          type={q.isSecret ? "password" : "text"}
                          placeholder="输入答案"
                          value={cur}
                          onChange={(e) =>
                            setAnswers((a) => ({ ...a, [q.id]: e.target.value }))
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="clarify-bubble__footer">
                <div className="clarify-bubble__count">
                  {questions.length === 0 ? "需要输入" : `${questions.length} 个问题待回答`}
                </div>
                <div className="clarify-bubble__footer-right">
                  <button className="clarify-btn clarify-btn--submit" onClick={submitUserInput}>
                    提交答案
                  </button>
                </div>
              </div>
            </>
          ) : isElicitation ? (
            <>
              <div className="approval-node">
                <span className="node-label">内容</span>
                <span className="node-content">
                  {(typeof params.message === "string" && params.message) || "外部服务需要确认"}
                </span>
              </div>
              <div className="clarify-custom-row" style={{ padding: 0 }}>
                <input
                  className="clarify-custom-input"
                  placeholder='接受时附带的内容（JSON，如 {"key":"value"}，留空则为 null）'
                  value={elicitText}
                  onChange={(e) => setElicitText(e.target.value)}
                />
              </div>
            </>
          ) : (
            <>
              {kind ? (
                <div className="approval-node">
                  <span className="node-label">类型</span>
                  <span className="node-content tag">{kind}</span>
                </div>
              ) : null}
              {reason ? (
                <div className="approval-node">
                  <span className="node-label">意图</span>
                  <span className="node-content">{reason}</span>
                </div>
              ) : null}
              {command ? (
                <div className="approval-node">
                  <span className="node-label">操作</span>
                  <span className="node-content tag">{command}</span>
                </div>
              ) : null}
              {cwd ? (
                <div className="approval-node">
                  <span className="node-label">目录</span>
                  <span className="node-content">{cwd}</span>
                </div>
              ) : null}
              {fileList ? (
                <div className="approval-node">
                  <span className="node-label">目标</span>
                  <span className="node-content">{fileList}</span>
                </div>
              ) : null}
              {!kind && !reason && !command && !cwd && !fileList ? (
                <div className="approval-node">
                  <span className="node-label">方法</span>
                  <span className="node-content">{current.method}</span>
                </div>
              ) : null}
            </>
          )}
        </div>

        {sendErr ? <div className="exec-approval-error">{sendErr}</div> : null}

        {isUserInput ? null : isElicitation ? (
          <div className="exec-approval-actions">
            <Button onClick={() => decideElicitation("decline")}>拒绝</Button>
            <Button onClick={() => decideElicitation("cancel")}>取消</Button>
            <Button type="primary" onClick={() => decideElicitation("accept")}>
              接受
            </Button>
          </div>
        ) : (
          <div className="exec-approval-actions">
            {negatives.map((d, i) =>
              d === "decline" ? (
                <Button key={decisionKey(d, i)} danger onClick={() => decide(d)}>
                  {label(d)}
                </Button>
              ) : (
                <Button key={decisionKey(d, i)} onClick={() => decide(d)}>
                  {label(d)}
                </Button>
              ),
            )}
            {mainAccept ? (
              extraAccepts.length > 0 ? (
                <div className="exec-approval-split">
                  <Button type="primary" onClick={() => decide(mainAccept)}>
                    {label(mainAccept)}
                  </Button>
                  <Button type="primary" onClick={() => setMenuOpen((v) => !v)} aria-label="更多放行选项">
                    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                      <path
                        d="M2 4 L6 8 L10 4"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        fill="none"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </Button>
                  {menuOpen ? (
                    <>
                      <div
                        className="exec-approval-menu-overlay"
                        onClick={() => setMenuOpen(false)}
                      />
                      <div className="exec-approval-menu" role="menu">
                        <button
                          type="button"
                          className="exec-approval-menu-item"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            decide(mainAccept);
                          }}
                        >
                          {label(mainAccept)}
                        </button>
                        {extraAccepts.map((d, i) => (
                          <button
                            key={decisionKey(d, i)}
                            type="button"
                            className="exec-approval-menu-item"
                            role="menuitem"
                            onClick={() => {
                              setMenuOpen(false);
                              decide(d);
                            }}
                          >
                            {label(d)}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
              ) : (
                <Button type="primary" onClick={() => decide(mainAccept)}>
                  {label(mainAccept)}
                </Button>
              )
            ) : null}
            {positives.length === 0 && negatives.length === 0
              ? available.map((d, i) => (
                  <Button key={decisionKey(d, i)} onClick={() => decide(d)}>
                    {label(d)}
                  </Button>
                ))
              : null}
          </div>
        )}

        <details className="exec-approval-detail">
          <summary>原始参数</summary>
          <pre>{rawJson}</pre>
        </details>
        <div className="exec-approval-hint">超时未处理时服务端会按拒绝继续；请尽快选择。</div>
      </div>
    </div>
  );
}
