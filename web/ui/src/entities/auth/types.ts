// WarrenQ 登录线形类型（对标源 `warrenq-login.ts`，经 server 单一入口转发）。
// 登录只签发 token，不落盘：返回的 `WarrenqToken` 由调用方决定存哪
//（源 CLI 落 `~/.warrenqai/gildata-token.json`；浏览器侧按需内存持有后经 io 显式传入）。

/** 登录成功后的 token 包（源 `WarrenqAIToken` + `tenantCode`）。 */
export interface WarrenqToken {
  userId: string;
  userName: string;
  tenantId: string;
  tenantCode: string;
  token: string;
}

export interface WarrenqLoginEnvelope {
  success: boolean;
  code: number;
  message?: string;
  data?: {
    access_token?: string;
    accessToken?: string;
    token?: string;
    expires_in?: number;
    [key: string]: unknown;
  };
}

export interface TenantSelfEnvelope {
  data?: {
    userId?: string | number;
    userName?: string;
    tenantId?: string | number;
    userTenants?: Array<{ tenantCode?: string; defaultFlag?: number }>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}
