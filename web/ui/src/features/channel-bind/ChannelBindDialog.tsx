// 渠道配置弹窗（React 重写，对标源 channel-register-dialog.ts 表单语义）。
// 微信/飞书/企微已走独立弹窗（扫码/凭据+WS 常驻），这里只留 lark/mock 调试入口。
// 后端：POST /api/channels/webhook/{platform}（mock 干跑链路 + 飞书 challenge 回包已就绪）。
import { useState } from "react";
import { postChannelWebhook } from "../../entities/channel/api";
import type { ChannelCardConfig, ChannelKind } from "../../entities/channel/types";
import "./channel-bind.css";

const DEBUG_PLATFORMS: ChannelKind[] = ["lark", "mock"];

export function ChannelBindDialog({
  config,
  onClose,
  onSent,
}: {
  config: ChannelCardConfig;
  onClose: () => void;
  onSent: (reply: string) => void;
}) {
  const platform = config.id;
  const debuggable = (DEBUG_PLATFORMS as string[]).includes(platform);
  const [chatId, setChatId] = useState(`${platform}-chat`);
  const [text, setText] = useState(platform === "mock" ? "mock: hello" : "你好");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleSend() {
    if (!debuggable || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await postChannelWebhook(platform, {
        chatId,
        userId: "web-debug",
        text,
        messageId: `web-${Date.now()}`,
      });
      const reply = res.deduplicated ? "(duplicate, deduped)" : (res.reply ?? "(empty reply)");
      setResult(reply);
      onSent(reply);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="channel-register-dialog__backdrop" onClick={onClose}>
      <div className="channel-register-dialog" onClick={(e) => e.stopPropagation()}>
        <h3>{`调试${config.title}`}</h3>
        <div className="muted">
          {debuggable
            ? `入站统一入口 POST /api/channels/webhook/${platform}（mock 干跑链路已就绪）。`
            : "该渠道二期未接入，当前仅占位展示。"}
        </div>
        {debuggable && (
          <>
            <label>
              chatId
              <input value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder="feishu-chat" />
            </label>
            <label>
              text
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} />
            </label>
            {error && <div className="error">{error}</div>}
            {result && <div className="channel-register-dialog__reply">{result}</div>}
          </>
        )}
        <div className="channel-register-dialog__actions">
          <button type="button" onClick={onClose}>
            关闭
          </button>
          {debuggable && (
            <button type="button" className="primary" disabled={sending} onClick={handleSend}>
              {sending ? "发送中…" : "发送调试消息"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
