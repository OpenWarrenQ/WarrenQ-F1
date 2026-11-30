// Composer 内联 embed（Quill blot）：技能 chip / 文件卡片 / 专家 chip。
// 对标源 `chat-claw/quill/{skill,file,expert}-blot.ts`，去 lit 化：
// - 节点结构/类名/序列化字段与源一致（getText 时走 `serializeSkillTag` 等）；
// - 图标使用本地 SVG 字符串（技能图标与源 `sharedIcons.skillicon` 一致，文件图标见 fileIcons.ts）。
import Quill from "quill";
import Embed from "quill/blots/embed";
import { getFileIconSvg } from "./fileIcons";
import type {
  ExpertBlotValue,
  FileBlotValue,
  SkillBlotValue,
} from "../../shared/lib/composerTags";

export type { ExpertBlotValue, FileBlotValue, SkillBlotValue };
export {
  serializeExpertTag,
  serializeFileTag,
  serializeSkillTag,
  stripComposerTags,
} from "../../shared/lib/composerTags";

const VALID_ORIGIN_TYPES = new Set<string>([
  "user-created",
  "gildata-official",
  "community-shared",
]);

/** 技能 chip 图标（源 `ui/src/ui/icons/shared.ts` 的 skillicon，路径逐字一致）。 */
const SKILL_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M7.20005 9.85828L4.99627 13.7805C4.56163 14.554 3.54803 14.7727 2.83311 14.2472C2.15922 13.7519 2.03047 12.7964 2.5492 12.1404L7.2 6.25828" stroke="#1E1F1F" stroke-width="1.2" stroke-linecap="round"/>
<path d="M5.12095 2.05812C5.59434 1.41411 6.46819 1.22257 7.13835 1.65816C8.05433 2.25352 9.37589 3.19396 10.6564 4.39609C12.4936 6.12081 13.8419 8.08689 14.3027 8.796C14.4097 8.96071 14.3998 9.17205 14.2834 9.33033C14.1389 9.52702 13.8721 9.58651 13.6586 9.46819C12.768 8.97466 10.4688 7.70062 8.87609 6.81807C7.88829 6.27071 6.52154 5.71856 5.38563 5.29813C4.35792 4.91775 3.94999 3.65113 4.59903 2.76816L5.12095 2.05812Z" stroke="#1E1F1F" stroke-width="1.2"/>
<path d="M13.1413 11.7689L12.0187 11.3947L11.6444 10.272C11.5227 9.90933 10.9227 9.90933 10.8009 10.272L10.4267 11.3947L9.304 11.7689C9.12267 11.8293 9 11.9991 9 12.1902C9 12.3813 9.12267 12.5511 9.304 12.6116L10.4267 12.9858L10.8009 14.1084C10.8613 14.2898 11.032 14.4124 11.2231 14.4124C11.4142 14.4124 11.584 14.2898 11.6453 14.1084L12.0196 12.9858L13.1422 12.6116C13.3236 12.5511 13.4462 12.3813 13.4462 12.1902C13.4462 11.9991 13.3236 11.8293 13.1422 11.7689H13.1413Z" fill="#1C1F21"/>
<path d="M4.104 6.32578L3.26311 6.04578L2.98222 5.204C2.89156 4.932 2.44089 4.932 2.35022 5.204L2.06933 6.04578L1.22844 6.32578C1.09244 6.37111 1 6.49822 1 6.64222C1 6.78622 1.09244 6.91333 1.22844 6.95867L2.06933 7.23867L2.35022 8.08044C2.39556 8.21644 2.52267 8.308 2.66578 8.308C2.80889 8.308 2.93689 8.21556 2.98133 8.08044L3.26222 7.23867L4.10311 6.95867C4.23911 6.91333 4.33156 6.78622 4.33156 6.64222C4.33156 6.49822 4.24 6.37111 4.104 6.32578Z" fill="#1C1F21"/>
</svg>`;

/** Inline embed：选中的技能。 */
export class SkillChipBlot extends Embed {
  static blotName = "skill-chip";
  static tagName = "span";
  static className = "ql-skill-chip";

  static create(value?: unknown): HTMLElement {
    const node = super.create(value) as HTMLElement;
    node.setAttribute("contenteditable", "false");
    const v =
      value && typeof value === "object"
        ? (value as Partial<SkillBlotValue>)
        : {};
    const skillKey = typeof v.skillKey === "string" ? v.skillKey : "";
    const name = typeof v.name === "string" ? v.name : skillKey;
    const description =
      typeof v.description === "string" ? v.description : undefined;
    node.setAttribute("data-skill-key", skillKey);
    node.setAttribute("data-name", name);
    if (description) node.setAttribute("data-description", description);
    const originType =
      typeof v.originType === "string" &&
      VALID_ORIGIN_TYPES.has(v.originType)
        ? v.originType
        : undefined;
    if (originType) node.setAttribute("data-origin-type", originType);
    if (typeof v.path === "string" && v.path.trim()) {
      node.setAttribute("data-path", v.path.trim());
    }
    if (typeof v.dir === "string" && v.dir.trim()) {
      node.setAttribute("data-dir", v.dir.trim());
    }
    if (v.missing) {
      node.setAttribute("data-missing", "1");
      node.classList.add("ql-skill-chip--missing");
    }

    const content = document.createElement("span");
    content.className = "ql-skill-chip-content";

    const icon = document.createElement("span");
    icon.className = "ql-skill-chip-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = SKILL_ICON_SVG;

    const label = document.createElement("span");
    label.className = "ql-skill-chip-label";
    label.textContent = name;

    content.appendChild(icon);
    content.appendChild(label);
    node.appendChild(content);
    return node;
  }

  static value(node: HTMLElement): SkillBlotValue {
    return {
      skillKey: node.getAttribute("data-skill-key") ?? "",
      name: node.getAttribute("data-name") ?? "",
      description: node.getAttribute("data-description") ?? undefined,
      originType:
        (node.getAttribute("data-origin-type") as SkillBlotValue["originType"]) ??
        undefined,
      ...(node.getAttribute("data-missing") === "1" ? { missing: true } : {}),
      ...(node.getAttribute("data-path")
        ? { path: node.getAttribute("data-path") as string }
        : {}),
      ...(node.getAttribute("data-dir")
        ? { dir: node.getAttribute("data-dir") as string }
        : {}),
    };
  }
}

/** Inline embed：工作空间文件/目录卡片。 */
export class FileCardBlot extends Embed {
  static blotName = "file-card";
  static tagName = "span";
  static className = "ql-file-card";

  static create(value?: unknown): HTMLElement {
    const node = super.create(value) as HTMLElement;
    node.setAttribute("contenteditable", "false");
    const v =
      value && typeof value === "object" ? (value as Partial<FileBlotValue>) : {};
    const path = typeof v.path === "string" ? v.path : "";
    const name = typeof v.name === "string" ? v.name : path;
    const isDirectory = v.isDirectory === true;
    node.setAttribute("data-path", path);
    node.setAttribute("data-name", name);
    if (isDirectory) node.setAttribute("data-is-directory", "true");

    const content = document.createElement("span");
    content.className = "ql-file-card-content";

    const icon = document.createElement("span");
    icon.className = "ql-file-card-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = getFileIconSvg(name || path || "", isDirectory);

    const label = document.createElement("span");
    label.className = "ql-file-card-label";
    label.textContent = name || path || "file";

    content.appendChild(icon);
    content.appendChild(label);
    node.appendChild(content);
    return node;
  }

  static value(node: HTMLElement): FileBlotValue {
    return {
      path: node.getAttribute("data-path") ?? "",
      name: node.getAttribute("data-name") ?? "",
      isDirectory: node.getAttribute("data-is-directory") === "true",
    };
  }
}

/** Inline embed：专家 chip（含头像）。 */
export class ExpertChipBlot extends Embed {
  static blotName = "expert-chip";
  static tagName = "span";
  static className = "ql-expert-chip";

  static create(value?: unknown): HTMLElement {
    const node = super.create(value) as HTMLElement;
    node.setAttribute("contenteditable", "false");
    const v =
      value && typeof value === "object"
        ? (value as Partial<ExpertBlotValue>)
        : {};
    const expertId = typeof v.expertId === "string" ? v.expertId : "";
    const slug = typeof v.slug === "string" ? v.slug : "";
    const name = typeof v.name === "string" ? v.name : expertId;
    const pictureUrl = typeof v.pictureUrl === "string" ? v.pictureUrl : "";
    node.setAttribute("data-expert-id", expertId);
    node.setAttribute("data-slug", slug);
    node.setAttribute("data-name", name);
    node.setAttribute("data-picture-url", pictureUrl);
    if (typeof v.installPath === "string" && v.installPath.trim()) {
      node.setAttribute("data-install-path", v.installPath.trim());
    }
    if (typeof v.agentsMdPath === "string" && v.agentsMdPath.trim()) {
      node.setAttribute("data-agents-md-path", v.agentsMdPath.trim());
    }

    if (pictureUrl) {
      const img = document.createElement("img");
      img.src = pictureUrl;
      img.alt = name;
      img.className = "ql-expert-chip-avatar";
      img.onerror = () => {
        img.style.display = "none";
      };
      node.appendChild(img);
    }

    const label = document.createElement("span");
    label.className = "ql-expert-chip-label";
    label.textContent = name;
    node.appendChild(label);
    return node;
  }

  static value(node: HTMLElement): ExpertBlotValue {
    return {
      expertId: node.getAttribute("data-expert-id") ?? "",
      slug: node.getAttribute("data-slug") ?? "",
      name: node.getAttribute("data-name") ?? "",
      pictureUrl: node.getAttribute("data-picture-url") ?? "",
      ...(node.getAttribute("data-install-path")
        ? { installPath: node.getAttribute("data-install-path") as string }
        : {}),
      ...(node.getAttribute("data-agents-md-path")
        ? { agentsMdPath: node.getAttribute("data-agents-md-path") as string }
        : {}),
    };
  }
}

let registered = false;

/** 注册三个 blot（幂等；React StrictMode 双挂载安全）。 */
export function registerComposerBlots(): void {
  if (registered) return;
  registered = true;
  Quill.register(SkillChipBlot, true);
  Quill.register(FileCardBlot, true);
  Quill.register(ExpertChipBlot, true);
}
