// 构建期开关：正式 login 页常驻，无需隔离。
// `TEST_LOGIN_ENABLED` 仅为兼容保留（旧 `#/test-login` 门控已删除，路由侧直接重定向到 `#/login`）。
// 新代码不要再读它；是否显示登录入口恒为 true。
export const TEST_LOGIN_ENABLED: boolean = import.meta.env.VITE_ENABLE_TEST_LOGIN === "1";

/** 正式登录入口是否可用：恒 true（`#/login` 常驻路由）。 */
export const LOGIN_ENABLED = true as const;
