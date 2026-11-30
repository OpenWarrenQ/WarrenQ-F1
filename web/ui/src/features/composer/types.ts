// Composer 触发器/弹窗共享类型（对标源 `chat-claw/quill/types.ts`，去 lit 化）。

/** `/` 弹窗条目：技能或专家。 */
export interface SkillOption {
  /** 技能 key；专家用专家 id。 */
  skillKey: string;
  name: string;
  /** 技能展示名（`interface.displayName`；无则回退 `name`）。 */
  displayName?: string;
  description?: string;
  /** 技能摘要（`shortDescription`；列表描述优先用它）。 */
  shortDescription?: string;
  type?: "skill" | "expert";
  /** 技能来源域（`skills/list` 的 `scope`：`user/repo`=用户技能，`system/admin`=内置技能）。 */
  scope?: string;
  /** 专家头像 / 技能头像。 */
  pictureUrl?: string;
  avatarUrl?: string;
  slug?: string;
  iconChar?: string;
  iconColor?: string;
  /** 小Q skills/list 的 SKILL.md 路径（技能 chip 透传用）。 */
  path?: string;
  /** 专家安装目录（本地 `installPath`，专家 chip 透传用）。 */
  installPath?: string;
  /** 专家 `AGENTS.md` 路径（本地 `agentsMdPath`）。 */
  agentsMdPath?: string;
  originType?: "user-created" | "gildata-official" | "community-shared";
  /** 模板预置未安装技能（灰色 chip）。 */
  missing?: boolean;
}

/** `@` 弹窗条目：工作空间文件。 */
export interface FileOption {
  path: string;
  name: string;
  isDirectory?: boolean;
}

export interface PopupPosition {
  top: number;
  left: number;
  below: boolean;
}
