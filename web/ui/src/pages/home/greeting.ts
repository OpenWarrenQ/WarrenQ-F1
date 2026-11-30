/*
 * @Description: 
 * @Version: 1.0
 * @Autor: codercao
 * @Date: 2026-09-11 16:18:52
 * @LastEditors: codercao
 * @LastEditTime: 2026-09-11 16:29:51
 */
/**
 * 从 workspace 根 USER.md 内容中解析用户称呼。
 * 匹配 `- **称呼**：<值>`（兼容英文冒号、* 或 - 列表符）。
 * 无字段、值为空或内容为空时返回 null（调用方保持默认问候语）。
 * 模板占位值和默认名（如「您（可直接修改…）」/「Simon」）视为未设置，同样返回 null。
 */

// 视为「称呼为空」的模板/默认值
const EMPTY_NAME_VALUES = new Set([
  "您（可直接修改，或通过对话说「完善设置」更改）",
   "您(可直接修改，或通过对话说「完善设置」更改)",
   "您",
  "Simon",
  "（可直接修改，或通过对话说「完善设置」更改）",
  "(可直接修改，或通过对话说「完善设置」更改)",
]);

export function parseGreetingName(content: string | null | undefined): string | null {
  if (!content) return null;
  // 冒号后只吃同一行内的空白（\s 会吞掉换行符，导致空值时回溯捕获下一行内容）
  const match = content.match(/[-*]\s*\*\*称呼\*\*[：:][^\S\r\n]*(.*)$/m);
  let value = match?.[1]?.trim();
  // 先判模板占位值（如「您（可直接修改…）」），避免先截括号导致占位值被误判为有效称呼
  if (!value || EMPTY_NAME_VALUES.has(value)) return null;
  // 截掉括号及括号内内容（如「老王(xxx)」→「老王」），避免昵称被备注污染
  const parenIndex = value.search(/[（(]/);
  if (parenIndex >= 0) {
    value = value.slice(0, parenIndex).trim();
  }
  if (!value) return null;
  return value;
}
