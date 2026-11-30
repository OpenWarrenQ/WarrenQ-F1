// 技能市场线形类型（对标源 `src/agents/skill-market-api.ts`，经 server 单一入口转发）。
// 上游 envelope：`{success,code,message,data}`（success 且 code===0 才成功）。

export interface SkillCategoryEnum {
  code: string;
  desc: string;
}

export interface SampleQuestion {
  question_text: string;
}

export interface SkillInfoVo {
  skillName: string;
  description: string;
  slug: string;
  category: SkillCategoryEnum;
  tags: string[];
  version: string;
  iconUrl: string;
  coverUrl?: string;
  trustStatus: "NORMAL" | "SUSPICIOUS" | "VERIFIED";
  isRecommended: boolean;
  isFeatured: boolean;
  downloadCount: number;
  enabled: boolean;
  fileId: string;
  fileMd5: string;
  skillMdId: string;
  updateLog: string;
  inputNeed: string;
  analyzeScope: string;
  outputGet: string;
  sampleQuestionsJson: SampleQuestion[];
  sortOrder: number;
}

export interface SkillListPage {
  records: SkillInfoVo[];
  total: number;
  size: number;
  current: number;
}

export interface SkillCategoryGroupVo {
  category: SkillCategoryEnum;
  skills: SkillInfoVo[];
}

export interface SkillCategoryVo {
  code: string;
  name: string;
  order: number;
  createTime: string;
}

export interface SkillUpdateLogVo {
  updateLog: string;
  createTime: string;
  version: string;
}

export interface MySkillVo {
  skillName: string;
  slug: string;
  category: SkillCategoryEnum;
  tags: string[];
  version: string;
  enabled: boolean;
}

export interface SkillListParams {
  slug?: string;
  category?: string;
  /** 搜索关键词，对应远端 body 的 name 字段。 */
  name?: string;
  current: number;
  pageSize: number;
}

/** 本地安装来源（`.market/origin.json`，v1/v2 兼容读取）。 */
export interface LocalSkillOrigin {
  source?: string;
  originType?: string;
  installedVersion?: string;
  installedAt?: number;
  slug?: string;
  displayName?: string;
}

/** 本地技能目录扫描结果（`GET /api/skills/local`）。 */
export interface LocalSkillEntry {
  dirName: string;
  name: string;
  description: string;
  version?: string;
  skillPath: string;
  /** 安装根：`global`（默认）或 `agents` / `$WQCODE_DOT_DIR` 去点 id，透传后端回参，下次改名无需改前端。 */
  root: string;
  originType: "gildata-official" | "user-created";
  origin: LocalSkillOrigin | null;
  installedAt?: number;
}

export interface LocalSkillsResponse {
  items: LocalSkillEntry[];
}

/** 安装结果（`POST /api/skills/install`）。 */
export interface InstallSkillResult {
  ok: boolean;
  name: string;
  dirName: string;
  /** 与 `LocalSkillEntry.root` 同口径：`agents` 或 `$WQCODE_DOT_DIR` 去点 id。 */
  root: string;
  targetDir: string;
  slug?: string;
  version?: string;
}

export interface SkillEnvelope<T = unknown> {
  success: boolean;
  code: number;
  message?: string;
  data?: T;
}
