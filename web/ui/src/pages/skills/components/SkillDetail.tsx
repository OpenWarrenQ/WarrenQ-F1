// 技能详情弹窗：用 ui-kit `Modal` + `Button`，内容结构对齐源
// `renderOfficialDetail`（hero / 技能概览 / 试试这样问我 / 更新日志 / 底栏），
// 类名复用 skills-plaza.css 的 `skill-detail-dialog__*`。

import { useCallback, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  fetchLocalSkillMarkdown,
  fetchSkillDetail,
  fetchSkillUpdateLog,
} from "../../../entities/skillMarket/api";
import type {
  SkillInfoVo,
  SkillUpdateLogVo,
} from "../../../entities/skillMarket/types";
import { Button, Loading, Modal } from "../../../shared/ui-kit";
import type { MineCardEntry } from "./SkillCard";

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M12 4L4 12M4 4l8 8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12" fill="none">
      <path
        d="M3.74999 1.5L8.25 6L3.74999 10.5"
        stroke="#4D4E4F"
        strokeWidth="0.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function splitScope(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/\n|;|；/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function installLabel(
  installed: boolean,
  updateAvailable: boolean,
  installing: boolean,
): string {
  if (installing) return "安装中…";
  if (!installed) return "立即安装";
  return updateAvailable ? "更新" : "已安装";
}

export function SkillDetail(props: {
  slug: string;
  version: string;
  installed?: boolean;
  updateAvailable?: boolean;
  installing?: boolean;
  canInstall?: boolean;
  installHint?: string;
  onInstall?: (detail: SkillInfoVo) => void;
  onUse?: (skill: { skillKey: string; name: string; description: string }) => void;
  onExampleUse?: (skillKey: string, skillName: string, question: string) => void;
  onEdit?: (skillName: string) => void;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<SkillInfoVo | null>(null);
  const [logs, setLogs] = useState<SkillUpdateLogVo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [nextDetail, nextLogs] = await Promise.all([
        fetchSkillDetail(props.slug, props.version),
        fetchSkillUpdateLog(props.slug).catch(() => [] as SkillUpdateLogVo[]),
      ]);
      setDetail(nextDetail);
      setLogs(nextLogs);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, [props.slug, props.version]);

  useEffect(() => {
    void load();
  }, [load]);

  const installed = Boolean(props.installed);
  const updateAvailable = Boolean(props.updateAvailable);
  const installDisabled =
    props.installing ||
    (installed && !updateAvailable) ||
    !props.onInstall ||
    !props.canInstall;
  const scopeItems = splitScope(detail?.analyzeScope);
  const examples = detail?.sampleQuestionsJson ?? [];

  // 对齐源项目 renderActionButtons：详情底栏没有「下载 ZIP / 下载 SKILL.md」，
  // 关闭按钮在头部；market 只留一个全宽「立即安装」，已安装留「去编辑/立即使用」，有更新时加「更新」。
  const footer = !installed ? (
    <div className="skill-detail-dialog__actions">
      <Button
        type="primary"
        size="small"
        className="btn-install"
        disabled={installDisabled}
        loading={Boolean(props.installing)}
        onClick={() => {
          if (detail) props.onInstall?.(detail);
        }}
      >
        {installLabel(installed, updateAvailable, Boolean(props.installing))}
      </Button>
    </div>
  ) : (
    <div className="skill-detail-dialog__actions skill-detail-dialog__actions--footer">
      {updateAvailable && (
        <Button
          type="default"
          size="small"
          disabled={installDisabled}
          loading={Boolean(props.installing)}
          onClick={() => {
            if (detail) props.onInstall?.(detail);
          }}
        >
          更新
        </Button>
      )}
      <Button
        type="default"
        size="small"
        onClick={() => {
          if (detail) props.onEdit?.(detail.skillName);
        }}
      >
        去编辑
      </Button>
      <Button
        type="primary"
        size="small"
        className="skill-detail-dialog__actions-primary"
        onClick={() => {
          if (detail) props.onUse?.({ skillKey: detail.slug, name: detail.skillName, description: detail.description });
        }}
      >
        立即使用
      </Button>
    </div>
  );

  return (
    <Modal
      open
      mode="info"
      title=""
      showCloseButton={false}
      width="720px"
      className="skill-detail-dialog"
      /* 已安装无更新 / loading / error 时也必须显式传空 footer；
         Modal 的 `footer ?? default` 会在 undefined 时渲染默认「取消/确定」。 */
      footer={footer ?? <></>}
      onCancel={props.onClose}
    >
      {loading ? (
        <div className="skill-detail-dialog__loading">
          <Loading text="加载中…" />
        </div>
      ) : error && !detail ? (
        <div className="skill-detail-dialog__error">
          <div className="skill-detail-dialog__error-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" x2="12" y1="8" y2="12" />
              <line x1="12" x2="12.01" y1="16" y2="16" />
            </svg>
          </div>
          <p className="skill-detail-dialog__error-text">{error}</p>
          <Button size="small" onClick={() => void load()}>
            重试
          </Button>
        </div>
      ) : detail ? (
        <>
          <div className="skill-detail-dialog__hero">
            <div className="skill-detail-dialog__hero-title">
              <div
                className="skill-detail-dialog__hero-icon"
                style={{ background: detail.iconUrl ? "#fff" : "#0080FF" }}
              >
                {detail.iconUrl ? (
                  <img
                    className="skill-detail-dialog__hero-img"
                    src={detail.iconUrl}
                    alt={detail.skillName}
                  />
                ) : (
                  <span className="skill-detail-dialog__hero-icon-char">
                    {detail.skillName.charAt(0)}
                  </span>
                )}
              </div>
              <div className="skill-detail-dialog__hero-info">
                <div className="skill-detail-dialog__hero-row">
                  <div className="skill-detail-dialog__hero-name">
                    <span className="skill-detail-dialog__hero-name-text">
                      {detail.skillName}
                    </span>
                    <span className="skill-detail-dialog__version">v{detail.version}</span>
                  </div>
                  <div className="skill-detail-dialog__header-actions">
                    <button
                      type="button"
                      className="skill-detail-dialog__header-close close-btn"
                      aria-label="关闭"
                      onClick={props.onClose}
                    >
                      <CloseIcon />
                    </button>
                  </div>
                </div>
                {(detail.tags ?? []).length > 0 && (
                  <div className="skill-detail-dialog__hero-tags">
                    {(detail.tags ?? []).map((tag) => (
                      <span key={tag} className="skill-detail-dialog__hero-tag">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <p className="skill-detail-dialog__hero-desc">{detail.description || "暂无描述"}</p>
          </div>

          <div className="skill-detail-dialog__body skill-detail-dialog__body--official">
            <section className="skill-detail-dialog__section">
              <h3 className="skill-detail-dialog__section-title">技能概览</h3>
              <div className="skill-detail-dialog__overview">
                <div className="skill-detail-dialog__overview-item">
                  <div className="skill-detail-dialog__overview-label">你需提供</div>
                  <div className="skill-detail-dialog__overview-value">
                    {detail.inputNeed || "-"}
                  </div>
                </div>
                <div className="skill-detail-dialog__overview-item">
                  <div className="skill-detail-dialog__overview-label">它会分析</div>
                  <div className="skill-detail-dialog__overview-value">
                    {scopeItems.length > 1 ? (
                      <ul className="skill-detail-dialog__overview-list">
                        {scopeItems.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      scopeItems[0] || "-"
                    )}
                  </div>
                </div>
                <div className="skill-detail-dialog__overview-item">
                  <div className="skill-detail-dialog__overview-label">你将得到</div>
                  <div className="skill-detail-dialog__overview-value">
                    {detail.outputGet || "-"}
                  </div>
                </div>
              </div>
            </section>

            <section className="skill-detail-dialog__section">
              <h3 className="skill-detail-dialog__section-title">试试这样问我</h3>
              <div className="skill-detail-dialog__examples">
                {examples.length > 0 ? (
                  examples.map((question, index) => (
                    <button
                      key={`${question.question_text}-${index}`}
                      type="button"
                      className="skill-detail-dialog__example-btn"
                      disabled={Boolean(props.installing)}
                      onClick={() => {
                        if (!detail) return;
                        if (installed) {
                          props.onExampleUse?.(
                            detail.slug,
                            detail.skillName,
                            question.question_text,
                          );
                        } else {
                          props.onInstall?.(detail);
                        }
                      }}
                    >
                      <span className="skill-detail-dialog__example-text">
                        {question.question_text}
                      </span>
                      {!installed && (
                        <span className="skill-detail-dialog__example-action">安装并使用</span>
                      )}
                      <span className="skill-detail-dialog__example-arrow">
                        <ChevronIcon />
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="skill-detail-dialog__desc">暂无使用样例</p>
                )}
              </div>
            </section>

            <section className="skill-detail-dialog__section">
              <h3 className="skill-detail-dialog__section-title">更新日志</h3>
              {logs.length > 0 ? (
                <ul className="skill-detail-dialog__overview-list">
                  {logs.map((log) => (
                    <li key={`${log.version}-${log.createTime}`}>
                      v{log.version}（{log.createTime}）：{log.updateLog}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="skill-detail-dialog__desc">{detail.updateLog || "暂无更新日志"}</p>
              )}
            </section>
          </div>
        </>
      ) : null}
    </Modal>
  );
}

type LocalSkillDocument = { markdown: string } | { failed: true };

export function LocalSkillDetail({
  entry,
  onClose,
  onEdit,
  onUse,
  onOpenFolder,
}: {
  entry: MineCardEntry;
  onClose: () => void;
  onEdit: () => void;
  onUse: () => void;
  onOpenFolder: () => void;
}) {
  const [file, setFile] = useState<LocalSkillDocument | null>(null);
  const [attempt, setAttempt] = useState(0);
  const path = entry.skillPath;

  useEffect(() => {
    let active = true;
    setFile(null);
    void fetchLocalSkillMarkdown(path).then(
      (markdown) => {
        if (active) setFile({ markdown });
      },
      () => {
        if (active) setFile({ failed: true });
      },
    );
    return () => {
      active = false;
    };
  }, [path, attempt]);

  const markdown = file && "markdown" in file ? file.markdown : "";
  const frontmatter = markdown.match(
    /^\s*---[^\S\r\n]*\r?\n([\s\S]*?)\r?\n---[^\S\r\n]*(?:\r?\n|$)/,
  );

  return (
    <Modal
      open
      mode="info"
      title={entry.name}
      width="720px"
      className="skill-detail-dialog skill-detail-dialog--local"
      onCancel={onClose}
      footer={
        <div className="skill-detail-dialog__actions skill-detail-dialog__actions--footer">
          <Button type="default" size="small" onClick={onOpenFolder}>
            打开文件夹
          </Button>
          <Button type="default" size="small" onClick={onEdit}>
            去编辑
          </Button>
          <Button
            type="primary"
            size="small"
            className="skill-detail-dialog__actions-primary"
            disabled={entry.enabled === false || entry.status === "unavailable"}
            onClick={onUse}
          >
            立即使用
          </Button>
        </div>
      }
    >
      <div className="skill-detail-dialog__body">
        {entry.version && (
          <div className="skill-detail-dialog__title-updated">已安装版本 {entry.version}</div>
        )}
        <p className="skill-detail-dialog__desc">{entry.description || "暂无描述"}</p>
        <section className="skill-detail-dialog__section">
          <h3 className="skill-detail-dialog__section-title">SKILL.md</h3>
          {!file ? (
            <div className="skill-detail-dialog__loading">
              <Loading text="加载中…" />
            </div>
          ) : "failed" in file ? (
            <div className="skill-detail-dialog__error">
              <p className="skill-detail-dialog__error-text">无法读取技能文件</p>
              <Button size="small" onClick={() => setAttempt((value) => value + 1)}>
                重试
              </Button>
            </div>
          ) : markdown.trim() ? (
            <div className="skill-detail-dialog__skill-md">
              <div className="file-preview--md">
                <div className="file-preview__content markdown-body">
                  {frontmatter && (
                    <pre className="skill-detail-dialog__md-content">
                      <code>{frontmatter[1]}</code>
                    </pre>
                  )}
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    skipHtml
                    disallowedElements={["img"]}
                    components={{
                      a: ({ href, children }) => (
                        <a href={href} target="_blank" rel="noopener noreferrer">
                          {children}
                        </a>
                      ),
                    }}
                  >
                    {frontmatter ? markdown.slice(frontmatter[0].length) : markdown}
                  </ReactMarkdown>
                </div>
              </div>
            </div>
          ) : (
            <p className="skill-detail-dialog__desc">暂无技能文件内容</p>
          )}
        </section>
      </div>
    </Modal>
  );
}
