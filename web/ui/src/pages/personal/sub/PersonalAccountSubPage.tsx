// personal 子页：账号信息（真页：POST sysUser/self，复用现有登录 token）。
// 说明：源 personal-center/index.ts 中 account-info 走 iframe（`${GILDATA_FRONT_BASE_URL}/.../#/account-settings`，外部前端内容，不在本仓库），
// 目标按迁移契约（06 §5 不移植私有协议、走 小Q 侧等价能力）用原生真页对接 `platform/sysUser/self`，非省略。
// 样式走 personal 壳 + 行列表（对标源容器语义），字段经 entities/account 归一。
import { useEffect, useState } from "react";
import { fetchAccountInfo } from "../../../entities/account/api";
import type { AccountInfo } from "../../../entities/account/types";

export function PersonalAccountSubPage() {
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await fetchAccountInfo();
        if (!cancelled) {
          setInfo(data);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="usage-management">
      <div className="usage-management__header">
        <h2 className="usage-management__title">账号信息</h2>
      </div>
      <div className="usage-management__content">
        {loading ? (
          <div className="usage-management__loading">加载中…</div>
        ) : error || !info ? (
          <div className="usage-management__empty">
            <p className="usage-management__empty-text">加载失败：{error ?? "暂无账号信息"}（需先登录且配置 GILDATA_BASE_URL）</p>
          </div>
        ) : (
          <div className="usage-management-module">
            <div className="usage-management__usage-container">
              <div className="usage-management__usage-label">
                <p className="usage-management__usage-title">{info.userName || "--"}</p>
                <span className="sub-title">当前登录账号（platform/sysUser/self）</span>
              </div>
            </div>
            <div className="usage-management__credits-container">
              <div className="usage-management__credits-info">
                <span className="usage-management__credits-value">{info.userId}</span>
              </div>
              <div className="usage-management__credits-label">
                <p className="usage-management__credits-title">用户 ID</p>
              </div>
            </div>
            <div className="usage-management__credits-container">
              <div className="usage-management__credits-info">
                <span className="usage-management__credits-value">{info.tenantId}</span>
              </div>
              <div className="usage-management__credits-label">
                <p className="usage-management__credits-title">租户 ID{info.tenantCode ? ` · ${info.tenantCode}` : ""}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
