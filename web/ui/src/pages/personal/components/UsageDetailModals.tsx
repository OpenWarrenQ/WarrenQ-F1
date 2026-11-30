// 用量页局部：活动赠送详情 + 增购详情双弹窗（参照新版 GiftDetailModal/PurchasedDetailModal）。
// 复用公共 Modal，表格用新版 `.gift-detail-table/.purchased-detail-table` 口径，失效/退款行置灰。

import { useCallback, useEffect, useState } from "react";
import { Modal } from "../../../shared/ui-kit/Modal";
import {
  fetchGiftSelfList,
  fetchPurchasedSelfList,
  formatGiftDate,
} from "../../../entities/gift/api";
import type { GiftDetailEntry } from "../../../entities/gift/types";
import { UsagePagination } from "./UsagePagination";

function DetailTable({
  rows,
  loading,
  grayed,
  dateTitle,
}: {
  rows: GiftDetailEntry[];
  loading: boolean;
  grayed: (r: GiftDetailEntry) => boolean;
  dateTitle: string;
}) {
  const cls = dateTitle === "到期日" ? "purchased-detail-table" : "gift-detail-table";
  if (loading) {
    return (
      <div className={`${cls}__empty`}>
        <p>加载中…</p>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className={`${cls}__empty`}>
        <p>暂无记录</p>
      </div>
    );
  }
  return (
    <table className={cls}>
      <thead>
        <tr>
          <th className={`${cls}__cell ${cls}__cell--name`}>名称</th>
          <th className={`${cls}__cell ${cls}__cell--points`}>聚粒数量</th>
          <th className={`${cls}__cell ${cls}__cell--time`}>到账时间</th>
          <th className={`${cls}__cell ${cls}__cell--time`}>{dateTitle}</th>
          <th className={`${cls}__cell ${cls}__cell--status`}>状态</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.taskName}-${r.sendTime}-${i}`} className={grayed(r) ? `${cls}__row--muted` : undefined}>
            <td className={`${cls}__cell ${cls}__cell--name`} title={r.taskName}>
              {r.taskName || "—"}
            </td>
            <td className={`${cls}__cell ${cls}__cell--points`}>{r.points}</td>
            <td className={`${cls}__cell ${cls}__cell--time`}>{formatGiftDate(r.sendTime)}</td>
            <td className={`${cls}__cell ${cls}__cell--time`}>{formatGiftDate(r.expireTime)}</td>
            <td className={`${cls}__cell ${cls}__cell--status`}>{r.statusName || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function useGiftPage(open: boolean, loader: (p: number, s: number) => Promise<{ records: GiftDetailEntry[]; total: number }>) {
  const [rows, setRows] = useState<GiftDetailEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [current, setCurrent] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (p: number, s: number) => {
      setLoading(true);
      try {
        const res = await loader(p, s);
        setRows(res.records);
        setTotal(res.total);
        setCurrent(p);
        setPageSize(s);
      } catch {
        setRows([]);
        setTotal(0);
      } finally {
        setLoading(false);
      }
    },
    [loader],
  );

  useEffect(() => {
    if (open) {
      setCurrent(1);
      setPageSize(10);
      void load(1, 10);
    }
  }, [open, load]);

  return { rows, total, current, pageSize, loading, load };
}

export function GiftDetailModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { rows, total, current, pageSize, loading, load } = useGiftPage(
    open,
    useCallback((p: number, s: number) => fetchGiftSelfList(p, s), []),
  );
  return (
    <Modal
      open={open}
      title="活动赠送聚粒详情"
      width="720px"
      footer={<></>}
      showCloseButton
      onCancel={onClose}
      onClose={onClose}
      className="gift-detail-modal"
    >
      <div className="gift-detail-modal__table-wrap">
        <DetailTable rows={rows} loading={loading} dateTitle="过期时间" grayed={(r) => r.statusName === "已失效"} />
      </div>
      <div className="gift-detail-modal__pagination">
        <UsagePagination
          current={current}
          pageSize={pageSize}
          total={total}
          onChange={(p, s) => {
            void load(p, s);
          }}
        />
      </div>
    </Modal>
  );
}

const PURCHASED_MUTED = new Set(["已退款", "已失效", "退款中"]);

export function PurchasedDetailModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { rows, total, current, pageSize, loading, load } = useGiftPage(
    open,
    useCallback((p: number, s: number) => fetchPurchasedSelfList(p, s), []),
  );
  return (
    <Modal
      open={open}
      title="增购聚粒详情"
      width="720px"
      footer={<></>}
      showCloseButton
      onCancel={onClose}
      onClose={onClose}
      className="purchased-detail-modal"
    >
      <div className="purchased-detail-modal__table-wrap">
        <DetailTable
          rows={rows}
          loading={loading}
          dateTitle="到期日"
          grayed={(r) => PURCHASED_MUTED.has(r.statusName)}
        />
      </div>
      <div className="purchased-detail-modal__pagination">
        <UsagePagination
          current={current}
          pageSize={pageSize}
          total={total}
          onChange={(p, s) => {
            void load(p, s);
          }}
        />
      </div>
    </Modal>
  );
}
