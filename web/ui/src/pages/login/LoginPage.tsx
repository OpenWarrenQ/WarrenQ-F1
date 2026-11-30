// 正式登录页：用户名/密码直调上游 oauth 签发 WarrenQ token，成功即注入为当前 token。
// - 常驻路由 `#/login`（原 `#/test-login` 重定向至此），无构建期隔离；
// - 未登录/401 失效由 `features/auth/RequireAuth` + `io.setUnauthorizedHandler` 劫持至此；
// - 登录成功/点「进入工作台」后一律落 `#/home`（不记来源页，见 `goAfterLogin`）。

import { useEffect, useState } from "react";
import "./login.css";
import { warrenqLogin } from "../../entities/auth/api";
import { clearGildataSession, syncGildataSession } from "../../entities/gildata/api";
import type { WarrenqToken } from "../../entities/auth/types";
import { getExplicitToken, setExplicitToken, subscribeExplicitToken } from "../../shared/lib/io";
import { goAfterLogin } from "../../features/auth/RequireAuth";

const LOGIN_PROFILE_KEY = "xiaoq.web.loginProfile";
/** 旧品牌兼容（一次性迁移）：codex 残留读到即迁到 xiaoq 键。 */
const LEGACY_LOGIN_PROFILE_KEY = "codex.web.loginProfile";

interface LoginProfile {
  userId: string;
  userName: string;
  tenantId: string;
  tenantCode: string;
}

function readProfile(): LoginProfile | null {
  try {
    const raw =
      window.sessionStorage.getItem(LOGIN_PROFILE_KEY) ??
      window.sessionStorage.getItem(LEGACY_LOGIN_PROFILE_KEY);
    // 老版本 localStorage 长效 profile 只清理不用。
    try {
      window.localStorage.removeItem(LOGIN_PROFILE_KEY);
      window.localStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
    } catch {
      // ignore
    }
    if (!raw) return null;
    const v = JSON.parse(raw) as LoginProfile;
    if (!v || typeof v.userId !== "string") return null;
    return v;
  } catch {
    return null;
  }
}

function maskToken(token: string): string {
  if (!token) return "—";
  if (token.length <= 12) return "***";
  return `${token.slice(0, 6)}…${token.slice(-4)}（${token.length} 字符）`;
}

/** 登录成功后的统一落地：一律回 `#/home`（工作台首页），不保留来源页。 */
const goTarget = goAfterLogin;

export function LoginPage({ onClose }: { onClose?: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<WarrenqToken | null>(null);
  const [copied, setCopied] = useState(false);
  const [alreadyLoggedIn, setAlreadyLoggedIn] = useState(false);
  const [profile, setProfile] = useState<LoginProfile | null>(null);

  useEffect(() => {
    let alive = true;
    if (getExplicitToken()) {
      if (alive) {
        setAlreadyLoggedIn(true);
        setProfile(readProfile());
      }
    }
    // 初始探活把过期 token 清掉时（如 App/RequireAuth 的 401 链路），登录页从“已登录”切回表单。
    const off = subscribeExplicitToken((token) => {
      if (!alive) return;
      if (!token) {
        setAlreadyLoggedIn(false);
        setProfile(null);
        setResult(null);
      }
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setResult(null);
    setCopied(false);
    if (!username.trim()) {
      setError("请输入用户名");
      return;
    }
    if (!password) {
      setError("请输入密码");
      return;
    }
    setLoading(true);
    try {
      const token = await warrenqLogin(username.trim(), password);
      // 登录成功即生效：后续同源接口直接携带该 token。
      setExplicitToken(token.token);
      // 会话级：同步写 server 内存 + sessionStorage profile（同标签页 F5 保留，关页即丢，新开必登）。
      syncGildataSession(token);
      try {
        window.sessionStorage.setItem(
          LOGIN_PROFILE_KEY,
          JSON.stringify({
            userId: token.userId,
            userName: token.userName ?? "",
            tenantId: token.tenantId,
            tenantCode: token.tenantCode ?? "",
          } satisfies LoginProfile),
        );
        window.sessionStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
        window.localStorage.removeItem(LOGIN_PROFILE_KEY);
        window.localStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
      } catch {
        // ignore
      }
      setResult(token);
      setAlreadyLoggedIn(true);
      setProfile({
        userId: token.userId,
        userName: token.userName ?? "",
        tenantId: token.tenantId,
        tenantCode: token.tenantCode ?? "",
      });
      // 短暂停留展示成功态后自动落工作台首页（`#/home`，不看登录前来源页）。
      window.setTimeout(goTarget, 800);
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setLoading(false);
    }
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.token);
      setCopied(true);
    } catch {
      setError("复制失败，请手动选择复制");
    }
  };

  const logout = async () => {
    try {
      await clearGildataSession();
    } catch {
      // ignore
    }
    try {
      window.sessionStorage.removeItem(LOGIN_PROFILE_KEY);
      window.sessionStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
      window.localStorage.removeItem(LOGIN_PROFILE_KEY);
      window.localStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
    } catch {
      // ignore
    }
    setExplicitToken(null);
    setResult(null);
    setProfile(null);
    setAlreadyLoggedIn(false);
    setUsername("");
    setPassword("");
  };

  const displayUser = result
    ? { userId: result.userId, userName: result.userName, tenantId: result.tenantId, tenantCode: result.tenantCode, token: result.token }
    : profile
      ? { ...profile, token: getExplicitToken() ?? "" }
      : null;

  return (
    <div className="login-page" data-testid="login-page">
      <div className="login-card">
        <div className="login-brand">
          <span className="login-logo">Q</span>
          <span className="login-brand-name">WarrenQ · AI Data Agent</span>
        </div>
        <h2 className="login-title">欢迎回来，请登录</h2>
        <p className="login-subtitle">使用 WarrenQ 账号登录，登录后自动进入工作台。</p>

        {alreadyLoggedIn && displayUser && !result ? (
          <div className="login-success">
            <span className="login-success-badge">● 已登录</span>
            <div className="login-user">
              <div>
                <b>用户：</b>
                {displayUser.userName || displayUser.userId}
              </div>
              <div>
                <b>userId：</b>
                {displayUser.userId}
              </div>
              <div>
                <b>tenantId：</b>
                {displayUser.tenantId}
              </div>
              {displayUser.tenantCode && (
                <div>
                  <b>tenantCode：</b>
                  {displayUser.tenantCode}
                </div>
              )}
              <div>
                <b>token：</b>
                {maskToken(displayUser.token)}
              </div>
            </div>
            <div className="login-actions">
              <button type="button" className="login-submit" onClick={goTarget}>
                进入工作台
              </button>
            </div>
            <div className="login-actions">
              <button type="button" className="login-ghost-btn" onClick={logout}>
                退出登录
              </button>
              {onClose && (
                <button type="button" className="login-ghost-btn" onClick={onClose}>
                  关闭
                </button>
              )}
            </div>
          </div>
        ) : result ? (
          <div className="login-success">
            <span className="login-success-badge">● 登录成功，正在跳转…</span>
            <div className="login-user">
              <div>
                <b>用户：</b>
                {result.userName || result.userId}
              </div>
              <div>
                <b>userId：</b>
                {result.userId}
              </div>
              <div>
                <b>tenantId：</b>
                {result.tenantId}
              </div>
              <div>
                <b>tenantCode：</b>
                {result.tenantCode || "—"}
              </div>
              <div>
                <b>token：</b>
                {maskToken(result.token)}
              </div>
            </div>
            <div className="login-actions">
              <button type="button" className="login-submit" onClick={goTarget}>
                进入工作台
              </button>
            </div>
            <div className="login-actions">
              <button type="button" className="login-ghost-btn" onClick={copy}>
                {copied ? "已复制" : "复制 token"}
              </button>
              <button type="button" className="login-ghost-btn" onClick={logout}>
                退出登录
              </button>
            </div>
            <div className="login-meta">已自动注入为当前 token，后续接口调用将携带该 token（会话级：同标签页刷新保留，关闭/新开需重新登录）。已同步到服务端内存，模型调用正常。</div>
            {error && <div className="login-error">{error}</div>}
          </div>
        ) : (
          <form onSubmit={submit}>
            {error && <div className="login-error">{error}</div>}
            <div className="login-field">
              <label htmlFor="login-username">用户名</label>
              <input
                id="login-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入用户名或手机号"
                autoComplete="username"
                disabled={loading}
              />
            </div>
            <div className="login-field">
              <label htmlFor="login-password">密码</label>
              <div className="login-password-wrap">
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  autoComplete="current-password"
                  disabled={loading}
                />
                <button
                  type="button"
                  className="login-password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  disabled={loading}
                >
                  {showPassword ? "隐藏" : "显示"}
                </button>
              </div>
            </div>
            <button type="submit" className="login-submit" disabled={loading}>
              {loading ? "登录中…" : "登 录"}
            </button>
            {onClose && (
              <div className="login-actions">
                <button type="button" className="login-ghost-btn" onClick={onClose} disabled={loading}>
                  取消
                </button>
              </div>
            )}
            <div className="login-meta">使用 WarrenQ 账号密码登录；登录态写入 server 内存，server 重启需重登，浏览器侧刷新保留，退出登录可清除。</div>
          </form>
        )}
      </div>
    </div>
  );
}
