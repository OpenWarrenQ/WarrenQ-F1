import { useEffect, useMemo, useRef, useState } from "react";
import { fetchSkills } from "../../api/xiaoq";
import type { SkillItem } from "../../api/types";
import { fetchLocalSkills, fetchMySkillList } from "../../entities/skillMarket/api";
import type { DropdownSelectItem } from "../../shared/ui-kit/DropdownSelect";
import type { SkillOption } from "./types";

/** 聚源内置技能的显示白名单和顺序。 */
const GILDATA_BUILTIN_SKILLS: readonly string[] = [
  "find-skills",
  "skill-creator",
  "docx",
  "xlsx",
  "pptx",
  "pdf",
  "html-design",
];

/** 输入框和定时任务共用的技能候选。 */
export function useComposerSkills(cwd?: string | null) {
  const [skillOptions, setSkillOptions] = useState<SkillOption[]>([]);
  const [revision, setRevision] = useState(0);
  const marketSkillNames = useRef(new Map<string, string>());

  // 工具栏每次打开都重新核对本地安装记录和运行时启用状态。
  useEffect(() => {
    if (!cwd) {
      setSkillOptions([]);
      return;
    }
    let cancelled = false;
    const normalizePath = (path: string): string =>
      path.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").toLowerCase();

    void Promise.all([
      fetchSkills(cwd, true),
      fetchLocalSkills(cwd, { root: "global" }).catch(() => []),
    ])
      .then(async ([runtime, localSkills]) => {
        if (cancelled) return;
        const active = runtime.items.filter((skill) => skill.enabled === true && !skill.pluginId);
        const byPath = new Map(
          active.flatMap((skill) => skill.path ? [[normalizePath(skill.path), skill] as const] : []),
        );
        const shownNames = new Set<string>();
        const options: SkillOption[] = [];
        const missingMarketNames = new Map<string, string>();

        function add(skill: SkillItem, installedName?: string) {
          if (shownNames.has(skill.name)) return;
          shownNames.add(skill.name);
          const name = installedName?.trim() || skill.displayName?.trim() || skill.name;
          options.push({
            skillKey: skill.name,
            name,
            description: skill.shortDescription?.trim() || skill.description?.trim() || skill.name,
            type: "skill",
            scope: skill.scope,
            path: skill.path,
          });
        }

        localSkills
          .filter((skill) => skill.root === "global")
          .sort((a, b) => (b.installedAt ?? 0) - (a.installedAt ?? 0))
          .forEach((local) => {
            const skill = byPath.get(normalizePath(local.skillPath));
            if (!skill || shownNames.has(skill.name)) return;
            const installedName = local.origin?.displayName?.trim();
            const slug = local.origin?.slug?.trim();
            const hasChineseName = /\p{Script=Han}/u.test(installedName ?? "");
            if (!slug || local.originType !== "gildata-official" || hasChineseName) {
              add(skill, installedName);
              return;
            }
            const marketName = marketSkillNames.current.get(slug);
            if (!marketName) missingMarketNames.set(skill.name, slug);
            add(skill, marketName ?? (skill.displayName?.trim() || installedName));
          });

        for (const name of GILDATA_BUILTIN_SKILLS) {
          // 兼容通过额外根加载的内置技能，运行时会把这类根标记为 user。
          const skill = active.find((item) => item.name === name && (
            item.scope === "system" ||
            (item.path && normalizePath(item.path).endsWith(`/skills/.system/${name}/skill.md`))
          ));
          if (skill) add(skill, name);
        }

        setSkillOptions(options);
        if (missingMarketNames.size === 0) return;

        const slugs = [...new Set(missingMarketNames.values())];
        const marketSkills = (await fetchMySkillList(slugs, { timeoutMs: 3000 }).catch(() => [])) ?? [];
        for (const { slug, skillName } of marketSkills) {
          const name = skillName?.trim();
          if (name) marketSkillNames.current.set(slug, name);
        }
        if (cancelled || marketSkills.length === 0) return;
        setSkillOptions(options.map((option) => {
          const slug = missingMarketNames.get(option.skillKey);
          const name = slug && marketSkillNames.current.get(slug);
          return name ? { ...option, name } : option;
        }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [cwd, revision]);

  const skillItems = useMemo<DropdownSelectItem[]>(
    () => skillOptions.map((option) => ({
      id: option.skillKey,
      label: option.name,
      description: option.description,
      icon: { kind: "initial", value: option.name },
    })),
    [skillOptions],
  );

  function refreshSkills() {
    setRevision((current) => current + 1);
  }

  return { skillOptions, skillItems, refreshSkills };
}
