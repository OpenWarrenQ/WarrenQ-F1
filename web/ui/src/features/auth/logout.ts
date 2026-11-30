import { clearGildataSession, clearStoredLoginProfile } from "../../entities/gildata/api";
import { setExplicitToken } from "../../shared/lib/io";

/** 清理登录态后重载，避免换账号时保留上一个账号的工作台数据。 */
export async function logoutAndGoLogin(): Promise<void> {
  await clearGildataSession();
  clearStoredLoginProfile();
  try {
    window.localStorage.removeItem("AUTO-LOGIN-USERINFO");
    window.localStorage.removeItem("AUTO-LOGIN-CHECKED");
  } catch {
    // 存储不可用时也继续退出。
  }
  setExplicitToken(null);
  if (window.location.hash !== "#/login") window.location.hash = "#/login";
  window.location.reload();
}
