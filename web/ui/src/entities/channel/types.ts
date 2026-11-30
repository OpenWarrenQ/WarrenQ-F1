// 渠道绑定实体类型：后端唯一定义见 web/server/src/channels/types.rs + handlers/channels.rs。
// 整条线 camelCase，读字段统一走 field()（见 api/types.ts），不手写蛇形。

import { field } from "../../api/types";

export type ChannelKind = "feishu" | "lark" | "wecom" | "weixin" | "mock";

export type StaticChannelId = ChannelKind | "wechat";

export interface ChannelBinding {
  chatId: string;
  platform?: string;
  threadId?: string;
  model?: string;
  cwd?: string;
  allowedUserIds?: string[];
  updatedAtMs?: number;
}

export interface ChannelStatusSnapshot {
  connected: boolean;
  bindings: number;
  platforms: string[];
  weixinAccounts?: number;
  feishuAccounts?: number;
  wecomAccounts?: number;
}

export interface WeixinAccount {
  accountId: string;
  userId?: string;
  baseUrl?: string;
  savedAt?: string;
  connected: boolean;
}

export interface FeishuAccount {
  accountId: string;
  appId?: string;
  connected: boolean;
}

export interface WecomAccount {
  accountId: string;
  botId?: string;
  connected: boolean;
}

export type WeixinQrStatus =
  | "wait"
  | "scaned"
  | "need_verifycode"
  | "expired"
  | "confirmed"
  | "binded_redirect"
  | "gone"
  | "error";

export interface WeixinQrPoll {
  status: string;
  message?: string;
  qrcodeUrl?: string;
  accountId?: string;
  userId?: string;
  alreadyConnected?: boolean;
}

export interface ChannelCardConfig {
  id: StaticChannelId;
  title: string;
  description: string;
  guideUrl?: string;
  order: number;
  enabled: boolean;
}

/** 三卡静态配置：数据/顺序原样迁自源 channel-configs.ts，展示层 React 重写。 */
export const CHANNEL_CONFIGS: ChannelCardConfig[] = [
  {
    id: "weixin",
    title: "微信综合助手集成",
    description: "手机微信扫码直连，收发消息自动回复（扫码/长轮询/真发送已接，图文二期）。",
    guideUrl: "/channels/wechat.html",
    order: 1,
    enabled: true,
  },
  {
    id: "wecom",
    title: "企业微信集成",
    description: "填 Bot ID + Secret 建 WS 长连接，收消息自动回复（aibot 长连接真发送，URL 回调二期）。",
    guideUrl: "/channels/wecom.html",
    order: 2,
    enabled: true,
  },
  {
    id: "feishu",
    title: "飞书集成",
    description: "填 App ID + App Secret 建 WS 长连接，收消息自动回复（tenant_token 真发送，事件订阅选长连接）。",
    guideUrl: "/channels/feishu.html",
    order: 3,
    enabled: true,
  },
];

export function listChannelConfigs(): ChannelCardConfig[] {
  return [...CHANNEL_CONFIGS].sort((a, b) => a.order - b.order);
}

export function parseChannelStatus(raw: unknown): ChannelStatusSnapshot {
  return {
    connected: field<boolean>(raw, "connected") ?? false,
    bindings: field<number>(raw, "bindings") ?? 0,
    platforms: field<string[]>(raw, "platforms") ?? [],
    weixinAccounts: field<number>(raw, "weixinAccounts", "weixin_accounts"),
    feishuAccounts: field<number>(raw, "feishuAccounts", "feishu_accounts"),
    wecomAccounts: field<number>(raw, "wecomAccounts", "wecom_accounts"),
  };
}

export function parseWeixinAccounts(raw: unknown): WeixinAccount[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((v) => ({
    accountId: field<string>(v, "accountId", "account_id") ?? "",
    userId: field<string>(v, "userId", "user_id"),
    baseUrl: field<string>(v, "baseUrl", "base_url"),
    savedAt: field<string>(v, "savedAt", "saved_at"),
    connected: field<boolean>(v, "connected") ?? false,
  }));
}

export function parseFeishuAccounts(raw: unknown): FeishuAccount[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((v) => ({
    accountId: field<string>(v, "accountId", "account_id") ?? "",
    appId: field<string>(v, "appId", "app_id"),
    connected: field<boolean>(v, "connected") ?? false,
  }));
}

export function parseWecomAccounts(raw: unknown): WecomAccount[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((v) => ({
    accountId: field<string>(v, "accountId", "account_id") ?? "",
    botId: field<string>(v, "botId", "bot_id"),
    connected: field<boolean>(v, "connected") ?? false,
  }));
}

export function parseChannelBindings(raw: unknown): ChannelBinding[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((v) => ({
    chatId: field<string>(v, "chatId", "chat_id") ?? "",
    platform: field<string>(v, "platform"),
    threadId: field<string>(v, "threadId", "thread_id"),
    model: field<string>(v, "model"),
    cwd: field<string>(v, "cwd"),
    allowedUserIds: field<string[]>(v, "allowedUserIds", "allowed_user_ids"),
    updatedAtMs: field<number>(v, "updatedAtMs", "updated_at_ms"),
  }));
}
