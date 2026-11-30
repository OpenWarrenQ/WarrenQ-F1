// 聚粒不足提示（对标源 `ui/.../chat-common/error-badge.ts` 余额徽标单态）。
// 单态：仅提示“额度已用尽、对话已保留”+“去充值”（与用量管理同跳转）；无活动判断。
import { Button } from "../../shared/ui-kit/Button";
import { INSUFFICIENT_BALANCE_COPY } from "../../shared/lib/balanceError";
import { useRecharge } from "../../entities/usage/recharge";

export function InsufficientBalanceNotice({ text }: { text?: string }) {
  const { canRecharge, openRecharge } = useRecharge();

  return (
    <div className="chat-page__sys chat-page__sys--balance">
      <span>{text && text.trim() ? text.trim() : INSUFFICIENT_BALANCE_COPY}</span>
      <Button type="link" disabled={!canRecharge} onClick={openRecharge}>
        去充值
      </Button>
    </div>
  );
}
