// personal 子页：登录日志（React 重写，对标源 login-logs.ts：标题+表格+空态+状态pill+日期筛选+分页）。
// 样式原样复用源 logsStyle（见 login-logs.css），类名/DOM 不变，不省略。
// 说明：源 render() 中日期区与分页器被注释未渲染，但状态/逻辑完整；本页将其启用（同一样式类），与源逻辑对齐。
import { useEffect, useMemo, useState } from "react";
import { fetchLoginLogs } from "../../../entities/loginlog/api";
import { formatLoginTime, type LoginLogEntry } from "../../../entities/loginlog/types";
import "../login-logs.css";

function defaultRange(): { startDate: string; endDate: string } {
  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - 29);
  const fmt = (d: Date): string => {
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  };
  return { startDate: fmt(start), endDate: fmt(end) };
}

export function PersonalLoginLogsSubPage() {
  const [logs, setLogs] = useState<LoginLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState(defaultRange);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 40;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchLoginLogs();
        if (!cancelled) {
          setLogs(res.list);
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

  const filtered = useMemo(() => {
    return logs.filter((l) => {
      if (!l.loginTimeMs) return true;
      const d = new Date(l.loginTimeMs);
      const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (dateRange.startDate && s < dateRange.startDate) return false;
      if (dateRange.endDate && s > dateRange.endDate) return false;
      return true;
    });
  }, [logs, dateRange]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageLogs = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const handleQuery = (): void => {
    setCurrentPage(1);
  };

  const handleReset = (): void => {
    setDateRange(defaultRange());
    setCurrentPage(1);
  };

  return (
    <div className="login-logs">
      <div className="login-logs__header">
        <h2 className="login-logs__title">登录日志</h2>
        <div className="login-logs__header-right">
          <div className="login-logs__date-range">
            <input
              type="date"
              className="login-logs__date-input"
              value={dateRange.startDate}
              max={dateRange.endDate}
              onChange={(e) => setDateRange((prev) => ({ ...prev, startDate: e.target.value }))}
            />
            <span className="login-logs__date-separator">至</span>
            <input
              type="date"
              className="login-logs__date-input"
              value={dateRange.endDate}
              min={dateRange.startDate}
              onChange={(e) => setDateRange((prev) => ({ ...prev, endDate: e.target.value }))}
            />
            <button type="button" className="login-logs__reset-btn" onClick={handleQuery}>查询</button>
            <button type="button" className="login-logs__reset-btn" onClick={handleReset}>重置</button>
          </div>
        </div>
      </div>
      <div className="login-logs__content">
        {loading ? (
          <div className="login-logs__loading">加载中…</div>
        ) : error ? (
          <div className="login-logs__empty">
            <p className="login-logs__empty-text">加载失败：{error}（需先登录且配置 GILDATA_BASE_URL）</p>
          </div>
        ) : (
          <>
            <table className="login-logs__table">
              <thead>
                <tr className="login-logs__table-header">
                  <th className="login-logs__table-cell login-logs__table-cell--time">登录时间</th>
                  <th className="login-logs__table-cell login-logs__table-cell--ip">IP地址</th>
                  <th className="login-logs__table-cell login-logs__table-cell--result">登录结果</th>
                </tr>
              </thead>
              {pageLogs.length === 0 ? (
                <tbody>
                  <tr>
                    <td colSpan={3}>
                      <div className="login-logs__empty">
                        <div className="login-logs__empty-icon">
                          <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <circle cx="24" cy="24" r="20" fill="#E6E8EB" />
                            <path d="M24 14V24M24 30H24.01" stroke="#8E9091" strokeWidth="3" strokeLinecap="round" />
                          </svg>
                        </div>
                        <p className="login-logs__empty-text">暂无登录记录</p>
                      </div>
                    </td>
                  </tr>
                </tbody>
              ) : (
                <tbody className="login-logs__table-body">
                  {pageLogs.map((log, i) => (
                    <tr key={`${log.loginTimeMs}-${i}`} className="login-logs__table-row">
                      <td className="login-logs__table-cell login-logs__table-cell--time">{formatLoginTime(log.loginTimeMs)}</td>
                      <td className="login-logs__table-cell login-logs__table-cell--ip">{log.loginIp}</td>
                      <td className="login-logs__table-cell login-logs__table-cell--result">
                        <span className={`login-logs__status login-logs__status--${log.loginStatus === 200 ? "success" : "failure"}`}>
                          {log.loginStatus === 200 ? "成功" : "失败"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
            <div className="login-logs__pagination">
              <button
                type="button"
                className={`login-logs__page-nav-btn${currentPage === 1 ? " disabled" : ""}`}
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >上一页</button>
              <span className="login-logs__page-info">{currentPage} / {totalPages}</span>
              <button
                type="button"
                className={`login-logs__page-nav-btn${currentPage >= totalPages ? " disabled" : ""}`}
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >下一页</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
