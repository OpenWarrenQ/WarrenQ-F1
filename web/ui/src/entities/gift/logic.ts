// 活动问卷纯逻辑（DOM 无关，可单测）：对源 `survey-logic.ts` 逐字移植，
// 仅 import 改到本地 `./types`。显示条件求值、实际提交值、限选、校验、提交组装，
// 与后端 `GiftFieldConditionUtil` 同口径。

import type { GiftField, GiftForm } from "./types";

export type GiftAnswers = Record<string, unknown>;
export type GiftOtherText = Record<string, string>;
export type GiftErrors = Record<string, true | string>;

/** 手写内容兜底最大长度（字段配置 maxLength 优先）。 */
export const OTHER_MAX_LENGTH = 1000;

/** 字段配置的手写长度，未配置时使用兜底值。 */
export function otherLimit(f: GiftField): number {
  const n = Number(f?.maxLength);
  return n > 0 ? n : OTHER_MAX_LENGTH;
}

export function isEmpty(v: unknown): boolean {
  return (
    v === null ||
    v === undefined ||
    (typeof v === "string" && v.trim() === "") ||
    (Array.isArray(v) && v.length === 0)
  );
}

export function isChoice(t: unknown): boolean {
  return t === "select" || t === "multiselect" || t === "radio" || t === "checkbox";
}

export function isMultiChoice(t: unknown): boolean {
  return t === "multiselect" || t === "checkbox";
}

/** 选择题与 NPS 不在题面后显示题型标签（与原型一致）。 */
export function showTypeLabel(t: unknown): boolean {
  return !isChoice(t) && t !== "nps";
}

export function typeLabel(t: unknown): string {
  return (
    (
      {
        int: "整数",
        long: "长整数",
        decimal: "数值",
        string: "单行文本",
        text: "多行文本",
        select: "单选下拉",
        multiselect: "多选下拉",
        radio: "单选列表",
        checkbox: "多选列表",
        nps: "NPS 评分",
      } as Record<string, string>
    )[String(t)] ?? String(t)
  );
}

/** 横向布局（optionLayout === 2）。 */
export function isHorizontalLayout(f: GiftField): boolean {
  return f.optionLayout === 2;
}

/** 该选项是否配置了手输。 */
export function canInput(f: GiftField, value: unknown): boolean {
  return (f.inputOptions ?? []).map(String).includes(String(value));
}

/** 当前选中项里是否有支持手输的选项（下拉类题目控制输入框显隐）。 */
export function selectedHasInput(f: GiftField, answers: GiftAnswers): boolean {
  const opts = (f.inputOptions ?? []).map(String);
  if (!opts.length) {
    return false;
  }
  const v = answers[f.fieldKey];
  if (Array.isArray(v)) {
    return v.map(String).some((x) => opts.includes(x));
  }
  return v !== null && v !== undefined && v !== "" && opts.includes(String(v));
}

/**
 * 多选切换：返回切换后的数组；新增超 `maxSelect` 时保持原数组并 `limited=true`
 *（调用方提示“本题最多选 N 项”）。
 */
export function toggleMultiValue(
  current: unknown,
  value: string,
  maxSelect?: number | null,
): { next: string[]; limited: boolean } {
  const arr = Array.isArray(current) ? current.map(String) : [];
  if (arr.includes(value)) {
    return { next: arr.filter((x) => x !== value), limited: false };
  }
  const next = [...arr, value];
  if (maxSelect && next.length > maxSelect) {
    return { next: arr, limited: true };
  }
  return { next, limited: false };
}

export function numOrUndef(v: unknown): number | undefined {
  return v === null || v === undefined || v === "" ? undefined : Number(v);
}

/** 数字/文本输入框占位提示（范围/长度）。 */
export function rangeHint(f: GiftField): string {
  const parts: string[] = [];
  if (f.minValue !== null && f.minValue !== undefined) {
    parts.push(`≥${f.minValue}`);
  }
  if (f.maxValue !== null && f.maxValue !== undefined) {
    parts.push(`≤${f.maxValue}`);
  }
  if (f.maxLength) {
    parts.push(`最多${f.maxLength}字`);
  }
  return parts.length ? `范围：${parts.join("，")}` : "";
}

// ============ 字段显示条件求值（与后端 GiftFieldConditionUtil 同规则） ============

function condParseExpected(raw: unknown): string | number {
  const s = String(raw ?? "").trim();
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1);
  }
  if (s !== "" && !Number.isNaN(Number(s))) {
    return Number(s);
  }
  return s;
}

function condToNum(v: unknown): number | null {
  if (v === null || v === undefined || Array.isArray(v)) {
    return null;
  }
  const s = String(v).trim();
  const n = Number(s);
  return s === "" || Number.isNaN(n) ? null : n;
}

function condScalarStr(v: unknown): string {
  if (Array.isArray(v)) {
    return v.map((x) => String(x).trim()).join(",");
  }
  return String(v).trim();
}

function condEval(actual: unknown, op: string, expectedRaw: unknown): boolean {
  switch (op) {
    case "empty":
      return isEmpty(actual);
    case "notEmpty":
      return !isEmpty(actual);
    case "==":
    case "!=": {
      const exp = condParseExpected(expectedRaw);
      let eq: boolean;
      if (typeof exp === "number") {
        const a = condToNum(actual);
        eq = a !== null && a === exp;
      } else {
        eq =
          actual !== null &&
          actual !== undefined &&
          condScalarStr(actual) === String(exp);
      }
      return op === "==" ? eq : !eq;
    }
    case ">":
    case "<":
    case ">=":
    case "<=": {
      const a = condToNum(actual);
      const e = condToNum(condParseExpected(expectedRaw));
      // 任一值不可解析为数字时条件不成立（与后端口径一致）
      if (a === null || e === null) {
        return false;
      }
      if (op === ">") {
        return a > e;
      }
      if (op === "<") {
        return a < e;
      }
      if (op === ">=") {
        return a >= e;
      }
      return a <= e;
    }
    case "in":
    case "not in": {
      const items = String(expectedRaw ?? "")
        .split(",")
        .map((x) => {
          let s = x.trim();
          if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
            s = s.slice(1, -1);
          }
          return s;
        })
        .filter(Boolean);
      const actualItems = Array.isArray(actual)
        ? actual
        : actual === null || actual === undefined
          ? []
          : [actual];
      let hit = false;
      for (const a of actualItems) {
        for (const item of items) {
          const an = condToNum(a);
          const inum = condToNum(item);
          if (an !== null && inum !== null) {
            if (an === inum) {
              hit = true;
              break;
            }
          } else if (String(a).trim() === item) {
            hit = true;
            break;
          }
        }
        if (hit) {
          break;
        }
      }
      return op === "in" ? hit : !hit;
    }
    default:
      return true;
  }
}

/** 条件参照字段的当前值（选择类取含「其他」手写的有效提交值）。 */
export function condValue(
  fields: GiftField[],
  fieldKey: string,
  answers: GiftAnswers,
  otherText: GiftOtherText,
): unknown {
  const f = fields.find((x) => x.fieldKey === fieldKey);
  return f ? effectiveValue(f, answers, otherText) : answers[fieldKey];
}

/** 字段是否显示：表达式为空恒显示；`ANY:` 前缀=任一满足，默认全部满足；异常表达式按显示。 */
export function isFieldVisible(
  f: GiftField,
  fields: GiftField[],
  answers: GiftAnswers,
  otherText: GiftOtherText,
): boolean {
  const expr = f.visibleCondition;
  if (!expr || !expr.trim()) {
    return true;
  }
  let s = expr.trim();
  let anyMode = false;
  if (/^ANY:/i.test(s)) {
    anyMode = true;
    s = s.replace(/^ANY:/i, "");
  } else {
    s = s.replace(/^ALL:/i, "");
  }
  const clauses = s
    .split(";")
    .map((c) => c.trim())
    .filter(Boolean);
  if (!clauses.length) {
    return true;
  }
  for (const c of clauses) {
    const m = c.match(
      /^([A-Za-z][A-Za-z0-9_]{0,63})\s*(?:(==|!=|>=|<=|>|<)(?![=<>])|(not in|in|empty|notEmpty)(?=\s|$))\s*(.*?)\s*$/,
    );
    if (!m) {
      return true;
    }
    const ok = condEval(condValue(fields, m[1], answers, otherText), m[2] || m[3], m[4] || "");
    if (anyMode ? ok : !ok) {
      return anyMode;
    }
  }
  return !anyMode;
}

/** 仅展示满足显示条件的字段；隐藏字段不参与必填校验也不提交。 */
export function visibleFields(
  form: GiftForm | null,
  answers: GiftAnswers,
  otherText: GiftOtherText,
): GiftField[] {
  const fields = form?.fields ?? [];
  return fields.filter((f) => isFieldVisible(f, fields, answers, otherText));
}

/**
 * 选择类字段的实际提交值（提交值=显示值；选中支持手输的选项且已填写时提交手输原文）：
 * select/radio：选中项支持手输且有手输内容→手输原文，否则选项值；
 * multiselect/checkbox：选项数组中第一个支持手输的选中项被手输原文顶替（全题最多 1 个手输项）；
 * 其他类型原样返回。
 */
export function effectiveValue(
  f: GiftField,
  answers: GiftAnswers,
  otherText: GiftOtherText,
): unknown {
  const key = f.fieldKey;
  const t = (otherText[key] ?? "").trim();
  const inputOpts = (f.inputOptions ?? []).map(String);
  if (f.fieldType === "select" || f.fieldType === "radio") {
    const v = answers[key];
    if (v === null || v === undefined || v === "") {
      return null;
    }
    const sv = String(v);
    return inputOpts.includes(sv) && t ? t : sv;
  }
  if (f.fieldType === "multiselect" || f.fieldType === "checkbox") {
    const raw = answers[key];
    const arr = Array.isArray(raw) ? raw.map((x) => String(x)) : [];
    if (t) {
      const idx = arr.findIndex((x) => inputOpts.includes(x));
      if (idx >= 0) {
        arr.splice(idx, 1, t);
      }
    }
    return arr;
  }
  return answers[key];
}

export interface GiftValidation {
  /** 按题目展示顺序的首个未通过项（全部通过为 null，供提交后自动定位）。 */
  firstInvalid: string | null;
  errors: GiftErrors;
}

/**
 * 是否存在必填未填（仅判断可见必填项是否为空，不含格式校验）：
 * 供提交按钮置灰态使用。隐藏字段不参与（调用方传入 visibleFields 结果）。
 */
export function hasMissingRequired(
  fields: GiftField[],
  answers: GiftAnswers,
  otherText: GiftOtherText,
): boolean {
  return fields.some((f) => f.requiredFlag === 1 && isEmpty(effectiveValue(f, answers, otherText)));
}

/** 提交校验：仅校验当前显示字段。`true` = 整题标红（必填未填）；字符串 = 标红 + 具体错误文案。 */
export function validateGiftForm(
  fields: GiftField[],
  answers: GiftAnswers,
  otherText: GiftOtherText,
): GiftValidation {
  const errors: GiftErrors = {};
  for (const f of fields) {
    const key = f.fieldKey;
    const v = effectiveValue(f, answers, otherText);
    if (f.requiredFlag === 1 && isEmpty(v)) {
      errors[key] = true;
      continue;
    }
    if (isEmpty(v)) {
      continue;
    }
    if (isChoice(f.fieldType)) {
      const allowed = (f.options ?? []).map((o) => String(o.value));
      const t = (otherText[key] ?? "").trim();
      const otherMax = otherLimit(f);
      const inputOpts = (f.inputOptions ?? []).map(String);
      if (isMultiChoice(f.fieldType)) {
        // 全题只支持 1 个手输项：选中 2 个及以上可手输选项时一个输入框无法分别填写
        const raw = answers[key];
        const inputSelected = (Array.isArray(raw) ? raw : [])
          .map((x) => String(x))
          .filter((x) => inputOpts.includes(x));
        if (inputSelected.length > 1) {
          errors[key] = "本题最多选择 1 个需要补充填写的选项，请取消多余的选项";
          continue;
        }
        if (inputSelected.length === 1 && !t) {
          errors[key] = "请填写该选项的具体内容，或取消该选项";
          continue;
        }
      } else {
        const raw = answers[key];
        if (raw !== null && raw !== undefined && raw !== "" && inputOpts.includes(String(raw)) && !t) {
          errors[key] = "请填写该选项的具体内容，或改选其他选项";
          continue;
        }
      }
      if (t.length > otherMax) {
        errors[key] = `手输内容不能超过 ${otherMax} 个字符`;
      }
      if (isMultiChoice(f.fieldType)) {
        // 常规项必须在静态选项内（手输原文顶替项除外）；限选双保险
        const list = Array.isArray(v) ? v : [];
        for (const item of list) {
          if (t && item === t) {
            continue;
          }
          if (allowed.length && !allowed.includes(String(item))) {
            errors[key] = "包含无效选项，请重新选择";
            break;
          }
        }
        if (!errors[key] && f.maxSelect && list.length > f.maxSelect) {
          errors[key] = `本题最多选 ${f.maxSelect} 项`;
        }
      } else {
        // v 已被 effectiveValue 处理为选项值或手输原文
        if (allowed.length && !allowed.includes(String(v)) && String(v) !== t) {
          errors[key] = "请选择有效选项";
        }
      }
    } else if (f.fieldType === "nps") {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 10) {
        errors[key] = "请选择 0~10 的评分";
      }
    } else if (f.fieldType === "int" || f.fieldType === "long" || f.fieldType === "decimal") {
      const n = Number(v);
      if (Number.isNaN(n)) {
        errors[key] = "请输入有效数值";
        continue;
      }
      if (f.minValue !== null && f.minValue !== undefined && n < Number(f.minValue)) {
        errors[key] = `不能小于 ${f.minValue}`;
      }
      if (f.maxValue !== null && f.maxValue !== undefined && n > Number(f.maxValue)) {
        errors[key] = `不能大于 ${f.maxValue}`;
      }
      if (f.fieldType === "int" && (n < -2147483648 || n > 2147483647)) {
        errors[key] = "超出整数范围";
      }
    } else {
      const s = String(v);
      if (f.maxLength && s.length > Number(f.maxLength)) {
        errors[key] = `长度不能超过 ${f.maxLength} 个字符`;
      }
    }
  }
  // 按题目展示顺序取第一个未通过项，供提交后自动定位
  const first = fields.find((f) => errors[f.fieldKey]);
  return { firstInvalid: first ? first.fieldKey : null, errors };
}

/** 提交组装：仅可见字段、跳过空值、字符串 trim。选择类为选项值（手输项为手写原文）。 */
export function buildGiftSubmitFields(
  fields: GiftField[],
  answers: GiftAnswers,
  otherText: GiftOtherText,
): Record<string, string | string[] | number> {
  const result: Record<string, string | string[] | number> = {};
  for (const f of fields) {
    const v = effectiveValue(f, answers, otherText);
    if (isEmpty(v)) {
      continue;
    }
    if (typeof v === "string") {
      result[f.fieldKey] = v.trim();
    } else if (typeof v === "number") {
      result[f.fieldKey] = v;
    } else if (Array.isArray(v)) {
      result[f.fieldKey] = v;
    }
  }
  return result;
}

/** 是否有未提交作答（离开提醒 dirty 判定）。 */
export function isGiftAnswersDirty(answers: GiftAnswers, otherText: GiftOtherText): boolean {
  const answered = Object.values(answers).some((v) => {
    if (Array.isArray(v)) {
      return v.length > 0;
    }
    if (typeof v === "number") {
      return true;
    }
    return typeof v === "string" && v.trim() !== "";
  });
  if (answered) {
    return true;
  }
  return Object.values(otherText).some((t) => t.trim() !== "");
}

/** 初始化作答态：多选题 `[]`，其余 `null`；手输全空串。 */
export function initGiftAnswers(form: GiftForm): { answers: GiftAnswers; otherText: GiftOtherText } {
  const answers: GiftAnswers = {};
  const otherText: GiftOtherText = {};
  for (const f of form.fields ?? []) {
    answers[f.fieldKey] = isMultiChoice(f.fieldType) ? [] : null;
    otherText[f.fieldKey] = "";
  }
  return { answers, otherText };
}
