// 飞书配置弹窗：App ID + App Secret 注册（直调 tenant_access_token 校验）+ 账号列表/解绑。
// 后端：POST/GET/DELETE /api/channels/feishu/accounts。secret 永不下发。
// 事件订阅需在飞书开放平台选“长连接模式”并订阅 im.message.receive_v1。
import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteFeishuAccount,
  fetchFeishuAccounts,
  postFeishuAccount,
} from "../../entities/channel/api";
import type { FeishuAccount } from "../../entities/channel/types";
import "./channel-bind.css";

export function FeishuBindDialog({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged: (accounts: FeishuAccount[]) => void;
}) {
  const [accounts, setAccounts] = useState<FeishuAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [appId, setAppId] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState("");
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  }, [onChanged]);
  const fetchingRef = useRef(false);

  const refreshAccounts = useCallback(async () => {
    if (fetchingRef.current) return [];
    fetchingRef.current = true;
    try {
      const list = await fetchFeishuAccounts();
      if (!mounted.current) return list;
      setAccounts((prev) => {
        const sig = (xs: FeishuAccount[]) => xs.map((x) => x.accountId).join(",");
        return sig(prev) === sig(list) && prev.length === list.length ? prev : list;
      });
      onChangedRef.current(list);
      return list;
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
      return [];
    } finally {
      fetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      await refreshAccounts();
      if (mounted.current) setLoading(false);
    })();
    // 仅首挂载拉一次；后续由注册/解绑显式刷新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRegister() {
    if (saving) return;
    setError(null);
    setInfo("");
    if (!appId.trim() || !appSecret.trim()) {
      setError("请填写 App ID 与 App Secret。");
      return;
    }
    setSaving(true);
    try {
      await postFeishuAccount(appId.trim(), appSecret.trim());
      if (!mounted.current) return;
      setAppSecret("");
      setInfo("已连接飞书，WS 长连接已启动（事件订阅请选长连接模式）。");
      await refreshAccounts();
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  async function handleDelete(accountId: string) {
    setError(null);
    try {
      await deleteFeishuAccount(accountId);
      setInfo(`已解绑飞书账号 ${accountId}。`);
      await refreshAccounts();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="channel-register-dialog__backdrop" onClick={onClose}>
      <div className="channel-register-dialog" onClick={(e) => e.stopPropagation()}>
        <h3>飞书集成</h3>
        <div className="muted">
          填应用凭证完成校验并启动 WS 长连接（收消息自动回复，真发送 interactive 卡片）。
          事件订阅请选择“长连接模式”并订阅 im.message.receive_v1；secret 只存服务端。
        </div>
        {loading ? (
          <div className="muted">加载中…</div>
        ) : (
          <>
            <label>
              App ID
              <input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="cli_xxxxxxxxxxxxxxxx" />
            </label>
            <label>
              App Secret
              <input
                type="password"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                placeholder="应用密钥（开发者后台获取）"
              />
            </label>
            {accounts.length > 0 && (
              <div className="channel-register-dialog__accounts">
                {accounts.map((a) => (
                  <div key={a.accountId} className="channel-register-dialog__account-row">
                    <span>{a.appId ?? a.accountId}</span>
                    <button type="button" onClick={() => void handleDelete(a.accountId)}>
                      解绑
                    </button>
                  </div>
                ))}
              </div>
            )}
            {error && <div className="error">{error}</div>}
            {info && <div className="channel-register-dialog__reply">{info}</div>}
          </>
        )}
        <div className="channel-register-dialog__actions">
          <button type="button" onClick={onClose}>
            关闭
          </button>
          <button type="button" className="primary" disabled={saving || loading} onClick={handleRegister}>
            {saving ? "校验连接中…" : "连接飞书"}
          </button>
        </div>
      </div>
    </div>
  );
}
