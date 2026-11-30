// 新建工作区弹窗（对标 release home-create-agent.ts 去 lit 化 React 重写）。
// 类名/DOM 与源一致（.home-create-agent*），复用 home-sidebar.css 原样样式；
// 行为语义原样：必填校验 + 逐字段红框/错误文案 + loading/error + 成功后选中新建。
// 差异（后端决定）：workspace 只有 {name, cwd}，无模型字段；无 UCF 目录选择器。
// 目录输入双模式：浏览器 = 可编辑绝对路径输入（存在性/绝对性由后端 validate_cwd 回显）；
// 桌面外壳（Tauri） = 只读 + 点击/浏览按钮弹系统目录选择框回填，不可手填。
import { useState } from "react";
import type { Workspace } from "../../api/types";
import { createWorkspace } from "../../api/workspaces";
import { isDesktopShell } from "./AppHeader";
import { Modal } from "../../shared/ui-kit/Modal";

export interface HomeCreateWorkspaceState {
  name: string;
  cwd: string;
  loading: boolean;
  error: string | null;
  nameError: string | null;
  cwdError: string | null;
}


export function createDefaultHomeCreateWorkspaceState(): HomeCreateWorkspaceState {
  return { name: "", cwd: "", loading: false, error: null, nameError: null, cwdError: null };
}

/** 必填校验：name 与 cwd 均非空（与后端 BadRequest 对齐）。 */
export function validateHomeCreateWorkspaceFields(state: HomeCreateWorkspaceState): boolean {
  const nameError = state.name.trim() ? null : "请输入工作区名称";
  const cwdError = state.cwd.trim() ? null : "请选择工作区目录";
  state.nameError = nameError;
  state.cwdError = cwdError;
  return !nameError && !cwdError;
}

type TauriInvokeFn = (cmd: string, args: unknown) => Promise<unknown>;

function tauriInvoke(): TauriInvokeFn | null {
  if (typeof window === "undefined") return null;
  const holder = window as unknown as Record<string, unknown>;
  const internals = holder.__TAURI_INTERNALS__ as { invoke?: unknown } | undefined;
  if (!internals || typeof internals.invoke !== "function") return null;
  return internals.invoke as TauriInvokeFn;
}

/**
 * 系统目录选择框（Tauri dialog 插件，不引 @tauri-apps/* 依赖，走注入 invoke）。
 * 命令与参数与官方 guest-js 对齐：`plugin:dialog|open` + `{ options }`，
 * 见 `plugins-workspace/plugins/dialog/guest-js/index.ts`。
 * 返回 null = 取消/不可用，调用方不覆盖原值。
 */
async function openDirectoryPicker(defaultPath?: string): Promise<string | null> {
  const invoke = tauriInvoke();
  if (!invoke) return null;
  const options: Record<string, unknown> = {
    directory: true,
    multiple: false,
    title: "选择工作区目录",
  };
  const trimmed = (defaultPath ?? "").trim();
  if (trimmed) options.defaultPath = trimmed;
  const ret = await invoke("plugin:dialog|open", { options });
  if (typeof ret === "string" && ret.trim()) return ret;
  if (Array.isArray(ret) && typeof ret[0] === "string" && (ret[0] as string).trim()) {
    return ret[0] as string;
  }
  return null;
}

export function HomeCreateWorkspaceDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (w: Workspace) => void;
}) {
  const [state, setState] = useState<HomeCreateWorkspaceState>(
    createDefaultHomeCreateWorkspaceState,
  );
  const [picking, setPicking] = useState(false);
  const desktop = isDesktopShell();

  function close() {
    if (state.loading || picking) return;
    setState(createDefaultHomeCreateWorkspaceState());
    onClose();
  }

  async function pickDirectory() {
    if (state.loading || picking) return;
    setPicking(true);
    try {
      const picked = await openDirectoryPicker(state.cwd);
      if (picked) {
        setState((s) => ({ ...s, cwd: picked, cwdError: null, error: null }));
      }
    } catch {
      setState((s) => ({ ...s, error: "目录选择框打开失败，请重试" }));
    } finally {
      setPicking(false);
    }
  }

  async function submit() {
    const draft: HomeCreateWorkspaceState = { ...state };
    if (!validateHomeCreateWorkspaceFields(draft)) {
      setState({ ...draft, loading: false });
      return;
    }
    setState({ ...draft, loading: true, error: null });
    try {
      const created = await createWorkspace(draft.name.trim(), draft.cwd.trim());
      setState(createDefaultHomeCreateWorkspaceState());
      onCreated(created);
    } catch (e) {
      setState({ ...draft, loading: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <Modal
      open={open}
      mode="info"
      title="新建工作区"
      confirmText="创建"
      cancelText="取消"
      width="480px"
      showCloseButton
      showCancelButton
      confirmDisabled={state.loading || picking}
      closeOnConfirm={false}
      onConfirm={() => void submit()}
      onCancel={close}
    >
      <div className="home-create-agent">
        <label className="home-create-agent__field">
          <span className="home-create-agent__label">
            工作区名称<span className="home-create-agent__required" aria-hidden="true">*</span>
          </span>
          <input
            className={`home-create-agent__input${state.nameError ? " home-create-agent__input--error" : ""}`}
            type="text"
            placeholder="请输入工作区名称"
            value={state.name}
            onChange={(e) => setState((s) => ({ ...s, name: e.target.value, nameError: null }))}
          />
          {state.nameError ? <div className="home-create-agent__error">{state.nameError}</div> : null}
        </label>
        <label className="home-create-agent__field">
          <span className="home-create-agent__label">
            工作区目录<span className="home-create-agent__required" aria-hidden="true">*</span>
          </span>
          {desktop ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                className={`home-create-agent__input home-create-agent__input--clickable${state.cwdError ? " home-create-agent__input--error" : ""}`}
                style={{ flex: 1, minWidth: 0 }}
                type="text"
                readOnly
                placeholder="点击浏览选择工作区目录"
                title={state.cwd || "点击浏览选择工作区目录"}
                value={state.cwd}
                onClick={() => void pickDirectory()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") void pickDirectory();
                }}
              />
              <button
                type="button"
                className="home-create-agent__browse"
                style={{
                  flexShrink: 0,
                  height: 32,
                  padding: "0 12px",
                  border: "1px solid #e6e8eb",
                  borderRadius: 4,
                  background: "#f5f7fa",
                  color: "#1e1f1f",
                  fontSize: 13,
                  cursor: picking ? "wait" : "pointer",
                }}
                disabled={state.loading || picking}
                onClick={() => void pickDirectory()}
              >
                {picking ? "选择中…" : "浏览…"}
              </button>
            </div>
          ) : (
            <input
              className={`home-create-agent__input${state.cwdError ? " home-create-agent__input--error" : ""}`}
              type="text"
              placeholder="请输入绝对路径，如 E:\repo"
              value={state.cwd}
              onChange={(e) => setState((s) => ({ ...s, cwd: e.target.value, cwdError: null }))}
            />
          )}
          {state.cwdError ? <div className="home-create-agent__error">{state.cwdError}</div> : null}
        </label>
        {state.error ? <div className="home-create-agent__error">{state.error}</div> : null}
        {state.loading ? <div className="home-create-agent__loading">创建中…</div> : null}
      </div>
    </Modal>
  );
}
