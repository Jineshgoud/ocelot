// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The macro compiles away in the app build; tests run the source, so expand the
// plural by hand to assert the singular vs plural English forms.
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
    (value === 1 ? one : other).replace("#", String(value)),
}));
vi.mock("@lingui/core/macro", () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, s, i) => acc + s + String(values[i] ?? ""), ""),
}));

/** The words a reader sees, with each element's text as its own word. */
const visibleText = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

import { readToolCardOverride } from "../lib/tool-card-override";
import {
  LIVE_TOOL_STEP_WINDOW,
  StandaloneToolActivity,
  ToolActivityDisclosure,
  ToolOnlyNarration,
  ToolSteps,
} from "./ToolActivityDisclosure";

function markup(props: {
  live: boolean;
  stepCount: number;
  durationMs?: number;
  steps?: Array<{ label: string; count: number }>;
}) {
  return renderToStaticMarkup(
    <ToolActivityDisclosure
      live={props.live}
      stepCount={props.stepCount}
      durationMs={props.durationMs}
    >
      <ToolSteps steps={props.steps ?? [{ label: "Shell", count: props.stepCount }]} />
    </ToolActivityDisclosure>,
  );
}

function stepsOf(n: number) {
  return Array.from({ length: n }, (_, i) => ({ label: `step-${i}`, count: 1 }));
}

const OPEN_TRIGGER = /aria-expanded="true"/;

let cardSerial = 0;

/**
 * Whether the card shows its steps. After a click the panel updates without a flush, so the
 * rendered content is the reliable signal (the trigger's `aria-expanded` is not refreshed).
 */
const isCardOpen = (container: HTMLElement) =>
  container.querySelector('[data-testid="tool-rows"]') !== null;

function mountCard() {
  const container = document.createElement("div");
  const root = createRoot(container);
  // Each mounted card gets its own message id, so the per-message manual choice one test
  // makes never leaks into the next.
  cardSerial += 1;
  const messageId = `card-${cardSerial}`;
  const renderOnce = (
    live: boolean,
    stepCount = 2,
    extra: { focusOpen?: boolean; onFocusLatched?: () => void; messageId?: string } = {},
  ) =>
    flushSync(() =>
      root.render(
        <ToolActivityDisclosure
          live={live}
          stepCount={stepCount}
          messageId={extra.messageId ?? messageId}
          focusOpen={extra.focusOpen}
          onFocusLatched={extra.onFocusLatched}
        >
          <ToolSteps steps={stepsOf(stepCount)} />
        </ToolActivityDisclosure>,
      ),
    );
  // The latches set state from effects; re-render the same props so the committed
  // effect state is rendered before the test inspects the DOM.
  const render = (...args: Parameters<typeof renderOnce>) => {
    renderOnce(...args);
    renderOnce(...args);
  };
  const details = () => container.querySelector("button[aria-expanded]");
  const summary = () => container.querySelector<HTMLButtonElement>("button[aria-expanded]");
  return {
    render,
    details,
    summary,
    isOpen: () => isCardOpen(container),
    messageId,
    unmount: () => root.unmount(),
  };
}

function mountNarration(live: boolean, steps: ReturnType<typeof stepsOf>) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    flushSync(() =>
      root.render(<StandaloneToolActivity live={live} steps={steps} stepCount={steps.length} />),
    );
  render();
  render();
  return {
    details: () => container.querySelector("button[aria-expanded]"),
    summary: () => container.querySelector<HTMLButtonElement>("button[aria-expanded]"),
    rows: () => container.querySelector('[data-testid="tool-rows"]'),
    unmount: () => root.unmount(),
  };
}

describe("ToolActivityDisclosure", () => {
  it("labels a finished card with the tool count and duration", () => {
    const html = markup({ live: false, stepCount: 2, durationMs: 12000 });
    expect(visibleText(html)).toContain("Done · 2 steps 12s");
    expect(visibleText(html)).toContain("2 steps");
  });

  it("uses the singular for one tool", () => {
    expect(visibleText(markup({ live: false, stepCount: 1, durationMs: 850 }))).toContain(
      "Done · 1 step 850ms",
    );
    const liveOne = visibleText(markup({ live: true, stepCount: 1 }));
    expect(liveOne).toContain("Thinking");
    expect(liveOne).toContain("1 step");
  });

  it("omits the duration when it is not usable", () => {
    const html = markup({ live: false, stepCount: 3 });
    expect(visibleText(html)).toContain("Done · 3 steps");
    expect(visibleText(html)).not.toMatch(/Done · 3 steps \d/);
  });

  it("shows the live label while working", () => {
    const html = markup({ live: true, stepCount: 2 });
    const text = visibleText(html);
    expect(text).toContain("Thinking");
    expect(text).toContain("2 steps");
    expect(html).toContain('data-live="true"');
  });

  it("shows the live label and the tool count together in the header", () => {
    const card = mountCard();
    card.render(true, 1);
    const header = visibleText(card.summary()?.outerHTML ?? "");
    expect(header).toMatch(/\bThinking\b/);
    expect(header).toMatch(/\b1 step\b/);
    expect(header).not.toMatch(/\b1 steps\b/);
    card.unmount();
  });

  it("starts collapsed while working", () => {
    const card = mountCard();
    card.render(true, 2);
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");
    expect(card.summary()?.textContent).toContain("Thinking");
    card.unmount();
  });

  it("is collapsed once done and expands to the tool rows", () => {
    const html = markup({ live: false, stepCount: 2 });
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toMatch(OPEN_TRIGGER);
    expect(html).toContain("Shell ×2");
  });

  it("is collapsed for a finished run and expands on tap", () => {
    const card = mountCard();
    card.render(false);
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");

    flushSync(() => card.summary()?.click());
    expect(card.isOpen()).toBe(true);
    expect(readToolCardOverride(card.messageId)).toBe(true);
    expect(card.summary()?.textContent).toContain("Done·2 steps");
    card.unmount();
  });

  it("keeps a manual collapse while more tools arrive in the same run", () => {
    const card = mountCard();
    card.render(true, 2);
    flushSync(() => card.summary()?.click());
    expect(card.isOpen()).toBe(true);
    expect(readToolCardOverride(card.messageId)).toBe(true);

    // The reader folds the open card; the fold is recorded and outranks any later default.
    flushSync(() => card.summary()?.click());
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");
    expect(readToolCardOverride(card.messageId)).toBe(false);

    card.render(true, 3);
    expect(readToolCardOverride(card.messageId)).toBe(false);
    expect(card.summary()?.textContent).toContain("Thinking");
    expect(card.summary()?.textContent).toContain("3 steps");

    card.render(false, 3);
    expect(readToolCardOverride(card.messageId)).toBe(false);
    card.unmount();
  });

  it("stays collapsed for the latest completed run unless the reader opens it", () => {
    const card = mountCard();
    card.render(false);
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");

    flushSync(() => card.summary()?.click());
    expect(card.isOpen()).toBe(true);
    expect(readToolCardOverride(card.messageId)).toBe(true);
    // Later snapshots of the same completed run do not fold what the reader opened.
    card.render(false, 3);
    expect(card.isOpen()).toBe(true);
    card.unmount();
  });

  it("opens when a run jump lands on it", () => {
    const focus = renderToStaticMarkup(
      <ToolActivityDisclosure live={false} stepCount={2} focusOpen>
        <ToolSteps steps={stepsOf(2)} />
      </ToolActivityDisclosure>,
    );
    expect(focus).toMatch(OPEN_TRIGGER);
  });

  it("can still be expanded by hand once done", () => {
    const card = mountCard();
    card.render(false);
    flushSync(() => card.summary()?.click());
    expect(card.isOpen()).toBe(true);
    expect(readToolCardOverride(card.messageId)).toBe(true);

    card.render(false);
    expect(card.isOpen()).toBe(true);
    card.unmount();
  });

  it("opens on a focus jump and passes the latch back once", () => {
    const card = mountCard();
    const onFocusLatched = vi.fn();
    card.render(false, 2);
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");

    card.render(false, 2, { focusOpen: true, onFocusLatched });
    expect(card.details()?.getAttribute("aria-expanded")).toBe("true");
    card.render(false, 2, { focusOpen: true, onFocusLatched });
    expect(onFocusLatched).toHaveBeenCalledTimes(1);

    // The request is retired (focusOpen drops) but the reader's view stays open.
    card.render(false, 3);
    expect(card.isOpen()).toBe(true);
    card.unmount();
  });

  it("keeps a focus latch through the live→done flip, until the reader folds it", () => {
    const card = mountCard();
    const onFocusLatched = vi.fn();
    // Jumping to a run that is still working latches it open and marks the landing.
    card.render(true, 2, { focusOpen: true, onFocusLatched });
    expect(card.details()?.getAttribute("aria-expanded")).toBe("true");
    expect(onFocusLatched).toHaveBeenCalledTimes(1);

    // The run ends while it is still the jump target: the phase flip must not fold it.
    card.render(false, 2, { focusOpen: true, onFocusLatched });
    expect(card.details()?.getAttribute("aria-expanded")).toBe("true");
    // The parent keeps passing focusOpen from its latched set, so later snapshots stay open.
    card.render(false, 3, { focusOpen: true, onFocusLatched });
    expect(card.details()?.getAttribute("aria-expanded")).toBe("true");
    // One acknowledgement per focus, however many snapshots arrive.
    expect(onFocusLatched).toHaveBeenCalledTimes(1);

    // A collapse by hand is final, until the next jump.
    flushSync(() => card.summary()?.click());
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");
    expect(readToolCardOverride(card.messageId)).toBe(false);
    card.render(false, 3, { focusOpen: true, onFocusLatched });
    expect(readToolCardOverride(card.messageId)).toBe(false);
    card.unmount();
  });

  it("keeps a manual collapse when the parent hands a new onFocusLatched every render", () => {
    // Production shape: Transcript binds the ack per message with a fresh arrow on every
    // render, so a stable callback (as the other tests pass) would not exercise the bug.
    const card = mountCard();
    card.render(true, 2, { focusOpen: true, onFocusLatched: () => {} });
    expect(card.details()?.getAttribute("aria-expanded")).toBe("true");

    // The reader folds it; the run stays latched (focusOpen stays true) and snapshots keep
    // arriving with a brand-new callback identity each time.
    flushSync(() => card.summary()?.click());
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");
    expect(readToolCardOverride(card.messageId)).toBe(false);

    card.render(true, 2, { focusOpen: true, onFocusLatched: () => {} });
    expect(readToolCardOverride(card.messageId)).toBe(false);
    card.render(true, 3, { focusOpen: true, onFocusLatched: () => {} });
    expect(readToolCardOverride(card.messageId)).toBe(false);
    card.unmount();
  });

  it("keeps a manual open when the run changes phase", () => {
    const card = mountCard();
    card.render(false, 2);
    flushSync(() => card.summary()?.click());
    expect(card.isOpen()).toBe(true);
    expect(readToolCardOverride(card.messageId)).toBe(true);
    card.render(true, 4);
    expect(card.isOpen()).toBe(true);

    // A manual fold is kept too, across a phase change.
    flushSync(() => card.summary()?.click());
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");
    expect(readToolCardOverride(card.messageId)).toBe(false);
    card.render(false, 4);
    expect(readToolCardOverride(card.messageId)).toBe(false);
    card.unmount();
  });

  it("starts a brand-new live run collapsed and keeps the reader's open after it finishes", () => {
    const card = mountCard();
    card.render(true, 1);
    expect(card.details()?.getAttribute("aria-expanded")).toBe("false");

    flushSync(() => card.summary()?.click());
    expect(card.isOpen()).toBe(true);
    expect(readToolCardOverride(card.messageId)).toBe(true);

    // More steps arrive, then the run ends: the reader's open must survive both.
    card.render(true, 2);
    expect(card.isOpen()).toBe(true);
    card.render(false, 2);
    expect(card.isOpen()).toBe(true);
    expect(card.summary()?.textContent).toContain("Done");
    card.unmount();
  });

  it("keeps the reader's choice when the card remounts for the same message", () => {
    const first = mountCard();
    first.render(false, 2);
    flushSync(() => first.summary()?.click());
    expect(readToolCardOverride(first.messageId)).toBe(true);
    first.unmount();

    // A fresh mount of the same message (the virtualizer scrolling the row away and back)
    // reads the reader's choice instead of falling back to collapsed.
    const second = mountCard();
    second.render(false, 2, { messageId: first.messageId });
    expect(second.isOpen()).toBe(true);
    second.unmount();
  });
});

describe("ToolSteps", () => {
  it("lists only the last steps and counts the earlier ones when limited", () => {
    const steps = stepsOf(LIVE_TOOL_STEP_WINDOW + 3);
    const html = renderToStaticMarkup(
      <ToolSteps steps={steps} currentIndex={steps.length - 1} limit={LIVE_TOOL_STEP_WINDOW} />,
    );
    expect(html).toContain("+3 earlier steps");
    for (const hidden of ["step-0<", "step-1<", "step-2<"]) expect(html).not.toContain(hidden);
    for (let i = 3; i < steps.length; i++) expect(html).toContain(`step-${i}<`);
    // The single running marker stays on the latest step after the window shifts the indexes.
    expect(html).toMatch(/◇<\/span><span class="sr-only">Running<\/span><\/span><span[^>]*>step-8/);
    expect(html.match(/◇/g)).toHaveLength(1);
    expect(html).not.toContain("rkPulse");
  });

  it("uses the singular for one hidden step", () => {
    const html = renderToStaticMarkup(
      <ToolSteps steps={stepsOf(LIVE_TOOL_STEP_WINDOW + 1)} limit={LIVE_TOOL_STEP_WINDOW} />,
    );
    expect(html).toContain("+1 earlier step<");
  });

  it("exposes the full label as the title of a truncated step", () => {
    const label = "Read apps/web/src/components/ToolActivityDisclosure.tsx";
    const html = renderToStaticMarkup(<ToolSteps steps={[{ label, count: 2 }]} />);
    expect(html).toContain(`title="${label}"`);
  });

  it("marks a settled failed step with ✕ instead of ✓", () => {
    const html = renderToStaticMarkup(
      <ToolSteps steps={[{ label: "A", count: 1, outcomes: { failed: 1 } }]} />,
    );
    expect(html).toContain("✕");
    expect(html).not.toContain("✓");
    expect(html).not.toContain("◇");
    const marker = /<span[^>]*text-destructive[^>]*><span aria-hidden="true">✕<\/span>/.exec(html);
    expect(marker).not.toBeNull();
  });

  it("does not mark a failed step with ✕ while it is still the current step", () => {
    const html = renderToStaticMarkup(
      <ToolSteps steps={[{ label: "A", count: 1, outcomes: { failed: 1 } }]} currentIndex={0} />,
    );
    expect(html).toContain("◇");
    expect(html).not.toContain("✕");
  });

  it("does not mark a step with no failures", () => {
    const html = renderToStaticMarkup(
      <ToolSteps steps={[{ label: "A", count: 1, outcomes: { failed: 0 } }]} />,
    );
    expect(html).not.toContain("✕");
    expect(html).toContain("✓");
  });

  it("lists every step when not limited or when the list fits", () => {
    const all = renderToStaticMarkup(<ToolSteps steps={stepsOf(9)} />);
    const fits = renderToStaticMarkup(
      <ToolSteps steps={stepsOf(LIVE_TOOL_STEP_WINDOW)} limit={LIVE_TOOL_STEP_WINDOW} />,
    );
    expect(all).not.toContain("earlier");
    expect(fits).not.toContain("earlier");
    for (let i = 0; i < 9; i++) expect(all).toContain(`step-${i}<`);
  });

  it("keeps the step summary visible and folds the note the bot wrote before it", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    flushSync(() =>
      root.render(
        <ToolSteps
          steps={[
            { label: "Read calendar", count: 1 },
            { label: "Save event", count: 1, note: "The meeting is with **Anna**." },
          ]}
        />,
      ),
    );
    // The summary (marker + label) always renders; the note body starts folded.
    expect(container.textContent).toContain("Read calendar");
    expect(container.textContent).toContain("Save event");
    const toggle = container.querySelector<HTMLElement>('[data-testid="tool-step-note-toggle"]');
    expect(toggle).not.toBeNull();
    const panel = toggle?.closest("[data-panel]");
    expect(panel?.getAttribute("data-panel")).not.toBe("open");

    flushSync(() => toggle?.click());
    expect(container.querySelector('[data-testid="tool-step-note"]')).not.toBeNull();
    expect(container.querySelector("strong")?.textContent).toBe("Anna");
    flushSync(() => root.unmount());
    container.remove();
  });
});

describe("StandaloneToolActivity", () => {
  it("renders as a plain line, not a chat bubble", () => {
    const html = renderToStaticMarkup(
      <StandaloneToolActivity live={false} steps={stepsOf(2)} stepCount={2} durationMs={4000} />,
    );
    expect(html).toContain('data-testid="tool-activity-line"');
    expect(visibleText(html)).toContain("Done · 2 steps 4s");
    expect(html).not.toContain("bg-muted");
    expect(html).not.toContain("rounded-[20px]");
  });

  it("windows the live list behind a collapsed card and lists every step once done", () => {
    const steps = stepsOf(9);
    // The card starts collapsed; opening it while live shows only the last steps.
    const live = mountNarration(true, steps);
    expect(live.details()?.getAttribute("aria-expanded")).toBe("false");
    flushSync(() => live.summary()?.click());
    expect(live.rows()?.textContent).toContain("+3 earlier steps");
    expect(live.rows()?.textContent).not.toContain("step-0");
    live.unmount();

    const done = mountNarration(false, steps);
    expect(done.details()?.getAttribute("aria-expanded")).toBe("false");
    flushSync(() => done.summary()?.click());
    expect(done.rows()?.textContent).toContain("step-0");
    expect(done.rows()?.textContent).toContain("step-8");
    expect(done.rows()?.textContent).not.toContain("earlier");
    done.unmount();
  });
});

describe("ToolOnlyNarration", () => {
  it("renders a live tools-only message as a collapsed slim line, not a bubble", () => {
    const html = renderToStaticMarkup(
      <ToolOnlyNarration live blocks={[{ kind: "steps", steps: stepsOf(2) }]} />,
    );
    expect(html).toContain('data-testid="tool-activity-line"');
    const text = visibleText(html);
    expect(text).toContain("Thinking");
    expect(text).toContain("2 steps");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toMatch(OPEN_TRIGGER);
    expect(html).not.toContain("bg-muted");
  });

  it("folds each card once the run is done", () => {
    const html = renderToStaticMarkup(
      <ToolOnlyNarration
        live={false}
        blocks={[
          { kind: "steps", steps: stepsOf(3), durationMs: 12_000 },
          { kind: "steps", steps: stepsOf(1) },
        ]}
      />,
    );
    expect(html.match(/data-testid="tool-activity-line"/g)).toHaveLength(2);
    expect(visibleText(html)).toContain("Done · 3 steps 12s");
    expect(html).not.toMatch(OPEN_TRIGGER);
  });
});
