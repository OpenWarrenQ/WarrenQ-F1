// 通用渠道卡片（React 重写，对标源 channel-card.ts）。
// 只迁数据/样式/行为语义：标题 + 描述 + 指南链接 + 右侧配置/已连接解绑，不引入 lit。
// 指南与隐私协议同一套静态直出：public/channels/*.html，随 dist 托管，未登录可看；
// 浏览器开新标签页，壳里走 opener 调系统浏览器（见 shared/lib/openStaticPage）。
import type { ChannelCardConfig } from "../../entities/channel/types";
import { openStaticPage } from "../../shared/lib/openStaticPage";
import "./channel-bind.css";

export function ChannelCard({
  config,
  connected,
  onConfigure,
  onDisconnect,
}: {
  config: ChannelCardConfig;
  connected: boolean;
  onConfigure: () => void;
  onDisconnect: () => void;
}) {
  return (
    <div className="channel-card">
      <div className="channel-card__row">
        <div className="channel-card__body">
          <div className="channel-card__title-row">
            <h4 className="channel-card__title">{config.title}</h4>
            {config.enabled && connected && <span className="channel-card__connected">已连接</span>}
          </div>
          <p className="channel-card__desc">{config.description}</p>
        </div>
        <div className="channel-card__right">
          {!config.enabled ? (
            <button type="button" className="channel-card__configure-btn" disabled>
              二期未接入
            </button>
          ) : connected ? (
            <button type="button" className="channel-card__unbind-btn" onClick={onDisconnect}>
              解绑
            </button>
          ) : (
            <button type="button" className="channel-card__configure-btn" onClick={onConfigure}>
              配置
            </button>
          )}
        </div>
      </div>
      {config.guideUrl && (
        <button
          type="button"
          className="channel-card__guide"
          onClick={() => openStaticPage(config.guideUrl!)}
        >
          配置指南
        </button>
      )}
    </div>
  );
}
