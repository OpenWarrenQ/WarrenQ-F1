// 技能市场卡片：广场技能卡 + 我的本地技能卡（对标源 skills-page.ts 卡片 DOM，React 重写）。
// 图标底色走源调色板 hash（无图时内联 background）；描述包 span 以命中源 line-clamp。
// 市场卡：标题行（名称/已安装）+ 标签 + 描述 + hover 浮现操作区（查看详情/立即安装·置灰二期）。
// 我的卡：标题行（名称/more/开关）+ 日期 + 描述 + hover 操作区（查看详情/关闭/卸载·置灰二期）。

import { useEffect, useRef, useState } from "react";
import type { InstalledSkillState } from "../../../entities/skillMarket/status";
import type { SkillInfoVo } from "../../../entities/skillMarket/types";
import { Tooltip } from "../../../shared/ui-kit/Tooltip";
import { highlight } from "./highlight";

/** 源调色板（skills-market-mapper.ts PALETTE）+ slug hash 取色。 */
const PALETTE = ["#0080FF", "#616df3", "#34c5db", "#d19d4e", "#f08c12", "#2a79ee"];

function hashColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (h << 5) - h + key.charCodeAt(i);
    h |= 0;
  }
  return PALETTE[Math.abs(h) % PALETTE.length];
}

export interface MarketCardEntry {
  slug: string;
  name: string;
  description: string;
  version: string;
  iconUrl: string;
  iconColor: string;
  coverUrl: string;
  downloadCount: number;
  tags: string[];
  trustStatus: SkillInfoVo["trustStatus"];
  installed: boolean;
}

export function toMarketCardEntry(s: SkillInfoVo, installedKeys: Set<string>): MarketCardEntry {
  return {
    slug: s.slug,
    name: s.skillName,
    description: s.description,
    version: s.version,
    iconUrl: s.iconUrl,
    iconColor: hashColor(s.slug),
    coverUrl: s.coverUrl ?? "",
    downloadCount: s.downloadCount,
    tags: s.tags ?? [],
    trustStatus: s.trustStatus,
    installed: installedKeys.has(s.slug) || installedKeys.has(s.skillName),
  };
}

function Icon(props: { name: string; url: string; color: string }) {
  if (props.url) {
    return (
      <div className="skill-card__icon skill-card__icon--image">
        <img src={props.url} alt="" loading="lazy" />
      </div>
    );
  }
  return (
    <div className="skill-card__icon" style={{ background: props.color }} aria-hidden="true">
      <span className="skill-card__icon-char">{props.name.charAt(0)}</span>
    </div>
  );
}

function MoreIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <circle cx="3" cy="8" r="1.3" fill="#8E9091" />
      <circle cx="8" cy="8" r="1.3" fill="#8E9091" />
      <circle cx="13" cy="8" r="1.3" fill="#8E9091" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path
        d="M13.333 8a5.333 5.333 0 1 1-1.563-3.771M13.333 2.667v3.666h-3.666"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SkillCard(props: {
  entry: MarketCardEntry;
  query?: string;
  installing?: boolean;
  installHint?: string;
  /** 批量管理模式：卡片右上角复选框；已安装置灰不可选，整卡点击勾选。 */
  batchMode?: boolean;
  checked?: boolean;
  onCheck?: () => void;
  onDetail: (slug: string, version: string) => void;
  onInstall?: (slug: string, name: string, version: string) => void;
  onUse?: (skill: { skillKey: string; name: string; description: string }) => void;
}) {
  const { entry } = props;
  const busy = Boolean(props.installing);
  const batch = Boolean(props.batchMode);
  const batchToggle = () => {
    if (!batch || entry.installed) return;
    props.onCheck?.();
  };
  // 批量模式复选框：已安装置灰（不可选），否则随勾选态变色。
  const checkNode = batch ? (
    <span
      className={`skill-card__check${entry.installed ? " skill-card__check--disabled" : props.checked ? " skill-card__check--checked" : ""}`}
      aria-hidden="true"
      onClick={(e) => {
        e.stopPropagation();
        batchToggle();
      }}
    />
  ) : null;
  // 已安装态显示立即使用（对源 B 链路：只挂 chip，text 留空）。
  if (entry.installed) {
    return (
      <div
        className={`skill-card skill-card--market${batch ? " skill-card--batch" : ""}${props.checked ? " skill-card--selected" : ""}`}
        onClick={batchToggle}
      >
        <div className="skill-card__header">
          <Icon name={entry.name} url={entry.iconUrl} color={entry.iconColor} />
          <div className="skill-card__title-col">
            <div className="skill-card__title-row">
              <span className="skill-card__name">{highlight(entry.name, props.query ?? "")}</span>
              <span className="skill-card__installed-badge">已安装</span>
              {checkNode}
            </div>
            {entry.tags.length > 0 && (
              <div className="skill-card__tags">
                {entry.tags.map((t) => (
                  <span key={t} className="skill-tag">
                    {t}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="skill-card__desc">
          <span>{highlight(entry.description || "暂无描述", props.query ?? "")}</span>
        </div>
        <div className="skill-card__actions">
          <button
            type="button"
            className="skill-card__btn skill-card__btn--ghost"
            onClick={() => props.onDetail(entry.slug, entry.version)}
          >
            查看详情
          </button>
          <button
            type="button"
            className="skill-card__btn skill-card__btn--primary"
            disabled={!props.onUse}
            title={props.onUse ? undefined : "立即使用不可用"}
            onClick={() =>
              props.onUse?.({ skillKey: entry.slug, name: entry.name, description: entry.description })
            }
          >
            立即使用
          </button>
        </div>
      </div>
    );
  }
  const disabled = busy || !props.onInstall;
  const installLabel = busy ? "安装中…" : entry.installed ? "已安装" : "立即安装";
  const installTitle = entry.installed
    ? "已安装"
    : busy
      ? "安装中…"
      : props.onInstall
        ? undefined
        : props.installHint;
  return (
    <div
      className={`skill-card skill-card--market${batch ? " skill-card--batch" : ""}${props.checked ? " skill-card--selected" : ""}`}
      onClick={batchToggle}
    >
      <div className="skill-card__header">
        <Icon name={entry.name} url={entry.iconUrl} color={entry.iconColor} />
        <div className="skill-card__title-col">
          <div className="skill-card__title-row">
            <span className="skill-card__name">{highlight(entry.name, props.query ?? "")}</span>
            {entry.installed && <span className="skill-card__installed-badge">已安装</span>}
            {checkNode}
          </div>
          {entry.tags.length > 0 && (
            <div className="skill-card__tags">
              {entry.tags.map((t) => (
                <span key={t} className="skill-tag">
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="skill-card__desc">
        <span>{highlight(entry.description || "暂无描述", props.query ?? "")}</span>
      </div>
      <div className="skill-card__actions">
        <button
          type="button"
          className="skill-card__btn skill-card__btn--ghost"
          onClick={() => props.onDetail(entry.slug, entry.version)}
        >
          查看详情
        </button>
        <button
          type="button"
          className="skill-card__btn skill-card__btn--primary"
          disabled={disabled}
          title={installTitle}
          onClick={() => props.onInstall?.(entry.slug, entry.name, entry.version)}
        >
          {installLabel}
        </button>
      </div>
    </div>
  );
}

export interface MineCardEntry {
  key: string;
  name: string;
  description: string;
  zone: "created" | "official";
  version?: string;
  enabled?: boolean;
  status?: InstalledSkillState;
  dirName: string;
  /** `agents` 或 `$WQCODE_DOT_DIR` 去点 id，透传后端。 */
  root: string;
  originSlug?: string;
  latestVersion?: string;
  skillPath?: string;
  xiaoqPath?: string;
  installedAt?: number;
}

export function MineSkillCard(props: {
  entry: MineCardEntry;
  query?: string;
  busy?: boolean;
  /** 批量管理模式：卡片显示勾选框，点击卡片即勾选，隐藏 more/开关/操作区。 */
  batchMode?: boolean;
  checked?: boolean;
  onCheck?: () => void;
  onDetail?: () => void;
  onToggle?: () => void;
  onUpdate?: () => void;
  onUninstall?: () => void;
  onUse?: (skill: { skillKey: string; name: string; description: string }) => void;
  /** 去编辑：更多操作菜单项（我的创建/聚源官方技能均提供）。 */
  onEdit?: () => void;
  /** 打开文件夹：弹框展示安装目录。 */
  onOpenFolder?: () => void;
}) {
  const { entry } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const unavailable = entry.status === "unavailable";
  const updating = entry.status === "update_available" && props.busy;
  const disabled = entry.enabled === false || unavailable;
  const batch = Boolean(props.batchMode);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menuOpen]);

  return (
    <div
      className={`skill-card skill-card--mine${disabled ? " skill-card--disabled" : ""}${batch ? " skill-card--batch" : ""}${props.checked ? " skill-card--selected" : ""}`}
      aria-disabled={disabled ? "true" : undefined}
      onClick={batch ? () => props.onCheck?.() : undefined}
    >
      <div className="skill-card__header">
        {batch && (
          <span
            className={`skill-card__checkbox${props.checked ? " skill-card__checkbox--checked" : ""}`}
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              props.onCheck?.();
            }}
          />
        )}
        <Icon name={entry.name} url="" color={hashColor(entry.key)} />
        <div className="skill-card__title-block">
          <div className="skill-card__title-row">
            <span className="skill-card__name">{highlight(entry.name, props.query ?? "")}</span>
            {batch ? null : updating ? (
              <div className="skill-card__status">
                <span className="skill-card__status-icon skill-card__status-icon--spin">
                  <RefreshIcon />
                </span>
                <span className="skill-card__status-text">更新中...</span>
              </div>
            ) : entry.status === "update_available" ? (
              <button
                type="button"
                className="skill-card__status skill-card__status--clickable"
                title="更新到最新版"
                disabled={props.busy}
                onClick={() => props.onUpdate?.()}
              >
                <span className="skill-card__status-icon">
                  <RefreshIcon />
                </span>
                <span className="skill-card__status-text">更新</span>
              </button>
            ) : entry.status === "unavailable" ? (
              <div className="skill-card__status skill-card__status--unavailable">
                <span className="skill-card__status-text">已下架</span>
              </div>
            ) : null}
            {!batch && (
            <div className="skill-card__more-wrap" ref={wrapRef}>
              <Tooltip content="更多" placement="top" dark>
                <button
                  type="button"
                  className="skill-card__more-btn"
                  aria-label="更多操作"
                  onClick={() => setMenuOpen((v) => !v)}
                >
                  <MoreIcon />
                </button>
              </Tooltip>
              {menuOpen && (
                <>
                  <button
                    type="button"
                    className="skill-card__more-backdrop"
                    aria-label="关闭菜单"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div className="skill-card__more-menu">
                    {props.onEdit && (
                      <button
                        type="button"
                        className="skill-card__more-menu-item"
                        onClick={() => {
                          setMenuOpen(false);
                          props.onEdit?.();
                        }}
                      >
                        去编辑
                      </button>
                    )}
                    <button
                      type="button"
                      className="skill-card__more-menu-item"
                      disabled={!props.onOpenFolder}
                      title={props.onOpenFolder ? undefined : "暂未获取到安装目录"}
                      onClick={() => {
                        setMenuOpen(false);
                        props.onOpenFolder?.();
                      }}
                    >
                      打开文件夹
                    </button>
                    <button
                      type="button"
                      className="skill-card__more-menu-item skill-card__more-menu-item--danger"
                      disabled={!props.onUninstall || props.busy}
                      title={props.onUninstall ? undefined : "内置/系统技能不可卸载"}
                      onClick={() => {
                        setMenuOpen(false);
                        props.onUninstall?.();
                      }}
                    >
                      卸载
                    </button>
                  </div>
                </>
              )}
            </div>
            )}
            {!batch && (
            <button
              type="button"
              className={`skill-card__toggle${entry.enabled === false ? "" : " skill-card__toggle--on"}${unavailable ? " skill-card__toggle--disabled" : ""}`}
              role="switch"
              aria-checked={entry.enabled !== false}
              aria-label={entry.enabled === false ? "启用技能" : "禁用技能"}
              title={
                unavailable
                  ? "技能已下架，开关不可用"
                  : props.busy
                    ? "处理中…"
                    : entry.enabled === false
                      ? "点击启用"
                      : "点击禁用"
              }
              disabled={unavailable || props.busy}
              onClick={() => props.onToggle?.()}
            >
              <span className="skill-card__toggle-thumb" />
            </button>
            )}
          </div>
          {entry.version && <div className="skill-card__date">v{entry.version}</div>}
        </div>
      </div>
      <div className="skill-card__desc">
        <span>{highlight(entry.description || "暂无描述", props.query ?? "")}</span>
      </div>
      {!batch && (
      <div className="skill-card__actions">
        <button
          type="button"
          className="skill-card__btn skill-card__btn--ghost"
          onClick={props.onDetail}
          disabled={!props.onDetail}
          title={props.onDetail ? undefined : "详情待接入"}
        >
          查看详情
        </button>
        <button
          type="button"
          className="skill-card__btn skill-card__btn--primary"
          disabled={disabled || !props.onUse}
          title={unavailable ? "技能已下架" : entry.enabled === false ? "请先开启该技能" : props.onUse ? undefined : "立即使用不可用"}
          onClick={() =>
            props.onUse?.({ skillKey: entry.originSlug || entry.key, name: entry.name, description: entry.description })
          }
        >
          立即使用
        </button>
      </div>
      )}
    </div>
  );
}
