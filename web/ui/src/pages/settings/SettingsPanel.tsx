import { useEffect, useMemo, useState } from "react";
import { fetchConfig, fetchModels, fetchRequirements } from "../../api/xiaoq";
import { PERMISSION_PRESETS, legacyToPresetId, permissionPresetById } from "../../api/xiaoq";
import { DropdownSelect } from "../../shared/ui-kit/DropdownSelect";
import { XIAOQ_WS_URL, field } from "../../api/types";
import type { ModelItem } from "../../api/types";
import { openLogin } from "../../app/routing";
import { useWebStore } from "../../app/store";

export function SettingsPanel() {
  const { preferredModel, setPreferredModel, preferredSandbox, setPreferredSandbox, preferredApprovalPolicy, setPreferredApprovalPolicy, preferredPreset, setPreferredPreset } = useWebStore();
  const [config, setConfig] = useState<Record<string, unknown>>({});
  const [models, setModels] = useState<ModelItem[]>([]);
  const [requirements, setRequirements] = useState<Record<string, unknown>>({});
  const [live, setLive] = useState(false);

  useEffect(() => {
    void (async () => {
      const c = await fetchConfig();
      const m = await fetchModels();
      const r = await fetchRequirements();
      setConfig(c.data);
      setModels(m.items);
      setRequirements(r.data);
      setLive(c.live || m.live);
      if (!preferredModel) {
        const def = m.items.find((x) => x.isDefault);
        if (def) setPreferredModel(def.id);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "—" : JSON.stringify(v));
  const presetItems = useMemo(
    () =>
      PERMISSION_PRESETS.map((p) => ({
        id: p.id,
        label: p.label,
        description: p.description,
        meta: p.meta,
      })),
    [],
  );
  const activePresetId = preferredPreset ?? legacyToPresetId(preferredSandbox, preferredApprovalPolicy);
  const activePreset = permissionPresetById(activePresetId);

  return (
    <div className="panel">
      <h3>设置 {!live && <span className="badge">mock</span>}</h3>
      <div className="muted">config/read · model/list · configRequirements/read（完整版可写新建对话默认值）</div>
      {!live && (
        <div className="error">
          未连接 app-server（mock 展示）。请用 web-dev.bat/sh 启动完整后端后再用，否则工具面不全。
        </div>
      )}
      <div className="card">
        <b>连接</b>
        <div className="muted">WS: {XIAOQ_WS_URL}</div>
        <div className="muted">状态: {live ? "已连接 app-server" : "未连接（mock 展示）"}</div>
      </div>
      <div className="card">
        <b>新建对话默认模型（后续 turn 可在顶部再切）</b>
        {models.length > 0 ? (
          <select value={preferredModel ?? str(config.model) ?? ""} onChange={(e) => setPreferredModel(e.target.value || null)}>
            <option value="">服务端默认</option>
            {models.slice(0, 100).map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
                {m.isDefault ? "（默认）" : ""}
              </option>
            ))}
          </select>
        ) : (
          <div className="muted">{str(config.model) ?? "模型加载中…"}</div>
        )}
      </div>
      <div className="card">
        <b>新建对话默认权限等级</b>
        <div className="muted">一个中文选项，实际透传沙箱 + 审批两个参数；hover 每项看详情</div>
        <DropdownSelect
          items={presetItems}
          value={activePresetId}
          panelWidth="360px"
          searchable={false}
          onChange={(d) => {
            const next = permissionPresetById(d.value);
            setPreferredPreset(next.id);
            setPreferredSandbox(next.sandbox);
            setPreferredApprovalPolicy(next.approvalPolicy);
          }}
        />
        <div className="muted">当前：{activePreset.label}（{activePreset.sandbox} / {activePreset.approvalPolicy}）</div>
        <div className="muted">审批 / 沙箱（服务端当前值，只读参考）</div>
        <div className="muted">approval: {str(field(config, "approvalPolicy", "approval_policy") ?? field(config, "approvals"))}</div>
        <div className="muted">sandbox: {str(field(config, "sandbox"))}</div>
      </div>
      <div className="card">
        <b>服务端允许值（configRequirements）</b>
        <pre className="muted">{Object.keys(requirements).length > 0 ? JSON.stringify(requirements, null, 2).slice(0, 2000) : "未加载"}</pre>
      </div>
      <div className="card">
        <b>登录</b>
        <div className="muted">WarrenQ 账号登录（未登录或登录失效会自动跳到登录页）</div>
        <div className="btn-row">
          <button type="button" onClick={openLogin}>
            打开登录
          </button>
        </div>
      </div>
    </div>
  );
}
