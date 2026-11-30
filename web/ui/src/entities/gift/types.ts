// 问卷 gift 线形类型（对标源 `survey-api.ts`，经 server 单一入口转发）。
// 上游 envelope：`{code,errorCode,message,data}`（code/errorCode 均为 0 才成功）。

export type GiftFieldType =
  | "select"
  | "multiselect"
  | "radio"
  | "checkbox"
  | "nps"
  | "int"
  | "long"
  | "decimal"
  | "string"
  | "text";

export interface GiftOption {
  value: string | number;
  label: string;
}

export interface GiftField {
  fieldKey: string;
  question: string;
  fieldType: GiftFieldType | string;
  /** 1=必填 */
  requiredFlag?: number | null;
  hint?: string | null;
  description?: string | null;
  remark?: string | null;
  options?: GiftOption[] | null;
  inputOptions?: Array<string | number> | null;
  maxSelect?: number | null;
  /** 2=横向布局 */
  optionLayout?: number | null;
  minValue?: number | string | null;
  maxValue?: number | string | null;
  maxLength?: number | string | null;
  visibleCondition?: string | null;
}

export interface GiftForm {
  activityName: string;
  templateHint?: string | null;
  templateRemark?: string | null;
  fields: GiftField[];
}

export interface GiftEnvelope<T = unknown> {
  code?: number;
  errorCode?: number;
  message?: string;
  data?: T;
}

/** 活动赠送/增购详情行（参照新版双弹窗：名称/数量/到账/过期/状态）。 */
export interface GiftDetailEntry {
  taskName: string;
  /** 聚粒数量：上游 `points` 为 `"1000/1000"` 字符串，原样展示，不转 number。 */
  points: string;
  sendTime: string;
  expireTime: string;
  statusName: string;
}

/** 赠送/增购分页结果（`records/total` 口径，兼容 `rows/list`）。 */
export interface GiftDetailPage {
  records: GiftDetailEntry[];
  total: number;
}
