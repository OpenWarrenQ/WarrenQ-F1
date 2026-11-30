import type { Workspace } from "./types";
import { requestJson } from "../shared/lib/io";

export async function listWorkspaces(): Promise<Workspace[]> {
  return requestJson<Workspace[]>("GET", "/api/workspaces");
}

export async function createWorkspace(name: string, cwd: string): Promise<Workspace> {
  return requestJson<Workspace>("POST", "/api/workspaces", { name, cwd });
}

export async function deleteWorkspace(id: string): Promise<void> {
  await requestJson<void>("DELETE", `/api/workspaces/${encodeURIComponent(id)}`);
}
