// @vitest-environment jsdom
import type { ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import { act, useRef, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useFocusEmpty } from "./use-focus-empty";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

/** A run reply with no steps block — the exact shape F3 was built for (a failed Chief run). */
const steplessMessage: ThreadMessage = {
  id: "reply-run-1",
  role: "bot",
  runId: "run-1",
  blocks: [{ kind: "text", text: "" }],
  createdAt: "2026-11-26T10:00:00.000Z",
} as unknown as ThreadMessage;

const steplessSnapshot = {
  threadId: "thread-1",
  botId: "bot-1",
  messages: [steplessMessage],
  run: { id: "run-1", error: "503 unavailable" },
} as unknown as ThreadSnapshot;

type FocusRequest = { runId: string; nonce: number } | null;

function Harness({
  threadRef,
  initialRequest,
  snapshot,
  onFocusEmpty,
}: {
  threadRef: string | null;
  initialRequest: FocusRequest;
  snapshot: ThreadSnapshot | null;
  onFocusEmpty: (value: { runId: string; reason?: string | null } | null) => void;
}) {
  const [focusRequest, setFocusRequest] = useState<FocusRequest>(initialRequest);
  const focusRunThreadRef = useRef<string | null>(threadRef);
  const jumpedRunRef = useRef<string | null>(null);
  const focusEmptyAckRef = useRef<string | null>(null);
  const { focusEmpty } = useFocusEmpty({
    focusRequest,
    focusRunId: focusRequest?.runId ?? null,
    snapshot,
    focusRunThreadRef,
    jumpedRunRef,
    focusEmptyAckRef,
    setFocusRequest,
    jumpToReplyMessage: () => undefined,
  });
  onFocusEmpty(focusEmpty);
  return null;
}

it("shows the empty state for a stepless run after the jump retires its request", () => {
  const seen: ({ runId: string; reason?: string | null } | null)[] = [];
  act(() =>
    root.render(
      <Harness
        threadRef="thread-1"
        initialRequest={{ runId: "run-1", nonce: 1 }}
        snapshot={steplessSnapshot}
        onFocusEmpty={(value) => seen.push(value)}
      />,
    ),
  );
  // The jump effect retires the request, but the empty-state id is held separately, so the
  // line still renders — this is what was dead when focusEmpty derived from the request (B3).
  expect(seen.at(-1)).toEqual({ runId: "run-1", reason: "503 unavailable" });
});

it("does not show the empty state for a run that has steps", () => {
  const withSteps = {
    ...steplessSnapshot,
    messages: [
      {
        ...steplessMessage,
        id: "reply-run-2",
        runId: "run-2",
        blocks: [{ kind: "steps", steps: [] }],
      } as unknown as ThreadMessage,
    ],
    run: { id: "run-2" },
  } as unknown as ThreadSnapshot;
  const seen: ({ runId: string } | null)[] = [];
  act(() =>
    root.render(
      <Harness
        threadRef="thread-1"
        initialRequest={{ runId: "run-2", nonce: 1 }}
        snapshot={withSteps}
        onFocusEmpty={(value) => seen.push(value)}
      />,
    ),
  );
  expect(seen.every((value) => value === null)).toBe(true);
});
