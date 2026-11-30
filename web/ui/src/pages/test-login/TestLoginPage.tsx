// 兼容 wrapper：旧 `#/test-login` 入口统一渲染正式 login 页（`#/login`）。
// 新代码请直接用 `pages/login/LoginPage`；本文件仅为兼容保留，后续可删除。

export { LoginPage as TestLoginPage } from "../login/LoginPage";
