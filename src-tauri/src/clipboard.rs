//! 剪贴板/拖放 → 真实文件信息（Windows `CF_HDROP`）+ 截图落盘（`PNG`/`CF_DIB`）。
//!
//! 背景（为什么必须放在壳里）：
//! - Tauri 在 Windows 上用 `wry` 的 `IDropTarget` 接管了 WebView2 的拖放，并关闭了
//!   `SetAllowExternalDrop`；页面里的 HTML5 `drop` 拿不到可用的 `DataTransfer`，
//!   真实路径只通过 `tauri://drag-drop` 事件（payload.paths）送进前端。
//! - 剪贴板里的「文件」（资源管理器里复制的）在 WebView2 中 `ClipboardEvent.clipboardData`
//!   的 `File` 对象没有 `path` 字段，浏览器层同样拿不到路径。
//! - 截图（PrintScreen / Win+Shift+S / 微信等）剪贴板里**只有位图、没有文件**：既没有
//!   `CF_HDROP` 也没有路径，只能由壳把位图写到磁盘，再把落盘路径交给前端当附件。
//!
//! 所以三条链路都要壳侧给「真实绝对路径 + 是否目录」：
//! - 粘贴文件：`read_clipboard_files()` 直接读 `CF_HDROP`；
//! - 拖放：`read_paths_info(paths)` 对事件给的路径做一次 stat；
//! - 粘贴截图：`save_clipboard_image(cwd)` 读位图（优先剪贴板自定义格式 `PNG`，
//!   回落 `CF_DIBV5`/`CF_DIB` 加 BMP 文件头）→ 落盘到
//!   `<工作区>/.agent/tmp/paste-<YYYY-MM-DD>/paste-<时间戳>.png|bmp` → 返回同一 `PathInfo` 形状。
//!
//! 口径：
//! - 拿不到就返回空 `Vec` / `None`，提示文案交给前端（只有前端知道是「截图」还是「纯文本」）；
//! - 剪贴板是全局独占资源，打开失败做有限重试（3 次 × 30ms）；
//! - 禁 `unwrap`/`expect`（同仓库规范），失败一律落成空列表/`None` + `log::warn`。
//!
//! 非 Windows 平台：返回空（桌面壳当前只出 NSIS/Windows 包）。

use std::path::{Path, PathBuf};

use serde::Serialize;

/// 前端 `file-card` 需要的路径信息（字段 camelCase，与 web/ui 全链路一致）。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    /// 真实绝对路径（Windows 风格，反斜杠）。
    pub path: String,
    /// 末段文件名（目录则目录名）；路径无法取末段时回退整条路径。
    pub name: String,
    /// 是否目录（资源管理器拖入文件夹时需要打 `isDirectory` 标记）。
    pub is_directory: bool,
}

impl PathInfo {
    /// 由绝对路径拼出 `PathInfo`（`name` 取末段，`is_directory` 走一次 stat）。
    ///
    /// stat 失败（路径已不存在/无权限）按文件处理：让后端在跑工具时给出真实错误，
    /// 而不是在输入框阶段就把用户拖进来的东西静默丢掉。
    fn from_path(path: &str) -> Self {
        let trimmed = path.trim();
        let name = basename(trimmed);
        let is_directory = Path::new(trimmed).is_dir();
        Self {
            path: trimmed.to_string(),
            name,
            is_directory,
        }
    }
}

/// 取路径末段（同时兼容 `\` 与 `/`，忽略尾部多余分隔符）。
fn basename(path: &str) -> String {
    let trimmed = path.trim_end_matches(['\\', '/']);
    if trimmed.is_empty() {
        return path.trim().to_string();
    }
    match trimmed.rsplit(['\\', '/']).next() {
        Some(seg) if !seg.is_empty() => seg.to_string(),
        _ => trimmed.to_string(),
    }
}

/// 对给定路径批量取 `PathInfo`（拖放链路用，路径来自 `tauri://drag-drop`）。
///
/// 入参已由 Tauri 保证是绝对路径；空串/纯空白项直接跳过。
pub fn read_paths_info(paths: Vec<String>) -> Vec<PathInfo> {
    let mut out = Vec::with_capacity(paths.len());
    for raw in paths {
        if raw.trim().is_empty() {
            continue;
        }
        out.push(PathInfo::from_path(&raw));
    }
    out
}

/// 读取剪贴板里的文件列表（粘贴链路用）。
///
/// 无文件（粘贴纯文本/截图）或读取失败时返回空 `Vec`。
#[cfg(windows)]
pub fn read_clipboard_files() -> Vec<PathInfo> {
    let mut out = Vec::new();
    for raw in read_clipboard_paths() {
        if raw.trim().is_empty() {
            continue;
        }
        out.push(PathInfo::from_path(&raw));
    }
    out
}

/// 非 Windows 平台占位：桌面壳当前只发 Windows 包，恒返回空列表。
#[cfg(not(windows))]
pub fn read_clipboard_files() -> Vec<PathInfo> {
    Vec::new()
}

/// 剪贴板里的位图（截图粘贴用）：可直接落盘的编码字节 + 扩展名。
#[derive(Clone, Debug)]
pub struct ClipboardImage {
    /// 文件字节（PNG 原样，或 `CF_DIB` 加 BMP 文件头后的完整 BMP）。
    pub bytes: Vec<u8>,
    /// 落盘扩展名（`png` / `bmp`），不含点。
    pub extension: &'static str,
}

/// 读剪贴板里的位图（截图粘贴用）。
///
/// 顺序：自定义格式 `PNG`（Win10+ 截图工具与浏览器复制图片都会写，原始字节即 PNG，
/// 不用重编码）→ `CF_DIBV5` → `CF_DIB`（补 14 字节 BMP 文件头）。
/// 没有任何图像格式或解析失败时返回 `None`。
#[cfg(windows)]
pub fn read_clipboard_image() -> Option<ClipboardImage> {
    use windows_sys::Win32::System::DataExchange::IsClipboardFormatAvailable;
    use windows_sys::Win32::System::Ole::{CF_DIB, CF_DIBV5};

    let png_format = register_png_format();
    let has_png = png_format != 0 && unsafe { IsClipboardFormatAvailable(png_format) } != 0;
    let has_dibv5 = unsafe { IsClipboardFormatAvailable(u32::from(CF_DIBV5)) } != 0;
    let has_dib = unsafe { IsClipboardFormatAvailable(u32::from(CF_DIB)) } != 0;
    // 先判格式再开剪贴板：粘贴纯文本时不白占全局资源。
    if !has_png && !has_dibv5 && !has_dib {
        return None;
    }

    let _guard = open_clipboard()?;

    if has_png {
        if let Some(bytes) = read_hglobal_bytes(png_format) {
            if bytes.starts_with(PNG_MAGIC) {
                log::info!("read_clipboard_image: PNG format, {} bytes", bytes.len());
                return Some(ClipboardImage {
                    bytes,
                    extension: "png",
                });
            }
            log::warn!(
                "read_clipboard_image: PNG format payload is not a PNG ({} bytes)",
                bytes.len()
            );
        }
    }

    for format in [u32::from(CF_DIBV5), u32::from(CF_DIB)] {
        // SAFETY: 纯查询 API，无指针参数，无前置条件。
        if unsafe { IsClipboardFormatAvailable(format) } == 0 {
            continue;
        }
        let Some(dib) = read_hglobal_bytes(format) else {
            continue;
        };
        if let Some(bmp) = bmp_file_from_dib(&dib) {
            log::info!(
                "read_clipboard_image: DIB (format {format}) → BMP {} bytes",
                bmp.len()
            );
            return Some(ClipboardImage {
                bytes: bmp,
                extension: "bmp",
            });
        }
        log::warn!("read_clipboard_image: DIB (format {format}) decode failed");
    }
    None
}

/// 非 Windows 平台占位：恒返回 `None`。
#[cfg(not(windows))]
pub fn read_clipboard_image() -> Option<ClipboardImage> {
    None
}

/// 把剪贴板里的截图落盘到工作区临时目录，返回可直接插 `file-card` 的路径信息。
///
/// 落点：`<workspace_dir>/.agent/tmp/paste-<YYYY-MM-DD>/paste-<YYYYMMDD-HHMMSS-mmm>.<ext>`。
/// 文件名带毫秒 + 冲突时追加序号，同一天多次截图不会互相覆盖；目录按本地日期分桶，
/// 便于用户/清理脚本按天处理（壳不自动删，避免动到用户正在用的附件）。
pub fn save_clipboard_image(workspace_dir: &str) -> Result<PathInfo, String> {
    let dir = workspace_dir.trim();
    if dir.is_empty() {
        return Err("未选择工作区，无法保存截图".to_string());
    }
    let workspace = Path::new(dir);
    if !workspace.is_absolute() {
        return Err(format!("工作区目录必须是绝对路径：{dir}"));
    }
    if !workspace.is_dir() {
        return Err(format!("工作区目录不存在：{dir}"));
    }

    let Some(image) = read_clipboard_image() else {
        return Err("剪贴板里没有图片（截图或复制图片后再粘贴）".to_string());
    };
    if image.bytes.is_empty() {
        return Err("剪贴板图片内容为空".to_string());
    }

    let now = chrono::Local::now();
    let day = now.format("%Y-%m-%d").to_string();
    let target_dir = paste_dir(workspace, &day);
    std::fs::create_dir_all(&target_dir)
        .map_err(|e| format!("创建临时目录 {} 失败：{e}", target_dir.display()))?;

    let stem = now.format("%Y%m%d-%H%M%S-%3f").to_string();
    let path = unique_target(&target_dir, &stem, image.extension);
    std::fs::write(&path, &image.bytes)
        .map_err(|e| format!("写入截图 {} 失败：{e}", path.display()))?;
    let info = PathInfo::from_path(&path.to_string_lossy());
    log::info!(
        "save_clipboard_image: {} ({} bytes)",
        info.path,
        image.bytes.len()
    );
    Ok(info)
}

/// 按日期分桶的临时目录：`<workspace>/.agent/tmp/paste-<YYYY-MM-DD>`。
fn paste_dir(workspace: &Path, day: &str) -> PathBuf {
    workspace
        .join(".agent")
        .join("tmp")
        .join(format!("paste-{day}"))
}

/// 在目标目录里挑一个不冲突的文件名。
///
/// 毫秒级时间戳已足够唯一；真撞上（同毫秒并发粘贴）就追加 `-1`…`-99`，
/// 全占则用时间戳兜底（宁可覆盖上一张，也不静默丢用户这一次的截图）。
fn unique_target(dir: &Path, stem: &str, extension: &str) -> PathBuf {
    let mut candidate = dir.join(format!("paste-{stem}.{extension}"));
    let mut index = 1;
    while candidate.exists() && index < 100 {
        candidate = dir.join(format!("paste-{stem}-{index}.{extension}"));
        index += 1;
    }
    candidate
}

/// `PNG` 文件头（用于校验剪贴板 `PNG` 格式里确实是 PNG 字节）。
#[cfg(any(windows, test))]
const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

/// 注册剪贴板自定义格式 `PNG`（失败返回 0，调用方按「没有该格式」处理）。
#[cfg(windows)]
fn register_png_format() -> u32 {
    use windows_sys::Win32::System::DataExchange::RegisterClipboardFormatW;

    // 必须是以 NUL 结尾的 UTF-16；格式名大小写不敏感（`PNG` 为业界约定）。
    let name: Vec<u16> = "PNG\0".encode_utf16().collect();
    // SAFETY: 指针指向以 NUL 结尾的 UTF-16 缓冲区，函数只读该字符串。
    unsafe { RegisterClipboardFormatW(name.as_ptr()) }
}

/// 打开剪贴板（有限重试），成功返回持锁守卫；拿不到返回 `None`。
///
/// 剪贴板是全局独占资源，别的进程（截图工具、输入法）刚写过时会短暂失败。
#[cfg(windows)]
fn open_clipboard() -> Option<ClipboardGuard> {
    use windows_sys::Win32::System::DataExchange::OpenClipboard;

    /// 打开失败时的重试次数与间隔（ms）。
    const OPEN_RETRIES: usize = 3;
    const OPEN_RETRY_DELAY_MS: u64 = 30;

    for attempt in 0..OPEN_RETRIES {
        // SAFETY: 传空 HWND（当前任务无窗口），失败返回 0 不改变剪贴板状态。
        if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
            // 从这里开始必须配对 CloseClipboard，用 guard 保证提前 return 也释放。
            return Some(ClipboardGuard);
        }
        if attempt + 1 < OPEN_RETRIES {
            std::thread::sleep(std::time::Duration::from_millis(OPEN_RETRY_DELAY_MS));
        }
    }
    log::warn!("OpenClipboard failed after {OPEN_RETRIES} attempts");
    None
}

/// 剪贴板打开守卫：`Drop` 时 `CloseClipboard`，成功打开后必须存在一个实例。
#[cfg(windows)]
struct ClipboardGuard;

#[cfg(windows)]
impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        use windows_sys::Win32::System::DataExchange::CloseClipboard;

        // SAFETY: 与 `open_clipboard` 里的 OpenClipboard 成对，成功打开后调用一次。
        unsafe {
            CloseClipboard();
        }
    }
}

/// 读一个 HGLOBAL 型剪贴板句柄的全部字节（`CF_DIB` / 自定义 `PNG` 都走它）。
///
/// 调用前剪贴板必须已打开；句柄归系统所有，本进程不解锁数据所有权、只 `GlobalUnlock`。
#[cfg(windows)]
fn read_hglobal_bytes(format: u32) -> Option<Vec<u8>> {
    use windows_sys::Win32::System::DataExchange::GetClipboardData;
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    // SAFETY: 剪贴板已打开；该格式句柄归系统所有，本进程不释放。
    let handle = unsafe { GetClipboardData(format) };
    if handle.is_null() {
        log::warn!("read_hglobal_bytes: GetClipboardData({format}) returned null");
        return None;
    }
    // SAFETY: 剪贴板位图句柄实为 HGLOBAL；GlobalLock 后必须先解锁再看数据。
    let locked = unsafe { GlobalLock(handle) };
    if locked.is_null() {
        log::warn!("read_hglobal_bytes: GlobalLock({format}) failed");
        return None;
    }
    // SAFETY: 纯查询 API，参数是刚加锁的合法 HGLOBAL。
    let size = unsafe { GlobalSize(handle) };
    let bytes = if size == 0 {
        None
    } else {
        // SAFETY: GlobalLock 已保证 [locked, locked+size) 可读；立刻 to_vec 复制出来，
        // 之后 GlobalUnlock 不会留下悬垂引用。
        Some(unsafe { std::slice::from_raw_parts(locked as *const u8, size) }.to_vec())
    };
    // SAFETY: 与上面的 GlobalLock 成对。GlobalUnlock 返回值 0 既可能成功也可能失败
    //（要靠 GetLastError 区分），这里只需解锁，不关心返回值。
    unsafe {
        GlobalUnlock(handle);
    }
    bytes
}

/// `CF_DIB`/`CF_DIBV5` 的 DIB 数据 → 完整 BMP 文件字节（补 14 字节 `BITMAPFILEHEADER`）。
///
/// 剪贴板里给的是「DIB」（从 BITMAPINFOHEADER 开始，无 `BM` 文件头），
/// 而磁盘上的 BMP = 文件头 + DIB，所以这里只做拼接 + 两处修正：
/// - `bfOffBits` 要跳过调色板（≤8bpp）与 `BI_BITFIELDS` 追加的 3 个掩码；
/// - 32bpp `BI_RGB` 的 alpha 通道常被写成全 0（截图的典型症状：贴进编辑器全透明），
///   检测到全 0 就当「无 alpha」整片填成 255，避免前端/模型看到透明图。
///
/// 解析不出来（长度不足、头尺寸离谱）返回 `None`，由调用方继续尝试下一个格式。
#[cfg(any(windows, test))]
fn bmp_file_from_dib(dib: &[u8]) -> Option<Vec<u8>> {
    /// `BITMAPFILEHEADER` 固定 14 字节（`bfType` 2 + `bfSize` 4 + 保留 4 + `bfOffBits` 4）。
    const FILE_HEADER_LEN: usize = 14;
    const BI_RGB: u32 = 0;
    const BI_BITFIELDS: u32 = 3;
    /// `BITMAPCOREHEADER` 长度：字段宽度与 `BITMAPINFOHEADER` 不同，单独走分支。
    const CORE_HEADER_LEN: usize = 12;
    /// `BITMAPINFOHEADER` 长度：`BI_BITFIELDS` 时 3 个掩码追加在头之后（共 12 字节）。
    const INFO_HEADER_LEN: usize = 40;
    const INFO_BITFIELDS_EXTRA: usize = 12;

    if dib.len() < CORE_HEADER_LEN {
        return None;
    }
    let header_len = u32::from_le_bytes(dib.get(0..4)?.try_into().ok()?) as usize;
    if header_len < CORE_HEADER_LEN || header_len > dib.len() {
        return None;
    }

    // (位深, 压缩方式, 调色板项数, 调色板单项字节数)
    let (bit_count, compression, palette_entries, palette_entry_size) =
        if header_len == CORE_HEADER_LEN {
            // BITMAPCOREHEADER：bcWidth/bcHeight(u16)、bcPlanes、bcBitCount，RGBTRIPLE 调色板。
            let bpp = u16::from_le_bytes(dib.get(10..12)?.try_into().ok()?);
            let entries = if bpp <= 8 { 1usize << bpp } else { 0 };
            (bpp, BI_RGB, entries, 3usize)
        } else {
            let bpp = u16::from_le_bytes(dib.get(14..16)?.try_into().ok()?);
            let comp = u32::from_le_bytes(dib.get(16..20)?.try_into().ok()?);
            // biClrUsed == 0 表示「用满 2^bpp 项」。
            let used = u32::from_le_bytes(dib.get(32..36)?.try_into().ok()?) as usize;
            let entries = if bpp <= 8 {
                if used == 0 {
                    1usize << bpp
                } else {
                    used
                }
            } else {
                0
            };
            (bpp, comp, entries, 4usize)
        };

    let mask_extra = if compression == BI_BITFIELDS && header_len == INFO_HEADER_LEN {
        INFO_BITFIELDS_EXTRA
    } else {
        0
    };
    let off_bits = FILE_HEADER_LEN + header_len + mask_extra + palette_entries * palette_entry_size;
    // 偏移不能越过「文件头 + DIB」末尾，否则像素起点错位。
    if off_bits > FILE_HEADER_LEN + dib.len() {
        return None;
    }

    // 剪贴板 HGLOBAL 的实际长度（GlobalSize）带堆分配余量，尾部常有几十字节垃圾；
    // 按头里的宽高/位深算真实长度裁掉，避免落盘 BMP 尾部拖一串脏数据。
    let dib_len = dib_true_len(
        dib,
        header_len,
        bit_count,
        compression,
        off_bits - FILE_HEADER_LEN,
    )
    .unwrap_or(dib.len())
    .min(dib.len());
    let dib = &dib[..dib_len];

    let file_size = FILE_HEADER_LEN + dib.len();
    let mut out = Vec::with_capacity(file_size);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&(file_size as u32).to_le_bytes());
    out.extend_from_slice(&[0u8; 4]); // bfReserved1 / bfReserved2
    out.extend_from_slice(&(off_bits as u32).to_le_bytes());
    out.extend_from_slice(dib);

    // 32bpp 无压缩 DIB：alpha 全 0 → 当没有 alpha 通道，整片补 0xFF。
    if bit_count == 32 && compression == BI_RGB {
        let pixels = out.get_mut(off_bits..)?;
        if pixels.chunks_exact(4).all(|px| px[3] == 0) {
            for px in pixels.chunks_exact_mut(4) {
                px[3] = 0xFF;
            }
        }
    }
    Some(out)
}

/// 按 DIB 头里的宽高/位深算出「头 + 调色板 + 像素」的真实字节数。
///
/// `head_len` 是「头 + 掩码 + 调色板」的总长（即 `bfOffBits - 14`）。
/// 无压缩位图按 `((宽 × 位深 + 31) / 32) × 4 × 高` 算像素；JPEG/PNG/RLE 等
/// 压缩位图直取 `biSizeImage`。信息不全（宽高为 0、字段越界）返回 `None`，
/// 调用方保留原始长度——宁可文件尾部多几字节，也不截掉真实像素。
#[cfg(any(windows, test))]
fn dib_true_len(
    dib: &[u8],
    header_len: usize,
    bit_count: u16,
    compression: u32,
    head_len: usize,
) -> Option<usize> {
    const BI_RGB: u32 = 0;
    const BI_BITFIELDS: u32 = 3;

    // BITMAPCOREHEADER 的宽高是 u16，其余头（40/52/56/108/124）是 i32（高可为负=top-down）。
    let (width, height) = if header_len == 12 {
        (
            u16::from_le_bytes(dib.get(4..6)?.try_into().ok()?) as i64,
            u16::from_le_bytes(dib.get(6..8)?.try_into().ok()?) as i64,
        )
    } else {
        (
            i32::from_le_bytes(dib.get(4..8)?.try_into().ok()?) as i64,
            i32::from_le_bytes(dib.get(8..12)?.try_into().ok()?) as i64,
        )
    };
    let width = width.unsigned_abs();
    let height = height.unsigned_abs();
    if width == 0 || height == 0 {
        return None;
    }

    let pixels = match compression {
        BI_RGB | BI_BITFIELDS => {
            let stride = (width * u64::from(bit_count)).div_ceil(32) * 4;
            stride * height
        }
        _ => u64::from(u32::from_le_bytes(dib.get(20..24)?.try_into().ok()?)),
    };
    let total = u64::try_from(head_len).ok()?.checked_add(pixels)?;
    usize::try_from(total).ok()
}

/// Windows 下真正读 `CF_HDROP`，返回原始路径字符串列表。
#[cfg(windows)]
fn read_clipboard_paths() -> Vec<String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    use windows_sys::Win32::System::DataExchange::{GetClipboardData, IsClipboardFormatAvailable};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    use windows_sys::Win32::System::Ole::CF_HDROP;
    use windows_sys::Win32::UI::Shell::DragQueryFileW;

    // 没有「文件列表」格式：最常见路径（粘贴文本/截图），静默返回。
    // SAFETY: 纯查询 API，无指针参数，无前置条件。
    if unsafe { IsClipboardFormatAvailable(u32::from(CF_HDROP)) } == 0 {
        return Vec::new();
    }

    // OpenClipboard(None) = 不关联具体窗口；被别的进程占用时返回 0（内部已重试）。
    let Some(_guard) = open_clipboard() else {
        return Vec::new();
    };

    // SAFETY: 剪贴板已打开；CF_HDROP 句柄归系统所有，本进程不释放。
    let handle = unsafe { GetClipboardData(u32::from(CF_HDROP)) };
    if handle.is_null() {
        log::warn!("read_clipboard_files: GetClipboardData(CF_HDROP) returned null");
        return Vec::new();
    }

    // SAFETY: CF_HDROP 的 HANDLE 实为 HGLOBAL；GlobalLock 后必须先解锁再看数据。
    let locked = unsafe { GlobalLock(handle) };
    if locked.is_null() {
        log::warn!("read_clipboard_files: GlobalLock failed");
        return Vec::new();
    }

    let hdrop = locked as windows_sys::Win32::UI::Shell::HDROP;
    // ifile = u32::MAX 时 DragQueryFileW 返回文件数量（不写缓冲区）。
    // SAFETY: 空缓冲区 + 0 长度即「只问数量」的标准用法。
    let count = unsafe { DragQueryFileW(hdrop, u32::MAX, std::ptr::null_mut(), 0) };

    let mut paths: Vec<String> = Vec::with_capacity(count as usize);
    for index in 0..count {
        // SAFETY: 同上，空缓冲区 + 0 长度只问该条目所需 UTF-16 长度（不含终止符）。
        let len = unsafe { DragQueryFileW(hdrop, index, std::ptr::null_mut(), 0) } as usize;
        if len == 0 {
            continue;
        }
        // 缓冲区含终止符：长度 +1。
        let mut buf: Vec<u16> = vec![0; len + 1];
        // SAFETY: buf 长度为 len+1（含终止符），与 API 要求的 cch 一致。
        let written = unsafe { DragQueryFileW(hdrop, index, buf.as_mut_ptr(), (len + 1) as u32) };
        if written == 0 {
            continue;
        }
        // written 为写入字符数（不含终止符），按它截断再转 String。
        let text = OsString::from_wide(&buf[..written as usize])
            .to_string_lossy()
            .into_owned();
        paths.push(text);
    }

    // SAFETY: 与上面的 GlobalLock 成对。GlobalUnlock 返回 0 既可能成功也可能失败
    //（要靠 GetLastError 区分），这里只需解锁，不关心返回值。
    unsafe {
        GlobalUnlock(handle);
    }

    paths
}

#[cfg(test)]
mod tests {
    use super::{basename, bmp_file_from_dib, paste_dir};

    /// 手工冒烟：先往剪贴板里复制文件（资源管理器 Ctrl+C，或
    /// `powershell -c "Set-Clipboard -Path 'C:\a.txt'"`），再跑
    /// `cargo test --bin WarrenQ -- --ignored --nocapture`。
    /// 默认 `#[ignore]`：结果取决于运行环境剪贴板内容，不能进常规 CI。
    #[cfg(windows)]
    #[test]
    #[ignore = "依赖真实剪贴板内容，仅手工冒烟用"]
    fn smoke_read_clipboard_files() {
        let infos = super::read_clipboard_files();
        println!("clipboard files: {infos:?}");
        assert!(!infos.is_empty(), "剪贴板里没有文件，先复制几个文件再跑");
        for info in &infos {
            assert!(!info.path.trim().is_empty());
            assert!(!info.name.trim().is_empty());
        }
    }

    /// 手工冒烟：先截图（PrintScreen / Win+Shift+S）再跑，验证位图能落盘。
    #[cfg(windows)]
    #[test]
    #[ignore = "依赖真实剪贴板内容，仅手工冒烟用"]
    fn smoke_read_clipboard_image() {
        let image = super::read_clipboard_image();
        println!(
            "clipboard image: {:?}",
            image.as_ref().map(|i| (i.extension, i.bytes.len()))
        );
        let image = image.expect("剪贴板里没有图片，先截图再跑");
        assert!(!image.bytes.is_empty());
        assert!(image.extension == "png" || image.extension == "bmp");
    }

    /// 手工冒烟：截图后跑它，验证「读剪贴板 → 落盘到 .../.agent/tmp/paste-<日期>/」全链路。
    /// 想看落盘文件就别清理：`WARRENQ_KEEP_SMOKE=1 cargo test --bin WarrenQ -- --ignored smoke_save`。
    #[cfg(windows)]
    #[test]
    #[ignore = "依赖真实剪贴板内容，仅手工冒烟用"]
    fn smoke_save_clipboard_image() {
        let workspace = std::env::temp_dir().join("warrenq-clipboard-smoke");
        std::fs::create_dir_all(&workspace).expect("create smoke workspace");
        let info = super::save_clipboard_image(&workspace.to_string_lossy())
            .expect("剪贴板里没有图片，先截图再跑");
        let path = std::path::Path::new(&info.path);
        let size = path.metadata().map(|m| m.len()).unwrap_or(0);
        println!("saved: {} ({size} bytes)", info.path);
        assert!(path.is_file(), "落盘文件不存在: {}", info.path);
        assert!(info.path.replace('\\', "/").contains("/.agent/tmp/paste-"));
        assert!(size > 0, "落盘文件为空");
        if std::env::var("WARRENQ_KEEP_SMOKE").is_err() {
            let _ = std::fs::remove_dir_all(&workspace);
        }
    }

    /// 32bpp `BI_RGB` 的 DIB（alpha 全 0，截图的典型形状）。
    fn dib_32bpp(width: u32, height: u32) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&40u32.to_le_bytes()); // biSize
        out.extend_from_slice(&width.to_le_bytes());
        out.extend_from_slice(&height.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
        out.extend_from_slice(&32u16.to_le_bytes()); // biBitCount
        out.extend_from_slice(&0u32.to_le_bytes()); // biCompression = BI_RGB
        out.extend_from_slice(&(width * height * 4).to_le_bytes()); // biSizeImage
        for _ in 0..4 {
            out.extend_from_slice(&0i32.to_le_bytes()); // 分辨率 + 调色板字段
        }
        // 像素：BGRA，alpha 全 0（截图常见）。
        for _ in 0..(width * height) {
            out.extend_from_slice(&[0x10, 0x20, 0x30, 0x00]);
        }
        out
    }

    #[test]
    fn bmp_header_points_at_pixels_and_fixes_zero_alpha() {
        let dib = dib_32bpp(2, 2);
        let bmp = bmp_file_from_dib(&dib).expect("32bpp DIB 应能转 BMP");
        assert_eq!(&bmp[0..2], b"BM");
        assert_eq!(
            u32::from_le_bytes(bmp[2..6].try_into().expect("bfSize")) as usize,
            bmp.len()
        );
        // 14 字节文件头 + 40 字节信息头 = 54，无调色板。
        assert_eq!(
            u32::from_le_bytes(bmp[10..14].try_into().expect("bfOffBits")) as usize,
            54
        );
        // alpha 全 0 → 整片补 0xFF。
        let pixels = &bmp[54..];
        assert_eq!(pixels.len(), 16);
        for px in pixels.chunks_exact(4) {
            assert_eq!(px[3], 0xFF, "alpha 应被补成 255");
            assert_eq!(&px[..3], &[0x10, 0x20, 0x30], "BGR 不变");
        }
    }

    #[test]
    fn bmp_keeps_non_zero_alpha() {
        let mut dib = dib_32bpp(1, 1);
        // 把唯一像素的 alpha 改成 0x80：有真实 alpha，不能被覆盖。
        let last = dib.len() - 1;
        dib[last] = 0x80;
        let bmp = bmp_file_from_dib(&dib).expect("32bpp DIB 应能转 BMP");
        assert_eq!(bmp[bmp.len() - 1], 0x80);
    }

    #[test]
    fn bmp_handles_24bpp_without_touching_pixels() {
        let mut dib = Vec::new();
        dib.extend_from_slice(&40u32.to_le_bytes());
        dib.extend_from_slice(&2u32.to_le_bytes());
        dib.extend_from_slice(&2u32.to_le_bytes());
        dib.extend_from_slice(&1u16.to_le_bytes());
        dib.extend_from_slice(&24u16.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes());
        dib.extend_from_slice(&12u32.to_le_bytes());
        for _ in 0..4 {
            dib.extend_from_slice(&0i32.to_le_bytes());
        }
        let pixels: Vec<u8> = (0..12).collect();
        dib.extend_from_slice(&pixels);

        let bmp = bmp_file_from_dib(&dib).expect("24bpp DIB 应能转 BMP");
        assert_eq!(
            u32::from_le_bytes(bmp[10..14].try_into().expect("bfOffBits")) as usize,
            54
        );
        assert_eq!(&bmp[54..], pixels.as_slice(), "24bpp 像素原样搬运");
    }

    #[test]
    fn bmp_counts_palette_for_8bpp() {
        let mut dib = Vec::new();
        dib.extend_from_slice(&40u32.to_le_bytes());
        dib.extend_from_slice(&1u32.to_le_bytes());
        dib.extend_from_slice(&1u32.to_le_bytes());
        dib.extend_from_slice(&1u16.to_le_bytes());
        dib.extend_from_slice(&8u16.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes());
        dib.extend_from_slice(&4u32.to_le_bytes());
        for _ in 0..4 {
            dib.extend_from_slice(&0i32.to_le_bytes());
        }
        let palette = vec![0u8; 256 * 4];
        dib.extend_from_slice(&palette);
        dib.extend_from_slice(&[0u8; 4]); // 像素（1x1，行对齐到 4 字节）

        let bmp = bmp_file_from_dib(&dib).expect("8bpp DIB 应能转 BMP");
        assert_eq!(
            u32::from_le_bytes(bmp[10..14].try_into().expect("bfOffBits")) as usize,
            54 + 256 * 4,
            "bfOffBits 必须跳过调色板"
        );
    }

    #[test]
    fn bmp_rejects_truncated_or_bogus_dib() {
        assert!(bmp_file_from_dib(&[]).is_none());
        assert!(bmp_file_from_dib(&[0u8; 8]).is_none());
        // 头尺寸声称 40 但缓冲区只有 16 字节。
        let mut dib = vec![40, 0, 0, 0];
        dib.extend_from_slice(&[0u8; 12]);
        assert!(bmp_file_from_dib(&dib).is_none());
    }

    #[test]
    fn bmp_trims_heap_padding_from_clipboard_global() {
        let dib = dib_32bpp(2, 2);
        // 模拟 GlobalSize 比真实长度大：尾部多 84 字节堆余量。
        let mut padded = dib.clone();
        padded.extend_from_slice(&[0xAB; 84]);
        let bmp = bmp_file_from_dib(&padded).expect("带尾部余量的 DIB 应能转 BMP");
        assert_eq!(bmp.len(), 14 + dib.len(), "尾部余量应被裁掉");
        assert_eq!(
            u32::from_le_bytes(bmp[2..6].try_into().expect("bfSize")) as usize,
            bmp.len()
        );
    }

    #[test]
    fn dib_true_len_uses_size_image_for_compressed_payloads() {
        // 无压缩 8bpp 3x2：stride=((3*8+31)/32)*4=4，像素 8 字节。
        let mut dib = vec![0u8; 40];
        dib[0..4].copy_from_slice(&40u32.to_le_bytes());
        dib[4..8].copy_from_slice(&3i32.to_le_bytes());
        dib[8..12].copy_from_slice(&2i32.to_le_bytes());
        dib[14..16].copy_from_slice(&8u16.to_le_bytes());
        assert_eq!(
            super::dib_true_len(&dib, 40, 8, 0, 40 + 256 * 4),
            Some(40 + 256 * 4 + 8)
        );

        // JPEG 压缩（BI_JPEG=4）：像素长度只能信 biSizeImage。
        dib[16..20].copy_from_slice(&4u32.to_le_bytes());
        dib[20..24].copy_from_slice(&123u32.to_le_bytes());
        assert_eq!(super::dib_true_len(&dib, 40, 8, 4, 40), Some(40 + 123));

        // 宽高为 0（异常数据）→ None，调用方保留原长度。
        dib[4..8].copy_from_slice(&0i32.to_le_bytes());
        assert_eq!(super::dib_true_len(&dib, 40, 8, 0, 40), None);
    }

    #[test]
    fn paste_dir_is_dated_under_agent_tmp() {
        let dir = paste_dir(std::path::Path::new(r"C:\work"), "2026-01-02");
        let text = dir.to_string_lossy().replace('\\', "/");
        assert!(text.ends_with(".agent/tmp/paste-2026-01-02"), "dir={text}");
    }

    #[test]
    fn basename_handles_both_separators_and_trailing_slashes() {
        assert_eq!(basename(r"C:\data\报告.xlsx"), "报告.xlsx");
        assert_eq!(basename("C:/data/report.xlsx"), "report.xlsx");
        assert_eq!(basename(r"C:\data\folder\\"), "folder");
        assert_eq!(basename("/tmp/dir/"), "dir");
    }

    #[test]
    fn basename_falls_back_to_whole_path_when_no_segment() {
        assert_eq!(basename("C:"), "C:");
        assert_eq!(basename("report.xlsx"), "report.xlsx");
    }
}
