//! dev 自拉起 Vite：`--dev` 下本服务是唯一入口。
//!
//! 流程：`spawn_vite(ui_dir)` 起 `pnpm dev` 子进程 -> `wait_for_vite()`
//! 轮询到 Vite 就绪。Vite 起不来也不阻塞主服务（前端代理返回 502 提示手动起）。
//!
//! 日志：Vite 子进程的 stdout/stderr 同时往两处写——
//! 控制台（透传到本进程 stdio，`web-dev` 脚本再 tee 到 `log/web-server.log`）
//! 与按天 `log/vite-YYYY-MM-DD.log`（追加，新文件带 BOM；跨天自动换文件）。

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

/// Vite 独立日志路径：`<dir>/vite-YYYY-MM-DD.log` 按天（本地日期）。
/// `CODEX_LOG_DIR` 优先（桌面安装包 `log/`），否则仓库根 `log/`。
///
/// 兼容两种 cwd：仓库根下跑（`web/ui/package.json` 存在）与
/// `web/server` 下跑（`../ui/package.json` 存在）。
fn local_date() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn resolve_vite_log_path() -> PathBuf {
    let name = format!("vite-{}.log", local_date());
    if let Ok(v) = std::env::var("CODEX_LOG_DIR") {
        let trimmed = v.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join(name);
        }
    }
    if Path::new("web/ui/package.json").exists() {
        PathBuf::from("log").join(name)
    } else if Path::new("../ui/package.json").exists() {
        PathBuf::from("../../log").join(name)
    } else {
        PathBuf::from("log").join(name)
    }
}

/// 起 `pnpm --dir <ui_dir> <script>` 子进程（输出透传到本进程 stdio，方便看 Vite 日志）。
///
/// 注意：不要改子进程 cwd——`ui_dir`（`resolve_ui_dir` 选出）与 pnpm `--dir`
/// 都相对**本进程 cwd**解析，保持两者一致即可：
/// 仓库根下跑 → `web/ui`；`web/server` 下跑 → `../ui`。
///
/// 也不给脚本透传 `--port/--host/--mode` 参数：pnpm 会把 `--` 原样转给 vite，
/// vite 不解析它，导致 host 回落到 ::1、Rust 代理连不上 127.0.0.1。
/// 端口与 host 已锁死在 `web/ui/vite.config.ts`（`server.host/port/strictPort`），
/// mode 靠脚本名区分（`dev` / `dev:test`，后者读 `.env.test`）。
///
/// 另在 `log/vite-YYYY-MM-DD.log` 再记录一份（按天追加，新文件带 BOM 防乱码）；
/// 日志文件建不出来时回落到旧行为（stdio 透传，保证服务照常起）。
pub fn spawn_vite(ui_dir: &Path, script: &str) -> std::io::Result<tokio::process::Child> {
    tracing::info!("spawning vite ({script}) in {}", ui_dir.display());
    let log_path = resolve_vite_log_path();
    let log_file = open_vite_log(&log_path);
    let Some(std_file) = log_file else {
        tracing::warn!(
            "create vite log {} failed; vite output goes to console only",
            log_path.display()
        );
        return spawn_vite_inherit(ui_dir, script);
    };
    let shared = match std_file.try_clone() {
        Ok(f) => Arc::new(tokio::sync::Mutex::new(tokio::fs::File::from_std(f))),
        Err(e) => {
            tracing::warn!("clone vite log handle failed ({e}); vite output goes to console only");
            return spawn_vite_inherit(ui_dir, script);
        }
    };
    tracing::info!("vite log at {}", log_path.display());

    let mut cmd = vite_command(ui_dir, script);
    cmd.stdin(std::process::Stdio::null());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    let mut child = cmd.spawn()?;
    if let Some(out) = child.stdout.take() {
        pump_to_console_and_file(out, Arc::clone(&shared), false);
    }
    if let Some(err) = child.stderr.take() {
        pump_to_console_and_file(err, Arc::clone(&shared), true);
    }
    Ok(child)
}

/// 建目录 + 按天追加 `log/vite-YYYY-MM-DD.log`，新文件预写 UTF-8 BOM 防乱码；
/// 失败返回 `None`（调用方回落透传）。
fn open_vite_log(log_path: &Path) -> Option<std::fs::File> {
    if let Some(parent) = log_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).ok()?;
        }
    }
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path)
        .ok()?;
    if f.metadata().map(|m| m.len() == 0).unwrap_or(true) {
        use std::io::Write;
        let _ = f.write_all(b"\xef\xbb\xbf");
    }
    Some(f)
}

/// 日志文件不可用时的回落：stdio 透传（改动前的行为）。
fn spawn_vite_inherit(ui_dir: &Path, script: &str) -> std::io::Result<tokio::process::Child> {
    let mut cmd = vite_command(ui_dir, script);
    cmd.stdin(std::process::Stdio::null());
    cmd.spawn()
}

/// 按平台组装 `pnpm <script>` 命令（Windows 走 `cmd /C` 才能解析到 `pnpm.cmd`）。
fn vite_command(ui_dir: &Path, script: &str) -> tokio::process::Command {
    #[cfg(windows)]
    {
        let mut cmd = tokio::process::Command::new("cmd");
        cmd.args(["/C", "pnpm", "--dir", &ui_dir.to_string_lossy(), script]);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = tokio::process::Command::new("pnpm");
        cmd.args(["--dir", &ui_dir.to_string_lossy(), script]);
        cmd
    }
}

/// 把子进程一端 pipe 的每一行同时写到控制台与按天 `log/vite-YYYY-MM-DD.log`。
/// 文件写失败只丢该行（控制台已有输出，文件只是“再记录一份”）。
/// 输出本身 UTF-8（`println!`），文件头 BOM 已在 `open_vite_log` 预写，记事本不再乱码。
fn pump_to_console_and_file<R>(
    reader: R,
    file: Arc<tokio::sync::Mutex<tokio::fs::File>>,
    is_stderr: bool,
) where
    R: tokio::io::AsyncRead + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
        let mut lines = tokio::io::BufReader::new(reader).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if is_stderr {
                eprintln!("{line}");
            } else {
                println!("{line}");
            }
            let mut f = file.lock().await;
            let _ = f.write_all(format!("{line}\n").as_bytes()).await;
        }
    });
}

/// 轮询 Vite HTTP 是否就绪（最多 `timeout_secs` 秒）。
pub async fn wait_for_vite(vite_url: &str, timeout_secs: u64) {
    let client = reqwest::Client::new();
    let deadline = std::time::Instant::now() + Duration::from_secs(timeout_secs);
    while std::time::Instant::now() < deadline {
        if let Ok(r) = client.get(vite_url).send().await {
            if r.status().is_success() || r.status().is_client_error() {
                tracing::info!("vite dev ready at {vite_url}");
                return;
            }
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    tracing::warn!(
        "vite dev not ready at {vite_url} after {timeout_secs}s; frontend proxy will 502 until it starts"
    );
}

#[cfg(test)]
mod daily_log_tests {
    use super::{local_date, resolve_vite_log_path};

    #[test]
    fn vite_name_is_dated() {
        let d = local_date();
        assert_eq!(d.len(), 10);
        let p = resolve_vite_log_path();
        let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
        assert!(name.starts_with("vite-"), "name={name}");
        assert!(name.ends_with(".log"), "name={name}");
        assert!(name.contains(&d), "name={name} date={d}");
    }
}
