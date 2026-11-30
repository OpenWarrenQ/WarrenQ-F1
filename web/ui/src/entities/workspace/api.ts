// workspace 文件列表（`fs/readDirectory` 递归版）。
// 源项目用扩展侧 `workspace.fileTree` 一次拿整棵树；上游 app-server 只提供
// `fs/readDirectory`（单层），这里做有界 BFS：跳过重目录、限制文件/目录数与耗时，
// 供 composer 的 `@` 提及弹窗使用。
import { ensureConnected } from "../../api/xiaoq";
import { getWsClient } from "../../api/ws-client";
import { XIAOQ_WS_URL, field, strField } from "../../api/types";
import type { FileOption } from "../../features/composer/types";

const MAX_FILES = 2000;
const MAX_DIRECTORIES = 600;
const MAX_DEPTH = 12;
const TIME_BUDGET_MS = 10_000;

/** 体积大且通常不需要 @ 提及的目录。 */
const SKIP_DIRECTORIES = new Set([
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "node_modules",
  "target",
  "dist",
  "build",
  "out",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
]);

function joinPath(parent: string, name: string): string {
  const separator = parent.includes("\\") ? "\\" : "/";
  return `${parent.replace(/[\\/]+$/, "")}${separator}${name}`;
}

/**
 * 读取工作空间文件列表（只返回文件，不返回目录）。
 * 失败/超时返回已收集到的部分列表；调用方静默降级为空态。
 */
export async function fetchWorkspaceFiles(cwd: string): Promise<FileOption[]> {
  const root = cwd.trim();
  if (!root) return [];
  const connected = await ensureConnected();
  if (!connected) return [];
  const client = getWsClient(XIAOQ_WS_URL);
  const startedAt = Date.now();
  const files: FileOption[] = [];
  const queue: { path: string; depth: number }[] = [{ path: root, depth: 0 }];
  let visitedDirectories = 0;

  while (
    queue.length > 0 &&
    files.length < MAX_FILES &&
    visitedDirectories < MAX_DIRECTORIES &&
    Date.now() - startedAt < TIME_BUDGET_MS
  ) {
    const current = queue.shift();
    if (!current) break;
    visitedDirectories += 1;
    let entries: unknown[];
    try {
      const response = await client.fsReadDirectory(current.path);
      entries = response.entries ?? [];
    } catch {
      continue;
    }

    for (const entry of entries) {
      const name = strField(entry, "fileName", "file_name");
      if (!name) continue;
      const isDirectory =
        field<boolean>(entry, "isDirectory", "is_directory") === true;
      const isFile = field<boolean>(entry, "isFile", "is_file") === true;
      const path = joinPath(current.path, name);
      if (isDirectory) {
        if (
          current.depth < MAX_DEPTH &&
          !SKIP_DIRECTORIES.has(name.toLowerCase())
        ) {
          queue.push({ path, depth: current.depth + 1 });
        }
        continue;
      }
      if (!isFile) continue;
      files.push({ name, path });
      if (files.length >= MAX_FILES) break;
    }
  }

  return files.sort((left, right) =>
    left.path.localeCompare(right.path, "zh-Hans-CN"),
  );
}
