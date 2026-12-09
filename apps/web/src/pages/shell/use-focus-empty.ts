import type { ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useEffect, useMemo, useState } from "react";

/** A message carries the run's tool steps, so its disclosure has something to open. */
export function focusRunHasSteps(message: ThreadMessage): boolean {
  return message.blocks.some((block) => block.kind === "steps");
}

/**
 * The empty-state line for a jumped-to run that made no tool call.
 *
 * The jump effect retires a stepless run's focus request (its message can never mark the landing
 * itself), so the empty-state id is held in its own state rather than derived from the request:
 * a run id read off the request would be cleared before any render could show the line, leaving
 * "This run called no tools" as dead code. `focusEmptyRunId` survives that clearing and is reset
 * on a chat switch and on a fresh jump (`openRun`).
 */
export function useFocusEmpty({
  focusRequest,
  focusRunId,
  snapshot,
  focusRunThreadRef,
  jumpedRunRef,
  focusEmptyAckRef,
  setFocusRequest,
  jumpToReplyMessage,
}: {
  focusRequest: { runId: string; nonce: number } | null;
  focusRunId: string | null;
  snapshot: ThreadSnapshot | null;
  focusRunThreadRef: RefObject<string | null>;
  jumpedRunRef: RefObject<string | null>;
  focusEmptyAckRef: RefObject<string | null>;
  setFocusRequest: Dispatch<SetStateAction<{ runId: string; nonce: number } | null>>;
  jumpToReplyMessage: (messageId: string) => void;
}) {
  const [focusEmptyRunId, setFocusEmptyRunId] = useState<string | null>(null);

  useEffect(() => {
    if (!focusRunId) return;
    if (!snapshot || snapshot.threadId !== focusRunThreadRef.current) return;
    const key = `${snapshot.threadId}:${focusRunId}`;
    if (jumpedRunRef.current === key) return;
    const message =
      snapshot.messages.find(
        (m) => m.runId === focusRunId && m.blocks.some((b) => b.kind === "steps"),
      ) ??
      snapshot.messages.find((m) => m.id === `progress:${focusRunId}`) ??
      snapshot.messages.find((m) => m.runId === focusRunId);
    if (!message) return;
    jumpedRunRef.current = key;
    jumpToReplyMessage(message.id);
    // The request is retired by the disclosure's onFocusLatched once it mounts, never here:
    // clearing it in the same commit assumed the disclosure was already up (it is not, for an
    // older run reached through an async fetch). A run with no steps can never mark the landing,
    // so it is retired once its message exists; the empty-state line explains why it is empty.
    if (!focusRunHasSteps(message)) {
      focusEmptyAckRef.current = focusRunId;
      setFocusEmptyRunId(focusRunId);
      setFocusRequest((current) => (current?.runId === focusRunId ? null : current));
    }
  }, [
    focusRequest,
    focusRunId,
    snapshot,
    focusRunThreadRef,
    jumpedRunRef,
    focusEmptyAckRef,
    setFocusRequest,
    jumpToReplyMessage,
  ]);

  const focusEmpty = useMemo(() => {
    if (!focusEmptyRunId) return null;
    if (!snapshot || snapshot.threadId !== focusRunThreadRef.current) return null;
    if (snapshot.messages.some((m) => m.runId === focusEmptyRunId && focusRunHasSteps(m))) {
      return null;
    }
    if (jumpedRunRef.current !== `${snapshot.threadId}:${focusEmptyRunId}`) return null;
    const run = snapshot.run;
    return { runId: focusEmptyRunId, reason: run?.id === focusEmptyRunId ? run.error : null };
  }, [focusEmptyRunId, snapshot, focusRunThreadRef, jumpedRunRef]);

  return { focusEmpty, focusEmptyRunId, setFocusEmptyRunId };
}
