// 富文本分段渲染：把 `[skill|file|expert ... meta="..."/]` 按元数据显示成块。
// 对标源 `renderUserMessageContent`：文本段保留换行，技能段渲染 `ql-skill-chip` 块
// （图标 + 名称，title 取 meta.description ?? name），不再是 `@文本`。
// 输入框（Quill `skill-chip` blot）与气泡/详情共用同一元数据口径。
import { parseComposerSegments } from "../../shared/lib/composerTags";
import { getFileIconSvg } from "../composer/fileIcons";
import "./rich-segments.css";

const SKILL_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M7.20005 9.85828L4.99627 13.7805C4.56163 14.554 3.54803 14.7727 2.83311 14.2472C2.15922 13.7519 2.03047 12.7964 2.5492 12.1404L7.2 6.25828" stroke="#1E1F1F" stroke-width="1.2" stroke-linecap="round"/><path d="M5.12095 2.05812C5.59434 1.41411 6.46819 1.22257 7.13835 1.65816C8.05433 2.25352 9.37589 3.19396 10.6564 4.39609C12.4936 6.12081 13.8419 8.08689 14.3027 8.796C14.4097 8.96071 14.3998 9.17205 14.2834 9.33033C14.1389 9.52702 13.8721 9.58651 13.6586 9.46819C12.768 8.97466 10.4688 7.70062 8.87609 6.81807C7.88829 6.27071 6.52154 5.71856 5.38563 5.29813C4.35792 4.91775 3.94999 3.65113 4.59903 2.76816L5.12095 2.05812Z" stroke="#1E1F1F" stroke-width="1.2"/><path d="M13.1413 11.7689L12.0187 11.3947L11.6444 10.272C11.5227 9.90933 10.9227 9.90933 10.8009 10.272L10.4267 11.3947L9.304 11.7689C9.12267 11.8293 9 11.9991 9 12.1902C9 12.3813 9.12267 12.5511 9.304 12.6116L10.4267 12.9858L10.8009 14.1084C10.8613 14.2898 11.032 14.4124 11.2231 14.4124C11.4142 14.4124 11.584 14.2898 11.6453 14.1084L12.0196 12.9858L13.1422 12.6116C13.3236 12.5511 13.4462 12.3813 13.4462 12.1902C13.4462 11.9991 13.3236 11.8293 13.1422 11.7689H13.1413Z" fill="#1C1F21"/><path d="M4.104 6.32578L3.26311 6.04578L2.98222 5.204C2.89156 4.932 2.44089 4.932 2.35022 5.204L2.06933 6.04578L1.22844 6.32578C1.09244 6.37111 1 6.49822 1 6.64222C1 6.78622 1.09244 6.91333 1.22844 6.95867L2.06933 7.23867L2.35022 8.08044C2.39556 8.21644 2.52267 8.308 2.66578 8.308C2.80889 8.308 2.93689 8.21556 2.98133 8.08044L3.26222 7.23867L4.10311 6.95867C4.23911 6.91333 4.33156 6.78622 4.33156 6.64222C4.33156 6.49822 4.24 6.37111 4.104 6.32578Z" fill="#1C1F21"/></svg>`;

function SkillChip({ name, skillKey, description }: { name: string; skillKey: string; description?: string }): React.JSX.Element {
  return (
    <span
      className="ql-skill-chip"
      data-skill-key={skillKey}
      data-name={name}
      title={description || name}
      contentEditable={false}
    >
      <span className="ql-skill-chip-content">
        <span className="ql-skill-chip-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: SKILL_ICON_SVG }} />
        <span className="ql-skill-chip-label">{name}</span>
      </span>
    </span>
  );
}

export function RichSegments({ raw }: { raw: string }): React.JSX.Element {
  const segments = parseComposerSegments(raw ?? "");
  if (segments.length === 0) return <span className="rich-segments" />;
  return (
    <span className="rich-segments">
      {segments.map((seg, i) => {
        if (seg.type === "text") {
          return (
            <span key={i} className="rich-segments__text">
              {seg.text}
            </span>
          );
        }
        if (seg.type === "skill") {
          const desc =
            typeof seg.meta.description === "string" && (seg.meta.description as string).trim()
              ? ((seg.meta.description as string).trim() as string)
              : undefined;
          return <SkillChip key={i} name={seg.name} skillKey={seg.key} description={desc} />;
        }
        if (seg.type === "expert") {
          return (
            <span
              key={i}
              className="ql-expert-chip"
              data-expert-id={seg.id}
              data-slug={seg.slug}
              data-name={seg.name}
              title={seg.name}
              contentEditable={false}
            >
              {seg.pictureUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="ql-expert-chip-avatar" src={seg.pictureUrl} alt="" />
              ) : null}
              <span className="ql-expert-chip-label">{seg.name}</span>
            </span>
          );
        }
        // 文件卡与输入框 blot 同结构：图标 + 名称，图片不做特殊处理。
        const isDir = seg.meta.isDirectory === true;
        return (
          <span
            key={i}
            className="ql-file-card"
            data-path={seg.path}
            data-name={seg.name}
            {...(isDir ? { "data-is-directory": "true" } : {})}
            title={seg.name || seg.path}
            contentEditable={false}
          >
            <span className="ql-file-card-content">
              <span
                className="ql-file-card-icon"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: getFileIconSvg(seg.name || seg.path || "", isDir) }}
              />
              <span className="ql-file-card-label">{seg.name || seg.path}</span>
            </span>
          </span>
        );
      })}
    </span>
  );
}
