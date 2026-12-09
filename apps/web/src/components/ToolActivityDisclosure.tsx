import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { ThreadMessage } from "@rakazo/contracts";
import { formatCompactDuration } from "@rakazo/core";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@rakazo/ui-web/components/ui/collapsible";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { memo, useEffect, useRef, useState } from "react";
import { toolStepCount } from "../lib/tool-activity-view";
import type { ToolCardOverride } from "../lib/tool-card-override";
import { readToolCardOverride, writeToolCardOverride } from "../lib/tool-card-override";
import { LoadingState } from "./ai/primitives";

type ToolStep = Extract<ThreadMessage["blocks"][number], { kind: "steps" }>["steps"][number];

/** While a run is live, only the most recent steps are listed so a long run does not push the chat down. */
export const LIVE_TOOL_STEP_WINDOW = 6;

export function ToolSteps({
  steps,
  currentIndex,
  limit,
}: {
  steps: readonly ToolStep[];
  currentIndex?: number;
  /** Show only the last `limit` steps, with a count of the earlier ones above them. */
  limit?: number;
}) {
  const hidden = limit !== undefined && steps.length > limit ? steps.length - limit : 0;
  const shown = hidden > 0 ? steps.slice(hidden) : steps;
  return (
    <div className="space-y-0.5" data-testid="tool-rows">
      {hidden > 0 ? (
        <div className="text-label leading-5 text-muted-foreground" data-testid="tool-rows-hidden">
          <Plural value={hidden} one="+# earlier step" other="+# earlier steps" />
        </div>
      ) : null}
      {shown.map((step, offset) => {
        const index = hidden + offset;
        const isCurrent = index === currentIndex;
        return <ToolStepRow key={index} step={step} isCurrent={isCurrent} />;
      })}
    </div>
  );
}

/** One step line: the note the bot wrote before it, then the marker and label. */
export const ToolStepRow = memo(
  function ToolStepRow({ step, isCurrent }: { step: ToolStep; isCurrent: boolean }) {
    // Only a settled step shows failure; the current one is still in flight.
    const failed = !isCurrent && (step.outcomes?.failed ?? 0) > 0;
    // The note can carry private material (page text, typed values, URLs), so it starts folded
    // and the step summary (marker + label) is always what a reader sees first.
    const [noteOpen, setNoteOpen] = useState(false);
    return (
      <>
        {step.note ? (
          <Collapsible open={noteOpen} onOpenChange={setNoteOpen}>
            <CollapsibleTrigger
              className="group flex list-none items-center gap-1 rounded-md py-0.5 text-label text-muted-foreground outline-none hover:text-foreground/75 focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="tool-step-note-toggle"
            >
              <ChevronRight
                aria-hidden
                size={12}
                strokeWidth={1.8}
                className="transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
              />
              <Trans>Note</Trans>
            </CollapsibleTrigger>
            <CollapsibleContent hiddenUntilFound>
              <div className="py-1 text-body-sm text-foreground/75" data-testid="tool-step-note">
                <ChatMarkdown>{step.note}</ChatMarkdown>
              </div>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
        <div className="flex min-w-0 items-center gap-2 leading-5">
          {failed ? (
            <span className="w-3 shrink-0 text-center text-label text-destructive">
              <span aria-hidden>✕</span>
              <span className="sr-only">{t`Failed`}</span>
            </span>
          ) : isCurrent ? (
            <span className="w-3 shrink-0 text-center text-label text-muted-foreground">
              <span aria-hidden>◇</span>
              <span className="sr-only">{t`Running`}</span>
            </span>
          ) : (
            <span className="w-3 shrink-0 text-center text-label text-success">
              <span aria-hidden>✓</span>
              <span className="sr-only">{t`Done`}</span>
            </span>
          )}
          <span
            className={`min-w-0 flex-1 truncate text-body-sm ${
              isCurrent ? "text-foreground" : "text-muted-foreground"
            }`}
            title={step.label}
          >
            {step.label}
            {step.count > 1 ? ` ×${step.count}` : ""}
          </span>
        </div>
      </>
    );
  },
  (prev, next) =>
    prev.isCurrent === next.isCurrent &&
    prev.step.label === next.step.label &&
    prev.step.count === next.step.count &&
    prev.step.note === next.step.note &&
    (prev.step.outcomes?.failed ?? 0) === (next.step.outcomes?.failed ?? 0) &&
    (prev.step.outcomes?.succeeded ?? 0) === (next.step.outcomes?.succeeded ?? 0) &&
    (prev.step.outcomes?.stopped ?? 0) === (next.step.outcomes?.stopped ?? 0),
);

/**
 * The tool-activity card. It starts folded: only a tap opens the step rows, and the manual
 * choice is kept per message so it survives a remount. The one exception is a run jump: landing
 * on a run is a deliberate request to see its steps, so the card opens until the reader folds it.
 */
export function ToolActivityDisclosure({
  live,
  stepCount,
  durationMs,
  startedAt,
  messageId,
  focusOpen,
  onFocusLatched,
  children,
}: {
  live: boolean;
  stepCount: number;
  durationMs?: number;
  /** Epoch ms when the run started, for the live elapsed timer. */
  startedAt?: number;
  /** This message's id; the reader's manual open/closed choice is kept under it. */
  messageId?: string;
  /**
   * A run jump landed on it, or the run stayed the jump target across a live→done flip,
   * so it opens until the reader folds it.
   */
  focusOpen?: boolean;
  /** Called once when the focus request lands here, so the parent can retire the request. */
  onFocusLatched?: () => void;
  children: ReactNode;
}) {
  const duration = formatCompactDuration(durationMs);
  const toolCount = stepCount;
  const [manual, setManual] = useState<ToolCardOverride>(() => readToolCardOverride(messageId));
  // Remember the reader's choice right away, not on the change event: the visible state may
  // differ from the panel's own (a card held open only by the focus latch), and the choice must
  // outrank the latch for later renders and for a remount of the message.
  const chooseOpen = (open: boolean) => {
    writeToolCardOverride(messageId, open);
    setManual(open);
  };
  const visibleOpen = manual ?? Boolean(focusOpen);
  const focusAckRef = useRef(false);
  const onFocusLatchedRef = useRef(onFocusLatched);
  onFocusLatchedRef.current = onFocusLatched;

  // The focus request is retired once it lands here. The card itself only changes when the
  // request flips, so a parent that hands a fresh arrow every render does not undo a fold.
  useEffect(() => {
    if (!focusOpen) {
      focusAckRef.current = false;
      return;
    }
    if (focusAckRef.current) return;
    focusAckRef.current = true;
    onFocusLatchedRef.current?.();
  }, [focusOpen]);

  return (
    <Collapsible
      open={visibleOpen}
      onOpenChange={(value: boolean) => {
        // The phase change leaves the choice alone, so a card opened during a live run stays
        // open when the run ends.
        chooseOpen(value);
      }}
      data-testid="tool-activity"
      data-live={live || undefined}
      className="group"
    >
      <CollapsibleTrigger
        onClick={() => {
          // Take the whole click instead of the panel's own toggle: the panel's state can
          // differ from what the reader sees on a card the focus latch holds open.
          chooseOpen(!visibleOpen);
        }}
        className={`flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 rounded-md py-0.5 pe-1.5 text-body-sm font-medium outline-none hover:text-foreground/75 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
          live ? "text-foreground/75" : "text-muted-foreground"
        }`}
      >
        <ChevronRight
          aria-hidden
          size={14}
          strokeWidth={1.8}
          className="transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
        />
        <span className="flex items-center gap-2">
          {live ? (
            <>
              <span className="inline-flex min-w-[6.5rem] tabular-nums">
                <LoadingState label={t`Thinking`} startedAt={startedAt} />
              </span>
              <span aria-hidden>·</span>
              <span>
                <Plural value={toolCount} one="# step" other="# steps" />
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex min-w-[6.5rem] tabular-nums">
                <Trans>Done</Trans>
              </span>
              <span aria-hidden>·</span>
              <span>
                <Plural value={toolCount} one="# step" other="# steps" />
              </span>
              {duration ? <span>{duration}</span> : null}
            </>
          )}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent hiddenUntilFound>
        <div className="ms-[7px] mt-0.5 border-s border-border ps-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * A tools-only message: a plain muted line between messages, not a chat bubble.
 */
export function StandaloneToolActivity({
  live,
  steps,
  stepCount,
  durationMs,
  startedAt,
  messageId,
  focusOpen,
  onFocusLatched,
}: {
  live: boolean;
  steps: readonly ToolStep[];
  stepCount: number;
  durationMs?: number;
  startedAt?: number;
  messageId?: string;
  focusOpen?: boolean;
  onFocusLatched?: () => void;
}) {
  return (
    <div className="flex justify-start" dir="ltr" data-testid="tool-activity-line">
      <div className="max-w-full min-w-0 ps-1">
        <ToolActivityDisclosure
          live={live}
          stepCount={stepCount}
          durationMs={durationMs}
          startedAt={startedAt}
          messageId={messageId}
          focusOpen={focusOpen}
          onFocusLatched={onFocusLatched}
        >
          <ToolSteps
            steps={steps}
            currentIndex={live ? steps.length - 1 : undefined}
            limit={live ? LIVE_TOOL_STEP_WINDOW : undefined}
          />
        </ToolActivityDisclosure>
      </div>
    </div>
  );
}

/** A bot message whose only visible blocks are tool cards: one slim line per card, no bubble. */
export function ToolOnlyNarration({
  blocks,
  live,
  startedAt,
  messageId,
  focusOpen,
  onFocusLatched,
  frozenDurationMs,
}: {
  blocks: readonly ThreadMessage["blocks"][number][];
  live: boolean;
  startedAt?: number;
  messageId?: string;
  focusOpen?: boolean;
  onFocusLatched?: () => void;
  /** A frozen elapsed value for a completed run, used when the block carries no duration. */
  frozenDurationMs?: number;
}) {
  return (
    <>
      {blocks.map((block, i) =>
        block.kind === "steps" ? (
          <StandaloneToolActivity
            key={i}
            live={live}
            steps={block.steps}
            stepCount={toolStepCount(block.steps)}
            durationMs={block.durationMs ?? (!live ? frozenDurationMs : undefined)}
            startedAt={startedAt}
            messageId={messageId}
            focusOpen={focusOpen}
            onFocusLatched={i === 0 ? onFocusLatched : undefined}
          />
        ) : null,
      )}
    </>
  );
}
