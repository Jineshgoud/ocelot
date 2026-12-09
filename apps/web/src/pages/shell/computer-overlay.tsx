import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { Bot, ComputerReleaseReason, ComputerStatus, TaughtSkill } from "@rakazo/contracts";
import { BotAvatar, Button } from "@rakazo/ui-web";
import { Maximize2, Minimize2, MousePointerClick, Square, X } from "lucide-react";
import type { ReactNode, PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LoadingState } from "../../components/ai/primitives";
import { TeachCaptureOverlay } from "../../components/teach/TeachCaptureOverlay";
import { TeachComputerOverlayControl } from "../../components/teach/TeachComputerOverlay";
import { TeachRecordingChrome, TeachStopButton } from "../../components/teach/TeachRecordingChrome";
import { runsOnUserMachine } from "../../lib/computer-sandbox";
import { screenFrames, screenIframeSandbox } from "../../lib/computer-screen";
import {
  DARWIN_WINDOW_CONTROLS_WIDTH_PX,
  desktopBridge,
  windowChromeKind,
} from "../../lib/desktop";
import { useEventListener } from "../../lib/use-event-listener";
import { ComputerReleaseActions } from "./computer-release-actions";
import { computerLabel, DesktopKindEmptyState } from "./computer-view";

type ComputerOverlayProps = {
  bot: Bot;
  computer: ComputerStatus | null;
  computerViewport: { height: number; offsetTop: number } | null;
  recordingSkill: TaughtSkill | null;
  teachBusy: boolean;
  hasControl: boolean;
  composerRunning: boolean;
  sending: boolean;
  booting: boolean;
  sendError: string | null;
  embeddedScreenUrl: string | null;
  /** Changes to load the screen again in a new frame. */
  screenFrameKey?: string;
  heldScreen?: { url: string; key: string } | null;
  screenConnected: boolean;
  /** Whether the framed screen has painted its first frame; the cover stays until it has. */
  screenPainted: boolean;
  screenFrameRef: (frame: HTMLIFrameElement | null) => void;
  computerScreenError: ReactNode;
  computerBooting: ReactNode;
  onStopTeaching: () => void | Promise<void>;
  onStopRun: () => void;
  onRelease: (reason?: ComputerReleaseReason) => Promise<void>;
  onTakeControl: () => void;
  onStart: () => void;
  onRefreshTeaching: () => Promise<void>;
  onClose: () => void;
  variant?: "full" | "dock";
  /**
   * The header's run state, computed by the shell from signals wider than `runLive` (which stays
   * narrow by design). When absent the header falls back to the old `runLive` behaviour so a
   * caller that does not compute it keeps working.
   */
  headerRunState?: "working-live" | "working-connecting" | "finished" | "idle";
  runLive: boolean;
  onOpenFull: () => void;
  /** Steps down a level: full view to the dock, or closes it from the dock. */
  onMinimize: () => void;
  /** Reports the dock's height so the chat can leave that much room at its bottom while docked. */
  onDockResize?: (height: number) => void;
};

/** Smallest the dock may shrink to; keeps the header and a sliver of screen usable. */
const DOCK_MIN_HEIGHT_PX = 200;
/** Largest share of the viewport the dock may take; leaves the chat and composer usable. */
const DOCK_MAX_VIEWPORT_RATIO = 0.55;

function dockMaxHeight() {
  const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
  return Math.round((viewport?.height ?? window.innerHeight) * DOCK_MAX_VIEWPORT_RATIO);
}

function clampDockHeight(height: number) {
  return Math.max(DOCK_MIN_HEIGHT_PX, Math.min(dockMaxHeight(), height));
}

/**
 * Drag-to-resize for the docked computer, driven from a grip on the dock's top edge. Pointer
 * Events with pointer capture give one path for touch and mouse (the same pattern as the sidebar).
 * The height lives in session state only — a stored pixel value could exceed a smaller viewport
 * later — and is re-clamped whenever the viewport shrinks (resize, rotation, keyboard).
 */
function useDockResize({ enabled }: { enabled: boolean }) {
  const [height, setHeight] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const dockElement = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    bottomY: number;
  } | null>(null);
  const frame = useRef<number | null>(null);
  const pendingY = useRef(0);

  const cancelFrame = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };

  // Re-clamp when the viewport shrinks (browser resize, phone rotation, keyboard opening): a
  // height that fit before can exceed the new 55% cap.
  const reclamp = () => {
    if (!enabled) return;
    setHeight((current) => (current === null ? current : clampDockHeight(current)));
  };
  useEventListener(typeof window === "undefined" ? null : window, "resize", reclamp);
  useEventListener(typeof window === "undefined" ? null : window.visualViewport, "resize", reclamp);

  useLayoutEffect(() => {
    if (!enabled) {
      setHeight(null);
      setDragging(false);
    }
  }, [enabled]);

  useEffect(
    () => () => {
      cancelFrame();
    },
    [],
  );

  const endDrag = () => {
    cancelFrame();
    drag.current = null;
    setDragging(false);
  };

  const apply = (clientY: number) => {
    pendingY.current = clientY;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const current = drag.current;
      if (!current) return;
      // Pointer Y is measured from the dock's bottom edge: dragging up raises the top edge and
      // grows the dock, dragging down shrinks it.
      setHeight(clampDockHeight(current.bottomY - pendingY.current));
    });
  };

  const handleProps = {
    role: "separator" as const,
    "aria-orientation": "horizontal" as const,
    "aria-valuemin": DOCK_MIN_HEIGHT_PX,
    "aria-valuemax": dockMaxHeight(),
    "aria-valuenow": Math.round(height ?? 0),
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      if (event.button !== 0 || drag.current) return;
      const element = dockElement.current;
      if (!element) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const rect = element.getBoundingClientRect();
      drag.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startHeight: height ?? rect.height,
        bottomY: rect.bottom,
      };
      setDragging(true);
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      if (drag.current?.pointerId !== event.pointerId) return;
      apply(event.clientY);
    },
    onPointerUp(event: ReactPointerEvent<HTMLElement>) {
      if (drag.current?.pointerId !== event.pointerId) return;
      apply(event.clientY);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      endDrag();
    },
    onPointerCancel(event: ReactPointerEvent<HTMLElement>) {
      if (drag.current?.pointerId !== event.pointerId) return;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      endDrag();
    },
    onLostPointerCapture(event: ReactPointerEvent<HTMLElement>) {
      if (drag.current?.pointerId !== event.pointerId) return;
      endDrag();
    },
  };

  return { height, dragging, handleProps, dockElement };
}

export function ComputerOverlay({
  bot,
  computer,
  computerViewport,
  recordingSkill,
  teachBusy,
  hasControl,
  composerRunning,
  sending,
  booting,
  sendError,
  embeddedScreenUrl,
  screenFrameKey,
  heldScreen,
  screenConnected,
  screenPainted,
  screenFrameRef,
  computerScreenError,
  computerBooting,
  onStopTeaching,
  onStopRun,
  onRelease,
  onTakeControl,
  onStart,
  onRefreshTeaching,
  onClose,
  variant = "full",
  headerRunState,
  runLive,
  onOpenFull,
  onMinimize,
  onDockResize,
}: ComputerOverlayProps) {
  const dock = variant === "dock";
  // The header run state, same in both variants. Without the prop, keep the old narrow branch
  // (dock only, keyed off runLive) so an absent prop preserves the previous behaviour.
  const runState: "working-live" | "working-connecting" | "finished" | "idle" =
    headerRunState ??
    (dock && runLive === false && computer?.state === "running" ? "finished" : "idle");
  const headerText =
    runState === "working-live"
      ? t`Working — screen live`
      : runState === "working-connecting"
        ? t`Working — connecting…`
        : runState === "finished"
          ? t`Run finished — screen still live`
          : computerLabel(computer?.mode, bot.name);
  // The dock is its own positioned box with a plain dvh height, so the screen inside resizes with
  // it. It floats over the chat column (the shell pads the transcript to keep the last messages
  // clear of it) and never covers the composer. A wrapper catches the real (possibly capped)
  // height for the shell as the screen paints and the window resizes.
  const {
    height: dockHeight,
    dragging: dockDragging,
    handleProps,
    dockElement,
  } = useDockResize({
    enabled: dock,
  });
  const [measuringNode, setMeasuringNode] = useState<HTMLDivElement | null>(null);
  const dockRef = (node: HTMLDivElement | null) => {
    dockElement.current = node;
    setMeasuringNode(node);
  };
  const [measured, setMeasured] = useState(0);
  useLayoutEffect(() => {
    if (!dock) setMeasured(0);
  }, [dock]);
  useEffect(() => {
    const element = measuringNode;
    if (!dock || !element) return;
    const report = () => {
      const height = Math.round(element.getBoundingClientRect().height);
      setMeasured((was) => (was === height ? was : height));
    };
    report();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(report);
    observer?.observe(element);
    window.addEventListener("resize", report);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [dock, measuringNode]);
  useEffect(() => {
    if (!dock || !onDockResize) return;
    onDockResize(measured);
  }, [dock, measured, onDockResize]);
  return (
    <div
      data-testid="computer-overlay-entry"
      ref={dock ? dockRef : undefined}
      className={
        dock
          ? "pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[max(200px,36dvh)] max-h-[55dvh]"
          : "contents"
      }
      style={dock && dockHeight !== null ? { height: `${dockHeight}px` } : undefined}
    >
      {dock ? (
        // The grip's hit area extends UPWARD with padding (the visible pill sits in that padding),
        // so the thin line Jinesh grabbed is easy to catch on a finger without covering the
        // header's controls below it. touch-none keeps the gesture off the page/chat scroller.
        <div className="pointer-events-none absolute inset-x-0 -top-5 z-20 flex h-5 items-end justify-center pb-0.5">
          <hr
            {...handleProps}
            data-testid="computer-overlay-dock-grip"
            aria-label={t`Resize computer window`}
            className="pointer-events-auto m-0 h-full w-full cursor-ns-resize touch-none select-none border-0 bg-transparent focus-visible:outline-none"
          />
          <span
            aria-hidden
            className={`pointer-events-none absolute bottom-0.5 h-1.5 w-10 rounded-full transition-colors ${dockDragging ? "bg-muted-foreground" : "bg-border"}`}
          />
        </div>
      ) : null}
      <div
        data-testid="computer-overlay"
        className={
          dock
            ? "pointer-events-auto rk-dock-in flex h-full w-full flex-col overflow-hidden border-t border-border bg-background"
            : "fixed inset-0 z-30 bg-background"
        }
      >
        <div
          data-testid="computer-viewport"
          className={
            dock
              ? "flex h-full w-full flex-col bg-background pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
              : "fixed inset-x-0 top-0 flex flex-col bg-background pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
          }
          style={
            dock
              ? undefined
              : {
                  height: computerViewport ? `${computerViewport.height}px` : "100dvh",
                  top: computerViewport ? `${computerViewport.offsetTop}px` : undefined,
                }
          }
        >
          <div
            data-testid="computer-chrome"
            className={`app-no-drag relative z-10 flex items-center justify-between gap-1 border-b border-sidebar-border px-2 py-3.5 min-[480px]:gap-4 min-[480px]:px-[18px]${dock ? "" : " pointer-events-auto"}`}
            style={
              windowChromeKind(desktopBridge()) === "darwin"
                ? { paddingLeft: DARWIN_WINDOW_CONTROLS_WIDTH_PX + 18 }
                : undefined
            }
          >
            <div className="flex min-w-[7.8em] flex-1 flex-col items-start justify-center gap-0.5">
              <div className="flex min-w-0 max-w-full items-center gap-2">
                <BotAvatar
                  avatarSet={bot.avatarSet}
                  color={bot.color}
                  identity={bot.id}
                  size={22}
                  status={bot.status}
                />
                {recordingSkill ? (
                  <TeachRecordingChrome
                    recording={recordingSkill}
                    botId={bot.id}
                    busy={teachBusy}
                    onStop={onStopTeaching}
                    variant="overlay"
                  />
                ) : (
                  <div className="flex min-w-0 items-center gap-2">
                    {dock && runLive ? (
                      <span
                        aria-hidden
                        className="size-2 shrink-0 rounded-full bg-warning"
                        style={{ animation: "rkPulse 1.2s ease-in-out infinite" }}
                      />
                    ) : null}
                    <span
                      className="min-w-0 truncate text-body-lg font-medium text-foreground"
                      dir="auto"
                    >
                      {headerText}
                    </span>
                  </div>
                )}
              </div>
              {!recordingSkill && hasControl && computer?.shared ? (
                <span
                  data-testid="computer-shared-browser"
                  className="min-w-0 truncate text-body-sm text-muted-foreground"
                >
                  <Trans>Sites you sign in to stay signed in for everyone in this space</Trans>
                </span>
              ) : null}
            </div>
            <div className="flex min-w-0 shrink-0 items-center gap-1 min-[480px]:gap-2">
              {composerRunning ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="max-[480px]:size-8 max-[480px]:px-0"
                  aria-label={t`Stop`}
                  title={t`Stop`}
                  data-testid="computer-overlay-stop"
                  onClick={() => void onStopRun()}
                  disabled={sending}
                >
                  <Square size={16} strokeWidth={1.8} className="shrink-0" />
                  <Trans>
                    <span className="max-[480px]:hidden">Stop</span>
                  </Trans>
                </Button>
              ) : null}
              {recordingSkill ? (
                <TeachStopButton busy={teachBusy} onStop={onStopTeaching} />
              ) : hasControl ? (
                <ComputerReleaseActions
                  takeoverRequested={Boolean(computer?.takeoverRequested)}
                  onRelease={onRelease}
                />
              ) : computer?.state === "running" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="max-[480px]:size-8 max-[480px]:px-0"
                  aria-label={t`Take control`}
                  title={t`Take control`}
                  data-testid="computer-overlay-take-control"
                  disabled={booting}
                  onClick={() => void onTakeControl()}
                >
                  <MousePointerClick size={16} strokeWidth={1.8} className="shrink-0" />
                  <Trans>
                    <span className="max-[480px]:hidden">Take control</span>
                  </Trans>
                </Button>
              ) : null}
              {!recordingSkill ? (
                <TeachComputerOverlayControl
                  key={bot.id}
                  botId={bot.id}
                  computer={computer}
                  busy={teachBusy}
                  onRefresh={onRefreshTeaching}
                />
              ) : null}
              {dock ? (
                <Button
                  type="button"
                  variant="outline"
                  size="default"
                  className="min-h-10 md:min-h-8 max-[480px]:size-8 max-[480px]:min-h-0 max-[480px]:px-0"
                  aria-label={t`Open full view`}
                  title={t`Open full view`}
                  data-testid="computer-overlay-open-full"
                  onClick={() => onOpenFull()}
                >
                  <Maximize2 size={16} strokeWidth={1.8} className="shrink-0" />
                  <Trans>
                    <span className="max-[480px]:hidden">Open full view</span>
                  </Trans>
                </Button>
              ) : null}
              {/* Always reachable: the frame's own keys never bubble to the window, so this steps
                  the full view down to the dock and closes the dock. */}
              <Button
                variant="ghost"
                size="icon-sm"
                className="min-h-10 min-w-10 text-muted-foreground max-[480px]:min-h-8 max-[480px]:min-w-8"
                aria-label={t`Minimize`}
                title={t`Minimize`}
                data-testid="computer-overlay-minimize"
                onClick={() => onMinimize()}
              >
                <Minimize2 size={16} strokeWidth={1.8} />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t`Close computer`}
                title={t`Close computer`}
                data-testid="computer-overlay-close"
                className="min-h-10 min-w-10 text-muted-foreground max-[480px]:min-h-8 max-[480px]:min-w-8"
                onClick={() => onClose()}
              >
                <X size={16} strokeWidth={1.8} />
              </Button>
            </div>
          </div>
          {sendError ? (
            <div
              role="alert"
              className="border-b border-destructive/40 bg-destructive/10 px-[18px] py-2 text-body-sm text-destructive"
            >
              {sendError}
            </div>
          ) : null}
          <div className="relative min-h-0 flex-1 bg-background">
            {runsOnUserMachine(computer) ? (
              <DesktopKindEmptyState className="grid h-full place-items-center px-8 text-center text-body text-muted-foreground/80" />
            ) : computer?.state === "running" && embeddedScreenUrl && !computerScreenError ? (
              <>
                {screenFrames(screenFrameKey, embeddedScreenUrl, heldScreen).map((frame) => (
                  <iframe
                    key={frame.key}
                    title={frame.held ? undefined : t`Bot screen`}
                    aria-hidden={frame.held || undefined}
                    tabIndex={frame.held ? -1 : undefined}
                    ref={frame.held ? undefined : screenFrameRef}
                    src={frame.url}
                    sandbox={screenIframeSandbox(frame.url)}
                    className={`relative h-full w-full border-0 bg-black${frame.held ? " absolute inset-0" : ""}`}
                    allow="clipboard-read; clipboard-write; fullscreen"
                    style={{
                      pointerEvents:
                        frame.held || recordingSkill || !hasControl || dockDragging
                          ? "none"
                          : "auto",
                    }}
                  />
                ))}
                {/* The frame stays under the cover and is only hidden from sight: fading the cover
                    out keeps it mounted, so the single-use screen is never reloaded. */}
                <div
                  aria-hidden={screenPainted || undefined}
                  className={`pointer-events-auto absolute inset-0 grid place-items-center bg-background transition-opacity duration-300 ${
                    screenPainted ? "pointer-events-none opacity-0" : "opacity-100"
                  }`}
                >
                  <LoadingState
                    label={
                      screenConnected
                        ? t`Loading the desktop`
                        : t`Connecting to the computer screen`
                    }
                  />
                </div>
                {/*
                  The screen's own error replaces the frame above; show it over the cover when it
                  arrives before the first painted frame, so the wait never outlives the Retry path.
                */}
                {!screenPainted && computerScreenError ? (
                  <div className="pointer-events-auto absolute inset-0 grid place-items-center bg-background">
                    {computerScreenError}
                  </div>
                ) : null}
                {bot ? (
                  <TeachCaptureOverlay
                    botId={bot.id}
                    skill={recordingSkill}
                    enabled={Boolean(recordingSkill)}
                    screenWidth={computer?.screenWidth}
                    screenHeight={computer?.screenHeight}
                  />
                ) : null}
              </>
            ) : (
              <div className="grid h-full place-items-center text-body text-muted-foreground/80">
                {computerScreenError ??
                  computerBooting ??
                  (computer?.state === "stopped" || computer?.state === "suspended" ? (
                    <div className="flex flex-col items-center gap-3">
                      <p>
                        {computer.state === "suspended"
                          ? t`Computer is asleep`
                          : t`Computer is stopped`}
                      </p>
                      <Button variant="outline" size="sm" onClick={onStart}>
                        <Trans>Start</Trans>
                      </Button>
                    </div>
                  ) : (
                    computerLabel(computer?.mode, bot.name)
                  ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
