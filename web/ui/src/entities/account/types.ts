// 账号域线形类型：经 `/api/upstream/platform/sysUser/self` 透传（POST 空体，Bearer）。
// 对标源 `entities/auth` 第二步口径 + `sysUser/self` 返回；读字段走 `field()` 兼容 camel/snake。
import { field } from "../../api/types";

export interface AccountInfo {
  userId: string;
  userName: string;
  tenantId: string;
  tenantCode: string;
  /** 关于页用：登录名（loginName || domainName），上游无则空，不编造。 */
  loginName?: string;
  /** 关于页用：服务邮箱。 */
  email?: string;
  /** 关于页用：手机号（mobile/mobi/phone 兼容）。 */
  phone?: string;
  /** 关于页用：所属公司（companyName/company 兼容）。 */
  company?: string;
  raw: unknown;
}

export interface UserTenant {
  tenantCode?: string;
  defaultFlag?: number;
}

/** 上游 `sysUser/self` 信封（`{data:{userId,userName,tenantId,userTenants}}`，字段大小写上游不一，统一经 field 读）。 */
export function normalizeAccountInfo(body: unknown): AccountInfo {
  const envelope = (body ?? {}) as { data?: unknown };
  const inner = (envelope.data ?? {}) as Record<string, unknown>;
  const userIdRaw = field<string | number>(inner, "userId", "user_id") ?? "";
  const tenantIdRaw = field<string | number>(inner, "tenantId", "tenant_id") ?? "";
  const userTenants = (field<UserTenant[]>(inner, "userTenants", "user_tenants") ?? []) as UserTenant[];
  const preferred = userTenants.find((t) => t.defaultFlag === 1) ?? userTenants[0];
  // 关于页字段：对标外部 useAccountSettingsForm（loginName||domainName/userName/email/mobile/companyName），缺失留空。
  const loginName =
    field<string>(inner, "loginName", "login_name") ??
    field<string>(inner, "domainName", "domain_name") ??
    "";
  const email = field<string>(inner, "email", "email") ?? "";
  const phone =
    field<string>(inner, "mobile", "mobile") ??
    field<string>(inner, "mobi", "mobi") ??
    field<string>(inner, "phone", "phone") ??
    "";
  const company =
    field<string>(inner, "companyName", "company_name") ??
    field<string>(inner, "company", "company") ??
    "";
  return {
    userId: String(userIdRaw),
    userName: field<string>(inner, "userName", "user_name") ?? "",
    tenantId: String(tenantIdRaw),
    tenantCode: preferred?.tenantCode ?? "",
    loginName,
    email,
    phone,
    company,
    raw: body,
  };
}
