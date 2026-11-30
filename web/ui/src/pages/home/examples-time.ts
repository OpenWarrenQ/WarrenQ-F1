import type { SceneGroupKey } from "./examples-data.ts";

/**
 * 中国股市开盘时间驱动的时段判定（纯函数，可单测）。
 *
 * 按 PRD §3.2.4 与用户要求「中国股票开盘时间」：
 * - 盘前  07:00-09:00
 * - 盘中  09:00-11:30（上午盘）、11:30-13:00（午间）、13:00-15:00（下午盘）
 *   上/下午盘展示相同场景，午间独立
 * - 盘后  15:00-17:30
 * - 晚间  17:30-次日 07:00
 *
 * 采用本地时间（Asia/Shanghai 宿主时区）；边界含起点不含终点，
 * 与 PRD 表格一致。
 */

export function getSceneGroupKeyForDate(date: Date): SceneGroupKey {
  const minutes = date.getHours() * 60 + date.getMinutes();
  // 盘前
  if (minutes >= 7 * 60 && minutes < 9 * 60) {
    return "pre";
  }
  // 盘中-上午盘
  if (minutes >= 9 * 60 && minutes < 11 * 60 + 30) {
    return "intraday-morning";
  }
  // 盘中-午间
  if (minutes >= 11 * 60 + 30 && minutes < 13 * 60) {
    return "intraday-noon";
  }
  // 盘中-下午盘
  if (minutes >= 13 * 60 && minutes < 15 * 60) {
    return "intraday-afternoon";
  }
  // 盘后
  if (minutes >= 15 * 60 && minutes < 17 * 60 + 30) {
    return "post";
  }
  // 晚间（含 00:00-07:00）
  return "evening";
}

/** 将 SceneGroupKey 映射到显示标签（盘前/盘中/盘后/晚间/休市）。 */
export function tagLabelForGroup(key: SceneGroupKey): string {
  switch (key) {
    case "pre":
      return "盘前";
    case "intraday-morning":
    case "intraday-noon":
    case "intraday-afternoon":
      return "盘中";
    case "post":
      return "盘后";
    case "evening":
      return "晚间";
    case "closed":
      return "休市";
  }
}

/**
 * 随机取 N 个不重复问题（Fisher-Yates）。
 * questions 为空时返回空数组；count > length 时返回全部洗牌后结果。
 */
export function pickRandomQuestions(
  questions: readonly string[],
  count: number,
): string[] {
  if (questions.length === 0 || count <= 0) {
    return [];
  }
  const shuffled = [...questions];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffled[i]!;
    shuffled[i] = shuffled[j]!;
    shuffled[j] = tmp;
  }
  return shuffled.slice(0, Math.min(count, shuffled.length));
}
