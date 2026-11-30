// 输入框结构化标签：序列化 / 反解显示（纯函数，无 Quill / DOM 依赖）。
// 格式与源 `src/auto-reply/reply/custom-message-metadata.ts` 一致：
//   [skill key="..." name="..." meta="{...}"/]
//   [file path="..." name="..." meta="{...}"/]
//   [expert id="..." slug="..." name="..." description="..." meta="{...}"/]
//   （expert 的 `description` 恒为 {@link EXPERT_TOOL_HINT} 统一文案：要求模型先读 AGENTS.md 再执行。）

export interface SkillBlotValue {
  skillKey: string;
  name: string;
  description?: string;
  originType?: "user-created" | "gildata-official" | "community-shared";
  missing?: boolean;
  /** SKILL.md 绝对路径（`skills/list` 的 `path`，复制粘贴透传用）。 */
  path?: string;
  /** 技能安装目录（`SKILL.md` 父目录，模型按目录执行用）。 */
  dir?: string;
}

export interface FileBlotValue {
  path: string;
  name: string;
  isDirectory?: boolean;
}

export interface ExpertBlotValue {
  expertId: string;
  slug: string;
  name: string;
  pictureUrl: string;
  /** 本地安装目录绝对路径（后端 `installPath`，复制粘贴透传用）。 */
  installPath?: string;
  /** `AGENTS.md` 绝对路径（后端 `agentsMdPath`）。 */
  agentsMdPath?: string;
}

function encodeAttributeValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

function decodeAttributeValue(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char !== "\\" || index + 1 >= value.length) {
      result += char;
      continue;
    }
    index += 1;
    const escaped = value[index];
    switch (escaped) {
      case "n":
        result += "\n";
        break;
      case "r":
        result += "\r";
        break;
      case "t":
        result += "\t";
        break;
      case "b":
        result += "\b";
        break;
      case "f":
        result += "\f";
        break;
      case "\\":
        result += "\\";
        break;
      case '"':
        result += '"';
        break;
      default:
        result += escaped;
        break;
    }
  }
  return result;
}

function buildTag(
  kind: "skill" | "file" | "expert",
  attrs: Record<string, string>,
  meta: Record<string, unknown>,
): string {
  const attrPairs = Object.entries(attrs)
    .map(([key, value]) => `${key}="${encodeAttributeValue(value)}"`)
    .join(" ");
  const metaValue = encodeAttributeValue(JSON.stringify(meta));
  return `[${kind}${attrPairs ? ` ${attrPairs}` : ""} meta="${metaValue}"/]`;
}

export function serializeSkillTag(value: SkillBlotValue): string {
  const dir =
    value.dir?.trim() ||
    (value.path?.trim() ? parentDirOfSkillPath(value.path.trim()) : "");
  return buildTag(
    "skill",
    {
      key: value.skillKey,
      name: value.name,
      ...(value.path?.trim() ? { path: value.path.trim() } : {}),
      ...(dir ? { dir } : {}),
    },
    {
      key: value.skillKey,
      name: value.name,
      ...(value.description ? { description: value.description } : {}),
      ...(value.originType ? { originType: value.originType } : {}),
      ...(value.path?.trim() ? { path: value.path.trim() } : {}),
      ...(dir ? { dir } : {}),
    },
  );
}

/** `SKILL.md` 路径推安装目录（末段去掉文件名；win/posix 分隔都认）。 */
function parentDirOfSkillPath(skillPath: string): string {
  const trimmed = skillPath.replace(/[/\\]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx > 0 ? trimmed.slice(0, idx) : "";
}

export function serializeFileTag(value: FileBlotValue): string {
  const attrs: Record<string, string> = {
    path: value.path,
    name: value.name,
  };
  if (value.isDirectory) attrs.isDirectory = "true";
  return buildTag("file", attrs, {
    path: value.path,
    name: value.name,
    ...(value.isDirectory ? { isDirectory: true } : {}),
  });
}

/**
 * 专家统一提示文案（所有专家 chip 一律带，不依赖云端 `description` 是否为空）。
 *
 * 背景：标签原文会整段作为 `turn/start` 的用户输入交给模型，而 codex-rs 不解析
 * `[expert ...]`，模型侧只看到 id/slug/名字/路径，常常搞不清“这是专家工具、要按谁的流程做”。
 * 这里把指令写进标签（`description` attr + `meta.description` 双通道），模型能读到；
 * 界面侧 {@link stripComposerTags} 只取 `name`、气泡只渲染头像+名字，故不会污染展示与线程标题。
 */
export const EXPERT_TOOL_HINT =
  "这是一个专家工具，先读取专家文件（AGENTS.md）按文件描述的角色与任务流程执行";

export function serializeExpertTag(value: ExpertBlotValue): string {
  return buildTag(
    "expert",
    {
      id: value.expertId,
      slug: value.slug,
      name: value.name,
      description: EXPERT_TOOL_HINT,
      ...(value.installPath?.trim() ? { installPath: value.installPath.trim() } : {}),
      ...(value.agentsMdPath?.trim() ? { agentsMdPath: value.agentsMdPath.trim() } : {}),
    },
    {
      id: value.expertId,
      slug: value.slug,
      name: value.name,
      description: EXPERT_TOOL_HINT,
      ...(value.pictureUrl ? { pictureUrl: value.pictureUrl } : {}),
      ...(value.installPath?.trim() ? { installPath: value.installPath.trim() } : {}),
      ...(value.agentsMdPath?.trim() ? { agentsMdPath: value.agentsMdPath.trim() } : {}),
    },
  );
}

const TAG_RE = /\[(skill|file|expert)\b([\s\S]*?)\/\]/g;
const ATTRIBUTE_RE = /([a-zA-Z][\w-]*)="((?:\\.|[^"])*)"/g;

function parseAttributes(attributesText: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  ATTRIBUTE_RE.lastIndex = 0;
  for (const match of attributesText.matchAll(ATTRIBUTE_RE)) {
    const key = match[1];
    const value = match[2];
    if (!key || value === undefined) continue;
    attributes[key] = decodeAttributeValue(value);
  }
  return attributes;
}

/** 结构化分段（对标源 `parseUserMessageSegments`，非法标签当纯文本保留）。 */
export type ComposerSegment =
  | { type: "text"; text: string }
  | { type: "skill"; key: string; name: string; meta: Record<string, unknown> }
  | { type: "file"; path: string; name: string; meta: Record<string, unknown> }
  | {
      type: "expert";
      id: string;
      slug: string;
      name: string;
      pictureUrl: string | null;
      meta: Record<string, unknown>;
    };

function parseMetadataJson(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * 把含 `[skill|file|expert .../]` 的序列化文本切分为文本/块分段：
 * 元数据包裹在 `meta="{...}"`，显示时按 `meta` 取名/图标，不再是 `@文本`。
 * 非法标签（缺 key/name 等）当纯文本原样保留，不吞字符。
 */
export function parseComposerSegments(text: string): ComposerSegment[] {
  if (!text) return [];
  const segments: ComposerSegment[] = [];
  let lastIndex = 0;
  TAG_RE.lastIndex = 0;
  for (const match of text.matchAll(TAG_RE)) {
    const index = match.index ?? -1;
    if (index < 0) continue;
    const rawTag = match[0] ?? "";
    const kind = match[1] as "skill" | "file" | "expert";
    const attributesText = match[2] ?? "";
    const attrs = parseAttributes(attributesText);
    const meta = parseMetadataJson(attrs.meta);
    const isSkillTag = kind === "skill" && Boolean(attrs.key && attrs.name);
    const isExpertTag = kind === "expert" && Boolean(attrs.id && attrs.name);
    const isFileTag = kind === "file" && Boolean(attrs.path && attrs.name);
    if (!isSkillTag && !isExpertTag && !isFileTag) {
      if (index > lastIndex) {
        segments.push({ type: "text", text: text.slice(lastIndex, index) });
      }
      segments.push({ type: "text", text: rawTag });
      lastIndex = index + rawTag.length;
      continue;
    }
    if (index > lastIndex) {
      segments.push({ type: "text", text: text.slice(lastIndex, index) });
    }
    if (isSkillTag) {
      // 复制粘贴兼容：attr 与 meta 双通道都认（attr 优先，缺失回退 meta；老标签无路径则为空）。
      const skillPath = attrs.path?.trim() || (typeof meta.path === "string" ? meta.path.trim() : "");
      const skillDir =
        attrs.dir?.trim() ||
        (typeof meta.dir === "string" ? meta.dir.trim() : "") ||
        (skillPath ? parentDirOfSkillPath(skillPath) : "");
      segments.push({
        type: "skill",
        key: attrs.key,
        name: attrs.name,
        meta: {
          key: attrs.key,
          name: attrs.name,
          ...meta,
          ...(skillPath ? { path: skillPath } : {}),
          ...(skillDir ? { dir: skillDir } : {}),
        },
      });
    } else if (isExpertTag) {
      const pictureRaw =
        typeof meta.pictureUrl === "string" ? (meta.pictureUrl as string).trim() : "";
      const installPath =
        attrs.installPath?.trim() ||
        (typeof meta.installPath === "string" ? meta.installPath.trim() : "");
      const agentsMdPath =
        attrs.agentsMdPath?.trim() ||
        (typeof meta.agentsMdPath === "string" ? meta.agentsMdPath.trim() : "");
      segments.push({
        type: "expert",
        id: attrs.id,
        slug: attrs.slug ?? "",
        name: attrs.name,
        pictureUrl: pictureRaw || null,
        meta: {
          id: attrs.id,
          slug: attrs.slug ?? "",
          name: attrs.name,
          pictureUrl: pictureRaw || null,
          ...meta,
          ...(installPath ? { installPath } : {}),
          ...(agentsMdPath ? { agentsMdPath } : {}),
        },
      });
    } else {
      segments.push({
        type: "file",
        path: attrs.path,
        name: attrs.name,
        meta: {
          path: attrs.path,
          name: attrs.name,
          isDirectory: attrs.isDirectory === "true",
          ...meta,
        },
      });
    }
    lastIndex = index + rawTag.length;
  }
  if (lastIndex < text.length) {
    segments.push({ type: "text", text: text.slice(lastIndex) });
  }
  return segments;
}

/**
 * 把结构化标签还原为人类可读的纯名（无 `@` 前缀），用于聊天气泡/线程标题/列表展示。
 * 发送仍走 `Composer.getText()` 的原始标签，不改变模型入参。
 * TTS 播报也走此口径，避免读出多余的 “@”。
 */
export function stripComposerTags(text: string): string {
  if (!text) return text;
  return text
    .replace(TAG_RE, (_raw, _kind, attributesText: string) => {
      const attrs = parseAttributes(attributesText ?? "");
      const name = attrs.name || attrs.path || attrs.key || attrs.id || "";
      return name ? `${name}` : "";
    })
    .replace(/\u00A0/g, " ");
}
