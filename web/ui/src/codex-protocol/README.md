# `src/codex-protocol/` — GENERATED, DO NOT EDIT

来源：`codex app-server generate-ts -o <this-dir> --experimental`
（实现：`codex-rs/app-server-protocol` ts-rs 导出，`cli/src/main.rs` 的
`GenerateTs` 子命令）。

* 生成所用 codex 版本：`codex-cli 0.0.0`（本地 dev 构建，
  `codex-rs/target/debug/codex.exe --version`）。
* 前后端必须同版本发布；后端加字段后重新生成即可。
* 含实验性 API（`--experimental`），对应前端 `initialize`
  `capabilities.experimentalApi=true`。
* `src/api/*` 手写层只引用这些类型，不复制协议形状。
