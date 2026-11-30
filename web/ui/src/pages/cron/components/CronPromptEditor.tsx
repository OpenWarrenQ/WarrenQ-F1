// 定时任务提示词富输入（Quill + skill-chip blot，对标源 `quill-editor` 在 cron-create 的用法）。
// 与聊天 Composer 共用同一元数据口径：存 `[skill key="..." name="..." meta="{...}"/]`，
// 框内显示为 skill chip 块；提交走 `getText()` 的原始标签，不改变模型入参。
// 工具条只留技能下拉（本文件只管编辑区，模型/技能下拉仍在 CronForm 工具条）。
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import Quill from "quill";
import "quill/dist/quill.snow.css";
import {
  registerComposerBlots,
  serializeExpertTag,
  serializeFileTag,
  serializeSkillTag,
} from "../../../features/composer/quillBlots";
import { parseComposerSegments } from "../../../shared/lib/composerTags";
import "./cron-prompt-editor.css";

export interface CronPromptEditorHandle {
  insertSkill: (skill: {
    skillKey: string;
    name: string;
    description?: string;
    path?: string;
    dir?: string;
  }) => void;
  focus: () => void;
}

interface CronPromptEditorProps {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

/** Quill 内容 → 序列化文本（与 Composer `readComposerText` 同口径）。 */
function readSerialized(quill: Quill): string {
  const delta = quill.getContents();
  let text = "";
  for (const op of delta.ops) {
    if (typeof op.insert === "string") {
      text += op.insert;
      continue;
    }
    if (op.insert === null || typeof op.insert !== "object") continue;
    const embed = op.insert as Record<string, unknown>;
    if ("skill-chip" in embed) {
      text += serializeSkillTag(
        embed["skill-chip"] as {
          skillKey: string;
          name: string;
          description?: string;
          path?: string;
          dir?: string;
        },
      );
    } else if ("file-card" in embed) {
      text += serializeFileTag(embed["file-card"] as { path: string; name: string });
    } else if ("expert-chip" in embed) {
      text += serializeExpertTag(
        embed["expert-chip"] as {
          expertId: string;
          slug: string;
          name: string;
          pictureUrl: string;
          installPath?: string;
          agentsMdPath?: string;
        },
      );
    }
  }
  return text.replace(/ /g, " ").replace(/\n$/, "");
}

/** 序列化文本 → 写编辑器为文本 + chip（非法标签当纯文本，不吞字符）。 */
function writeSerialized(quill: Quill, value: string): void {
  const segments = parseComposerSegments(value ?? "");
  const hasBlock = segments.some((s) => s.type !== "text");
  if (!hasBlock) {
    // 纯文本路径：与受控 textarea 语义一致，直接全量替换。
    quill.setContents([], "silent");
    if (value) quill.insertText(0, value, "silent");
    quill.setSelection(Math.min(quill.getLength() - 1, (value ?? "").length), 0, "silent");
    return;
  }
  quill.setContents([], "silent");
  let idx = 0;
  for (const seg of segments) {
    if (seg.type === "text") {
      if (!seg.text) continue;
      quill.insertText(idx, seg.text, "silent");
      idx += seg.text.length;
      continue;
    }
    if (seg.type === "skill") {
      quill.insertEmbed(
        idx,
        "skill-chip",
        {
          skillKey: seg.key,
          name: seg.name,
          ...((seg.meta.description as string | undefined) ? { description: seg.meta.description as string } : {}),
          ...((seg.meta.path as string | undefined) ? { path: seg.meta.path as string } : {}),
          ...((seg.meta.dir as string | undefined) ? { dir: seg.meta.dir as string } : {}),
        },
        "silent",
      );
      idx += 1;
      continue;
    }
    if (seg.type === "expert") {
      quill.insertEmbed(
        idx,
        "expert-chip",
        {
          expertId: seg.id,
          slug: seg.slug ?? "",
          name: seg.name,
          pictureUrl: seg.pictureUrl ?? "",
          ...((seg.meta.installPath as string | undefined)
            ? { installPath: seg.meta.installPath as string }
            : {}),
          ...((seg.meta.agentsMdPath as string | undefined)
            ? { agentsMdPath: seg.meta.agentsMdPath as string }
            : {}),
        },
        "silent",
      );
      quill.insertText(idx + 1, " ", "silent");
      idx += 2;
      continue;
    }
    quill.insertEmbed(idx, "file-card", { path: seg.path, name: seg.name }, "silent");
    idx += 1;
  }
  quill.setSelection(Math.max(0, quill.getLength() - 1), 0, "silent");
}

export const CronPromptEditor = forwardRef<CronPromptEditorHandle, CronPromptEditorProps>(function CronPromptEditor(
  props,
  ref,
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const quillRef = useRef<Quill | null>(null);
  const onChangeRef = useRef(props.onChange);
  onChangeRef.current = props.onChange;
  const lastExternalRef = useRef<string>(props.value ?? "");

  useImperativeHandle(
    ref,
    () => ({
      focus() {
        quillRef.current?.focus();
      },
      insertSkill(skill: {
        skillKey: string;
        name: string;
        description?: string;
        path?: string;
        dir?: string;
      }) {
        const q = quillRef.current;
        if (!q) return;
        const key = (skill.skillKey ?? "").trim();
        const name = (skill.name ?? "").trim() || key;
        if (!key) return;
        const end = Math.max(0, q.getLength() - 1);
        const sel = q.getSelection();
        const index = Math.min(sel?.index ?? end, end);
        q.insertEmbed(
          index,
          "skill-chip",
          {
            skillKey: key,
            name,
            ...(skill.description ? { description: skill.description } : {}),
            ...(skill.path ? { path: skill.path } : {}),
            ...(skill.dir ? { dir: skill.dir } : {}),
          },
          "api",
        );
        q.insertText(index + 1, " ", "api");
        onChangeRef.current(readSerialized(q));
        requestAnimationFrame(() => {
          q.focus();
          q.setSelection(index + 2, 0, "api");
        });
      },
    }),
    [],
  );

  // 挂载一次：注册 blot + 建 Quill + 首值写入 + 变更回流。
  useEffect(() => {
    const el = mountRef.current;
    if (!el || quillRef.current) return;
    registerComposerBlots();
    const q = new Quill(el, {
      theme: "snow",
      placeholder: props.placeholder ?? "请输入提示词",
      modules: { toolbar: false },
    });
    quillRef.current = q;
    lastExternalRef.current = props.value ?? "";
    writeSerialized(q, props.value ?? "");
    const onTextChange = (_delta: unknown, _old: unknown, source: string) => {
      // 程序化 silent 写入不回流（外层已持有该值），用户/api 插入才同步。
      if (source === "silent") return;
      lastExternalRef.current = readSerialized(q);
      onChangeRef.current(lastExternalRef.current);
    };
    q.on("text-change", onTextChange);
    return () => {
      q.off("text-change", onTextChange);
      quillRef.current = null;
      el.innerHTML = "";
    };
    // placeholder 仅初始化生效；value 首值只写一次，后续走下方同步 effect。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外部 value 变化（模板/预设/编辑回填/模式切换）才重写；用户键入回流的值与编辑器一致，不重写以保光标。
  useEffect(() => {
    const q = quillRef.current;
    if (!q) return;
    const next = props.value ?? "";
    if (next === lastExternalRef.current) return;
    if (readSerialized(q) === next) {
      lastExternalRef.current = next;
      return;
    }
    lastExternalRef.current = next;
    writeSerialized(q, next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);

  useEffect(() => {
    quillRef.current?.enable(!props.disabled);
  }, [props.disabled]);

  return (
    <div className="cron-prompt-editor">
      <div ref={mountRef} className="cron-prompt-editor__mount" />
    </div>
  );
});
