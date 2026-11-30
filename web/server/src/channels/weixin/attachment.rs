use std::path::Path;
use std::time::Duration;

use aws_lc_rs::cipher::{EncryptingKey, UnboundCipherKey, AES_128};
use reqwest::{Client, StatusCode, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::AsyncReadExt;

use super::{api_post, base64_encode, base_info, send_message_item, API_TIMEOUT_MS};

const CDN_UPLOAD_URL: &str = "https://novac2c.cdn.weixin.qq.com/c2c/upload";
const MAX_ATTACHMENT_BYTES: u64 = 64 * 1024 * 1024;
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(60);
const UPLOAD_ATTEMPTS: usize = 3;
const AES_BLOCK_SIZE: usize = 16;

#[derive(Deserialize)]
struct ApiStatus {
    ret: Option<i64>,
    errcode: Option<i64>,
}

impl ApiStatus {
    fn check(&self, operation: &str) -> Result<(), String> {
        if let Some(code) = self
            .errcode
            .filter(|&code| code != 0)
            .or(self.ret.filter(|&code| code != 0))
        {
            return Err(format!("微信{operation}失败（错误码 {code}）"));
        }
        Ok(())
    }
}

#[derive(Deserialize)]
struct UploadTicket {
    #[serde(flatten)]
    status: ApiStatus,
    upload_full_url: Option<String>,
    upload_param: Option<String>,
}

pub(super) async fn send_file(
    http: &Client,
    base_url: &str,
    token: Option<&str>,
    to: &str,
    context_token: Option<&str>,
    path: &Path,
) -> Result<(), String> {
    let context_token = nonblank(context_token)
        .ok_or("微信缺少会话上下文，请先用接收微信账号向机器人发一条消息")?;
    let token = nonblank(token).ok_or("微信账号无 token，请重新扫码绑定")?;
    let filename = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("微信附件文件名无效")?;
    let plaintext = read_attachment(path).await?;
    let size = plaintext.len();
    let checksum = format!("{:x}", md5::compute(&plaintext));

    let mut key = [0; AES_BLOCK_SIZE];
    aws_lc_rs::rand::fill(&mut key).map_err(|_| "无法生成微信附件加密密钥")?;
    let key_hex = hex::encode(key);
    let mut file_key = [0; AES_BLOCK_SIZE];
    aws_lc_rs::rand::fill(&mut file_key).map_err(|_| "无法生成微信附件上传标识")?;
    let file_key = hex::encode(file_key);
    let ciphertext = encrypt_attachment(plaintext, &key)?;

    let raw = api_post(
        http,
        base_url,
        "ilink/bot/getuploadurl",
        Some(token),
        json!({
            "filekey": file_key,
            "media_type": 3,
            "to_user_id": to,
            "rawsize": size,
            "rawfilemd5": checksum,
            "filesize": ciphertext.len(),
            "no_need_thumb": true,
            "aeskey": key_hex,
            "base_info": base_info(),
        }),
        API_TIMEOUT_MS,
        "getUploadUrl",
    )
    .await
    .map_err(|_| "微信附件上传凭据请求失败")?;
    let ticket: UploadTicket =
        serde_json::from_str(&raw).map_err(|_| "微信返回的上传地址格式无效")?;
    ticket.status.check("准备附件上传")?;
    let upload_url = cdn_upload_url(&ticket, &file_key)?;
    let download_param = upload_to_cdn(upload_url, ciphertext).await?;
    let raw_response = send_message_item(
        http,
        base_url,
        Some(token),
        to,
        Some(context_token),
        attachment_item(filename, size, &key_hex, &download_param),
    )
    .await
    .map_err(|_| "微信附件消息请求失败")?;
    let status: ApiStatus =
        serde_json::from_str(&raw_response).map_err(|_| "微信附件发送回执格式无效")?;
    status.check("发送附件")
}

fn nonblank(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

async fn read_attachment(path: &Path) -> Result<Vec<u8>, String> {
    let metadata = tokio::fs::symlink_metadata(path)
        .await
        .map_err(|error| format!("无法读取微信附件：{error}"))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("微信附件必须是常规文件".to_string());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;

        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err("微信附件不能是重解析点".to_string());
        }
    }
    if metadata.len() > MAX_ATTACHMENT_BYTES {
        return Err("微信附件超过本地发送上限 64 MiB".to_string());
    }
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|error| format!("无法打开微信附件：{error}"))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_ATTACHMENT_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|error| format!("无法读取微信附件：{error}"))?;
    if bytes.len() as u64 > MAX_ATTACHMENT_BYTES {
        return Err("微信附件超过本地发送上限 64 MiB".to_string());
    }
    Ok(bytes)
}

fn encrypt_attachment(
    mut plaintext: Vec<u8>,
    key: &[u8; AES_BLOCK_SIZE],
) -> Result<Vec<u8>, String> {
    let padding = AES_BLOCK_SIZE - plaintext.len() % AES_BLOCK_SIZE;
    plaintext.resize(plaintext.len() + padding, padding as u8);
    let key = UnboundCipherKey::new(&AES_128, key)
        .and_then(EncryptingKey::ecb)
        .map_err(|_| "无法初始化微信附件加密")?;
    key.encrypt(&mut plaintext)
        .map_err(|_| "微信附件加密失败")?;
    Ok(plaintext)
}

fn cdn_upload_url(ticket: &UploadTicket, file_key: &str) -> Result<Url, String> {
    let url = if let Some(full) = nonblank(ticket.upload_full_url.as_deref()) {
        Url::parse(full).map_err(|_| "微信 CDN 上传地址格式无效")?
    } else {
        let parameter = nonblank(ticket.upload_param.as_deref()).ok_or("微信未返回附件上传地址")?;
        let mut url = Url::parse(CDN_UPLOAD_URL).map_err(|_| "微信 CDN 上传地址格式无效")?;
        url.query_pairs_mut()
            .append_pair("encrypted_query_param", parameter)
            .append_pair("filekey", file_key);
        url
    };
    let trusted_host = url
        .host_str()
        .is_some_and(|host| host == "cdn.weixin.qq.com" || host.ends_with(".cdn.weixin.qq.com"));
    if !trusted_host
        || url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err("微信返回的附件上传地址不属于受信任的 CDN".to_string());
    }
    Ok(url)
}

async fn upload_to_cdn(url: Url, ciphertext: Vec<u8>) -> Result<String, String> {
    // Do not reuse the authenticated iLink client or follow redirects from the upload URL.
    let client = Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(UPLOAD_TIMEOUT)
        .build()
        .map_err(|_| "无法初始化微信 CDN 上传客户端")?;
    let request = client
        .post(url)
        .header(reqwest::header::CONTENT_TYPE, "application/octet-stream")
        .body(ciphertext)
        .build()
        .map_err(|_| "无法构造微信附件上传请求")?;
    let mut last_error = "微信 CDN 上传失败".to_string();
    for _ in 0..UPLOAD_ATTEMPTS {
        let attempt = request.try_clone().ok_or("无法复制微信附件上传请求")?;
        match client.execute(attempt).await {
            Ok(response) if response.status() == StatusCode::OK => {
                if let Some(parameter) = nonblank(
                    response
                        .headers()
                        .get("x-encrypted-param")
                        .and_then(|value| value.to_str().ok()),
                ) {
                    return Ok(parameter.to_string());
                }
                last_error = "微信 CDN 未返回附件下载凭据".to_string();
            }
            Ok(response) => {
                let status = response.status();
                last_error = format!("微信 CDN 上传失败（HTTP {status}）");
                if status.is_client_error() || status.is_redirection() {
                    break;
                }
            }
            Err(error) => {
                last_error = if error.is_timeout() {
                    "微信 CDN 上传超时".to_string()
                } else {
                    "微信 CDN 上传连接失败".to_string()
                };
            }
        }
    }
    Err(last_error)
}

fn attachment_item(filename: &str, size: usize, key_hex: &str, download_param: &str) -> Value {
    json!({
        "type": 4,
        "file_item": {
            "media": {
                "encrypt_query_param": download_param,
                "aes_key": base64_encode(key_hex.as_bytes()),
                "encrypt_type": 1,
            },
            "file_name": filename,
            "len": size.to_string(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderMap;
    use axum::routing::post;
    use axum::{Json, Router};

    #[test]
    fn attachment_crypto_and_native_message_match_ilink() -> Result<(), String> {
        let key = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
        let key_hex = hex::encode(key);
        assert_eq!(
            hex::encode(encrypt_attachment(b"abc".to_vec(), &key)?),
            "b08b1f809a035064420d1d754022ab55"
        );
        assert_eq!(encrypt_attachment(vec![0; 16], &key)?.len(), 32);
        let item = attachment_item("核验报告.md", 3, &key_hex, "download-ticket");
        assert_eq!(
            item,
            json!({
                "type": 4,
                "file_item": {
                    "media": {
                        "encrypt_query_param": "download-ticket",
                        "aes_key": "MDAwMTAyMDMwNDA1MDYwNzA4MDkwYTBiMGMwZDBlMGY=",
                        "encrypt_type": 1,
                    },
                    "file_name": "核验报告.md",
                    "len": "3",
                },
            })
        );
        Ok(())
    }

    #[test]
    fn upload_urls_are_restricted_to_tencent_https_cdn() -> Result<(), String> {
        let mut ticket = UploadTicket {
            status: ApiStatus {
                ret: Some(0),
                errcode: None,
            },
            upload_full_url: None,
            upload_param: Some("+/= encoded".to_string()),
        };
        let fallback = cdn_upload_url(&ticket, "abc")?;
        assert_eq!(fallback.path(), "/c2c/upload");
        assert!(fallback
            .query_pairs()
            .any(|(key, value)| key == "encrypted_query_param" && value == "+/= encoded"));
        for url in [
            "http://novac2c.cdn.weixin.qq.com/c2c/upload",
            "https://127.0.0.1/upload",
            "https://novac2c.cdn.weixin.qq.com.test.invalid/upload",
            "https://user@novac2c.cdn.weixin.qq.com/upload",
            "https://novac2c.cdn.weixin.qq.com:8443/upload",
        ] {
            ticket.upload_full_url = Some(url.to_string());
            assert!(cdn_upload_url(&ticket, "abc").is_err());
        }
        ticket.upload_full_url =
            Some("https://novac2c.cdn.weixin.qq.com/alternate?filekey=other".to_string());
        assert_eq!(cdn_upload_url(&ticket, "abc")?.path(), "/alternate");
        Ok(())
    }

    #[tokio::test]
    async fn upload_negotiation_uses_ilink_auth_and_rejects_an_untrusted_cdn(
    ) -> Result<(), Box<dyn std::error::Error>> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let base_url = format!("http://{}", listener.local_addr()?);
        let requests = std::sync::Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let seen = std::sync::Arc::clone(&requests);
        let app = Router::new().route(
            "/ilink/bot/getuploadurl",
            post(move |headers: HeaderMap, Json(body): Json<Value>| {
                let seen = std::sync::Arc::clone(&seen);
                async move {
                    seen.lock().await.push((headers, body));
                    Json(json!({"ret": 0, "upload_full_url": "https://127.0.0.1/untrusted"}))
                }
            }),
        );
        let server = tokio::spawn(async { axum::serve(listener, app).await });
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("测试附件.txt");
        tokio::fs::write(&path, b"abc").await?;
        let http = Client::builder().no_proxy().build()?;
        let absent_context = send_file(
            &http,
            &base_url,
            Some("test-token"),
            "recipient",
            None,
            &path,
        )
        .await;
        assert!(absent_context.is_err());
        assert!(requests.lock().await.is_empty());
        let result = send_file(
            &http,
            &base_url,
            Some("test-token"),
            "recipient",
            Some("reply-context"),
            &path,
        )
        .await;
        server.abort();
        assert_eq!(
            result,
            Err("微信返回的附件上传地址不属于受信任的 CDN".to_string())
        );
        let mut requests = requests.lock().await;
        assert_eq!(requests.len(), 1);
        let (headers, body) = requests.remove(0);
        assert_eq!(
            headers
                .get("authorization")
                .and_then(|value| value.to_str().ok()),
            Some("Bearer test-token")
        );
        assert_eq!(body["media_type"], 3);
        assert_eq!(body["to_user_id"], "recipient");
        assert_eq!(body["rawsize"], 3);
        assert_eq!(body["rawfilemd5"], "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(body["filesize"], 16);
        assert_eq!(body["aeskey"].as_str().map(str::len), Some(32));
        Ok(())
    }
}
