// 聚粒不足识别（对标源 `ui/src/ui/utils/error-message-map.ts:isInsufficientBalanceError`）。
// 命中：网关欠费固定 `code=100019`，或顶层 message 含 `余额不足/聚粒不足`，或英文 `insufficient+balance`。
export const INSUFFICIENT_BALANCE_COPY =
  "您的聚粒额度已用尽，当前对话已自动保留，恢复额度后可继续。";

function normalizeText(text: string): string {
  return text.toLowerCase();
}

/** 是否为聚粒不足业务错误：原始载荷或转写后文案均可判（大小写不敏感）。 */
export function isInsufficientBalanceText(text: string | null | undefined): boolean {
  if (!text) return false;
  const lower = normalizeText(text);
  return (
    lower.includes("100019") ||
    lower.includes("余额不足") ||
    lower.includes("聚粒不足") ||
    (lower.includes("insufficient") && lower.includes("balance"))
  );
}
