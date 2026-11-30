// Gildata 模型会话域：复用现有登录结果，落 server 长效存储。
// 对标源 `extensions/gildata/src/warrenq-login.ts FileTokenStorage` + `~/.warrenqai/gildata-token.json`，
// server 侧 `web/server/src/handlers/gildata.rs` 原子写同文件，`scripts/gildata-token.py` 每请求直读。

/** 模型就绪态（`GET /api/gildata/model-status`，不含 token 明文）。 */
export interface GildataModelStatus {
  baseConfigured: boolean;
  tokenPresent: boolean;
  ready: boolean;
}

/** 会话保存结果（`POST /api/gildata/session`）。 */
export interface SaveGildataSessionResult {
  ok: boolean;
  userId?: string;
  tenantId?: string;
}
