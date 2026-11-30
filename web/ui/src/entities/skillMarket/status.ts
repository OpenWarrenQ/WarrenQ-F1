// 已安装技能状态合成：本地目录（origin/版本）+ 小Q skills/list（enabled/path）
// + 市场 myList（latestVersion）→ 「我的技能」三区/更新状态。
// 对标源 `skills-status.ts` 的 `enrichStatusWithOrigin` + `enrichMarketSkillVersions`。

import type { SkillItem } from "../../api/types";
import type { LocalSkillEntry, MySkillVo } from "./types";

export type InstalledSkillState = "idle" | "update_available" | "unavailable";

export interface InstalledSkillStatus {
  /** 稳定 key：官方用 origin.slug，自建/上传用目录名。 */
  key: string;
  name: string;
  description: string;
  dirName: string;
  /** 与后端 `SkillRoot::id()` 同口径：`global`（默认）或 `agents` / `$WQCODE_DOT_DIR` 去点 id。 */
  root: string;
  skillPath?: string;
  /** 小Q `skills/list` 返回的 SKILL.md 路径（启停时优先用它）。 */
  xiaoqPath?: string;
  enabled: boolean;
  version?: string;
  latestVersion?: string;
  installedAt?: number;
  originType: "gildata-official" | "user-created";
  originSlug?: string;
  status: InstalledSkillState;
}

function normalizePath(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/^\\\\\?\\/, "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .toLowerCase();
}

/** 简单 semver 比较（数字段；预发布标签按字典序兜底）。 */
export function compareVersions(left: string, right: string): number {
  const normalize = (value: string) => value.trim().replace(/^v/i, "");
  const split = (value: string) => normalize(value).split(/[.+-]/).filter(Boolean);
  const leftParts = split(left);
  const rightParts = split(right);
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = leftParts[index] ?? "0";
    const rightPart = rightParts[index] ?? "0";
    const leftNumber = Number(leftPart);
    const rightNumber = Number(rightPart);
    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
      if (leftNumber !== rightNumber) return leftNumber < rightNumber ? -1 : 1;
      continue;
    }
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

function pickVersion(local: LocalSkillEntry): string | undefined {
  const installed = local.origin?.installedVersion?.trim();
  if (installed && installed !== "unknown") return installed;
  return local.version?.trim() || undefined;
}

export function buildInstalledSkillStatuses(
  localSkills: LocalSkillEntry[],
  xiaoqSkills: SkillItem[],
  marketVersions: Map<string, MySkillVo>,
  marketVersionsOk: boolean,
): InstalledSkillStatus[] {
  const byPath = new Map<string, SkillItem>();
  const byName = new Map<string, SkillItem>();
  for (const skill of xiaoqSkills) {
    if (skill.path) byPath.set(normalizePath(skill.path), skill);
    if (skill.name) byName.set(skill.name, skill);
  }

  return localSkills.map((local) => {
    const xiaoqSkill =
      byPath.get(normalizePath(local.skillPath)) ?? byName.get(local.name);
    const originSlug = local.origin?.slug?.trim() || undefined;
    const version = pickVersion(local);
    const market = originSlug ? marketVersions.get(originSlug) : undefined;
    const latestVersion = market?.version?.trim() || undefined;
    let status: InstalledSkillState = "idle";
    if (originSlug && marketVersionsOk) {
      if (!market) {
        status = "unavailable";
      } else if (version && latestVersion) {
        status = compareVersions(version, latestVersion) < 0 ? "update_available" : "idle";
      }
    }
    // 显示名优先级：市场 myList 中文名（可能改名，最新）> 安装时 origin.json 记录的
    // displayName（市场中文名快照）> 本地 SKILL.md frontmatter name（官方包为英文 slug）。
    const displayName =
      market?.skillName?.trim() ||
      local.origin?.displayName?.trim() ||
      local.name;
    return {
      key: originSlug ?? local.dirName,
      name: displayName,
      description: local.description || xiaoqSkill?.description || "",
      dirName: local.dirName,
      root: local.root,
      skillPath: local.skillPath,
      xiaoqPath: xiaoqSkill?.path,
      enabled: xiaoqSkill?.enabled ?? true,
      version,
      latestVersion,
      installedAt: local.installedAt,
      originType: local.originType,
      originSlug,
      status,
    };
  });
}
