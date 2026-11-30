// `@` 工作空间文件弹窗（对标源 `chat-claw/quill/file-popup.ts`，React 重写）。
// 页签：最近使用 / 工作空间；分页 20；最近 20 条存 `clawd_recent_files`。
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FileOption, PopupPosition } from "./types";
import { getFileIconSvg } from "./fileIcons";
import { useRecentKeys } from "./useRecentKeys";

const RECENT_FILES_KEY = "clawd_recent_files";
const PAGE_SIZE = 20;

type TabType = "recent" | "workspace";

const TABS: { id: TabType; label: string }[] = [
  { id: "recent", label: "最近使用" },
  { id: "workspace", label: "工作空间" },
];

function baseNameOf(value: string): string {
  const normalized = value.replace(/\\/g, "/");
  return normalized.split("/").pop() || value;
}

export interface FilePopupHandle {
  move: (delta: number) => void;
  switchTab: (dir: number) => void;
  selectCurrent: () => void;
}

interface FilePopupProps {
  query: string;
  files: FileOption[];
  loading: boolean;
  position: PopupPosition;
  onSelect: (item: FileOption) => void;
}

export const FilePopup = forwardRef<FilePopupHandle, FilePopupProps>(
  function FilePopup({ query, files, loading, position, onSelect }, ref) {
    const recent = useRecentKeys(RECENT_FILES_KEY);
    const [activeTab, setActiveTab] = useState<TabType>(() =>
      recent.keys.length > 0 && !query ? "recent" : "workspace",
    );
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [renderedCount, setRenderedCount] = useState(PAGE_SIZE);
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const previousQueryRef = useRef(query);

    const filtered = useMemo(() => {
      const q = query.trim().toLowerCase();
      let candidates = files;
      if (activeTab === "recent") {
        candidates = recent.keys
          .map(
            (path) =>
              files.find((file) => file.path === path) ?? {
                name: baseNameOf(path),
                path,
              },
          )
          .filter((item): item is FileOption => Boolean(item));
      }
      if (!q) return candidates;
      return candidates.filter(
        (file) =>
          file.name.toLowerCase().includes(q) ||
          file.path.toLowerCase().includes(q),
      );
    }, [query, files, activeTab, recent.keys]);

    const visibleItems = useMemo(
      () => filtered.slice(0, renderedCount || PAGE_SIZE),
      [filtered, renderedCount],
    );
    const visibleRef = useRef(visibleItems);
    visibleRef.current = visibleItems;
    const selectedIndexRef = useRef(selectedIndex);
    selectedIndexRef.current = selectedIndex;

    useEffect(() => {
      const previous = previousQueryRef.current;
      previousQueryRef.current = query;
      if (query && !previous) {
        setActiveTab("workspace");
      } else if (!query && previous && recent.keys.length > 0) {
        setActiveTab("recent");
      }
      setRenderedCount(PAGE_SIZE);
      setSelectedIndex(0);
    }, [query, recent.keys.length]);

    useEffect(() => {
      setRenderedCount(PAGE_SIZE);
      setSelectedIndex(0);
    }, [activeTab]);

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
        ".ql-file-popup-item--selected",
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
      (item: FileOption) => {
        recent.save(item.path);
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

    function handleScroll() {
      const body = bodyRef.current;
      if (!body) return;
      if (renderedCount >= filtered.length) return;
      if (body.scrollHeight - body.scrollTop - body.clientHeight < 20) {
        setRenderedCount((current) =>
          Math.min((current || PAGE_SIZE) + PAGE_SIZE, filtered.length),
        );
      }
    }

    return (
      <div
        className="ql-popup-portal"
        onMouseDown={(event) => event.preventDefault()}
      >
        <div
          className="ql-file-popup"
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
          <div className="ql-popup-body" ref={bodyRef} onScroll={handleScroll}>
            {visibleItems.length === 0 ? (
              <div className="ql-file-popup-empty">
                {loading ? "加载中…" : "暂无数据"}
              </div>
            ) : (
              visibleItems.map((file, index) => (
                <div
                  key={file.path}
                  className={`ql-file-popup-item ${
                    index === selectedIndex
                      ? "ql-file-popup-item--selected"
                      : ""
                  }`}
                  data-index={index}
                  onClick={() => choose(file)}
                >
                  <span
                    className="ql-file-popup-item-icon"
                    dangerouslySetInnerHTML={{
                      __html: getFileIconSvg(file.name, file.isDirectory),
                    }}
                  />
                  <span
                    className="ql-file-popup-item-name"
                    title={file.path}
                  >
                    {baseNameOf(file.name)}
                  </span>
                  <span className="ql-file-popup-item-path">{file.path}</span>
                </div>
              ))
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
