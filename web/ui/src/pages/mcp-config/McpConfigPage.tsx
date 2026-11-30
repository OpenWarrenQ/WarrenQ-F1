// MCP 服务配置页（React 重写，对标源 mcp-config.ts 全量）。
// 功能不省略：搜索+展开+首字头像+状态tag+编辑/刷新/删除/开关+新增JSON批量+编辑JSON+删除确认+configPath+toast。
// 样式对标源 mcpConfigStyle（见 ../personal/mcp-config.css），组件复用 shared/ui-kit（Button/Input/Switch/Modal/Loading），图标复刻 lit-icon-registry。
import { useEffect, useState } from "react";
import {
  createMcpServer,
  deleteMcpServer,
  fetchMcpServer,
  fetchMcpServers,
  parseMcpJson,
  postMcpRefresh,
  updateMcpServer,
  validateMcpServerFields,
} from "../../entities/mcp/api";
import { MCP_JSON_TEMPLATE, mcpAvatar, mcpAvatarColor, mcpStatusView, type McpServer } from "../../entities/mcp/types";
import { Button } from "../../shared/ui-kit/Button";
import { Input } from "../../shared/ui-kit/Input";
import { Loading } from "../../shared/ui-kit/Loading";
import { Modal } from "../../shared/ui-kit/Modal";
import { Switch } from "../../shared/ui-kit/Switch";
import "../personal/mcp-config.css";
import { CaretDownFillIcon, CaretRightFillIcon, DeleteLineIcon, EditLineIcon, JsonErrorIcon, SyncLineIcon } from "./components/McpIcons";
import { McpEmptyIcon } from "./components/McpEmptyIcon";

const ADD_PLACEHOLDER = `请输入JSON配置，例如：
{
  "mcpServers": {
    "server-name": {
      "type": "streamable_http",
      "url": "https://example.com/mcp"
    }
  }
}`;

export function McpConfigPage() {
  const [services, setServices] = useState<McpServer[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [modalVisible, setModalVisible] = useState(false);
  const [modalLoading, setModalLoading] = useState(false);
  const [jsonContent, setJsonContent] = useState(MCP_JSON_TEMPLATE);
  const [jsonError, setJsonError] = useState("");
  const [configPath, setConfigPath] = useState("");
  const [editVisible, setEditVisible] = useState(false);
  const [editName, setEditName] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editError, setEditError] = useState("");
  const [deleteVisible, setDeleteVisible] = useState(false);
  const [deleteName, setDeleteName] = useState("");
  const [refreshing, setRefreshing] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    setLoading(true);
    try {
      const data = await fetchMcpServers();
      // 内置 cron MCP 隐藏（后端已过滤，前端再兜底一次）。
      setServices(data.servers.filter((s) => s.name !== "cron"));
      if (data.configPath) setConfigPath(data.configPath);
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const toggleExpand = (name: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleEnabled = async (name: string): Promise<void> => {
    const target = services.find((s) => s.name === name);
    if (!target) return;
    try {
      await updateMcpServer(name, { enabled: !target.enabled });
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  };

  const refresh = async (name: string): Promise<void> => {
    setRefreshing(name);
    try {
      // 真刷新：先调上游 reload（无需重启），再拉合并后列表；上游不可达则降级只拉列表。
      try {
        const r = await postMcpRefresh();
        await fetchMcpServers().then((d) => {
          setServices(d.servers.filter((s) => s.name !== "cron"));
          if (d.configPath) setConfigPath(d.configPath);
        });
        setToast(r.note ? `刷新成功（${r.note}）` : "刷新成功（上游已热加载）");
      } catch {
        await fetchMcpServers().then((d) => {
          setServices(d.servers.filter((s) => s.name !== "cron"));
          if (d.configPath) setConfigPath(d.configPath);
        });
        setToast("刷新成功（上游不可达，已显示本地）");
      }
    } catch {
      setToast("刷新失败");
    } finally {
      setRefreshing("");
    }
  };

  const openAdd = (): void => {
    setModalVisible(true);
    setJsonContent(MCP_JSON_TEMPLATE);
    setJsonError("");
  };

  const saveAdd = async (): Promise<void> => {
    const validation = parseMcpJson(jsonContent);
    if (!validation.valid) {
      setJsonError(validation.error ?? "JSON 格式不正确");
      return;
    }
    setModalLoading(true);
    setJsonError("");
    try {
      const servers = (validation.data?.mcpServers ?? {}) as Record<string, Record<string, unknown>>;
      const errors: string[] = [];
      const reloadWarns: string[] = [];
      for (const [name, entry] of Object.entries(servers)) {
        try {
          const r = await createMcpServer({ name, ...(entry as object) });
          if (r.upstreamReload && r.upstreamReload !== "ok") {
            reloadWarns.push(`“${name}” 已同步但热加载${r.upstreamReload}`);
          }
        } catch (err) {
          errors.push(`“${name}” 添加失败: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (errors.length > 0) {
        setJsonError(errors.join("\n"));
        return;
      }
      setModalVisible(false);
      await load();
      if (reloadWarns.length > 0) {
        setToast(`添加成功，但${reloadWarns.join("；")}（重启上游后生效）`);
      } else {
        setToast("添加成功，已同步上游并热加载");
      }
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "保存失败，请稍后重试");
    } finally {
      setModalLoading(false);
    }
  };

  const openEdit = async (name: string): Promise<void> => {
    try {
      const data = await fetchMcpServer(name);
      setEditName(name);
      setEditContent(
        JSON.stringify(
          { type: data.type, url: data.url, command: data.command, headers: data.headers, enabled: data.enabled },
          null,
          2,
        ),
      );
      setEditError("");
      setEditVisible(true);
    } catch {
      setToast("获取MCP服务详情失败");
    }
  };

  const saveEdit = async (): Promise<void> => {
    const validation = parseMcpJson(editContent);
    if (!validation.valid) {
      setEditError(validation.error ?? "JSON 格式不正确");
      return;
    }
    setEditError("");
    const existing = services.find((s) => s.name === editName);
    const fieldError = validateMcpServerFields(validation.data ?? {}, existing);
    if (fieldError) {
      setEditError(fieldError);
      return;
    }
    try {
      const r = await updateMcpServer(editName, validation.data ?? {});
      setEditVisible(false);
      await load();
      if (r.upstreamReload && r.upstreamReload !== "ok") {
        setToast(`编辑成功，已同步但热加载${r.upstreamReload}（重启上游后生效）`);
      } else {
        setToast("编辑成功，已同步上游并热加载");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "编辑失败，请稍后重试";
      setEditError(msg);
      setToast(msg);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    try {
      const r = await deleteMcpServer(deleteName);
      setServices((prev) => prev.filter((s) => s.name !== deleteName));
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(deleteName);
        return next;
      });
      if (r.upstreamReload && r.upstreamReload !== "ok") {
        setToast(`删除成功，已同步但热加载${r.upstreamReload}（重启上游后生效）`);
      } else {
        setToast("删除成功，已同步上游并热加载");
      }
    } catch {
      setToast("删除MCP服务失败");
    } finally {
      setDeleteVisible(false);
      setDeleteName("");
    }
  };

  const filtered = services.filter((s) => !searchQuery || s.name.toLowerCase().includes(searchQuery));

  return (
    <div className="mcp-config">
      <div className="mcp-config__header-container">
        <div className="mcp-config__header-left">
          <h2 className="mcp-config__title">MCP服务配置</h2>
        </div>
        <div className="mcp-config__search-box">
          <Input
            className="mcp-config__search-input"
            placeholder="搜索服务名称"
            value={searchQuery}
            onInput={(d) => setSearchQuery(d.value.toLowerCase())}
            onChange={(d) => setSearchQuery(d.value.toLowerCase())}
          />
          <Button type="primary" className="mcp-config__add-btn" onClick={openAdd}>添加MCP</Button>
        </div>
      </div>
      <div className="mcp-config__services-list">
        {loading ? (
          <div className="mcp-config__loading"><Loading text="加载中…" /></div>
        ) : services.length === 0 ? (
          <div className="mcp-config__empty">
            <div className="mcp-config__empty-icon"><McpEmptyIcon /></div>
            <div className="mcp-config__empty-title">暂无MCP服务</div>
            <p className="mcp-config__empty-text">暂无MCP服务，点击上方按钮添加</p>
          </div>
        ) : (
          filtered.map((service) => {
            const view = mcpStatusView(service);
            const isOpen = expanded.has(service.name);
            return (
              <div key={service.name} className={`mcp-config__service-item${isOpen ? " expanded" : ""}`}>
                <div className="mcp-config__service-header">
                  <div className="mcp-config__service-header-left">
                    <div className="mcp-config__expand-icon" onClick={() => toggleExpand(service.name)}>
                      {isOpen ? <CaretDownFillIcon /> : <CaretRightFillIcon />}
                    </div>
                    <div className="mcp-config__service-info">
                      <div className="mcp-config__service-name-wrapper">
                        <span className={`mcp-config__service-avatar mcp-config__service-avatar--${mcpAvatarColor(service.name)}`}>
                          {mcpAvatar(service.name)}
                        </span>
                        <span className="mcp-config__service-name">{service.name}</span>
                        <span className={`mcp-config__status-tag mcp-config__status-tag--${view.key}`}>{view.text}</span>
                      </div>
                    </div>
                  </div>
                  <div className="mcp-config__service-actions">
                    <div
                      className="mcp-config__action-button"
                      title="编辑"
                      onClick={(e) => {
                        e.stopPropagation();
                        void openEdit(service.name);
                      }}
                    ><EditLineIcon /></div>
                    <div
                      className={`mcp-config__action-button${refreshing === service.name ? " mcp-config__action-button--spinning" : ""}`}
                      title="刷新"
                      onClick={(e) => {
                        e.stopPropagation();
                        void refresh(service.name);
                      }}
                    ><SyncLineIcon /></div>
                    <div
                      className="mcp-config__action-button mcp-config__action-button--delete"
                      title="删除"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteName(service.name);
                        setDeleteVisible(true);
                      }}
                    ><DeleteLineIcon /></div>
                    <div className="mcp-config__service-switch" onClick={(e) => e.stopPropagation()}>
                      <Switch checked={service.enabled} onChange={() => void toggleEnabled(service.name)} />
                    </div>
                  </div>
                </div>
                {isOpen && (
                  <div className="mcp-config__service-content">
                    <div className="mcp-config__service-detail">
                      <span className="mcp-config__service-type">类型：{service.type}</span>
                      {service.url && <span className="mcp-config__service-url">URL：{service.url}</span>}
                      {service.command && <span className="mcp-config__service-command">命令：{service.command}</span>}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
      <Modal
        open={modalVisible}
        mode="info"
        title="配置MCP"
        confirmText={modalLoading ? "保存中…" : "保存"}
        cancelText="取消"
        width="720px"
        confirmDisabled={modalLoading}
        closeOnConfirm={false}
        onConfirm={() => void saveAdd()}
        onCancel={() => setModalVisible(false)}
        onClose={() => setModalVisible(false)}
      >
        {configPath && (
          <div className="mcp-config__path-info">
            <span className="mcp-config__path-label">配置文件路径：</span>
            <span className="mcp-config__path-value">{configPath}</span>
          </div>
        )}
        <div className="mcp-config__json-editor">
          <div className="mcp-config__json-header">
            <span className="mcp-config__json-title">配置文件内容</span>
            <span className="mcp-config__json-hint">请输入有效的 JSON 格式</span>
          </div>
          <div className="mcp-config__json-textarea-wrapper">
            <textarea
              className={`mcp-config__json-textarea${jsonError ? " mcp-config__json-textarea--error" : ""}`}
              value={jsonContent}
              onChange={(e) => {
                setJsonContent(e.target.value);
                if (jsonError && parseMcpJson(e.target.value).valid) setJsonError("");
              }}
              placeholder={ADD_PLACEHOLDER}
            />
          </div>
          {jsonError && <div className="mcp-config__json-error"><JsonErrorIcon /><span>{jsonError}</span></div>}
        </div>
      </Modal>
      <Modal
        open={editVisible}
        mode="info"
        title="编辑 MCP"
        confirmText="保存"
        cancelText="取消"
        width="720px"
        closeOnConfirm={false}
        onConfirm={() => void saveEdit()}
        onCancel={() => { setEditVisible(false); setEditError(""); }}
        onClose={() => { setEditVisible(false); setEditError(""); }}
      >
        {configPath && (
          <div className="mcp-config__path-info">
            <span className="mcp-config__path-label">配置文件路径：</span>
            <span className="mcp-config__path-value">{configPath}</span>
          </div>
        )}
        <div className="mcp-config__json-editor">
          <div className="mcp-config__json-header">
            <span className="mcp-config__json-title">编辑服务: {editName}</span>
            <span className="mcp-config__json-hint">修改配置后点击保存</span>
          </div>
          <div className="mcp-config__json-textarea-wrapper">
            <textarea
              className={`mcp-config__json-textarea${editError ? " mcp-config__json-textarea--error" : ""}`}
              value={editContent}
              onChange={(e) => {
                setEditContent(e.target.value);
                if (editError && parseMcpJson(e.target.value).valid) setEditError("");
              }}
              placeholder="请输入有效的 JSON 格式"
            />
          </div>
          {editError && <div className="mcp-config__json-error"><JsonErrorIcon /><span>{editError}</span></div>}
        </div>
      </Modal>
      <Modal
        open={deleteVisible}
        mode="confirm"
        title="确定删除该MCP服务吗？"
        message="删除MCP服务后将无法恢复，是否继续删除？"
        confirmText="删除"
        cancelText="取消"
        onConfirm={() => void confirmDelete()}
        onCancel={() => { setDeleteVisible(false); setDeleteName(""); }}
        onClose={() => { setDeleteVisible(false); setDeleteName(""); }}
      />
      {toast && <div className="mcp-config__toast">{toast}</div>}
    </div>
  );
}
