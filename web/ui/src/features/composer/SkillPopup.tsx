// `/` 技能/专家弹窗（对标源 `chat-claw/quill/skill-popup.ts`，React 重写）。
// 页签：最近使用 / 全部 / 技能 / 专家；最近 20 个 key 存 `clawd_recent_skills`。
// 键盘由 Composer 捕获后调用 imperative handle（↑↓ 移动、←→ 切页签、Enter 选中、Esc 关闭）。
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PopupPosition, SkillOption } from "./types";
import { useRecentKeys } from "./useRecentKeys";

const RECENT_SKILLS_KEY = "clawd_recent_skills";

type TabType = "recent" | "all" | "skill" | "expert";

const TABS: { id: TabType; label: string }[] = [
  { id: "recent", label: "最近使用" },
  { id: "all", label: "全部" },
  { id: "skill", label: "技能" },
  { id: "expert", label: "专家" },
];

export interface SkillPopupHandle {
  move: (delta: number) => void;
  switchTab: (dir: number) => void;
  selectCurrent: () => void;
}

interface SkillPopupProps {
  query: string;
  skills: SkillOption[];
  experts: SkillOption[];
  position: PopupPosition;
  onSelect: (item: SkillOption) => void;
}

interface Group {
  title: string;
  items: SkillOption[];
  moreTarget?: TabType;
}

function isExpert(item: SkillOption): boolean {
  return item.type === "expert";
}

function itemKey(item: SkillOption): string {
  return `${isExpert(item) ? "expert" : "skill"}:${item.skillKey}`;
}

export const SkillPopup = forwardRef<SkillPopupHandle, SkillPopupProps>(
  function SkillPopup({ query, skills, experts, position, onSelect }, ref) {
    const recent = useRecentKeys(RECENT_SKILLS_KEY);
    const [activeTab, setActiveTab] = useState<TabType>(() =>
      recent.keys.length > 0 && !query ? "recent" : "all",
    );
    const [selectedIndex, setSelectedIndex] = useState(0);
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const previousQueryRef = useRef(query);

    const searched = useMemo(() => {
      const q = query.trim().toLowerCase();
      const all = [...skills, ...experts];
      if (!q) return all;
      return all.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          item.skillKey.toLowerCase().includes(q),
      );
    }, [query, skills, experts]);

    const searchedSkills = useMemo(
      () => searched.filter((item) => !isExpert(item)),
      [searched],
    );
    const searchedExperts = useMemo(
      () => searched.filter(isExpert),
      [searched],
    );

    const groups = useMemo<Group[]>(() => {
      if (activeTab === "recent") {
        const recentItems = recent.keys
          .map((key) => searched.find((item) => item.skillKey === key))
          .filter((item): item is SkillOption => Boolean(item));
        return [
          { title: "技能", items: recentItems.filter((item) => !isExpert(item)) },
          { title: "专家", items: recentItems.filter(isExpert) },
        ];
      }
      if (activeTab === "skill") {
        return [{ title: "技能", items: searchedSkills }];
      }
      if (activeTab === "expert") {
        return [{ title: "专家", items: searchedExperts }];
      }
      return [
        {
          title: "技能",
          items: searchedSkills.slice(0, 5),
          moreTarget: searchedSkills.length > 5 ? "skill" : undefined,
        },
        {
          title: "专家",
          items: searchedExperts.slice(0, 5),
          moreTarget: searchedExperts.length > 5 ? "expert" : undefined,
        },
      ];
    }, [activeTab, recent.keys, searched, searchedSkills, searchedExperts]);

    const visibleItems = useMemo(
      () => groups.flatMap((group) => group.items),
      [groups],
    );
    const visibleRef = useRef(visibleItems);
    visibleRef.current = visibleItems;
    const selectedIndexRef = useRef(selectedIndex);
    selectedIndexRef.current = selectedIndex;

    const showGroupTitles =
      searchedSkills.length > 0 && searchedExperts.length > 0;

    useEffect(() => {
      const previous = previousQueryRef.current;
      previousQueryRef.current = query;
      if (query && !previous) {
        setActiveTab("all");
      } else if (!query && previous && recent.keys.length > 0) {
        setActiveTab("recent");
      }
      setSelectedIndex(0);
    }, [query, recent.keys.length]);

    useEffect(() => {
      setSelectedIndex((current) =>
        visibleItems.length === 0
          ? 0
          : Math.min(current, visibleItems.length - 1),
      );
    }, [visibleItems.length]);

    useEffect(() => {
      const body = bodyRef.current;
      if (!body) return;
      const selected = body.querySelector<HTMLElement>(
        ".ql-skill-popup-item--selected",
      );
      if (!selected) return;
      const bodyRect = body.getBoundingClientRect();
      const itemRect = selected.getBoundingClientRect();
      if (itemRect.top < bodyRect.top) {
        body.scrollTop -= bodyRect.top - itemRect.top;
      } else if (itemRect.bottom > bodyRect.bottom) {
        body.scrollTop += itemRect.bottom - bodyRect.bottom;
      }
    }, [selectedIndex, visibleItems.length, activeTab]);

    const choose = useCallback(
      (item: SkillOption) => {
        recent.save(item.skillKey);
        onSelect(item);
      },
      [onSelect, recent],
    );

    useImperativeHandle(
      ref,
      () => ({
        move(delta: number) {
          setSelectedIndex((current) => {
            const length = visibleRef.current.length;
            if (length === 0) return 0;
            return Math.max(0, Math.min(length - 1, current + delta));
          });
        },
        switchTab(dir: number) {
          setActiveTab((current) => {
            const index = TABS.findIndex((tab) => tab.id === current);
            const next = (index + dir + TABS.length) % TABS.length;
            return TABS[next].id;
          });
          setSelectedIndex(0);
        },
        selectCurrent() {
          const item = visibleRef.current[selectedIndexRef.current];
          if (item) choose(item);
        },
      }),
      [choose],
    );

    let renderIndex = 0;

    return (
      <div
        className="ql-popup-portal"
        onMouseDown={(event) => event.preventDefault()}
      >
        <div
          className="ql-skill-popup"
          style={{ position: "fixed", top: position.top, left: position.left }}
        >
          <div className="ql-skill-popup-tabs">
            {TABS.map((tab) => (
              <div
                key={tab.id}
                className={`ql-skill-popup-tab ${
                  activeTab === tab.id ? "active" : ""
                }`}
                onClick={() => {
                  setActiveTab(tab.id);
                  setSelectedIndex(0);
                }}
              >
                {tab.label}
              </div>
            ))}
          </div>
          <div className="ql-popup-body" ref={bodyRef}>
            {visibleItems.length === 0 ? (
              <div className="ql-skill-popup-empty">暂无数据</div>
            ) : (
              groups.map((group) => {
                if (group.items.length === 0 && !group.moreTarget) {
                  return null;
                }
                return (
                  <div key={group.title}>
                    {showGroupTitles && group.items.length > 0 && (
                      <div className="ql-skill-popup-group-title">
                        {group.title}
                      </div>
                    )}
                    {group.items.map((item) => {
                      const index = renderIndex++;
                      const expert = isExpert(item);
                      return (
                        <div
                          key={itemKey(item)}
                          className={`ql-skill-popup-item ${
                            index === selectedIndex
                              ? "ql-skill-popup-item--selected"
                              : ""
                          }`}
                          data-index={index}
                          onClick={() => choose(item)}
                        >
                          <div className="ql-skill-popup-item-icon">
                            {expert ? (
                              item.pictureUrl ? (
                                <img
                                  className="ql-skill-popup-item-avatar"
                                  src={item.pictureUrl}
                                  alt=""
                                />
                              ) : (
                                <span className="ql-skill-popup-item-initial">
                                  {item.name.charAt(0).toUpperCase()}
                                </span>
                              )
                            ) : item.avatarUrl ? (
                              <img
                                className="ql-skill-popup-item-avatar"
                                src={item.avatarUrl}
                                alt=""
                              />
                            ) : (
                              <span
                                className="ql-skill-popup-item-initial"
                                style={
                                  item.iconColor
                                    ? { backgroundColor: item.iconColor }
                                    : undefined
                                }
                              >
                                {item.iconChar ||
                                  item.name.charAt(0).toUpperCase()}
                              </span>
                            )}
                          </div>
                          <span className="ql-skill-popup-item-name">
                            {item.name}
                          </span>
                          {item.description && (
                            <span className="ql-skill-popup-item-desc">
                              {item.description}
                            </span>
                          )}
                        </div>
                      );
                    })}
                    {group.moreTarget && (
                      <div
                        className="ql-skill-popup-group-more"
                        onClick={() => {
                          setActiveTab(group.moreTarget as TabType);
                          setSelectedIndex(0);
                        }}
                      >
                        查看更多
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <div className="ql-popup-footer">
            <span className="ql-popup-footer-text">
              支持 ↑ ↓ 键移动、Enter键选择、Esc退出
            </span>
            <span className="ql-popup-footer-text">← → 键切换页面</span>
          </div>
        </div>
      </div>
    );
  },
);
