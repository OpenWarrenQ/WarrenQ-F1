//! WarrenQ F1 桌面外壳（Tauri 2）：只做窗口 + 进程托管，业务零改动。
//!
//! 架构（与 `web/launcher` 的 prod 模式一致，只是把浏览器换成内嵌 WebView）：
//! ```text
//! WarrenQ.exe
//!   ├─ sidecar: codex-app-server.exe  --listen ws://127.0.0.1:18705
//!   ├─ sidecar: codex-web-server.exe  --port 21956 --static-dir <dist> ...
//!   └─ WebView2 窗口 ── 加载 http://127.0.0.1:21956/ （同源，前端/rpc/api 全不变）
//! no-sidecar 模式（AI_DATA_AGENT_NO_SIDECAR=1）：跳过残留清理与 sidecar 托管，后端由外部常驻进程提供（web-dev-tauri.bat 双弹窗）。
//! ```
//!
//! 退出语义（用户确认：X 真关）：点右上 ✕ → `plugin:window|close` → `CloseRequested`
//! → 杀两个 sidecar → 进程退出。**不做托盘常驻**，所以桌面版不承担 7×24 收 IM 消息。
//!
//! 启动和登录共用 900 × 540 窗口，登录态确认后切到工作台尺寸。
//!
//! 本 crate 独立于 `codex-rs` workspace（根目录无 Cargo.toml，不会被自动吸纳），
//! 因此不继承 workspace 的 clippy deny 规则；但仍按同一规范写：禁 `unwrap`/`expect`。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod clipboard;
mod config;
mod sidecar;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{
    LogicalSize, Manager, PhysicalPosition, PhysicalSize, Size, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use config::ShellConfig;
use sidecar::Sidecars;

const LOGIN_SIZE: LogicalSize<f64> = LogicalSize::new(900.0, 540.0);
const WORKSPACE_FALLBACK_SIZE: LogicalSize<f64> = LogicalSize::new(1280.0, 720.0);
const WORKSPACE_MIN_SIZE: LogicalSize<f64> = LogicalSize::new(960.0, 600.0);
const WORKSPACE_SCREEN_RATIO: f64 = 0.8;

#[derive(Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum MainWindowMode {
    #[default]
    Login,
    Workspace,
}

#[derive(Default)]
struct ShellState {
    sidecars: Mutex<Option<Sidecars>>,
    window_mode: Mutex<MainWindowMode>,
}

fn main() {
    let cfg = ShellConfig::from_env();
    // 安装目录 log/：`web-build-tauri` 产物的默认运行日志目录。
    // best-effort 建目录（Program Files 只读时失败也不阻塞启动，控制台仍有输出）。
    // 按天拆分：`WarrenQ F1-YYYY-MM-DD.log`（本地日期），保留 14 天轮转。
    let install_log_dir = sidecar::install_log_dir();
    let _ = std::fs::create_dir_all(&install_log_dir);
    let log_date = sidecar::local_date_string();
    let desktop_file_name = sidecar::desktop_log_file_name(&log_date);
    sidecar::ensure_file_with_bom(&install_log_dir.join(format!("{desktop_file_name}.log")));

    let builder = tauri::Builder::default()
        // 单实例：第二次双击只把已有窗口拉到前台，避免抢 21956 / 18705。
        // 必须最先注册——第二个实例在插件初始化阶段就退出，不会走到 setup 里的进程清理。
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(14))
                .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
                .max_file_size(10_485_760u128)
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Folder {
                        path: install_log_dir.clone(),
                        file_name: Some(desktop_file_name.clone()),
                    }),
                ])
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // 自建命令：剪贴板与拖放文件处理、登录和工作台窗口切换。
        .invoke_handler(tauri::generate_handler![
            read_clipboard_files,
            read_paths_info,
            save_clipboard_image,
            set_main_window_mode,
        ])
        .manage(ShellState::default())
        .setup(move |app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("resolve app_data_dir failed: {e}"))?;
            let resource_dir = app.path().resource_dir().ok();

            // 首次加载完成后，启动页脚本已就绪。后续导航和刷新共用已启动的服务。
            let startup = Mutex::new(Some((cfg.clone(), data_dir, resource_dir)));
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("WarrenQ F1")
                .inner_size(LOGIN_SIZE.width, LOGIN_SIZE.height)
                .center()
                .decorations(false)
                .resizable(false)
                .on_page_load(move |window, payload| {
                    if !matches!(payload.event(), PageLoadEvent::Finished) {
                        return;
                    }
                    let Ok(mut pending) = startup.lock() else {
                        return;
                    };
                    if let Some((cfg, data_dir, resource_dir)) = pending.take() {
                        std::thread::spawn(move || {
                            if let Err(e) = start_front_page(&window, cfg, data_dir, resource_dir) {
                                log::error!("desktop startup failed: {e}");
                                update_startup_progress(&window, None, &e);
                            }
                        });
                    }
                })
                .build()
                .map_err(|e| format!("build main window failed: {e}"))?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // X 真关：窗口关闭即销毁 sidecar，不常驻、不驻留托盘。
            if let WindowEvent::CloseRequested { .. } = event {
                let app = window.app_handle();
                if let Some(state) = app.try_state::<ShellState>() {
                    match state.sidecars.lock() {
                        Ok(mut slot) => {
                            if let Some(mut children) = slot.take() {
                                log::info!("window closing, stopping sidecars");
                                children.kill_all();
                            }
                        }
                        Err(e) => log::error!("lock sidecars slot failed: {e}"),
                    }
                }
                app.exit(0);
            }
        });

    if let Err(e) = builder.run(tauri::generate_context!()) {
        eprintln!("tauri run failed: {e}");
        std::process::exit(1);
    }
}

fn start_front_page(
    window: &WebviewWindow,
    mut cfg: ShellConfig,
    data_dir: PathBuf,
    resource_dir: Option<PathBuf>,
) -> Result<(), String> {
    update_startup_progress(window, Some(10), "正在准备本地服务…");
    if let Err(e) = std::fs::create_dir_all(&data_dir) {
        log::warn!("create data dir {} failed: {e}", data_dir.display());
    }
    if let Some(ref dir) = resource_dir {
        log::info!("resource_dir={}", dir.display());
    }
    let dist_dir = sidecar::resolve_dist_dir_with_resource(resource_dir.as_deref());
    if !dist_dir.join("index.html").is_file() {
        return Err(format!(
            "前端资源缺失：{} 缺少 index.html，请重装应用",
            dist_dir.display()
        ));
    }

    if cfg.no_sidecar {
        log::info!("no-sidecar mode: using externally managed app-server/web-server");
    } else {
        start_sidecars(window, &mut cfg, &data_dir, &dist_dir)?;
    }

    update_startup_progress(window, Some(85), "正在检查本地服务…");
    if !sidecar::wait_healthz(cfg.port, 60) {
        return Err(format!(
            "本地服务启动超时：127.0.0.1:{} 无响应，请检查端口占用后重启应用",
            cfg.port
        ));
    }
    let url = front_url(cfg.port, cfg.no_sidecar)?;
    update_startup_progress(window, Some(100), "本地服务已就绪");
    // 给 WebView 留出显示完成状态的时间。
    std::thread::sleep(Duration::from_millis(150));
    log::info!("web/server ready, navigating to {url}");
    window
        .navigate(url)
        .map_err(|e| format!("打开应用页面失败：{e}"))
}

fn start_sidecars(
    window: &WebviewWindow,
    cfg: &mut ShellConfig,
    data_dir: &Path,
    dist_dir: &Path,
) -> Result<(), String> {
    let app_exe =
        sidecar::resolve_binary("codex-app-server").map_err(|e| format!("启动失败：{e}"))?;
    let web_exe =
        sidecar::resolve_binary("codex-web-server").map_err(|e| format!("启动失败：{e}"))?;
    if !cfg.no_kill {
        sidecar::kill_previous();
        std::thread::sleep(Duration::from_millis(500));
    }
    // 两个 sidecar 和窗口都使用预检后的地址。
    sidecar::assign_ports(cfg, data_dir);
    log::info!(
        "resolved ports: web={} upstream={}",
        cfg.port,
        cfg.upstream_ws
    );

    update_startup_progress(window, Some(35), "正在启动应用服务…");
    let children = Sidecars::spawn(cfg, &app_exe, &web_exe, dist_dir, data_dir, || {
        update_startup_progress(window, Some(65), "正在启动本地网关…");
    })
    .map_err(|e| format!("启动失败：{e}"))?;

    let state = window.state::<ShellState>();
    let mut slot = state.sidecars.lock().map_err(|e| e.to_string())?;
    *slot = Some(children);
    Ok(())
}
/// 前端入口 URL：`http://127.0.0.1:<port>/`。
///
/// `dev_bust` 为 true（no-sidecar 的 dev 联调模式）时追加一次性查询参数
/// `?__dev=<epoch>`：WebView2 的磁盘缓存按 URL 存，而 dev（Vite 代理）与
/// prod（`ServeDir` 托管 dist）共用 `:21956` 且都不带 `Cache-Control`/`ETag`，
/// 曾出现「先跑过 prod → 再起 dev，窗口里仍是旧打包产物（引用早已不存在的
/// index-*.js）」的命中。带参数即换 URL 键，强制拉新的 Vite 入口页。
/// prod 侧保持无参（同时由 web/server 给 `index.html` 补 `no-cache`）。
fn front_url(port: u16, dev_bust: bool) -> Result<tauri::Url, String> {
    let raw = if dev_bust {
        let epoch_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        format!("http://127.0.0.1:{port}/?__dev={epoch_ms}")
    } else {
        format!("http://127.0.0.1:{port}/")
    };
    tauri::Url::parse(&raw).map_err(|e| format!("parse {raw} failed: {e}"))
}

/// 读剪贴板里的文件列表（粘贴文件用），返回 `{path,name,isDirectory}`。
///
/// 为什么不用前端 `clipboardData.files`：WebView2 里 `File` 对象没有 `path` 字段，
/// 拿不到真实路径，只能由壳读 Windows `CF_HDROP`。无文件时返回空数组，
/// 提示文案交给前端（前端才知道是“截图”还是“纯文本”）。
#[tauri::command]
fn read_clipboard_files() -> Vec<clipboard::PathInfo> {
    let paths = clipboard::read_clipboard_files();
    if !paths.is_empty() {
        log::info!("read_clipboard_files: {} path(s)", paths.len());
    }
    paths
}

/// 把拖放事件给的绝对路径批量补成 `{path,name,isDirectory}`（拖放文件/文件夹用）。
///
/// 路径本身来自 Tauri 的 `tauri://drag-drop` 事件（wry 已从 `CF_HDROP` 解好），
/// 这里只补末段名与目录标记，避免前端拿不到 `isStat` 只能一律当文件。
#[tauri::command]
fn read_paths_info(paths: Vec<String>) -> Vec<clipboard::PathInfo> {
    let infos = clipboard::read_paths_info(paths);
    log::info!("read_paths_info: {} path(s)", infos.len());
    infos
}

/// 把剪贴板里的截图落盘到工作区临时目录，返回可直接插 `file-card` 的路径信息。
///
/// 截图（PrintScreen / Win+Shift+S / 微信等）剪贴板里只有位图没有文件路径，
/// 前端拿不到 `File.path`，只能由壳写盘：
/// `<workspaceDir>/.agent/tmp/paste-<YYYY-MM-DD>/paste-<时间戳>.png|bmp`。
/// 失败时返回中文原因（前端直接弹提示，不再自己猜是「截图」还是「纯文本」）。
#[tauri::command]
fn save_clipboard_image(workspace_dir: String) -> Result<clipboard::PathInfo, String> {
    clipboard::save_clipboard_image(&workspace_dir)
}

/// 同一模式的重复通知无需调整尺寸，保留用户手动设置的工作台窗口大小。
#[tauri::command]
fn set_main_window_mode(
    window: WebviewWindow,
    state: tauri::State<'_, ShellState>,
    mode: MainWindowMode,
) -> Result<(), String> {
    let mut current = state.window_mode.lock().map_err(|e| e.to_string())?;
    if *current == mode {
        return Ok(());
    }
    apply_window_mode(&window, &mode).map_err(|e| e.to_string())?;
    *current = mode;
    Ok(())
}

fn apply_window_mode(window: &WebviewWindow, mode: &MainWindowMode) -> tauri::Result<()> {
    match mode {
        MainWindowMode::Login => {
            window.unmaximize()?;
            window.set_min_size(None::<LogicalSize<f64>>)?;
            window.set_size(LOGIN_SIZE)?;
            window.set_resizable(false)?;
            window.center()
        }
        MainWindowMode::Workspace => {
            let monitor = window.current_monitor().ok().flatten();
            let screen = monitor
                .as_ref()
                .map(|monitor| (*monitor.size(), monitor.scale_factor()));
            let (size, min_size) = workspace_window_sizes(screen);
            window.set_resizable(true)?;

            // 按登录窗口所在的显示器定位，避免窗口扩展后跨屏，导致居中时选中另一块屏幕。
            if let (Some(monitor), Size::Physical(physical_size)) = (&monitor, size) {
                let work_area = monitor.work_area();
                let offset_x = work_area.size.width.saturating_sub(physical_size.width) / 2;
                let offset_y = work_area.size.height.saturating_sub(physical_size.height) / 2;
                window.set_position(PhysicalPosition::new(
                    work_area.position.x + offset_x as i32,
                    work_area.position.y + offset_y as i32,
                ))?;
            }

            window.set_size(size)?;
            window.set_min_size(Some(min_size))
        }
    }
}

fn workspace_window_sizes(screen: Option<(PhysicalSize<u32>, f64)>) -> (Size, LogicalSize<f64>) {
    // Windows 读取不到显示器信息时可能返回 0 × 0。
    let screen = screen.filter(|(size, scale)| {
        size.width > 0 && size.height > 0 && scale.is_finite() && *scale > 0.0
    });
    let (size, scale_factor) = screen.map_or(
        (Size::Logical(WORKSPACE_FALLBACK_SIZE), 1.0),
        |(screen, scale)| {
            let width = (f64::from(screen.width) * WORKSPACE_SCREEN_RATIO).round() as u32;
            let height = (f64::from(screen.height) * WORKSPACE_SCREEN_RATIO).round() as u32;
            (Size::Physical(PhysicalSize::new(width, height)), scale)
        },
    );
    let logical_size = size.to_logical::<f64>(scale_factor);
    // 小屏幕或高 DPI 下，初始尺寸可能小于工作台通常的最小尺寸。
    let min_size = LogicalSize::new(
        WORKSPACE_MIN_SIZE.width.min(logical_size.width),
        WORKSPACE_MIN_SIZE.height.min(logical_size.height),
    );
    (size, min_size)
}

fn update_startup_progress(window: &WebviewWindow, percent: Option<u8>, message: &str) {
    let update = serde_json::json!({ "percent": percent, "message": message });
    if let Err(e) = window.eval(format!("window.updateStartupProgress?.({update});")) {
        log::debug!("update startup progress failed: {e}");
    }
}

#[cfg(test)]
mod workspace_window_tests {
    use super::*;

    #[test]
    fn workspace_uses_eighty_percent_of_each_screen_dimension() {
        let (size, min_size) = workspace_window_sizes(Some((PhysicalSize::new(1920, 1080), 1.0)));

        assert_eq!(size, Size::Physical(PhysicalSize::new(1536, 864)));
        assert_eq!(min_size, WORKSPACE_MIN_SIZE);
    }

    #[test]
    fn small_screen_relaxes_the_minimum_on_only_the_constrained_axis() {
        let (size, min_size) = workspace_window_sizes(Some((PhysicalSize::new(1280, 720), 1.0)));

        assert_eq!(size, Size::Physical(PhysicalSize::new(1024, 576)));
        assert_eq!(min_size, LogicalSize::new(960.0, 576.0));
    }

    #[test]
    fn high_dpi_uses_physical_dimensions_and_a_logical_minimum() {
        let (size, min_size) = workspace_window_sizes(Some((PhysicalSize::new(1600, 900), 1.25)));

        assert_eq!(size, Size::Physical(PhysicalSize::new(1280, 720)));
        assert_eq!(min_size, LogicalSize::new(960.0, 576.0));
    }

    #[test]
    fn unavailable_screen_uses_the_default_size() {
        for screen in [
            None,
            Some((PhysicalSize::new(0, 0), 1.0)),
            Some((PhysicalSize::new(1920, 1080), 0.0)),
        ] {
            let (size, min_size) = workspace_window_sizes(screen);
            assert_eq!(size, Size::Logical(LogicalSize::new(1280.0, 720.0)));
            assert_eq!(min_size, WORKSPACE_MIN_SIZE);
        }
    }
}
