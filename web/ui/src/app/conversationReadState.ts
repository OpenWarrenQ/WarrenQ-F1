import { useSyncExternalStore } from "react";

interface LocalConversationReadState {
  since: number;
  seenByThread: Record<string, string[]>;
}

const STORAGE_KEY = "xiaoq.conversationReadState.v1";
const listeners = new Set<() => void>();
let canSave = true;

function readSavedState(): LocalConversationReadState | undefined {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const saved = JSON.parse(raw) as { since?: unknown; seenByThread?: unknown } | null;
    if (typeof saved?.since === "number" && Number.isFinite(saved.since) &&
        saved.seenByThread && typeof saved.seenByThread === "object" && !Array.isArray(saved.seenByThread)) {
      const seenByThread = Object.fromEntries(Object.entries(saved.seenByThread).map(([id, turns]) => [
        id, Array.isArray(turns) ? turns.filter((turn): turn is string => typeof turn === "string") :
          typeof turns === "string" ? [turns] : [],
      ]));
      return { since: saved.since, seenByThread };
    }
  } catch {
    // Keep the in-memory state when browser storage is unavailable.
  }
}

function saveState(state: LocalConversationReadState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The current tab still updates even when storage is unavailable.
    canSave = false;
  }
}

const savedState = readSavedState();
// Results predating the local receipt feature have no reliable unread history.
let snapshot: LocalConversationReadState = savedState ?? {
  since: Math.floor(Date.now() / 1_000) * 1_000,
  seenByThread: {},
};
if (!savedState) saveState(snapshot);

function replaceSnapshot(state: LocalConversationReadState) {
  snapshot = state;
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY) return;
  const saved = readSavedState();
  if (saved) replaceSnapshot(saved);
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

const getSnapshot = () => snapshot;

export function useLocalConversationReadState() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function markConversationTurnSeen(threadId: string, turnId: string) {
  const latest = canSave ? readSavedState() ?? snapshot : snapshot;
  const seen = latest.seenByThread[threadId] ?? [];
  if (seen.includes(turnId)) return;
  const next = { ...latest, seenByThread: { ...latest.seenByThread, [threadId]: [...seen, turnId] } };
  saveState(next);
  replaceSnapshot(next);
}
