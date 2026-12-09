import { I18nProvider } from "@lingui/react";
import { useLingui } from "@lingui/react/macro";
import type { Bot, ComputerStatus } from "@rakazo/contracts";
import { ArrowUp, Square } from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { bootstrapI18n, i18n } from "../../src/lib/i18n";
import { ComputerOverlay } from "../../src/pages/shell/computer-overlay";
import { ComputerFullMinimizeFallback } from "../../src/pages/shell/computer-full-minimize-fallback";
import "../../src/styles.css";

const bot = {
  id: "bot-1",
  name: "Ada",
  color: "ink",
  status: "idle",
  avatarSet: null,
} as unknown as Bot;

// A running machine so the screen frame mounts: the spec proves the frame node survives full→dock.
const running = {
  botId: "bot-1",
  mode: "dedicated",
  kind: "boxd",
  state: "running",
  controlHolder: "none",
  controlBotId: null,
  takeoverRequested: false,
  screenAvailable: true,
  screenWidth: 1280,
  screenHeight: 800,
  homeRevision: null,
  busyBotName: null,
  canUpdate: false,
  terminalAvailable: false,
} as unknown as ComputerStatus;

// A composer stub built from the REAL composer classes (composer.tsx:633 root, :725 pill grid,
// composer-parts.tsx actions cell + size-8 Send/Stop). It paints ABOVE the full-view overlay
// (both z-30, composer later in DOM), which is exactly the geometry B1 regressed: the fallback at
// bottom-3 sat on top of Send/Stop. This fixture proves the fallback now clears them.
function ComposerStub({ running: isRunning }: { running: boolean }) {
  const { t } = useLingui();
  const sendClassName =
    "size-8 shrink-0 rounded-full transition-transform active:scale-95 disabled:bg-primary-disabled disabled:text-foreground/30 disabled:opacity-100";
  return (
    <div className="pointer-events-none relative z-30 -mt-7">
      <fieldset
        aria-label={t`Message composer`}
        className="relative z-30 m-0 min-w-0 border-0 px-3 pb-4 pt-0 md:px-[max(1.5rem,calc((100%_-_60rem)/2))] md:pb-6 [&>*]:pointer-events-auto pointer-events-none"
      >
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] content-end items-center rounded-[26px] border border-border pe-2.5 ps-3 transition-colors focus-within:border-input bg-background dark:bg-card gap-x-3.5 py-[9px]">
          <div className="col-start-1 flex items-center">
            <button
              type="button"
              aria-label={t`Attach`}
              className="size-8 shrink-0 rounded-full"
            >
              +
            </button>
          </div>
          <div className="col-start-2 px-1.5">
            <textarea
              rows={1}
              defaultValue="hi"
              aria-label={t`Message`}
              className="block w-full resize-none px-0.5 py-0.5 text-body-lg whitespace-pre-wrap break-words"
            />
          </div>
          <div className="col-start-3 flex shrink-0 items-center gap-2 justify-self-end">
            <button
              type="button"
              aria-label={t`Send`}
              data-testid="probe-send"
              className={sendClassName}
            >
              <ArrowUp size={16} strokeWidth={2.2} />
            </button>
            {isRunning ? (
              <button
                type="button"
                aria-label={t`Stop`}
                data-testid="probe-stop"
                className="size-8 rounded-full border border-border bg-muted text-foreground/80 shadow-sm transition-colors hover:bg-accent hover:text-foreground"
              >
                <Square size={11} strokeWidth={0} fill="currentColor" />
              </button>
            ) : null}
          </div>
        </div>
      </fieldset>
    </div>
  );
}

// The real overlay in FULL view plus the REAL Shell fallback (ComputerFullMinimizeFallback, a
// sibling of the overlay) and the composer stub below it, replicating Shell's stacking. Real
// Chromium hit-tests the header controls, the fallback, and now Send/Stop by mouse. The sidebar is
// a real 316px via inline style (the Tailwind w-[316px] class is not in the compiled styles.css, so
// it collapses and the desktop geometry goes wrong). Query params: ?running=1 shows Send+Stop;
// ?nofallback=1 hides the fallback (control).
function FullFixture() {
  const params = new URLSearchParams(location.search);
  const noFallback = params.get("nofallback") === "1";
  const isRunning = params.get("running") === "1";
  const [variant, setVariant] = useState<"full" | "dock">("full");
  const [open, setOpen] = useState(true);
  const [closed, setClosed] = useState(false);
  return (
    <div className="flex h-dvh w-full bg-background">
      <div className="hidden shrink-0 bg-sidebar md:block" style={{ width: 316 }}>
        <p>Sidebar 316px</p>
      </div>
      <main
        data-testid="shell-root"
        className="isolate flex min-w-0 flex-1 flex-col"
      >
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div data-testid="transcript-layer" className="min-h-0 flex-1 overflow-y-auto p-6">
            <p>Transcript layer beneath the overlay.</p>
          </div>
          {open ? (
            <ComputerOverlay
              bot={bot}
              computer={running}
              computerViewport={null}
              recordingSkill={null}
              teachBusy={false}
              hasControl={false}
              composerRunning={isRunning}
              sending={false}
              booting={false}
              sendError={null}
              embeddedScreenUrl="embedded-screen://desktop?code=fixture"
              screenConnected
              screenPainted
              screenFrameRef={() => undefined}
              computerScreenError={null}
              computerBooting={null}
              onStopTeaching={() => undefined}
              onStopRun={() => undefined}
              onRelease={async () => undefined}
              onTakeControl={() => undefined}
              onStart={() => undefined}
              onRefreshTeaching={async () => undefined}
              onClose={() => {
                setOpen(false);
                setClosed(true);
              }}
              variant={variant}
              runLive={false}
              onOpenFull={() => setVariant("full")}
              onMinimize={() => {
                if (variant === "dock") {
                  setOpen(false);
                  setClosed(true);
                } else setVariant("dock");
              }}
            />
          ) : null}
          {closed ? <p data-testid="overlay-closed">Overlay closed.</p> : null}
          {open && variant === "full" && !noFallback ? (
            <ComputerFullMinimizeFallback onMinimize={() => setVariant("dock")} />
          ) : null}
        </div>
        <ComposerStub running={isRunning} />
      </main>
    </div>
  );
}

void bootstrapI18n("en").then(() => {
  createRoot(document.getElementById("root")!).render(
    <I18nProvider i18n={i18n}>
      <FullFixture />
    </I18nProvider>,
  );
});
