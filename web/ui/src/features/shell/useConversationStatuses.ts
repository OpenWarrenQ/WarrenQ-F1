import { useEffect, useMemo, useRef, useState } from "react";
import { getWsClient } from "../../api/ws-client";
import { readLatestConversationTurn } from "../../api/xiaoq";
import {
  XIAOQ_WS_URL,
  conversationReadState,
  conversationRuntimeStatus,
  conversationTurnStatus,
  field,
  numField,
  strField,
  type ConversationRuntimeStatus,
  type ConversationStatus,
  type ConversationTurnSummary,
  type ThreadItem,
} from "../../api/types";
import { useLocalConversationReadState } from "../../app/conversationReadState";
import { useWebStore } from "../../app/store";
import type { ThreadReadState } from "../../codex-protocol/v2/ThreadReadState";

interface ThreadActivity {
  connection: number;
  observedAt: number;
  runtime: ConversationRuntimeStatus;
  turnId?: string;
  latestTurn?: ConversationTurnSummary;
  readAfter?: number;
}

interface HistoryRead {
  key: string;
  activity: ThreadActivity | undefined;
}

interface HistoryStatus extends HistoryRead {
  turn: ConversationTurnSummary | null | undefined;
  refresh: number;
}

interface ReadReceipt {
  connection: number;
  observedAt: number;
  state: ThreadReadState;
}

const MAX_HISTORY_REQUESTS = 4;

function isActive(runtime: ConversationRuntimeStatus | undefined): runtime is "running" | "pending" {
  return runtime === "running" || runtime === "pending";
}

function currentActivity(row: ThreadItem, live: ThreadActivity | undefined, connection: number) {
  if (live?.connection !== connection) return undefined;
  if ((row.runtimeObservedAt ?? 0) <= live.observedAt) return live;
  // A newer list can recover transitions missed by this connection. Keep a
  // terminal result through unload, when the runtime becomes 'notLoaded'.
  if (row.runtimeStatus && row.runtimeStatus !== live.runtime &&
      (isActive(row.runtimeStatus) || isActive(live.runtime) ||
        row.runtimeStatus === "failed" || live.runtime === "failed")) return undefined;
  if (live.latestTurn?.completedAt != null && row.updated_at > live.latestTurn.completedAt) return undefined;
  return live;
}

export function useConversationStatuses(
  threads: ThreadItem[],
  channelThreads: ThreadItem[],
  cronThreadIds: ReadonlySet<string>,
  refresh: number,
): { threadStatuses: ReadonlyMap<string, ConversationStatus>; unreadThreadIds: ReadonlySet<string> } {
  const client = getWsClient(XIAOQ_WS_URL);
  const connection = client.connectionGeneration;
  const sendStatuses = useWebStore((state) => state.threadSendStatuses);
  const localReadState = useLocalConversationReadState();
  const [activity, setActivity] = useState(() => new Map<string, ThreadActivity>());
  const [history, setHistory] = useState(() => new Map<string, HistoryStatus>());
  const [readReceipts, setReadReceipts] = useState(() => new Map<string, ReadReceipt>());
  const inFlight = useRef(new Set<string>());
  const watched = useRef(new Set<string>());
  const mounted = useRef(false);

  const rows = useMemo(() => {
    const byId = new Map(threads.map((thread) => [thread.id, thread]));
    for (const thread of channelThreads) {
      const previous = byId.get(thread.id);
      if ((previous?.runtimeObservedAt ?? 0) <= (thread.runtimeObservedAt ?? 0)) byId.set(thread.id, thread);
    }
    return byId;
  }, [threads, channelThreads]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    for (const id of rows.keys()) watched.current.add(id);
    return client.onNotification(({ method, params }) => {
      if (method !== "thread/status/changed" && method !== "turn/started" &&
          method !== "turn/completed" && method !== "thread/readState/changed") return;
      const id = strField(params, "threadId", "thread_id");
      if (!id || !watched.current.has(id)) return;
      const generation = client.connectionGeneration;
      const observedAt = performance.now();

      if (method === "thread/readState/changed") {
        const state = conversationReadState(field(params, "readState", "read_state"));
        if (state) setReadReceipts((previous) => new Map(previous).set(id, { connection: generation, observedAt, state }));
        return;
      }

      const runtime = method === "thread/status/changed"
        ? conversationRuntimeStatus(field(params, "status"))
        : method === "turn/started" ? "running" : "idle";
      if (!runtime) return;
      const turn = field(params, "turn");
      const turnId = strField(turn, "id");
      const outcome = method === "turn/completed" ? conversationTurnStatus(turn) : undefined;
      if (method === "turn/completed" && (!turnId || !outcome || outcome === "running")) return;

      const active = isActive(runtime);
      const store = useWebStore.getState();
      if (active && store.threadSendStatuses.get(id) === "failed") store.setThreadSendStatus(id, null);

      setActivity((previous) => {
        const observed = previous.get(id);
        const prior = observed?.connection === generation ? observed : undefined;
        let next: ThreadActivity;
        if (active) {
          const stillActive = prior && isActive(prior.runtime);
          next = {
            connection: generation,
            observedAt,
            runtime: method === "turn/started" && prior?.runtime === "pending" ? "pending" : runtime,
            turnId: turnId ?? (stillActive ? prior.turnId : undefined),
          };
        } else if (outcome && turnId) {
          // Ignore a terminal event for the preceding turn after its successor has started.
          if (prior?.turnId && turnId && prior.turnId !== turnId) return previous;
          const completedAt = (numField(turn, "completedAt", "completed_at") ?? Math.floor(Date.now() / 1_000)) * 1_000;
          next = { connection: generation, observedAt, runtime, latestTurn: { id: turnId, status: outcome, completedAt } };
        } else {
          const previousRuntime = prior?.runtime ?? rows.get(id)?.runtimeStatus;
          next = {
            connection: generation,
            observedAt,
            runtime,
            turnId: prior?.turnId,
            latestTurn: prior?.latestTurn,
            // An unattached thread receives the global idle event before its terminal turn is readable.
            readAfter: isActive(previousRuntime) ? refresh + 1 : prior?.readAfter,
          };
        }
        if (prior && next.runtime === prior.runtime && next.turnId === prior.turnId &&
            next.latestTurn === prior.latestTurn &&
            next.readAfter === prior.readAfter) return previous;
        return new Map(previous).set(id, next);
      });
    });
  }, [client, rows, refresh]);

  const reads = useMemo(() => {
    const pending = new Map<string, HistoryRead>();
    for (const [id, row] of rows) {
      if (row.pending || id.startsWith("mock-") || id.startsWith("local-")) continue;
      const live = currentActivity(row, activity.get(id), connection);
      const runtime = live?.runtime ?? row.runtimeStatus;
      if (isActive(runtime) || runtime === "failed" || live?.latestTurn) continue;
      if (live?.readAfter && refresh < live.readAfter) continue;
      const unreadRevision = row.readState?.firstUnread ? row.readState.revision : "";
      pending.set(id, {
        key: `${connection}:${row.updated_at}:${row.runtimeStatus ?? ""}:${unreadRevision}`,
        activity: live,
      });
    }
    return pending;
  }, [rows, activity, connection, refresh]);

  useEffect(() => {
    if (!client.handshaken) return;
    for (const [id, read] of reads) {
      if (inFlight.current.size >= MAX_HISTORY_REQUESTS) break;
      if (inFlight.current.has(id)) continue;
      const cached = history.get(id);
      if (cached?.key === read.key && cached.activity === read.activity &&
          ((cached.turn !== undefined && cached.turn?.status !== "running") || cached.refresh === refresh)) continue;

      inFlight.current.add(id);
      void readLatestConversationTurn(id)
        .catch(() => undefined)
        .then((turn) => {
          inFlight.current.delete(id);
          if (mounted.current) setHistory((previous) => new Map(previous).set(id, { ...read, turn, refresh }));
        });
    }
  }, [client, reads, history, refresh]);

  return useMemo(() => {
    const threadStatuses = new Map<string, ConversationStatus>();
    const unreadThreadIds = new Set<string>();
    for (const [id, row] of rows) {
      const live = currentActivity(row, activity.get(id), connection);
      const runtime = live?.runtime ?? row.runtimeStatus;
      const send = sendStatuses.get(id);
      const read = reads.get(id);
      const cached = history.get(id);
      const last = live?.latestTurn ?? (
        read && cached?.key === read.key && cached.activity === read.activity ? cached.turn : undefined
      );
      const status = isActive(runtime)
        ? runtime
        : send ?? (runtime === "failed" ? runtime : last?.status);
      if (status) threadStatuses.set(id, status);
      if (status !== "succeeded" || !last) continue;

      const observation = readReceipts.get(id);
      const receipt = observation?.connection === connection && observation.observedAt >= (row.runtimeObservedAt ?? 0)
        ? observation.state
        : row.readState;
      // thread/list may omit cron's source and supply an initial receipt even
      // though dedicated cron threads cannot publish durable read state.
      const cronFallback = row.threadSource === "cron" ||
        (cronThreadIds.has(id) && receipt?.revision.startsWith("initial:"));
      if (receipt && !cronFallback) {
        if (receipt.firstUnread) unreadThreadIds.add(id);
      } else if (last.completedAt != null && last.completedAt >= localReadState.since &&
                 !localReadState.seenByThread[id]?.includes(last.id)) {
        unreadThreadIds.add(id);
      }
    }
    return { threadStatuses, unreadThreadIds };
  }, [rows, activity, connection, sendStatuses, reads, history, readReceipts, cronThreadIds, localReadState]);
}
