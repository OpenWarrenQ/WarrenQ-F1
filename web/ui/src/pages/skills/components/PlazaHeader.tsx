// 技能广场头部：双 Tab（技能广场/我的技能）+ 搜索 + 添加下拉。
// 对标源 skills-page.ts renderSkillsHeader（布局/类名前缀一致，React 重写）。
// 查找技能跳 home 预填 find-skills 提示词；上传技能走 /api/skills/install；创建技能跳 home 预填 skill-creator 提示词。

import { useEffect, useRef, useState } from "react";

export type PlazaTab = "market" | "my";

export function PlazaHeader(props: {
  tab: PlazaTab;
  query: string;
  uploadBusy?: boolean;
  canUpload?: boolean;
  onTab: (t: PlazaTab) => void;
  onQuery: (q: string) => void;
  onUpload?: (file: File) => void;
  onCreate?: () => void;
  onFindSkills?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open ]);

  return (
    <div className="skills-header">
      <div className="skills-header__left">
        <button
          type="button"
          className={`skills-header__tab${props.tab === "market" ? " skills-header__tab--active" : ""}`}
          onClick={() => props.onTab("market")}
        >
          <span className="skills-header__tab-text">技能广场</span>
        </button>
        <button
          type="button"
          className={`skills-header__tab${props.tab === "my" ? " skills-header__tab--active" : ""}`}
          onClick={() => props.onTab("my")}
        >
          <span className="skills-header__tab-text">我的技能</span>
        </button>
      </div>
      <div className="skills-header__right">
        <label className="skills-header__search">
          <span className="skills-header__search-icon" aria-hidden="true">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M7.66667 13.0326C10.7963 13.0326 13.3333 10.4955 13.3333 7.36589C13.3333 4.23629 10.7963 1.69922 7.66667 1.69922C4.53707 1.69922 2 4.23629 2 7.36589C2 10.4955 4.53707 13.0326 7.66667 13.0326Z" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M11.5742 11.4375L14.4027 14.2659" stroke="#8E9091" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <input
            type="search"
            placeholder="搜索技能名称"
            value={props.query}
            onChange={(e) => props.onQuery(e.target.value)}
          />
          {props.query && (
            <button
              type="button"
              className="skills-header__search-clear"
              aria-label="清空搜索"
              onClick={() => props.onQuery("")}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M7.9998 0.800781C3.9998 0.800781 0.799805 4.00078 0.799805 8.00078C0.799805 12.0008 3.9998 15.2008 7.9998 15.2008C11.9998 15.2008 15.1998 12.0008 15.1998 8.00078C15.1998 4.00078 11.9998 0.800781 7.9998 0.800781ZM10.1998 9.50078C10.3998 9.70078 10.3998 10.0008 10.1998 10.2008C10.0998 10.3008 9.9998 10.3008 9.7998 10.3008C9.5998 10.3008 9.4998 10.3008 9.3998 10.2008L7.9998 8.70078L6.4998 10.2008C6.3998 10.3008 6.2998 10.3008 6.0998 10.3008C5.8998 10.3008 5.7998 10.3008 5.6998 10.2008C5.4998 10.0008 5.4998 9.70078 5.6998 9.50078L7.2998 8.00078L5.7998 6.50078C5.5998 6.30078 5.5998 6.00078 5.7998 5.80078C5.9998 5.60078 6.2998 5.60078 6.4998 5.80078L7.9998 7.30078L9.4998 5.80078C9.6998 5.60078 9.9998 5.60078 10.1998 5.80078C10.3998 6.00078 10.3998 6.30078 10.1998 6.50078L8.6998 8.00078L10.1998 9.50078Z" fill="currentColor" />
              </svg>
            </button>
          )}
        </label>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,application/zip"
          style={{ display: "none" }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) props.onUpload?.(file);
          }}
        />
        <div className="skills-header__add-wrap" ref={wrapRef}>
          <button type="button" className="skills-header__add-btn" onClick={() => setOpen((v) => !v)}>
            <span className="skills-header__add-icon" aria-hidden="true">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path d="M8 2V14" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                <path d="M2 8H14" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
              </svg>
            </span>
            <span className="skills-header__add-text">添加</span>
            <span className="skills-header__add-arrow" aria-hidden="true">
              <svg xmlns="http://www.w3.org/2000/svg" width="8" height="6" viewBox="0 0 8 6" fill="none">
                <path d="M6.73215 0L1.00223 0C0.154392 0 -0.308766 0.988856 0.234007 1.64018L3.09897 5.07813C3.49876 5.55789 4.23561 5.55789 4.63541 5.07814L7.50037 1.64018C8.04314 0.988858 7.57998 0 6.73215 0Z" fill="currentColor" />
              </svg>
            </span>
          </button>
          {open && (
            <>
              <button
                type="button"
                className="skills-header__add-backdrop"
                aria-label="关闭菜单"
                onClick={() => setOpen(false)}
              />
              <div className="skills-header__dropdown">
                <button
                  type="button"
                  className="skills-header__dropdown-item"
                  disabled={!props.onFindSkills}
                  title={props.onFindSkills ? undefined : "查找技能暂不可用"}
                  onClick={() => {
                    setOpen(false);
                    props.onFindSkills?.();
                  }}
                >
                  <span className="skills-header__dropdown-icon" aria-hidden="true">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M14 2.5L2 2.5" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M5 8H2" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M6 13.5H2" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx="11" cy="10" r="3" stroke="#1E1F1F" strokeWidth="1.2" />
                    </svg>
                  </span>
                  <span>查找技能</span>
                </button>
                <button
                  type="button"
                  className="skills-header__dropdown-item"
                  disabled={!props.canUpload || props.uploadBusy || !props.onUpload}
                  title={
                    !props.canUpload
                      ? "当前不可上传"
                      : props.uploadBusy
                        ? "上传中…"
                        : props.onUpload
                          ? undefined
                          : "上传技能暂不可用"
                  }
                  onClick={() => {
                    setOpen(false);
                    fileRef.current?.click();
                  }}
                >
                  <span className="skills-header__dropdown-icon" aria-hidden="true">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M10.6663 14H13.6663C14.2186 14 14.6663 13.5523 14.6663 13V5C14.6663 4.44772 14.2186 4 13.6663 4H7.53486C7.2005 4 6.88827 3.8329 6.70281 3.5547L5.96321 2.4453C5.77774 2.1671 5.46551 2 5.13116 2H2.33301C1.78072 2 1.33301 2.44772 1.33301 3V13C1.33301 13.5523 1.78072 14 2.33301 14H5.33301" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" />
                      <path d="M8 14V7.33334" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" />
                      <path d="M10 9.33334L8 7.33334L6 9.33334" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <span>{props.uploadBusy ? "上传中…" : "上传技能"}</span>
                </button>
                <button
                  type="button"
                  className="skills-header__dropdown-item"
                  disabled={!props.onCreate}
                  title={props.onCreate ? undefined : "创建技能不可用"}
                  onClick={() => {
                    setOpen(false);
                    props.onCreate?.();
                  }}
                >
                  <span className="skills-header__dropdown-icon" aria-hidden="true">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M8 2V14" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" />
                      <path d="M2 8H14" stroke="#1E1F1F" strokeWidth="1.2" strokeLinecap="round" />
                    </svg>
                  </span>
                  <span>创建技能</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
