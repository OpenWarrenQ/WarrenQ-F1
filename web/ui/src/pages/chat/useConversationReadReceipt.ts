import { useEffect, useRef, useState } from "react";
import type { ChatMsg } from "../../api/items";
import { markConversationRead, type HistoryTurn } from "../../api/xiaoq";
import { markConversationTurnSeen } from "../../app/conversationReadState";
import { useWebStore } from "../../app/store";
import type { ThreadReadState } from "../../codex-protocol/v2/ThreadReadState";

interface ReadCandidate {
  threadId: string;
  turnId: string;
  revision?: string;
  observedAt: number;
}

export function useConversationReadReceipt(
  activeThreadId: string | null,
  transcriptVisible: boolean,
  messages: ChatMsg[],
) {
  const [candidate, setCandidate] = useState<ReadCandidate | null>(null);
  const acknowledged = useRef<ReadCandidate | null>(null);
  const liveReceipt = useRef<{ threadId: string; revision: string; connection: number } | null>(null);

  useEffect(() => {
    if (!candidate || candidate.threadId !== activeThreadId || !transcriptVisible) return;
    // A completion notification alone is not enough. Wait for the rendered answer.
    const hasAnswer = messages.some((message) =>
      message.turnId === candidate.turnId && message.role === "agent" && !message.streaming,
    );
    if (!hasAnswer) return;

    function acknowledge(viewed: ReadCandidate) {
      if (document.hidden || acknowledged.current === viewed ||
          useWebStore.getState().activeThreadId !== viewed.threadId) return;
      acknowledged.current = viewed;
      markConversationTurnSeen(viewed.threadId, viewed.turnId);
      if (viewed.revision) void markConversationRead(viewed.threadId, viewed.revision);
    }

    acknowledge(candidate);
    const onVisible = () => acknowledge(candidate);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [candidate, activeThreadId, transcriptVisible, messages]);

  function observeLiveReceipt(threadId: string, receipt: ThreadReadState, connection: number) {
    liveReceipt.current = receipt.firstUnread ? { threadId, revision: receipt.revision, connection } : null;
  }

  function observeTurnCompletion(threadId: string, turnId: string | null, status: string | undefined, connection: number) {
    const receipt = liveReceipt.current;
    if (receipt?.threadId === threadId) liveReceipt.current = null;
    if (status !== "completed" || !turnId || useWebStore.getState().activeThreadId !== threadId) return;
    // App-server publishes each terminal receipt immediately before its completion event.
    const revision = receipt?.threadId === threadId && receipt.connection === connection ? receipt.revision : undefined;
    setCandidate({ threadId, turnId, revision, observedAt: performance.now() });
  }

  function observeHistory(threadId: string, turns: HistoryTurn[], receipt: ThreadReadState | undefined, startedAt: number) {
    const latest = [...turns].reverse().find((turn) => turn.status !== "inProgress");
    if (latest?.status !== "completed") return;
    const position = receipt?.firstUnread;
    const includesReceipt = position?.type === "threadStart" ||
      (position?.type === "turn" && turns.some((turn) => turn.id === position.turnId && turn.status !== "inProgress"));
    const next = { threadId, turnId: latest.id, revision: includesReceipt ? receipt?.revision : undefined, observedAt: startedAt };
    setCandidate((previous) => previous?.threadId === threadId && previous.observedAt > startedAt ? previous : next);
  }

  return { observeHistory, observeLiveReceipt, observeTurnCompletion };
}
