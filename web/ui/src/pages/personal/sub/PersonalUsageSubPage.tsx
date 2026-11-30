// personal 子页：用量管理（React 重写，对标新版 Vue `personal-center-usage-management`）。
// 版式：页头（标题+说明+充值+总览问号）+ 三模块（总览/活动赠送/增购，各带查看详情弹窗）+ 明细（分段器+新列+带总数/尺码/跳页分页）。
// 接口：概览 `GET /points/overview` + 明细 `POST /points/consume/page{model:{timeRange},page:{current,pageSize}}`（MyBatis-Plus 口径）。
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchUsageDetails, fetchUsageOverview } from "../../../entities/usage/api";
import {
  formatUsageTime,
  type UsageDateRange,
  type UsageDetailEntry,
  type UsageOverview,
} from "../../../entities/usage/types";
import { getExplicitToken, requestJson, subscribeExplicitToken } from "../../../shared/lib/io";
import { buildRechargeUrl, openRechargeUrl } from "../../../entities/usage/recharge";
import { Button } from "../../../shared/ui-kit/Button";
import { Loading } from "../../../shared/ui-kit/Loading";
import { Tooltip } from "../../../shared/ui-kit/Tooltip";
import { UsageRangeSegmented } from "../components/UsageRangeSegmented";
import { UsagePagination } from "../components/UsagePagination";
import { GiftDetailModal, PurchasedDetailModal } from "../components/UsageDetailModals";
import "../usage-management.css";

function pointPercentage(overview: UsageOverview, type: "usage" | "consume" | "purchased"): number {
  let m = 0;
  let d = 0;
  if (type === "usage") {
    m = overview.totalConsumePoints;
    d = overview.totalPoints;
  } else if (type === "consume") {
    m = overview.activityGiftConsumePoints;
    d = overview.activityGiftPoints;
  } else {
    m = overview.purchasedConsumePoints;
    d = overview.purchasedPoints;
  }
  if (!m || !d) return 0;
  return Math.round((m / d) * 100);
}

export function PersonalUsageSubPage() {
  const [overview, setOverview] = useState<UsageOverview | null>(null);
  const [details, setDetails] = useState<UsageDetailEntry[]>([]);
  const [range, setRange] = useState<UsageDateRange>("24h");
  const [current, setCurrent] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [giftOpen, setGiftOpen] = useState(false);
  const [purchasedOpen, setPurchasedOpen] = useState(false);
  const [frontBase, setFrontBase] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(() => getExplicitToken());
  const reqId = useRef(0);

  useEffect(() => subscribeExplicitToken(setToken), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cfg = await requestJson<{ gildataFrontBase?: string | null }>("GET", "/api/config");
        if (!cancelled && typeof cfg.gildataFrontBase === "string") setFrontBase(cfg.gildataFrontBase);
      } catch {
        // 忽略：回退按生产域名拼充值链接。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadDetails = useCallback(async (r: UsageDateRange, p: number, s: number, myId: number) => {
    setDetailLoading(true);
    try {
      const res = await fetchUsageDetails(r, p, s);
      if (reqId.current !== myId) return;
      setDetails(res.rows);
      setTotal(res.total);
    } catch (e) {
      if (reqId.current !== myId) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (reqId.current === myId) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const myId = ++reqId.current;
    void (async () => {
      try {
        const ov = await fetchUsageOverview();
        if (cancelled || reqId.current !== myId) return;
        setOverview(ov);
        setError(null);
        await loadDetails("24h", 1, 10, myId);
      } catch (e) {
        if (!cancelled && reqId.current === myId) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled && reqId.current === myId) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDetails]);

  const handleRange = (r: UsageDateRange): void => {
    if (r === range) return;
    setRange(r);
    setCurrent(1);
    const myId = ++reqId.current;
    void loadDetails(r, 1, pageSize, myId);
  };

  const handlePage = (p: number, s: number): void => {
    setCurrent(p);
    setPageSize(s);
    const myId = ++reqId.current;
    void loadDetails(range, p, s, myId);
  };

  const handleRecharge = (): void => {
    if (!token) return;
    openRechargeUrl(buildRechargeUrl(frontBase, token));
  };

  if (loading) {
    return (
      <div className="usage-management">
        <div className="usage-management__header">
          <h2 className="usage-management__title">用量管理</h2>
        </div>
        <div className="usage-management__loading">
          <Loading text="加载中…" />
        </div>
      </div>
    );
  }

  if (error && !overview) {
    return (
      <div className="usage-management">
        <div className="usage-management__header">
          <h2 className="usage-management__title">用量管理</h2>
        </div>
        <div className="usage-management__empty">
          <p className="usage-management__empty-text">加载失败：{error}（需先登录且配置 GILDATA_BASE_URL）</p>
        </div>
      </div>
    );
  }

  return (
    <div className="usage-management">
      <div className="usage-management__header">
        <div className="usage-management__header-left">
          <h2 className="usage-management__title">用量管理</h2>
          <p className="usage-management__subtitle">查看您的聚粒使用情况和消费明细。</p>
        </div>
        <Button type="primary" disabled={!token} onClick={handleRecharge}>
          充值聚粒
        </Button>
      </div>
      <div className="usage-management__content">
        {overview && (
          <>
            <div className="usage-management-module">
              <div className="usage-management__usage-container">
                <div className="usage-management__usage-label">
                  <p className="usage-management__usage-title">
                    <span>用量总览</span>
                    <Tooltip
                      content="当前有效聚粒消耗进度，有效累计消耗/有效总额度，不含已过期聚粒。"
                      placement="top"
                    >
                      <span className="usage-management__question-icon" aria-label="用量说明">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                          <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.2" />
                          <path d="M8 7.2V11" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                          <circle cx="8" cy="5" r="0.8" fill="currentColor" />
                        </svg>
                      </span>
                    </Tooltip>
                  </p>
                  <span className="sub-title">优先消耗活动赠送聚粒</span>
                </div>
                <div className="usage-management__progress-bar">
                  <div className="usage-management__progress-bg">
                    <div className="usage-management__progress-fill" style={{ width: `${pointPercentage(overview, "usage")}%` }} />
                  </div>
                </div>
              </div>
              <div className="usage-management__credits-container">
                <div className="usage-management__credits-info">
                  <span className="usage-management__credits-value">{overview.totalConsumePoints.toLocaleString()}</span>
                  <span className="usage-management__credits-total">/ {overview.totalPoints.toLocaleString()}</span>
                </div>
                <div className="usage-management__credits-label">
                  <p className="usage-management__credits-title">{overview.totalLeftPoints.toLocaleString()} 剩余</p>
                </div>
              </div>
            </div>
            <div className="usage-management-module">
              <div className="usage-management__usage-container">
                <div className="usage-management__usage-label">
                  <p className="usage-management__usage-title">活动赠送聚粒</p>
                  <span className="sub-title">
                    活动赠送聚粒到期后自动失效，请在有效期内使用
                    <span className="usage-management__detail-link" onClick={() => setGiftOpen(true)}>
                      查看详情
                    </span>
                  </span>
                </div>
                <div className="usage-management__progress-bar">
                  <div className="usage-management__progress-bg">
                    <div
                      className="usage-management__progress-fill"
                      style={{ width: `${pointPercentage(overview, "consume")}%` }}
                    />
                  </div>
                </div>
              </div>
              <div className="usage-management__credits-container">
                <div className="usage-management__credits-info">
                  <span className="usage-management__credits-value">
                    {overview.activityGiftConsumePoints.toLocaleString()}
                  </span>
                  <span className="usage-management__credits-total">/ {overview.activityGiftPoints.toLocaleString()}</span>
                </div>
                <div className="usage-management__credits-label">
                  <p className="usage-management__credits-title">{overview.activityGiftLeftPoints.toLocaleString()}剩余</p>
                </div>
              </div>
            </div>
            <div className="usage-management-module">
              <div className="usage-management__usage-container">
                <div className="usage-management__usage-label">
                  <p className="usage-management__usage-title">增购聚粒</p>
                  <span className="sub-title">
                    <span className="usage-management__detail-link" onClick={() => setPurchasedOpen(true)}>
                      查看详情
                    </span>
                  </span>
                </div>
                <div className="usage-management__progress-bar">
                  <div className="usage-management__progress-bg">
                    <div
                      className="usage-management__progress-fill"
                      style={{ width: `${pointPercentage(overview, "purchased")}%` }}
                    />
                  </div>
                </div>
              </div>
              <div className="usage-management__credits-container">
                <div className="usage-management__credits-info">
                  <span className="usage-management__credits-value">
                    {overview.purchasedConsumePoints.toLocaleString()}
                  </span>
                  <span className="usage-management__credits-total">/ {overview.purchasedPoints.toLocaleString()}</span>
                </div>
                <div className="usage-management__credits-label">
                  <p className="usage-management__credits-title">{overview.purchasedLeftPoints.toLocaleString()}剩余</p>
                </div>
              </div>
            </div>
          </>
        )}
        <div className="usage-management__details-container">
          <div className="usage-management__details-header">
            <h3 className="usage-management__details-title">用量明细</h3>
            <UsageRangeSegmented value={range} onChange={handleRange} />
          </div>
          <div className="usage-management-table">
            <table className="usage-table">
              <thead>
                <tr className="usage-table__header">
                  <th className="usage-table__cell usage-table__cell--id">Task ID</th>
                  <th className="usage-table__cell usage-table__cell--credits">聚粒消耗</th>
                  <th className="usage-table__cell usage-table__cell--time">创建时间</th>
                  <th className="usage-table__cell usage-table__cell--time">更新时间</th>
                </tr>
              </thead>
              {detailLoading ? (
                <tbody>
                  <tr>
                    <td colSpan={4} className="usage-table__empty">
                      <Loading text="加载中…" />
                    </td>
                  </tr>
                </tbody>
              ) : details.length === 0 ? (
                <tbody>
                  <tr>
                    <td colSpan={4} className="usage-table__empty">
                      <p>暂无用量明细</p>
                    </td>
                  </tr>
                </tbody>
              ) : (
                <tbody className="usage-table__body">
                  {details.map((d) => (
                    <tr key={`${range}-${current}-${d.questionId}`} className="usage-table__row">
                      <td className="usage-table__cell usage-table__cell--id" title={d.questionId}>
                        {d.questionId}
                      </td>
                      <td className="usage-table__cell usage-table__cell--credits">{d.pointsConsume}</td>
                      <td className="usage-table__cell usage-table__cell--time">
                        {formatUsageTime(d.questionStartTime)}
                      </td>
                      <td className="usage-table__cell usage-table__cell--time">
                        {formatUsageTime(d.questionEndTime)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          </div>
          <div className="pagination">
            <UsagePagination current={current} pageSize={pageSize} total={total} onChange={handlePage} />
          </div>
          {error && <p className="usage-management__empty-text">明细加载失败：{error}</p>}
        </div>
      </div>
      <GiftDetailModal open={giftOpen} onClose={() => setGiftOpen(false)} />
      <PurchasedDetailModal open={purchasedOpen} onClose={() => setPurchasedOpen(false)} />
    </div>
  );
}
