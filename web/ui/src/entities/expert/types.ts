// 专家智库线形类型（对标源 `ui/src/ui/controllers/expert.ts`，去 lit 化 React 重写）。
// 底层链路二期再接 小Q 后端；一期仅 UI 迁移，数据走本地 mock（见 api.ts）。

/** 专家分类（源 ExpertCategory 原样）。 */
export interface ExpertCategory {
  id: string;
  typeName: string;
}

/** 专家信息（源 ExpertInfo 原样直拷：prompts/擅长领域/示例提问字段保留）。 */
export interface ExpertInfo {
  id: string;
  expertName: string;
  expertDesc: string;
  expertBrief: string;
  expertPictureUrl: string;
  expertTypeId: string;
  expertSlug: string;
  expertVersion: string;
  tags?: string[];
  /** 示例提问（"试试这样问我"），后端未提供时用 mock 兜底。 */
  prompts?: string[];
  expertFieldList?: string[];
  expertTestSampleList?: string[];
  expertTag?: string;
  requiredSkills?: string[];
  /** 本地安装目录绝对路径（后端 `installPath`，云端专家为空）。 */
  installPath?: string;
  /** `AGENTS.md` 绝对路径（后端 `agentsMdPath`）。 */
  agentsMdPath?: string;
}

/** 技能匹配三态（源 `SkillMatchStatus` 原样）。 */
export type SkillMatchStatus = "not-installed" | "disabled" | "installed";

/** 召唤检测结果（源 `SkillMatchResult`）。 */
export interface SkillMatchResult {
  skill: {
    slug: string;
    skillName: string;
    description: string;
  };
  status: SkillMatchStatus;
}

/** 近期专家（源 `LocalExpertRecord`）。 */
export interface LocalExpertRecord {
  id: string;
  name: string;
  slug: string;
  pictureUrl: string;
  enabled: boolean;
  createTime: number;
  updateTime: number;
  useTime: number;
}
