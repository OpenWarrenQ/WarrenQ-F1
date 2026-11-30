// personal 子路由 tab 定义（5 tab，均为真页；「帮助与反馈」侧栏入口已隐藏，`#/personal/help-feedback` 路由仍可直连）。
// kind 保留 done/external/pending 以备二期扩展，当前 5 项全为 done。
export type PersonalTabKind = "done" | "external" | "pending";

export interface PersonalTab {
  id: string;
  name: string;
  kind: PersonalTabKind;
  desc: string;
  /** 外部页在源侧的 hash 后缀（e.g. /account-settings），二期经 /api/upstream 转发接入 */
  externalHash?: string;
  /** pending 页所需的后端工作（二期） */
  backendNote?: string;
}

export const PERSONAL_TABS: PersonalTab[] = [
  {
    id: "account-info",
    name: "账号信息",
    kind: "done",
    desc: "账号基础信息（POST sysUser/self 真数据，复用现有登录 token）",
  },
  {
    id: "usage-management",
    name: "用量管理",
    kind: "done",
    desc: "用量概览三卡 + 明细表 + 时间筛选分页（platform/points 真数据）",
  },
  {
    id: "model-configuration",
    name: "模型配置",
    kind: "done",
    desc: "供应商 / 模型增删改（`/api/model-providers/*` 自有后端，落盘 web-model-providers.json + 写穿 config.toml [model_providers.*]，wire_api=responses，需重启生效）",
  },
  {
    id: "mcp-service-config",
    name: "MCP服务配置",
    kind: "done",
    desc: "MCP 服务增删改查+启停+刷新真页（`/api/mcp/*` 自有后端，落盘 web-mcp.json；bridge 实时连接二期）",
  },
  {
    id: "integration-assistant",
    name: "综合助手集成",
    kind: "done",
    desc: "五渠道绑定：微信扫码直连 / 飞书企微凭据配置+WS 常驻 / 其余调试",
  },
];

export const PERSONAL_TAB_IDS = PERSONAL_TABS.map((t) => t.id);

export function isPersonalTabId(id: string): boolean {
  return PERSONAL_TAB_IDS.includes(id);
}
