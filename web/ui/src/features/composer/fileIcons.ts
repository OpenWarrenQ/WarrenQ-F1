// 文件图标（对标源 `chat-claw/icon/index.ts`，SVG 原样拷入 `./icons/`）。
// 仅用于 composer 的 @ 文件弹窗与 file-card blot，不引入 lit。
import codeColorSvg from "./icons/code-color.svg?raw";
import excelColorSvg from "./icons/excel-color.svg?raw";
import folderColorSvg from "./icons/folder-color.svg?raw";
import htmlColorSvg from "./icons/html-color.svg?raw";
import markdownColorSvg from "./icons/markdown-color.svg?raw";
import pdf2ColorSvg from "./icons/pdf2-color.svg?raw";
import ppt2ColorSvg from "./icons/ppt2-color.svg?raw";
import tupianColorSvg from "./icons/tupian-color.svg?raw";
import txtColorSvg from "./icons/txt-color.svg?raw";
import unknownColorSvg from "./icons/unknown-color.svg?raw";
import wordColorSvg from "./icons/word-color.svg?raw";

type FileIconName =
  | "note2-color"
  | "ppt2-color"
  | "pdf2-color"
  | "html-color"
  | "tupian-color"
  | "code-color"
  | "unknown-color"
  | "word-color"
  | "excel-color"
  | "txt-color"
  | "folder-color"
  | "markdown-color";

const FILE_ICON_SVGS: Readonly<Record<FileIconName, string>> = {
  "note2-color": wordColorSvg,
  "ppt2-color": ppt2ColorSvg,
  "pdf2-color": pdf2ColorSvg,
  "html-color": htmlColorSvg,
  "tupian-color": tupianColorSvg,
  "code-color": codeColorSvg,
  "unknown-color": unknownColorSvg,
  "word-color": wordColorSvg,
  "excel-color": excelColorSvg,
  "txt-color": txtColorSvg,
  "folder-color": folderColorSvg,
  "markdown-color": markdownColorSvg,
};

const DEFAULT_ICON: FileIconName = "unknown-color";

const EXTENSION_ICON_NAMES: Readonly<Record<string, FileIconName>> = {
  doc: "note2-color",
  docx: "note2-color",
  odt: "note2-color",
  rtf: "note2-color",
  wps: "note2-color",
  pdf: "pdf2-color",
  epub: "pdf2-color",
  ppt: "ppt2-color",
  pptx: "ppt2-color",
  odp: "ppt2-color",
  dps: "ppt2-color",
  xls: "excel-color",
  xlsx: "excel-color",
  ods: "excel-color",
  et: "excel-color",
  csv: "code-color",
  tsv: "code-color",
  json: "code-color",
  jsonl: "code-color",
  yaml: "code-color",
  yml: "code-color",
  xml: "code-color",
  toml: "code-color",
  ini: "code-color",
  cfg: "code-color",
  conf: "code-color",
  py: "code-color",
  rs: "code-color",
  go: "code-color",
  java: "code-color",
  c: "code-color",
  h: "code-color",
  cpp: "code-color",
  hpp: "code-color",
  cs: "code-color",
  php: "code-color",
  rb: "code-color",
  sql: "code-color",
  sh: "code-color",
  bat: "code-color",
  ps1: "code-color",
  html: "html-color",
  htm: "html-color",
  css: "html-color",
  js: "html-color",
  mjs: "html-color",
  cjs: "html-color",
  ts: "html-color",
  jsx: "html-color",
  tsx: "html-color",
  vue: "html-color",
  md: "markdown-color",
  tex: "markdown-color",
  rst: "markdown-color",
  adoc: "markdown-color",
  org: "markdown-color",
  txt: "txt-color",
  log: "txt-color",
  mp3: "unknown-color",
  wav: "unknown-color",
  ogg: "unknown-color",
  m4a: "unknown-color",
  aac: "unknown-color",
  flac: "unknown-color",
  mov: "unknown-color",
  mp4: "unknown-color",
  webm: "unknown-color",
  mkv: "unknown-color",
  m4v: "unknown-color",
  avi: "unknown-color",
  png: "tupian-color",
  jpg: "tupian-color",
  jpeg: "tupian-color",
  gif: "tupian-color",
  bmp: "tupian-color",
  webp: "tupian-color",
  svg: "tupian-color",
  ico: "tupian-color",
  avif: "tupian-color",
  tif: "tupian-color",
  tiff: "tupian-color",
  heic: "tupian-color",
  heif: "tupian-color",
  zip: "unknown-color",
  rar: "unknown-color",
  tar: "unknown-color",
  gz: "unknown-color",
};

function extensionOf(fileName: string): string | undefined {
  const matched = fileName.trim().toLowerCase().match(/\.([a-z0-9]+)$/);
  return matched?.[1];
}

/** 按文件名/扩展名取 SVG 字符串。 */
export function getFileIconSvg(fileName: string, isDirectory = false): string {
  if (isDirectory) {
    return FILE_ICON_SVGS["folder-color"];
  }
  const normalized = fileName.trim().toLowerCase();
  const direct = EXTENSION_ICON_NAMES[normalized];
  if (direct) {
    return FILE_ICON_SVGS[direct];
  }
  const ext = extensionOf(normalized);
  return FILE_ICON_SVGS[ext ? (EXTENSION_ICON_NAMES[ext] ?? DEFAULT_ICON) : DEFAULT_ICON];
}
