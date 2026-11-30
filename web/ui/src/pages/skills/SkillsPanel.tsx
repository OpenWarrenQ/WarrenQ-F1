// 技能广场 React 版（对标源 skills-page.ts，React 重写）。
// 结构：PlazaHeader（双 Tab/搜索/添加）+ Banner 轮播 + 分类栏 + 全部分组 + 我的技能。
// 数据经 entities/skillMarket（/api/upstream 转发）；安装/更新/卸载/启停走
// /api/skills/* + app-server skills/config/write。
// 样式：skills-plaza.css（源 skills-page/detail + home-banner 原样合并，类名/DOM 与源一致）。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./skills-plaza.css";
import { fetchSkills, setSkillEnabled } from "../../api/xiaoq";
import type { SkillItem } from "../../api/types";
import {
  downloadSkillBySlug,
  fetchLocalSkills,
  fetchMySkillList,
  fetchSkillCategories,
  fetchSkillLatest,
  fetchSkillListGrouped,
  installSkillZip,
  openSkillFolder,
  uninstallSkill,
} from "../../entities/skillMarket/api";
import {
  buildInstalledSkillStatuses,
  type InstalledSkillStatus,
} from "../../entities/skillMarket/status";
import type {
  LocalSkillEntry,
  MySkillVo,
  SkillCategoryGroupVo,
  SkillCategoryVo,
  SkillInfoVo,
} from "../../entities/skillMarket/types";
import { getExplicitToken, subscribeExplicitToken } from "../../shared/lib/io";
import { showConfirmModal } from "../../shared/ui-kit";
import { currentWorkspace, useWebStore } from "../../app/store";
import { navigate } from "../../app/routing";
import { PlazaHeader, type PlazaTab } from "./components/PlazaHeader";
import { BannerCarousel } from "./components/BannerCarousel";
import { CategoryBar } from "./components/CategoryBar";
import { MineSkillCard, SkillCard, toMarketCardEntry, type MineCardEntry } from "./components/SkillCard";
import { LocalSkillDetail, SkillDetail } from "./components/SkillDetail";
import nodataIcon from "../../assets/skills/nodata.svg";
import searchEmptyIcon from "../../assets/skills/search-empty.svg";

type MineSection = "created" | "official" | "community";
type Notice = { kind: "success" | "error"; text: string };

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "body" in error) {
    const body = (error as { body?: unknown }).body;
    if (body && typeof body === "object" && "error" in body) {
      return String((body as { error: unknown }).error);
    }
  }
  return error instanceof Error ? error.message : String(error);
}

export function SkillsPanel() {
  const { workspaces, currentWorkspaceId } = useWebStore();
  const ws = currentWorkspace(workspaces, currentWorkspaceId);

  const [tab, setTab] = useState<PlazaTab>("market");
  const [activeCategory, setActiveCategory] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [mineSection, setMineSection] = useState<MineSection>("created");

  const [categories, setCategories] = useState<SkillCategoryVo[]>([]);
  const [grouped, setGrouped] = useState<SkillCategoryGroupVo[]>([]);
  const [marketLoading, setMarketLoading] = useState(true);
  const [marketError, setMarketError] = useState("");

  const [localSkills, setLocalSkills] = useState<LocalSkillEntry[]>([]);
  const [xiaoqSkills, setXiaoqSkills] = useState<SkillItem[]>([]);
  const [marketVersions, setMarketVersions] = useState<Map<string, MySkillVo>>(new Map());
  const [marketVersionsOk, setMarketVersionsOk] = useState(false);
  const [mineError, setMineError] = useState("");
  const [apiToken, setApiToken] = useState<string | null>(() => getExplicitToken());
  const hasToken = Boolean(apiToken);

  const [installingSlug, setInstallingSlug] = useState<string | null>(null);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [detail, setDetail] = useState<{ slug: string; version: string } | null>(null);
  const [localDetail, setLocalDetail] = useState<MineCardEntry | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [batchSelected, setBatchSelected] = useState<Set<string>>(new Set());
  const [marketBatchMode, setMarketBatchMode] = useState(false);
  const [marketSelected, setMarketSelected] = useState<Set<string>>(new Set());
  const [marketBatchInstalling, setMarketBatchInstalling] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionBusyRef = useRef(false);
  const toggleBusyRef = useRef(false);

  // 广场只读写全局 `$WQCODE_HOME/skills`：安装/卸载/列表都不随当前工具区变化，
  // 也不要求先选工具区（未选时后端按全局根处理）。
  const canInstall = hasToken;
  const canUpload = true;
  const installHint = !hasToken ? "当前未登录（缺少上游 token）" : undefined;

  useEffect(() => subscribeExplicitToken(setApiToken), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const notify = useCallback((kind: Notice["kind"], text: string) => {
    setNotice({ kind, text });
  }, []);

  // 切 Tab / 分区 / 工作区时退出批量模式并清空勾选（市场与我的两套批量态）。
  useEffect(() => {
    setBatchMode(false);
    setBatchSelected(new Set());
    setMarketBatchMode(false);
    setMarketSelected(new Set());
  }, [tab, mineSection, ws?.cwd]);

  // 广场首屏：分类 + 全部分组（并行）。
  useEffect(() => {
    let cancelled = false;
    setMarketLoading(true);
    setMarketError("");
    void (async () => {
      try {
        const [cats, grp] = await Promise.all([
          fetchSkillCategories(),
          fetchSkillListGrouped(),
        ]);
        if (cancelled) return;
        setCategories(cats);
        setGrouped(grp);
      } catch (e) {
        if (!cancelled) setMarketError(errorMessage(e));
      } finally {
        if (!cancelled) setMarketLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiToken]);

  const refreshLocal = useCallback(
    async (forceReload = true) => {
      const [xiaoq, local] = await Promise.all([
        // 小Q `skills/list` 只用来取 enabled 状态（全局配置真相源），cwd 可缺省。
        fetchSkills(ws?.cwd ?? "", forceReload).catch(() => ({
          items: [] as SkillItem[],
          live: false,
        })),
        // 只列全局技能：切换工具区时内容不变（工作区级技能只在该工具区对话里生效）。
        fetchLocalSkills(ws?.cwd, { root: "global" }),
      ]);
      setXiaoqSkills(xiaoq.items);
      setLocalSkills(local);
    },
    [ws?.cwd],
  );

  // 本地全局技能 + 小Q 开关状态（与工具区无关）。
  useEffect(() => {
    let cancelled = false;
    setMineError("");
    void refreshLocal(false).catch((e) => {
      if (!cancelled) setMineError(errorMessage(e));
    });
    return () => {
      cancelled = true;
    };
  }, [refreshLocal, apiToken]);

  const officialSlugs = useMemo(() => {
    const slugs = new Set<string>();
    for (const local of localSkills) {
      const slug = local.origin?.slug?.trim();
      if (slug) slugs.add(slug);
    }
    return [...slugs].sort();
  }, [localSkills]);
  const officialSlugsKey = officialSlugs.join(",");

  // 官方技能最新版：myList 只传 origin.slug；失败时状态保持 idle，不误判下架。
  useEffect(() => {
    let cancelled = false;
    if (officialSlugs.length === 0) {
      setMarketVersions(new Map());
      setMarketVersionsOk(true);
      return;
    }
    setMarketVersionsOk(false);
    void fetchMySkillList(officialSlugs)
      .then((list) => {
        if (cancelled) return;
        const map = new Map<string, MySkillVo>();
        for (const item of list) map.set(item.slug, item);
        setMarketVersions(map);
        setMarketVersionsOk(true);
      })
      .catch(() => {
        if (cancelled) return;
        setMarketVersions(new Map());
        setMarketVersionsOk(false);
      });
    return () => {
      cancelled = true;
    };
  }, [officialSlugsKey, apiToken]);

  const statuses = useMemo(
    () => buildInstalledSkillStatuses(localSkills, xiaoqSkills, marketVersions, marketVersionsOk),
    [localSkills, xiaoqSkills, marketVersions, marketVersionsOk],
  );

  // 市场搜索防抖 150ms（对标源 marketSearchTimer）。
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => setDebouncedQuery(query.trim()), 150);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [query]);

  // 搜索态：全部按关键词重查分组（fail-soft，失败保持旧结果）。
  useEffect(() => {
    if (!debouncedQuery) return;
    let cancelled = false;
    void (async () => {
      try {
        const g = await fetchSkillListGrouped(debouncedQuery);
        if (!cancelled) setGrouped(g);
      } catch {
        // 搜索失败保持旧结果（fail-soft）。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, apiToken]);

  const installedSlugs = useMemo(() => {
    const keys = new Set<string>();
    for (const status of statuses) {
      if (status.originSlug) keys.add(status.originSlug);
      keys.add(status.name);
    }
    return keys;
  }, [statuses]);

  const mineZones = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (status: InstalledSkillStatus) =>
      !q ||
      status.name.toLowerCase().includes(q) ||
      status.description.toLowerCase().includes(q);
    const toEntry = (status: InstalledSkillStatus, zone: "created" | "official"): MineCardEntry => ({
      key: status.key,
      name: status.name,
      description: status.description,
      zone,
      version: status.version,
      enabled: status.enabled,
      status: status.status,
      dirName: status.dirName,
      root: status.root,
      originSlug: status.originSlug,
      latestVersion: status.latestVersion,
      skillPath: status.skillPath,
      xiaoqPath: status.xiaoqPath,
      installedAt: status.installedAt,
    });
    const official = statuses
      .filter((status) => status.originType === "gildata-official" && match(status))
      .sort((left, right) => (right.installedAt ?? 0) - (left.installedAt ?? 0))
      .map((status) => toEntry(status, "official"));
    const created = statuses
      .filter((status) => status.originType !== "gildata-official" && match(status))
      .map((status) => toEntry(status, "created"));
    return { official, created };
  }, [statuses, query]);

  const allSections = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    let list = grouped;
    if (activeCategory) {
      const hit = categories.find((c) => c.code === activeCategory);
      const label = hit?.name ?? "";
      list = grouped.filter((g) => g.category.code === activeCategory || g.category.desc === label);
    }
    if (!q) return list;
    // 本地二次过滤兜底（接口已按 name 搜，前端再按名称/描述精筛）。
    return list
      .map((g) => ({
        ...g,
        skills: g.skills.filter(
          (s) => s.skillName.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.skills.length > 0);
  }, [grouped, activeCategory, categories, debouncedQuery]);

  const downloadAndInstall = async (params: {
    slug: string;
    skillName: string;
    version?: string;
    dirName?: string;
    /** `global`（默认）或 `agents` / `$WQCODE_DOT_DIR` 去点 id。 */
    root?: string;
    force?: boolean;
  }) => {
    let version = params.version;
    try {
      const latest = await fetchSkillLatest(params.slug);
      if (latest?.version) version = latest.version;
    } catch {
      // 市场不可达时继续用调用方版本（与源 installSkillFromMarket 一致）。
    }
    const blob = await downloadSkillBySlug(
      { slug: params.slug, version },
      { timeoutMs: 120_000 },
    );
    return installSkillZip({
      cwd: ws?.cwd,
      blob,
      slug: params.slug,
      version,
      dirName: params.dirName ?? params.slug,
      displayName: params.skillName,
      root: params.root ?? "global",
      source: "market",
      force: params.force ?? Boolean(params.dirName),
    });
  };

  const handleInstall = async (slug: string, skillName: string, version: string) => {
    if (!canInstall) {
      notify("error", installHint ?? "当前不可安装");
      return;
    }
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setInstallingSlug(slug);
    try {
      await downloadAndInstall({ slug, skillName, version });
      await refreshLocal(true);
      notify("success", `已安装 ${skillName}`);
    } catch (e) {
      notify("error", errorMessage(e));
    } finally {
      setInstallingSlug(null);
      actionBusyRef.current = false;
    }
  };

  const handleUpdate = async (status: InstalledSkillStatus) => {
    if (!status.originSlug) {
      notify("error", "该技能不是市场安装，无法更新");
      return;
    }
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setUpdatingKey(status.key);
    try {
      await downloadAndInstall({
        slug: status.originSlug,
        skillName: status.name,
        version: status.latestVersion,
        dirName: status.dirName,
        root: status.root,
        force: true,
      });
      await refreshLocal(true);
      notify(
        "success",
        status.latestVersion ? `已更新 ${status.name} 到 v${status.latestVersion}` : `已更新 ${status.name}`,
      );
    } catch (e) {
      notify("error", errorMessage(e));
    } finally {
      setUpdatingKey(null);
      actionBusyRef.current = false;
    }
  };

  const handleToggle = async (status: InstalledSkillStatus) => {
    if (toggleBusyRef.current) return;
    toggleBusyRef.current = true;
    setTogglingKey(status.key);
    const nextEnabled = !status.enabled;
    try {
      const path = status.xiaoqPath ?? status.skillPath;
      await setSkillEnabled(
        path ? { path, enabled: nextEnabled } : { name: status.name, enabled: nextEnabled },
      );
      await refreshLocal(true);
      notify("success", `${nextEnabled ? "已启用" : "已禁用"} ${status.name}`);
    } catch (e) {
      notify("error", errorMessage(e));
    } finally {
      setTogglingKey(null);
      toggleBusyRef.current = false;
    }
  };

  const handleUninstall = (status: InstalledSkillStatus) => {
    showConfirmModal({
      title: "确定卸载该技能吗？",
      message: `将删除本地技能目录「${status.name}」，此操作不可恢复。`,
      confirmText: "卸载",
      closeOnConfirm: false,
      onConfirm: async () => {
        if (actionBusyRef.current) return true;
        actionBusyRef.current = true;
        try {
          await uninstallSkill({ cwd: ws?.cwd, dirName: status.dirName, root: status.root });
          await refreshLocal(true);
          notify("success", `已卸载 ${status.name}`);
        } catch (e) {
          notify("error", errorMessage(e));
        } finally {
          actionBusyRef.current = false;
        }
        return true;
      },
    });
  };

  // ===== 批量管理（我的技能）=====
  const batchExit = () => {
    setBatchMode(false);
    setBatchSelected(new Set());
  };

  const batchCheck = (entry: MineCardEntry) => {
    const k = `${entry.root}:${entry.dirName}`;
    setBatchSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const selectedStatuses = useMemo(() => {
    const out: InstalledSkillStatus[] = [];
    for (const st of statuses) {
      if (batchSelected.has(`${st.root}:${st.dirName}`)) out.push(st);
    }
    return out;
  }, [statuses, batchSelected]);

  const handleBatchUninstall = () => {
    if (selectedStatuses.length === 0) return;
    const targets = selectedStatuses;
    showConfirmModal({
      title: `确定卸载选中的 ${targets.length} 个技能吗？`,
      message: `将删除本地技能目录：${targets.map((t) => t.name).join("、")}，此操作不可恢复。`,
      confirmText: "卸载",
      closeOnConfirm: false,
      onConfirm: async () => {
        if (actionBusyRef.current) return true;
        actionBusyRef.current = true;
        const failed: string[] = [];
        for (const t of targets) {
          try {
            await uninstallSkill({ cwd: ws?.cwd, dirName: t.dirName, root: t.root });
          } catch {
            failed.push(t.name);
          }
        }
        await refreshLocal(true);
        setBatchSelected(new Set());
        if (failed.length > 0) notify("error", `部分卸载失败：${failed.join("、")}`);
        else notify("success", `已卸载 ${targets.length} 个技能`);
        actionBusyRef.current = false;
        return true;
      },
    });
  };

  const handleBatchSetEnabled = async (enabled: boolean) => {
    if (selectedStatuses.length === 0) return;
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    const targets = selectedStatuses;
    const failed: string[] = [];
    for (const t of targets) {
      try {
        const path = t.xiaoqPath ?? t.skillPath;
        await setSkillEnabled(path ? { path, enabled } : { name: t.name, enabled });
      } catch {
        failed.push(t.name);
      }
    }
    await refreshLocal(true);
    setBatchSelected(new Set());
    if (failed.length > 0) notify("error", `部分${enabled ? "启用" : "禁用"}失败：${failed.join("、")}`);
    else notify("success", `已${enabled ? "启用" : "禁用"} ${targets.length} 个技能`);
    actionBusyRef.current = false;
  };

  // ===== 批量安装（技能广场市场，已选 slug 逐个下载安装）=====
  const marketSkillsBySlug = useMemo(() => {
    const m = new Map<string, SkillInfoVo>();
    for (const g of grouped) for (const s of g.skills) m.set(s.slug, s);
    return m;
  }, [grouped]);

  // 当前可见且未安装的卡片 = 可勾选集合（全选/复选框以此为准）。
  const marketSelectableSlugs = useMemo(() => {
    const out: string[] = [];
    for (const g of allSections) {
      for (const s of g.skills) if (!installedSlugs.has(s.slug)) out.push(s.slug);
    }
    return out;
  }, [allSections, installedSlugs]);

  const marketAllSelected =
    marketSelectableSlugs.length > 0 &&
    marketSelectableSlugs.every((slug) => marketSelected.has(slug));

  const handleMarketSelectAll = () => {
    setMarketSelected(marketAllSelected ? new Set() : new Set(marketSelectableSlugs));
  };

  const handleMarketClear = () => setMarketSelected(new Set());

  const marketBatchCheck = (slug: string) => {
    setMarketSelected((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  };

  const handleMarketBatchInstall = async () => {
    if (!canInstall) {
      notify("error", installHint ?? "当前不可安装");
      return;
    }
    if (actionBusyRef.current || marketSelected.size === 0) return;
    // 勾选阶段已禁选已安装，这里再过滤一次双保险。
    const targets = [...marketSelected].filter((slug) => !installedSlugs.has(slug));
    if (targets.length === 0) return;
    actionBusyRef.current = true;
    setMarketBatchInstalling(true);
    const failed: string[] = [];
    let ok = 0;
    for (const slug of targets) {
      const s = marketSkillsBySlug.get(slug);
      try {
        await downloadAndInstall({ slug, skillName: s?.skillName ?? slug, version: s?.version });
        ok += 1;
      } catch {
        failed.push(s?.skillName ?? slug);
      }
    }
    await refreshLocal(true);
    setMarketSelected(new Set());
    if (failed.length > 0) notify("error", `部分安装失败：${failed.join("、")}`);
    else notify("success", `已安装 ${ok} 个技能`);
    setMarketBatchInstalling(false);
    actionBusyRef.current = false;
  };

  const handleUpload = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".zip")) {
      notify("error", "仅支持 .zip 技能包");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      notify("error", "技能包不能超过 50MB");
      return;
    }
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setUploadBusy(true);
    try {
      const dirName = file.name.replace(/\.zip$/i, "").trim();
      await installSkillZip({
        cwd: ws?.cwd,
        blob: file,
        dirName: dirName || undefined,
        root: "global",
        source: "upload",
      });
      await refreshLocal(true);
      setTab("my");
      setMineSection("created");
      notify("success", `已上传 ${file.name}`);
    } catch (e) {
      notify("error", errorMessage(e));
    } finally {
      setUploadBusy(false);
      actionBusyRef.current = false;
    }
  };

  const handleMineDetail = (status: InstalledSkillStatus) => {
    const version = status.latestVersion ?? status.version;
    if (!status.originSlug || !version) return;
    setDetail({ slug: status.originSlug, version });
  };

  // 立即使用（对源 B 链路 navigateToHome tool+text+type：只挂 chip，text 留空，跳 home 默认视图）。
  const handleUseSkill = (skill: {
    skillKey: string;
    name: string;
    description?: string;
    path?: string;
    dir?: string;
  }) => {
    const key = skill.skillKey?.trim();
    if (!key) {
      notify("error", "技能标识缺失，无法使用");
      return;
    }
    const st = useWebStore.getState();
    st.setPendingSkill({
      skillKey: key,
      name: skill.name,
      description: skill.description,
      ...(skill.path ? { path: skill.path } : {}),
      ...(skill.dir ? { dir: skill.dir } : {}),
    });
    st.setPendingHomeText(null);
    st.setPendingExpert(null);
    setDetail(null);
    setLocalDetail(null);
    navigate("home");
  };

  // 示例提问发起对话（对源 tool+text：挂 chip 并回填样例问题）。
  const handleExampleUse = (skillKey: string, skillName: string, question: string) => {
    const st = useWebStore.getState();
    st.setPendingSkill({ skillKey, name: skillName });
    st.setPendingHomeText({ text: question });
    st.setPendingExpert(null);
    setDetail(null);
    navigate("home");
  };

  // 打开文件夹：请求网关在系统文件管理器中打开技能安装目录。
  const handleOpenFolder = (entry: MineCardEntry) => {
    void openSkillFolder({ cwd: ws?.cwd, dirName: entry.dirName, root: entry.root })
      .then(() => notify("success", "已在系统中打开技能文件夹"))
      .catch((e) => notify("error", errorMessage(e)));
  };

  // 去编辑：带来源路径预填另存要求，副本与原技能分别管理。
  const handleEditSkill = (skillKey: string, name: string, path?: string) => {
    const st = useWebStore.getState();
    st.setPendingSkill({ skillKey, name, path });
    st.setPendingHomeText({
      text: [
        "请帮我修改这个 skill，修改内容为 [...]。保留其他功能和所需的配套文件，将修改后的技能另存为 [...]。",
        "读取技能标签指向的源技能，在同一技能根目录下以新名称建立独立目录，并更新副本 SKILL.md 的 name。不要修改原技能或覆盖已有技能。",
        '在副本目录创建或更新 `.market/origin.json`，写入 `"version": 2`、`"source": "clone"`、`"originType": "user-created"`，并把 `displayName` 设为新名称。不要沿用源技能的 `slug` 或 `scenarioPackId`。',
        "报告完成前，重新读取副本的 SKILL.md 和 .market/origin.json，确认新名称和来源标记均已写入。若保存失败，请说明原因。",
      ].join("\n"),
    });
    st.setPendingExpert(null);
    setDetail(null);
    setLocalDetail(null);
    navigate("home");
  };

  // 创建技能（对源 tool=skill-creator+提示词；安装路径由内置 skill-creator 决定，非用户指定时默认落全局 $WQCODE_HOME/skills，跨工作区生效）。
  const handleCreateSkill = () => {
    const st = useWebStore.getState();
    st.setPendingSkill({ skillKey: "skill-creator", name: "skill-creator" });
    st.setPendingHomeText({ text: "请帮我创建一个可以实现 […] 的 Skill" });
    st.setPendingExpert(null);
    navigate("home");
  };

  // 查找技能（对源 tool=find-skills+提示词）：带技能 chip 跳 home，输入框预填查找提示词。
  const handleFindSkills = () => {
    const st = useWebStore.getState();
    st.setPendingSkill({ skillKey: "find-skills", name: "find-skills" });
    st.setPendingHomeText({ text: "请帮我查找并自动安装能 […] 的 Skill" });
    st.setPendingExpert(null);
    navigate("home");
  };

  const detailStatus = useMemo(
    () => (detail ? statuses.find((status) => status.originSlug === detail.slug) : undefined),
    [detail, statuses],
  );
  const detailBusy =
    installingSlug === detail?.slug || (detailStatus ? updatingKey === detailStatus.key : false);

  const mineList = mineSection === "created" ? mineZones.created : mineSection === "official" ? mineZones.official : [];

  // 我的技能批量：全选/清空（勾选集合 = 当前分区全部条目）。
  const mineAllSelected =
    mineList.length > 0 &&
    mineList.every((e) => batchSelected.has(`${e.root}:${e.dirName}`));
  const handleMineSelectAll = () => {
    setBatchSelected(
      mineAllSelected ? new Set() : new Set(mineList.map((e) => `${e.root}:${e.dirName}`)),
    );
  };
  const handleMineClear = () => setBatchSelected(new Set());

  return (
    <div className="skills-page-container">
      <div className="skills-page">
      <BannerCarousel />
      {notice && (
        <div
          className={`skills-batch-toast ${
            notice.kind === "success" ? "skills-batch-toast--success" : "skills-batch-toast--error"
          }`}
          role="status"
          style={{ top: marketError ? 72 : 24 }}
        >
          <span
            className="skills-batch-toast__icon"
            style={{ color: notice.kind === "success" ? "#00b42a" : "#f53f3f" }}
          >
            {notice.kind === "success" ? (
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M13.333 4L6 11.333 2.667 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 4.667v4M8 11.333h.007M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0Z" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
          <span>{notice.text}</span>
        </div>
      )}
      <PlazaHeader
        tab={tab}
        query={query}
        uploadBusy={uploadBusy}
        canUpload={canUpload}
        onTab={setTab}
        onQuery={setQuery}
        onUpload={(file) => void handleUpload(file)}
        onCreate={handleCreateSkill}
        onFindSkills={handleFindSkills}
      />
      {tab === "market" && (
        <>
          <CategoryBar
            categories={categories}
            activeCategory={activeCategory}
            hasMarketCards={allSections.some((g) => g.skills.length > 0)}
            batchMode={marketBatchMode}
            onCategory={(code) => setActiveCategory(code)}
            onBatchToggle={() => {
              setMarketBatchMode(true);
              setMarketSelected(new Set());
            }}
          />

          {marketBatchMode && (
            <div className="skills-batch-bar skills-batch-bar--market">
              <div className="skills-batch-bar__left">
                <span
                  className={`skill-card__checkbox${marketAllSelected ? " skill-card__checkbox--checked" : ""}`}
                  aria-hidden="true"
                  onClick={handleMarketSelectAll}
                />
                <span className="skills-batch-bar__count">已选 {marketSelected.size} 项</span>
                <button
                  type="button"
                  className="skills-batch-bar__link"
                  onClick={() => setMarketSelected(new Set(marketSelectableSlugs))}
                >
                  全选
                </button>
                <button type="button" className="skills-batch-bar__link" onClick={handleMarketClear}>
                  清空
                </button>
              </div>
              <div className="skills-batch-bar__right">
                <button
                  type="button"
                  className="skills-batch-bar__btn skills-batch-bar__btn--install"
                  disabled={marketSelected.size === 0 || marketBatchInstalling}
                  title={marketSelected.size === 0 ? "请先勾选要安装的技能" : undefined}
                  onClick={() => void handleMarketBatchInstall()}
                >
                  {marketBatchInstalling ? "安装中…" : "立即安装"}
                </button>
                <button
                  type="button"
                  className="skills-batch-bar__btn"
                  onClick={() => {
                    setMarketBatchMode(false);
                    setMarketSelected(new Set());
                  }}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {!hasToken && (
            <div className="plaza-token-tip">
              当前未登录，上游接口需要登录后自动注入；请前往登录页登录。
            </div>
          )}
          {marketError && <div className="skills-error-toast" role="alert"><span>{marketError}</span></div>}

          <div className="skills-page__content">
          {marketLoading && <div className="plaza-meta">加载中…</div>}

          {!marketLoading && (
            <>
              {allSections.length === 0 && <div className="plaza-meta">暂无数据</div>}
              {allSections.map((g) => (
                <section className="skills-section" key={g.category.code}>
                  {debouncedQuery.trim() ? (
                    <div className="skills-section__title">{g.category.desc}</div>
                  ) : (
                    !activeCategory && (
                      <div className="skills-section__title">
                        <span
                          className="skills-section__title--jump"
                          onClick={() => setActiveCategory(g.category.code)}
                        >
                          <span>{g.category.desc}</span>
                          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
                            <path d="M13 8H2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                            <path d="M10 12L13.7172 8.28285C13.8734 8.12664 13.8734 7.87337 13.7172 7.71716L10 4.00001" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </span>
                      </div>
                    )
                  )}
                  <div className="skills-grid skills-grid--market">
                    {g.skills.map((s) => (
                      <SkillCard
                        key={s.slug}
                        entry={toMarketCardEntry(s, installedSlugs)}
                        query={debouncedQuery}
                        installing={installingSlug === s.slug}
                        installHint={installHint}
                        batchMode={marketBatchMode}
                        checked={marketSelected.has(s.slug)}
                        onCheck={() => marketBatchCheck(s.slug)}
                        onDetail={(slug, version) => setDetail({ slug, version })}
                        onInstall={canInstall ? (slug, name, version) => void handleInstall(slug, name, version) : undefined}
                        onUse={(skill) => handleUseSkill(skill)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </>
          )}
          </div>
        </>
      )}

      {tab === "my" && (
        <div className="skills-page__content">
          {mineError && <div className="plaza-error">{mineError}</div>}
          <div className="skills-mine-bar">
            <div className="segmented" role="tablist" aria-label="我的技能分区">
              {(
                [
                  ["created", "我创建的"],
                  ["official", "聚源官方"],
                  ["community", "社区共享"],
                ] as [MineSection, string][]
              ).map(([sec, label]) => (
                <button
                  key={sec}
                  type="button"
                  role="tab"
                  aria-selected={mineSection === sec ? "true" : "false"}
                  className={`seg${mineSection === sec ? " active" : ""}`}
                  onClick={() => setMineSection(sec)}
                >
                  {label}
                </button>
              ))}
            </div>
            {mineList.length > 0 && !batchMode && (
              <button
                type="button"
                className="skills-batch-toggle"
                title="批量管理"
                onClick={() => {
                  setBatchMode(true);
                  setBatchSelected(new Set());
                }}
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                  <path d="M7.92812 10.249C8.28249 10.249 8.61039 10.0615 8.79006 9.75603L10.7018 6.50603C10.8858 6.19309 10.8858 5.80496 10.7018 5.49201L8.79006 2.24202C8.61039 1.93657 8.28249 1.74902 7.92812 1.74902H4.07199C3.71763 1.74902 3.38973 1.93656 3.21006 2.242L1.29826 5.492C1.11416 5.80495 1.11416 6.1931 1.29826 6.50605L3.21006 9.75605C3.38973 10.0615 3.71763 10.249 4.07199 10.249H7.92812Z" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round" />
                  <path d="M6 7.24902C6.69035 7.24902 7.25 6.68937 7.25 5.99902C7.25 5.30867 6.69035 4.74902 6 4.74902C5.30965 4.74902 4.75 5.30867 4.75 5.99902C4.75 6.68937 5.30965 7.24902 6 7.24902Z" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round" />
                </svg>
                <span>批量管理</span>
              </button>
            )}
          </div>
          {batchMode && mineList.length > 0 && (
            <div className="skills-batch-bar">
              <div className="skills-batch-bar__left">
                <span
                  className={`skill-card__checkbox${mineAllSelected ? " skill-card__checkbox--checked" : ""}`}
                  aria-hidden="true"
                  onClick={handleMineSelectAll}
                />
                <span className="skills-batch-bar__count">已选 {batchSelected.size} 项</span>
                <button
                  type="button"
                  className="skills-batch-bar__link"
                  onClick={() =>
                    setBatchSelected(new Set(mineList.map((e) => `${e.root}:${e.dirName}`)))
                  }
                >
                  全选
                </button>
                <button type="button" className="skills-batch-bar__link" onClick={handleMineClear}>
                  清空
                </button>
              </div>
              <div className="skills-batch-bar__right">
                <button
                  type="button"
                  className="skills-batch-bar__btn"
                  disabled={batchSelected.size === 0}
                  onClick={() => void handleBatchSetEnabled(true)}
                >
                  开启
                </button>
                <button
                  type="button"
                  className="skills-batch-bar__btn"
                  disabled={batchSelected.size === 0}
                  onClick={() => void handleBatchSetEnabled(false)}
                >
                  关闭
                </button>
                <button
                  type="button"
                  className="skills-batch-bar__btn skills-batch-bar__btn--danger"
                  disabled={batchSelected.size === 0}
                  onClick={handleBatchUninstall}
                >
                  卸载
                </button>
                <button type="button" className="skills-batch-bar__btn" onClick={batchExit}>
                  取消
                </button>
              </div>
            </div>
          )}
          {mineSection === "community" ? (
            <div className="discover-empty">
              <img src={nodataIcon} alt="" />
              <div className="discover-empty__text">
                <span className="title">敬请期待</span>
                <span className="desc">社区共享即将上线</span>
              </div>
            </div>
          ) : (
            <>
              {mineList.length === 0 ? (
                query.trim() ? (
                  <div className="discover-empty">
                    <img src={searchEmptyIcon} alt="" />
                    <div className="discover-empty__text">
                      <span className="title">暂无数据</span>
                      <span className="desc">请更换关键词或筛选条件</span>
                    </div>
                  </div>
                ) : (
                  <div className="plaza-meta">暂无</div>
                )
              ) : (
                <div className="skills-grid">
                  {mineList.map((e) => {
                    const status = statuses.find(
                      (item) => item.key === e.key && item.root === e.root,
                    );
                    return (
                      <MineSkillCard
                        key={`${e.root}:${e.dirName}`}
                        entry={e}
                        query={query.trim()}
                        busy={
                          (status ? togglingKey === status.key || updatingKey === status.key : false)
                        }
                        batchMode={batchMode}
                        checked={batchSelected.has(`${e.root}:${e.dirName}`)}
                        onCheck={() => batchCheck(e)}
                        onDetail={
                          e.zone === "created"
                            ? () => setLocalDetail(e)
                            : e.originSlug && status && (status.latestVersion || status.version)
                              ? () => handleMineDetail(status)
                              : undefined
                        }
                        onToggle={status ? () => void handleToggle(status) : undefined}
                        onUpdate={status ? () => void handleUpdate(status) : undefined}
                        onUninstall={status ? () => handleUninstall(status) : undefined}
                        onUse={(skill) => handleUseSkill(skill)}
                        onEdit={() => handleEditSkill(e.key, e.name, e.skillPath ?? e.xiaoqPath)}
                        onOpenFolder={() => handleOpenFolder(e)}
                      />
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {detail && (
        <SkillDetail
          slug={detail.slug}
          version={detail.version}
          installed={Boolean(detailStatus)}
          updateAvailable={detailStatus?.status === "update_available"}
          installing={detailBusy}
          canInstall={canInstall}
          installHint={installHint}
          onInstall={(d) => void handleInstall(d.slug, d.skillName, d.version)}
          onUse={(skill) => handleUseSkill(skill)}
          onExampleUse={(skillKey, skillName, question) => handleExampleUse(skillKey, skillName, question)}
          onEdit={(skillName) => handleEditSkill(detail.slug, skillName, detailStatus?.skillPath ?? detailStatus?.xiaoqPath)}
          onClose={() => setDetail(null)}
        />
      )}
      {localDetail && (
        <LocalSkillDetail
          entry={localDetail}
          onClose={() => setLocalDetail(null)}
          onEdit={() => handleEditSkill(localDetail.key, localDetail.name, localDetail.skillPath ?? localDetail.xiaoqPath)}
          onUse={() => handleUseSkill({
            skillKey: localDetail.key,
            name: localDetail.name,
            description: localDetail.description,
            path: localDetail.skillPath ?? localDetail.xiaoqPath,
          })}
          onOpenFolder={() => handleOpenFolder(localDetail)}
        />
      )}
    </div>
    </div>
  );
}
