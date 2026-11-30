import { create } from "zustand";
import type { RightView, ServerApproval, ThreadItem, Workspace } from "../api/types";

/** 跳 home 待插入输入框的专家（对源 navigateToHome expertId/Slug/Name/Pic）。 */
export interface PendingExpert {
  expertId: string;
  slug: string;
  name: string;
  pictureUrl: string;
  installPath?: string;
  agentsMdPath?: string;
}

/** 跳 home 待插入输入框的技能（对源 navigateToHome tool/skillKey/name）。 */
export interface PendingSkill {
  skillKey: string;
  name: string;
  description?: string;
  originType?: "user-created" | "gildata-official" | "community-shared";
  path?: string;
  dir?: string;
}

/** 跳 home 待填文本（对源 navigateToHome text/cursorAfter：创建技能提示词、定时骨架）。 */
export interface PendingHomeText {
  text: string;
  cursorAfter?: string;
}

type ThreadSendStatus = "running" | "failed";
const pendingThreadSends = new Map<string, symbol>();

interface WebState {
  workspaces: Workspace[];
  currentWorkspaceId: string | null;
  threads: ThreadItem[];
  threadsLive: boolean;
  /** Local submission status, independent of the server's latest turn. */
  threadSendStatuses: ReadonlyMap<string, ThreadSendStatus>;
  activeThreadId: string | null;
  view: RightView;
  loadingThreads: boolean;
  /** Blocking server approval requests (oldest first). */
  pendingApprovals: ServerApproval[];
  /** Model slug for new threads; also applied to current thread on switch. */
  preferredModel: string | null;
  /** Full-usable defaults for new threads (decide apply_patch vs exec-only). */
  preferredSandbox: string | null;
  preferredApprovalPolicy: string | null;
  /** 单一权限等级（中文下拉，实际透传 sandbox + approvalPolicy；旧双字段仅迁移兜底）。 */
  preferredPreset: string | null;
  /** 待插入输入框的专家（对源 preFillDraft 内存态：跳 home 后消费，刷新丢）。 */
  pendingExpert: PendingExpert | null;
  /** 待插入输入框的技能（对源 tool：只挂 chip，text 留空）。 */
  pendingSkill: PendingSkill | null;
  /** 待填文本（对源 text/cursorAfter：创建技能、定时骨架）。 */
  pendingHomeText: PendingHomeText | null;

  setWorkspaces: (w: Workspace[]) => void;
  setCurrentWorkspaceId: (id: string | null) => void;
  setThreads: (t: ThreadItem[], live: boolean) => void;
  beginThreadSend: (threadId: string) => (status: "failed" | null) => void;
  setThreadSendStatus: (threadId: string, status: ThreadSendStatus | null) => void;
  setActiveThreadId: (id: string | null) => void;
  setView: (v: RightView) => void;
  setLoadingThreads: (b: boolean) => void;
  /** 登录页显隐（兼容保留；正式 login 为独立路由 `#/login`，见 routing.openLogin）。 */
  testLoginOpen: boolean;

  setTestLoginOpen: (b: boolean) => void;
  pushApproval: (a: ServerApproval) => void;
  resolveApproval: (id: string | number) => void;
  setPreferredModel: (m: string | null) => void;
  setPreferredSandbox: (s: string | null) => void;
  setPreferredApprovalPolicy: (s: string | null) => void;
  setPreferredPreset: (s: string | null) => void;
  setPendingExpert: (e: PendingExpert | null) => void;
  setPendingSkill: (s: PendingSkill | null) => void;
  setPendingHomeText: (t: PendingHomeText | null) => void;
  updateThreadModel: (threadId: string, model: string) => void;
  /** 就地更新标题（`thread/name/updated` 通知 / 标题生成落库后）。 */
  updateThreadName: (threadId: string, name: string) => void;
  upsertLocalThread: (t: ThreadItem) => void;
  mergeThreads: (t: ThreadItem[], live: boolean) => void;
}

export const useWebStore = create<WebState>((set, get) => ({
  workspaces: [],
  currentWorkspaceId: null,
  threads: [],
  threadsLive: false,
  threadSendStatuses: new Map(),
  activeThreadId: null,
  view: "home",
  loadingThreads: false,
  pendingApprovals: [],
  testLoginOpen: false,
  preferredModel: null,
  preferredSandbox: "workspace-write",
  preferredApprovalPolicy: "on-request",
  preferredPreset: "standard",
  pendingExpert: null,
  pendingSkill: null,
  pendingHomeText: null,

  setWorkspaces: (workspaces) => set({ workspaces }),
  setCurrentWorkspaceId: (currentWorkspaceId) => set({ currentWorkspaceId }),
  setThreads: (threads, live) => set({ threads, threadsLive: live }),
  beginThreadSend: (threadId) => {
    const attempt = Symbol();
    pendingThreadSends.set(threadId, attempt);
    get().setThreadSendStatus(threadId, "running");
    return (status) => {
      // A newer attempt or a confirmed server turn can settle the row first.
      if (pendingThreadSends.get(threadId) !== attempt) return;
      pendingThreadSends.delete(threadId);
      if (get().threadSendStatuses.get(threadId) === "running") {
        get().setThreadSendStatus(threadId, status);
      }
    };
  },
  setThreadSendStatus: (threadId, status) =>
    set((state) => {
      if ((state.threadSendStatuses.get(threadId) ?? null) === status) return state;
      const threadSendStatuses = new Map(state.threadSendStatuses);
      if (status === null) threadSendStatuses.delete(threadId);
      else threadSendStatuses.set(threadId, status);
      return { threadSendStatuses };
    }),
  setActiveThreadId: (activeThreadId) => set({ activeThreadId }),
  setView: (view) => set({ view }),
  setLoadingThreads: (loadingThreads) => set({ loadingThreads }),
  setTestLoginOpen: (testLoginOpen) => set({ testLoginOpen }),
  pushApproval: (a) =>
    set((s) => ({
      pendingApprovals: s.pendingApprovals.some((p) => p.id === a.id)
        ? s.pendingApprovals
        : [...s.pendingApprovals, a],
    })),
  resolveApproval: (id) =>
    set((s) => ({ pendingApprovals: s.pendingApprovals.filter((p) => p.id !== id) })),
  setPreferredModel: (preferredModel) => set({ preferredModel }),
  setPreferredSandbox: (preferredSandbox) => set({ preferredSandbox }),
  setPreferredApprovalPolicy: (preferredApprovalPolicy) => set({ preferredApprovalPolicy }),
  setPreferredPreset: (preferredPreset) => set({ preferredPreset }),
  setPendingExpert: (pendingExpert) => set({ pendingExpert }),
  setPendingSkill: (pendingSkill) => set({ pendingSkill }),
  setPendingHomeText: (pendingHomeText) => set({ pendingHomeText }),
  updateThreadModel: (threadId, model) =>
    set((s) => ({
      threads: s.threads.map((t) => (t.id === threadId ? { ...t, model } : t)),
    })),
  updateThreadName: (threadId, name) =>
    set((s) => ({
      threads: s.threads.map((t) => (t.id === threadId ? { ...t, name } : t)),
    })),
  /** Insert an optimistic entry (e.g. just-created thread the server list omits). */
  upsertLocalThread: (t) =>
    set((s) => ({
      threads: [{ ...t, pending: true }, ...s.threads.filter((x) => x.id !== t.id)],
    })),
  /** Union server items with still-pending optimistic entries (dedupe by id). */
  mergeThreads: (items, live) =>
    set((s) => {
      const serverIds = new Set(items.map((t) => t.id));
      const pending = s.threads.filter((t) => t.pending && !serverIds.has(t.id));
      return { threads: [...pending, ...items], threadsLive: live };
    }),
}));

export function currentWorkspace(workspaces: Workspace[], id: string | null): Workspace | null {
  return workspaces.find((w) => w.id === id) ?? null;
}
