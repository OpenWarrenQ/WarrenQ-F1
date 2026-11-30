// 反馈域线形类型：截图上传 + 提交（日志采集二期）。
// 对标源 `help-feedback-api.ts` + `help-feedback.ts` 校验口径。
export interface FeedbackImageDone {
  url: string;
}

/** 联系方式：手机号或邮箱任一命中（源 `help-feedback.ts` 口径原样）。 */
const PHONE_RE = /^1[3-9]\d{9}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidContact(value: string): boolean {
  return PHONE_RE.test(value) || EMAIL_RE.test(value);
}

/** 截图上限（源口径：最多 3 张，单张 ≤3M）。 */
export const MAX_FEEDBACK_IMAGES = 3;
export const MAX_IMAGE_SIZE_BYTES = 3 * 1024 * 1024;
