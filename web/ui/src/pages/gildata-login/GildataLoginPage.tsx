// 聚源个人中心登录/注册页（React 移植版）。
// 移植自源模块 `gildata-personal-center/src/views/Login.vue`（Vue3 + Tailwind → React + 普通 CSS）。
// 设计稿: 聚源官网个人中心 - 账号登录 (figma node 72:1811)
// - 登录方式 tab（密码登录 / 验证码登录）: figma node 281:11773
// - 布局: 1440x900 浅灰底 + 左上 logo + 居中 960x500 卡片（左侧 banner / 右侧表单）
// - 注册为卡片内视图切换，不新增路由
//
// 登录成功后走现有 token 存储链路（与旧 LoginPage 一致）：
//   accessToken → sysUser/self 补租户信息 → setExplicitToken + syncGildataSession
//   + profile 会话级 sessionStorage（F5 保留，新开即丢） → 工作台首页。

import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import "./gildata-login.css";
import { openStaticPage } from "../../shared/lib/openStaticPage";
import logoImg from "../../assets/login/logo.png";
import bannerAiImg from "../../assets/login/banner-ai.png";
import bannerRobotImg from "../../assets/login/banner-robot.png";
import bannerBgImg from "../../assets/login/banner-bg.svg";
import iconEye from "../../assets/login/icon-eye.svg";
import iconBack from "../../assets/login/icon-back.svg";
import iconCaretDown from "../../assets/login/icon-caret-down.svg";
import iconError from "../../assets/login/icon-error.svg";
import iconSuccess from "../../assets/login/icon-success.svg";
import {
  getPersonalErrorMessage,
  fetchPersonalTenantInfo,
  personalLogin,
  type PersonalLoginResult,
  registerAccount,
  sendLoginSmsCode,
  sendRegisterSmsCode,
  decodeSecret,
  encodeSecret,
} from "../../entities/auth/personalApi";
import { syncGildataSession } from "../../entities/gildata/api";
import type { WarrenqToken } from "../../entities/auth/types";
import { setExplicitToken } from "../../shared/lib/io";
import { goAfterLogin, LOGIN_LANDING_HASH } from "../../features/auth/RequireAuth";

type FocusedField = "" | "username" | "password";

/** 「记住密码」本地存储键（与 warrenq 一致）：勾选态 + 账号密码（密码存加密串） */
const AUTO_LOGIN_CHECKED_KEY = "AUTO-LOGIN-CHECKED";
const AUTO_LOGIN_USERINFO_KEY = "AUTO-LOGIN-USERINFO";

interface RememberedUserInfo {
  name?: string;
  /** encodeSecret 加密后的密码，回填时用 decodeSecret 还原 */
  password?: string;
  /** 手机号：验证码登录没有密码可记，勾选「记住密码」记的是它 */
  mobile?: string;
}

/** 登录成功后的落地与 token 写入（与旧 LoginPage 同一套链路）。 */
const LOGIN_PROFILE_KEY = "xiaoq.web.loginProfile";
/** 旧品牌兼容（一次性迁移）。 */
const LEGACY_LOGIN_PROFILE_KEY = "codex.web.loginProfile";

/** 发送验证码的重发间隔（秒），注册与验证码登录共用同一频次。 */
const COUNTDOWN_SECONDS = 60;

/** 倒计时 hook（源 useCountdown 的 React 版）：start() 后按秒递减到 0。 */
function useCountdown(seconds = COUNTDOWN_SECONDS) {
  const [remaining, setRemaining] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const stop = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = undefined;
    }
  };
  const start = () => {
    stop();
    setRemaining(seconds);
    timerRef.current = setInterval(() => {
      setRemaining((v) => {
        if (v <= 1) {
          stop();
          return 0;
        }
        return v - 1;
      });
    }, 1000);
  };
  useEffect(() => stop, []);
  return { remaining, start };
}

/** 读取本地记住的账号信息：未勾选、内容损坏一律按未记住处理 */
function readRemembered(): RememberedUserInfo {
  if (localStorage.getItem(AUTO_LOGIN_CHECKED_KEY) !== "true") return {};
  try {
    return JSON.parse(localStorage.getItem(AUTO_LOGIN_USERINFO_KEY) || "{}") as RememberedUserInfo;
  } catch {
    localStorage.removeItem(AUTO_LOGIN_USERINFO_KEY);
    return {};
  }
}

/** 轻提示类型（成功/失败共用同一套样式，仅前缀图标不同） */
type TipsType = "error" | "success";

export function GildataLoginPage() {
  const navigate = useNavigate();
  /* ------------------------------ 视图与轻提示 ------------------------------ */
  /** 右侧表单视图：账号登录 / 个人注册（注册为卡片内切换，不新增路由） */
  const [view, setView] = useState<"login" | "register">("login");
  const [tipsMessage, setTipsMessage] = useState("");
  const [tipsType, setTipsType] = useState<TipsType>("error");
  const tipsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearTips = () => {
    setTipsMessage("");
    if (tipsTimer.current) {
      clearTimeout(tipsTimer.current);
      tipsTimer.current = undefined;
    }
  };
  const showTips = (message: string, type: TipsType = "error") => {
    clearTips();
    setTipsType(type);
    setTipsMessage(message);
    tipsTimer.current = setTimeout(clearTips, 3000);
  };
  useEffect(() => () => { clearTips(); }, []);

  /** 静态页直出：public/agreement/*.html 随 dist 托管；与渠道指南共用 openStaticPage（一套）。 */
  const openAgreement = (kind: "policy" | "protocol") => {
    const file = kind === "policy" ? "policy.html" : "protocol.html";
    openStaticPage(`/agreement/${file}`);
  };

  /* ------------------------------ 密码登录 ------------------------------ */
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [focusedField, setFocusedField] = useState<FocusedField>("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  /** 登录失败提示文案（设计稿 figma node 72:3787） */
  const LOGIN_ERROR_TEXT = "账号或密码错误，请重新输入";
  /** 未勾选协议时的提示文案（登录、注册三处共用同一口径） */
  const AGREEMENT_REQUIRED_TEXT = "请先阅读并同意《隐私政策》和《服务协议》";

  /** 账号与密码均填写后才可登录（对应设计稿按钮置灰态） */
  const canLogin = username.trim().length > 0 && password.length > 0;

  /** 恢复本地记住的账号信息（两种登录方式共用同一份记录，各取所需字段） */
  useEffect(() => {
    const saved = readRemembered();
    if (!saved.name && !saved.password && !saved.mobile) return;
    setUsername(saved.name || "");
    setPassword(saved.password ? decodeSecret(saved.password) : "");
    setSmsForm((f) => ({ ...f, mobile: saved.mobile || "" }));
    setRemember(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * 登录成功且勾选「记住密码」时保存本次登录的字段：
   * 密码登录存账号 + 加密后的密码，验证码登录存手机号
   */
  const persistRemembered = (value: RememberedUserInfo) => {
    localStorage.setItem(AUTO_LOGIN_CHECKED_KEY, String(remember));
    if (!remember) {
      localStorage.removeItem(AUTO_LOGIN_USERINFO_KEY);
      return;
    }
    localStorage.setItem(AUTO_LOGIN_USERINFO_KEY, JSON.stringify(value));
  };

  /** 取消勾选时立即清除已记住的账号密码 */
  const onToggleRemember = (checked: boolean) => {
    setRemember(checked);
    if (!checked) {
      localStorage.setItem(AUTO_LOGIN_CHECKED_KEY, "false");
      localStorage.removeItem(AUTO_LOGIN_USERINFO_KEY);
    }
  };

  /** 统一的成功落地：token → 租户信息 → 现有存储链路 → 回跳。 */
  const finishLogin = async ({ accessToken, notice }: PersonalLoginResult, remembered: RememberedUserInfo) => {
    // 现有会话链路需要 sysUser/self 返回 userId 和 tenantId。
    const token: WarrenqToken = await fetchPersonalTenantInfo(accessToken);
    setExplicitToken(token.token);
    // 会话级：同步写 server 内存 + sessionStorage profile（同标签页 F5 保留，关页即丢，新开必登；记住密码不动）。
    syncGildataSession(token);
    try {
      window.sessionStorage.setItem(
        LOGIN_PROFILE_KEY,
        JSON.stringify({
          userId: token.userId,
          userName: token.userName ?? "",
          tenantId: token.tenantId,
          tenantCode: token.tenantCode ?? "",
        }),
      );
      window.sessionStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
      window.localStorage.removeItem(LOGIN_PROFILE_KEY);
      window.localStorage.removeItem(LEGACY_LOGIN_PROFILE_KEY);
    } catch {
      // ignore
    }
    persistRemembered(remembered);
    if (notice) {
      navigate(LOGIN_LANDING_HASH.slice(1), { replace: true, state: { loginNotice: notice } });
    } else {
      window.setTimeout(goAfterLogin, 600);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canLogin || submitting) return;
    if (!loginAgreed) {
      showTips(AGREEMENT_REQUIRED_TEXT);
      return;
    }
    setSubmitting(true);
    setErrorMessage("");
    try {
      const account = username.trim();
      const result = await personalLogin({ loginName: account, password, checkCode: null });
      await finishLogin(result, {
        name: account,
        password: encodeSecret(password),
      });
    } catch (error) {
      const message = getPersonalErrorMessage(error, LOGIN_ERROR_TEXT);
      if (message === LOGIN_ERROR_TEXT) {
        setErrorMessage(message);
      } else {
        showTips(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  /* ------------------------------ 登录方式切换 ------------------------------ */

  type LoginTab = "password" | "sms";
  const LOGIN_TABS: { value: LoginTab; label: string }[] = [
    { value: "password", label: "密码登录" },
    { value: "sms", label: "验证码登录" },
  ];
  const [activeTab, setActiveTab] = useState<LoginTab>("password");
  /** 协议勾选：密码登录与验证码登录共用同一个勾选态（同一个登录动作的同一次授权）。 */
  const [loginAgreed, setLoginAgreed] = useState(false);

  /** 切换登录方式：只清错误态与轻提示，已填内容保留；不清验证码倒计时（60s 重发限制）。 */
  const switchLoginTab = (tab: LoginTab) => {
    if (activeTab === tab) return;
    setActiveTab(tab);
    setErrorMessage("");
    clearTips();
  };

  /* ------------------------------ 注册 ------------------------------ */

  const handleRegister = () => {
    // 每次进入注册页都从空表单开始（避免残留上次的输入）
    resetRegisterForm();
    setView("register");
  };
  const handleBackToLogin = () => setView("login");

  type RegisterField =
    | ""
    | "username"
    | "phone"
    | "password"
    | "confirmPassword"
    | "verificationCode"
    | "email"
    | "userCompany";

  interface RegisterForm {
    username: string;
    phone: string;
    password: string;
    confirmPassword: string;
    verificationCode: string;
    email: string;
    userCompany: string;
  }
  const EMPTY_REGISTER: RegisterForm = {
    username: "",
    phone: "",
    password: "",
    confirmPassword: "",
    verificationCode: "",
    email: "",
    userCompany: "",
  };
  const [registerForm, setRegisterForm] = useState<RegisterForm>(EMPTY_REGISTER);
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [showRegisterConfirmPassword, setShowRegisterConfirmPassword] = useState(false);
  const [registerFocusedField, setRegisterFocusedField] = useState<RegisterField>("");
  const [registerAgreed, setRegisterAgreed] = useState(false);
  const [registerError, setRegisterError] = useState("");

  /**
   * 清空注册表单及其交互状态。
   * 注意不清验证码倒计时：那是发送频次的限制，清掉等于允许绕过 60 秒重发间隔。
   */
  const resetRegisterForm = () => {
    setRegisterForm(EMPTY_REGISTER);
    setShowRegisterPassword(false);
    setShowRegisterConfirmPassword(false);
    setRegisterFocusedField("");
    setRegisterAgreed(false);
    setRegisterError("");
  };

  /** 手机号格式（与注册接口 ^1\d{10}$ 一致） */
  const MOBILE_REG = /^1\d{10}$/;

  /* ------------------------------ 用户名校验 ------------------------------ */

  const USERNAME_MIN_LEN = 2;
  const USERNAME_MAX_LEN = 16;
  /** 允许之外的字符（中英文、数字、下划线、短横线之外的一切，含空格） */
  const USERNAME_DISALLOWED_REG = /[^A-Za-z0-9_\-一-龥]/g;
  const USERNAME_EDGE_ALLOWED_REG = /^[A-Za-z0-9一-龥]$/;

  const stripDisallowedUsernameChars = (value: string) => value.replace(USERNAME_DISALLOWED_REG, "");

  const validateUsername = (value: string): string => {
    if (value.length < USERNAME_MIN_LEN || value.length > USERNAME_MAX_LEN) {
      return `用户名长度需为 ${USERNAME_MIN_LEN}~${USERNAME_MAX_LEN} 个字符`;
    }
    if (stripDisallowedUsernameChars(value) !== value) {
      return "用户名仅支持中英文、数字、下划线（_）和短横线（-）";
    }
    const first = value.charAt(0);
    const last = value.charAt(value.length - 1);
    if (!USERNAME_EDGE_ALLOWED_REG.test(first) || !USERNAME_EDGE_ALLOWED_REG.test(last)) {
      return "用户名不能以符号（_ 或 -）开头或结尾";
    }
    return "";
  };

  const usernameError = registerForm.username === "" ? "" : validateUsername(registerForm.username);

  /** 输入时剔除不支持的符号，并把光标落回原位（组合输入进行中不处理）。 */
  const onUsernameInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const native = event.nativeEvent as InputEvent;
    if (native.isComposing) return;
    const filtered = stripDisallowedUsernameChars(input.value);
    if (filtered === input.value) return;
    const caret = Math.max(0, (input.selectionStart ?? filtered.length) - (input.value.length - filtered.length));
    setRegisterForm((f) => ({ ...f, username: filtered }));
    requestAnimationFrame(() => input.setSelectionRange(caret, caret));
  };

  /* ------------------------------ 密码校验 ------------------------------ */

  const PASSWORD_MIN_LEN = 6;
  const PASSWORD_MAX_LEN = 18;
  const PASSWORD_MIN_KINDS = 3;
  const PASSWORD_KIND_PATTERNS = [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z0-9\s]/];

  const validatePassword = (value: string): string => {
    if (value.length < PASSWORD_MIN_LEN || value.length > PASSWORD_MAX_LEN) {
      return `密码长度需为 ${PASSWORD_MIN_LEN}~${PASSWORD_MAX_LEN} 个字符`;
    }
    const kinds = PASSWORD_KIND_PATTERNS.filter((pattern) => pattern.test(value)).length;
    if (kinds < PASSWORD_MIN_KINDS) {
      return "密码需包含大写字母、小写字母、数字、特殊符号中的任意三种";
    }
    return "";
  };

  const passwordError = registerForm.password === "" ? "" : validatePassword(registerForm.password);
  const passwordMismatch =
    registerForm.confirmPassword !== "" && registerForm.password !== registerForm.confirmPassword;

  /** 必填项填齐且校验通过后才可提交 */
  const canRegister =
    registerForm.username !== "" &&
    usernameError === "" &&
    registerForm.phone.trim() !== "" &&
    registerForm.password !== "" &&
    registerForm.confirmPassword !== "" &&
    registerForm.userCompany.trim() !== "" &&
    passwordError === "" &&
    !passwordMismatch;

  /* ------------------------------ 发送注册验证码 ------------------------------ */

  const { remaining: countdown, start: startCountdown } = useCountdown();
  const [sendingCode, setSendingCode] = useState(false);
  const canSendCode =
    MOBILE_REG.test(registerForm.phone.trim()) && countdown === 0 && !sendingCode;

  const handleSendCode = async () => {
    if (!canSendCode) return;
    setSendingCode(true);
    setRegisterError("");
    try {
      await sendRegisterSmsCode(registerForm.phone.trim());
      startCountdown();
    } catch (error) {
      showTips(getPersonalErrorMessage(error, "验证码发送失败，请稍后重试"));
    } finally {
      setSendingCode(false);
    }
  };

  /* ------------------------------ 提交注册 ------------------------------ */

  const [registerSubmitting, setRegisterSubmitting] = useState(false);

  const handleRegisterSubmit = async () => {
    if (!canRegister || registerSubmitting) return;
    setRegisterError("");
    // 两次密码是否一致由 passwordMismatch（字段级提示 + 红框）拦在提交之前
    if (!/^\d{6}$/.test(registerForm.verificationCode.trim())) {
      setRegisterError("请输入 6 位数字验证码");
      return;
    }
    if (!registerAgreed) {
      setRegisterError(AGREEMENT_REQUIRED_TEXT);
      return;
    }
    setRegisterSubmitting(true);
    try {
      await registerAccount({
        userMobile: registerForm.phone.trim(),
        userRealName: registerForm.username.trim(),
        userCompany: registerForm.userCompany.trim(),
        userPassword: registerForm.password,
        verificationCode: registerForm.verificationCode.trim(),
        userEmail: registerForm.email.trim() || undefined,
      });
      // 注册成功：回到登录页并用手机号预填账号，同时弹出成功提示
      setUsername(registerForm.phone.trim());
      setView("login");
      showTips("注册并开通成功，请使用该账号登录", "success");
    } catch (error) {
      showTips(getPersonalErrorMessage(error, "注册失败，请稍后重试"));
    } finally {
      setRegisterSubmitting(false);
    }
  };

  /* ------------------------------ 验证码登录 ------------------------------ */

  type SmsLoginField = "" | "mobile" | "code";
  const [smsForm, setSmsForm] = useState({ mobile: "", code: "" });
  const [smsFocusedField, setSmsFocusedField] = useState<SmsLoginField>("");
  const [smsSubmitting, setSmsSubmitting] = useState(false);

  const canSmsLogin = smsForm.mobile.trim() !== "" && smsForm.code.trim() !== "";

  const { remaining: smsCountdown, start: startSmsCountdown } = useCountdown();
  const [smsSendingCode, setSmsSendingCode] = useState(false);
  const canSendSmsCode =
    MOBILE_REG.test(smsForm.mobile.trim()) && smsCountdown === 0 && !smsSendingCode;

  const handleSendSmsCode = async () => {
    if (!canSendSmsCode) return;
    setSmsSendingCode(true);
    clearTips();
    try {
      await sendLoginSmsCode(smsForm.mobile.trim());
      startSmsCountdown();
    } catch (error) {
      showTips(getPersonalErrorMessage(error, "验证码发送失败，请稍后重试"));
    } finally {
      setSmsSendingCode(false);
    }
  };

  const handleSmsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSmsLogin || smsSubmitting) return;
    const mobile = smsForm.mobile.trim();
    const code = smsForm.code.trim();
    if (!MOBILE_REG.test(mobile)) {
      showTips("请输入正确的手机号");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      showTips("请输入 6 位数字验证码");
      return;
    }
    if (!loginAgreed) {
      showTips(AGREEMENT_REQUIRED_TEXT);
      return;
    }
    setSmsSubmitting(true);
    clearTips();
    try {
      const result = await personalLogin({ loginName: mobile, password: null, checkCode: code });
      await finishLogin(result, { mobile });
    } catch (error) {
      showTips(getPersonalErrorMessage(error));
    } finally {
      setSmsSubmitting(false);
    }
  };

  /* ------------------------------ 渲染 ------------------------------ */

  const setReg = (patch: Partial<RegisterForm>) => setRegisterForm((f) => ({ ...f, ...patch }));

  return (
    <div className="gl-login-page">
      <div className="gl-login-frame">
        {/* logo（与卡片左对齐，位于卡片上方） */}
        <div className="gl-logo">
          <img src={logoImg} alt="恒生聚源 ILDATA" />
        </div>

        {/* 登录卡片 */}
        <div className="gl-card">
          {/* 左侧 banner */}
          <div className="gl-banner">
            <img src={bannerAiImg} className="gl-banner-ai" alt="" />
            <img src={bannerBgImg} className="gl-banner-bg" alt="" />
            <img src={bannerRobotImg} className="gl-banner-robot" alt="" />
          </div>

          {/* 右侧表单：账号登录 / 个人注册 */}
          <div
            className={`gl-panel ${view === "register" ? "gl-panel-register" : "gl-panel-login"}`}
          >
            {view === "login" ? (
              <>
                <h1 className="gl-title">账号登录</h1>

                {/* 登录方式切换：选中态加粗 + 主题色下划线 */}
                <div className="gl-tabs" role="tablist">
                  {LOGIN_TABS.map((tab) => (
                    <button
                      key={tab.value}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === tab.value}
                      className="gl-tab"
                      onClick={() => switchLoginTab(tab.value)}
                    >
                      <span className={activeTab === tab.value ? "gl-tab-label gl-tab-active" : "gl-tab-label"}>
                        {tab.label}
                      </span>
                      <span
                        className="gl-tab-underline"
                        style={{ opacity: activeTab === tab.value ? 1 : 0 }}
                      />
                    </button>
                  ))}
                </div>

                {activeTab === "password" ? (
                  <>
                    <form className="gl-form" onSubmit={handleSubmit}>
                      {/* 账号 */}
                      <div className="gl-field">
                        <label htmlFor="login-username" className="gl-label">账号</label>
                        <div
                          className={`gl-input ${errorMessage ? "gl-input-error" : focusedField === "username" ? "gl-input-focus" : ""}`}
                        >
                          <input
                            id="login-username"
                            value={username}
                            onChange={(e) => {
                              setUsername(e.target.value);
                              setErrorMessage("");
                            }}
                            onFocus={() => setFocusedField("username")}
                            onBlur={() => setFocusedField("")}
                            type="text"
                            autoComplete="username"
                            placeholder="请输入手机号/用户名"
                          />
                        </div>
                      </div>

                      {/* 密码 */}
                      <div className="gl-field">
                        <label htmlFor="login-password" className="gl-label">密码</label>
                        <div
                          className={`gl-input gl-input-suffix ${errorMessage ? "gl-input-error" : focusedField === "password" ? "gl-input-focus" : ""}`}
                        >
                          <input
                            id="login-password"
                            value={password}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              setErrorMessage("");
                            }}
                            onFocus={() => setFocusedField("password")}
                            onBlur={() => setFocusedField("")}
                            type={showPassword ? "text" : "password"}
                            autoComplete="current-password"
                            placeholder="请输入密码"
                          />
                          <button
                            type="button"
                            className="gl-icon-btn"
                            aria-label={showPassword ? "隐藏密码" : "显示密码"}
                            onClick={() => setShowPassword((v) => !v)}
                          >
                            <img src={iconEye} alt="" />
                          </button>
                        </div>
                      </div>

                      {/* 登录失败提示 */}
                      {errorMessage && (
                        <div className="gl-alert">
                          <span className="gl-alert-icon">
                            <img src={iconError} alt="" />
                          </span>
                          <p>{errorMessage}</p>
                        </div>
                      )}

                      {/* 登录按钮（账号密码均填写后才可点击） */}
                      <button
                        type="submit"
                        className={`gl-btn-primary ${canLogin && !submitting ? "" : "gl-btn-disabled"}`}
                        disabled={!canLogin || submitting}
                      >
                        {submitting ? "登录中..." : "登录并授权"}
                      </button>
                    </form>

                    {/* 记住密码 + 协议勾选 */}
                    <div className="gl-checks">
                      <label className="gl-check">
                        <input
                          type="checkbox"
                          checked={remember}
                          onChange={(e) => onToggleRemember(e.target.checked)}
                        />
                        <span>记住密码</span>
                      </label>
                    </div>
                    <AgreementRow agreed={loginAgreed} onChange={setLoginAgreed} onOpen={openAgreement} />

                    {/* 注册入口 */}
                    <p className="gl-register-entry">
                      没有个人账号？
                      <button type="button" className="gl-link-brand" onClick={handleRegister}>
                        立即注册
                      </button>
                    </p>

                    {/* 客户服务 */}
                    <p className="gl-service">客户服务：400-820-7887 / service@gildata.com</p>
                  </>
                ) : (
                  <>
                    <form className="gl-form" onSubmit={handleSmsSubmit}>
                      {/* 手机号 */}
                      <div className="gl-field">
                        <label htmlFor="login-mobile" className="gl-label">手机号</label>
                        <div className={`gl-input ${smsFocusedField === "mobile" ? "gl-input-focus" : ""}`}>
                          <input
                            id="login-mobile"
                            value={smsForm.mobile}
                            onChange={(e) => setSmsForm((f) => ({ ...f, mobile: e.target.value }))}
                            onFocus={() => setSmsFocusedField("mobile")}
                            onBlur={() => setSmsFocusedField("")}
                            type="tel"
                            inputMode="numeric"
                            maxLength={11}
                            autoComplete="tel"
                            placeholder="请输入手机号"
                          />
                        </div>
                      </div>

                      {/* 验证码 */}
                      <div className="gl-field">
                        <label htmlFor="login-sms-code" className="gl-label">验证码</label>
                        <div className="gl-code-row">
                          <div className={`gl-input gl-flex-1 ${smsFocusedField === "code" ? "gl-input-focus" : ""}`}>
                            <input
                              id="login-sms-code"
                              value={smsForm.code}
                              onChange={(e) => setSmsForm((f) => ({ ...f, code: e.target.value }))}
                              onFocus={() => setSmsFocusedField("code")}
                              onBlur={() => setSmsFocusedField("")}
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              autoComplete="one-time-code"
                              placeholder="请输入6位数验证码"
                            />
                          </div>
                          <button
                            type="button"
                            className={`gl-btn-outline ${canSendSmsCode ? "" : "gl-btn-outline-disabled"}`}
                            disabled={!canSendSmsCode}
                            onClick={handleSendSmsCode}
                          >
                            {smsCountdown > 0 ? `${smsCountdown}s 后重发` : "发送验证码"}
                          </button>
                        </div>
                      </div>

                      {/* 登录按钮 */}
                      <button
                        type="submit"
                        className={`gl-btn-primary ${canSmsLogin && !smsSubmitting ? "" : "gl-btn-disabled"}`}
                        disabled={!canSmsLogin || smsSubmitting}
                      >
                        {smsSubmitting ? "登录中..." : "登录并授权"}
                      </button>
                    </form>

                    {/* 记住密码 + 协议勾选（验证码登录记的是手机号） */}
                    <div className="gl-checks">
                      <label className="gl-check">
                        <input
                          type="checkbox"
                          checked={remember}
                          onChange={(e) => onToggleRemember(e.target.checked)}
                        />
                        <span>记住密码</span>
                      </label>
                    </div>
                    <AgreementRow agreed={loginAgreed} onChange={setLoginAgreed} onOpen={openAgreement} />

                    <p className="gl-register-entry">
                      没有个人账号？
                      <button type="button" className="gl-link-brand" onClick={handleRegister}>
                        立即注册
                      </button>
                    </p>

                    <p className="gl-service">客户服务：400-820-7887 / service@gildata.com</p>
                  </>
                )}
              </>
            ) : (
              <>
                {/* 个人注册：固定顶部 */}
                <div className="gl-register-head">
                  <button type="button" className="gl-back" onClick={handleBackToLogin}>
                    <span className="gl-back-icon">
                      <img src={iconBack} alt="" />
                    </span>
                    <span>返回</span>
                  </button>
                  <h2 className="gl-title">个人注册</h2>
                </div>

                {/* 滚动区域：注册表单 + 开通说明 */}
                <div className="gl-register-scroll">
                  <div className="gl-register-body">
                    {/* 用户名 */}
                    <div className="gl-field">
                      <label htmlFor="register-username" className="gl-label">
                        姓名<span className="gl-required"> *</span>
                      </label>
                      <div
                        className={`gl-input ${usernameError ? "gl-input-error" : registerFocusedField === "username" ? "gl-input-focus" : ""}`}
                      >
                        <input
                          id="register-username"
                          value={registerForm.username}
                          onChange={(e) => {
                            setReg({ username: e.target.value });
                            onUsernameInput(e);
                          }}
                          onFocus={() => setRegisterFocusedField("username")}
                          onBlur={() => setRegisterFocusedField("")}
                          type="text"
                          autoComplete="username"
                          placeholder="请输入姓名"
                        />
                      </div>
                      {usernameError && <p className="gl-field-error">{usernameError}</p>}
                    </div>

                    {/* 手机号 */}
                    <div className="gl-field">
                      <label htmlFor="register-phone" className="gl-label">
                        手机号码<span className="gl-required"> *</span>
                      </label>
                      <div className="gl-code-row">
                        <div
                          className={`gl-input gl-input-prefix ${registerFocusedField === "phone" ? "gl-input-focus" : ""}`}
                        >
                          <span className="gl-prefix">+86</span>
                          <img src={iconCaretDown} className="gl-caret" alt="" />
                        </div>
                        <div
                          className={`gl-input gl-flex-1 ${registerFocusedField === "phone" ? "gl-input-focus" : ""}`}
                        >
                          <input
                            id="register-phone"
                            value={registerForm.phone}
                            onChange={(e) => setReg({ phone: e.target.value })}
                            onFocus={() => setRegisterFocusedField("phone")}
                            onBlur={() => setRegisterFocusedField("")}
                            type="tel"
                            autoComplete="tel"
                            placeholder="请输入手机号"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 密码 */}
                    <div className="gl-field">
                      <label htmlFor="register-password" className="gl-label">
                        设置密码<span className="gl-required"> *</span>
                      </label>
                      <div
                        className={`gl-input gl-input-suffix ${passwordError ? "gl-input-error" : registerFocusedField === "password" ? "gl-input-focus" : ""}`}
                      >
                        <input
                          id="register-password"
                          value={registerForm.password}
                          onChange={(e) => setReg({ password: e.target.value })}
                          onFocus={() => setRegisterFocusedField("password")}
                          onBlur={() => setRegisterFocusedField("")}
                          type={showRegisterPassword ? "text" : "password"}
                          autoComplete="new-password"
                          placeholder="6~18字符，包含大小写字母、数字、特殊符号任意3种"
                        />
                        <button
                          type="button"
                          className="gl-icon-btn"
                          aria-label={showRegisterPassword ? "隐藏密码" : "显示密码"}
                          onClick={() => setShowRegisterPassword((v) => !v)}
                        >
                          <img src={iconEye} alt="" />
                        </button>
                      </div>
                      {passwordError && <p className="gl-field-error">{passwordError}</p>}
                    </div>

                    {/* 确认密码 */}
                    <div className="gl-field">
                      <label htmlFor="register-confirm-password" className="gl-label">
                        密码确认<span className="gl-required"> *</span>
                      </label>
                      <div
                        className={`gl-input gl-input-suffix ${passwordMismatch ? "gl-input-error" : registerFocusedField === "confirmPassword" ? "gl-input-focus" : ""}`}
                      >
                        <input
                          id="register-confirm-password"
                          value={registerForm.confirmPassword}
                          onChange={(e) => setReg({ confirmPassword: e.target.value })}
                          onFocus={() => setRegisterFocusedField("confirmPassword")}
                          onBlur={() => setRegisterFocusedField("")}
                          type={showRegisterConfirmPassword ? "text" : "password"}
                          autoComplete="new-password"
                          placeholder="请确认密码"
                        />
                        <button
                          type="button"
                          className="gl-icon-btn"
                          aria-label={showRegisterConfirmPassword ? "隐藏密码" : "显示密码"}
                          onClick={() => setShowRegisterConfirmPassword((v) => !v)}
                        >
                          <img src={iconEye} alt="" />
                        </button>
                      </div>
                      {passwordMismatch && (
                        <p className="gl-field-error">两次输入的密码不一致，请重新输入</p>
                      )}
                    </div>

                    {/* 验证码 */}
                    <div className="gl-field">
                      <label htmlFor="register-code" className="gl-label">
                        验证码<span className="gl-required"> *</span>
                      </label>
                      <div className="gl-code-row">
                        <div
                          className={`gl-input gl-flex-1 ${registerFocusedField === "verificationCode" ? "gl-input-focus" : ""}`}
                        >
                          <input
                            id="register-code"
                            value={registerForm.verificationCode}
                            onChange={(e) => setReg({ verificationCode: e.target.value })}
                            onFocus={() => setRegisterFocusedField("verificationCode")}
                            onBlur={() => setRegisterFocusedField("")}
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            autoComplete="one-time-code"
                            placeholder="请填写验证码"
                          />
                        </div>
                        <button
                          type="button"
                          className={`gl-btn-outline ${canSendCode ? "" : "gl-btn-outline-disabled"}`}
                          disabled={!canSendCode}
                          onClick={handleSendCode}
                        >
                          {countdown > 0 ? `${countdown}s 后重发` : "发送验证码"}
                        </button>
                      </div>
                    </div>

                    {/* 邮箱（选填） */}
                    <div className="gl-field">
                      <label htmlFor="register-email" className="gl-label">邮箱</label>
                      <div className={`gl-input ${registerFocusedField === "email" ? "gl-input-focus" : ""}`}>
                        <input
                          id="register-email"
                          value={registerForm.email}
                          onChange={(e) => setReg({ email: e.target.value })}
                          onFocus={() => setRegisterFocusedField("email")}
                          onBlur={() => setRegisterFocusedField("")}
                          type="email"
                          autoComplete="email"
                          placeholder="请输入邮箱"
                        />
                      </div>
                    </div>

                    {/* 机构名称（必填） */}
                    <div className="gl-field">
                      <label htmlFor="register-company" className="gl-label">
                        机构名称<span className="gl-required"> *</span>
                      </label>
                      <div className={`gl-input ${registerFocusedField === "userCompany" ? "gl-input-focus" : ""}`}>
                        <input
                          id="register-company"
                          value={registerForm.userCompany}
                          onChange={(e) => setReg({ userCompany: e.target.value })}
                          onFocus={() => setRegisterFocusedField("userCompany")}
                          onBlur={() => setRegisterFocusedField("")}
                          type="text"
                          placeholder="请输入机构名称"
                        />
                      </div>
                    </div>

                    {/* 开通说明 */}
                    <div className="gl-notice">
                      <p>将为您开通两类产品</p>
                      <p>数据地图 MCP 标准版</p>
                      <ul>
                        <li>在 IDE / Agent 客户端调用金融问数、选股选基与研报公告等 MCP 工具</li>
                        <li>适合投研助手、自动化问数与数据接入场景</li>
                      </ul>
                      <p>WarrenQ F1</p>
                      <ul>
                        <li>终端内综合助手、文档中心、定时任务与技能广场</li>
                        <li>适合日常投研浏览、文档协作与智能问答场景</li>
                      </ul>
                    </div>
                  </div>
                </div>

                {/* 固定底部：注册并开通 + 协议 */}
                <div className="gl-register-foot">
                  <button
                    type="button"
                    className={`gl-btn-primary ${canRegister && !registerSubmitting ? "" : "gl-btn-disabled"}`}
                    disabled={!canRegister || registerSubmitting}
                    onClick={handleRegisterSubmit}
                  >
                    {registerSubmitting ? "提交中..." : "注册并开通"}
                  </button>
                  {registerError && <p className="gl-field-error">{registerError}</p>}
                  <AgreementRow
                    agreed={registerAgreed}
                    onChange={(v) => {
                      setRegisterAgreed(v);
                      if (v) setRegisterError("");
                    }}
                    onOpen={openAgreement}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 轻提示：白底、40px 高、前缀图标按类型区分，3 秒后自动消失 */}
      {tipsMessage && (
        <div className="gl-tips" role="alert">
          <img src={tipsType === "success" ? iconSuccess : iconError} alt="" />
          <p>{tipsMessage}</p>
        </div>
      )}
    </div>
  );
}

/** 协议勾选行（登录两 tab 与注册共用）：链接不包进 label，避免点协议时连带切换勾选框。 */
function AgreementRow({
  agreed,
  onChange,
  onOpen,
}: {
  agreed: boolean;
  onChange: (v: boolean) => void;
  onOpen: (kind: "policy" | "protocol") => void;
}) {
  return (
    <div className="gl-agreement">
      <label className="gl-check">
        <input type="checkbox" checked={agreed} onChange={(e) => onChange(e.target.checked)} />
        <span className="gl-agreement-text">我已阅读并同意</span>
      </label>
      <button type="button" className="gl-link-title" onClick={() => onOpen("policy")}>
        《隐私政策》
      </button>
      <span className="gl-agreement-text">和</span>
      <button type="button" className="gl-link-title" onClick={() => onOpen("protocol")}>
        《服务协议》
      </button>
    </div>
  );
}
