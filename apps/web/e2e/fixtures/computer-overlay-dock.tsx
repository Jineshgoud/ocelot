import { I18nProvider } from "@lingui/react";
import type { Bot, ComputerStatus } from "@rakazo/contracts";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { bootstrapI18n, i18n } from "../../src/lib/i18n";
import { ComputerOverlay } from "../../src/pages/shell/computer-overlay";
import "../../src/styles.css";

const bot = {
  id: "bot-1",
  name: "Ada",
  color: "ink",
  status: "idle",
  avatarSet: null,
} as unknown as Bot;

// A running machine with control held and a run in flight: the WORST-CASE header state, where
// Stop, the release actions, Teach a task, Open full view, Minimize and Close are all present.
const running = {
  botId: "bot-1",
  mode: "dedicated",
  kind: "boxd",
  state: "running",
  controlHolder: "user",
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

// Real overlay in dock mode over a transcript-like layer. Everything inert: this fixture exists
// only so a real browser (not jsdom) can hit-test the dock header controls by mouse and touch and
// drag the dock's grip. Query params: ?live=1 mounts a live run without control (Stop + Take control
// + Open full view), ?control=1 mounts a run with control held (Stop + Hand back control). Both are
// worst-case header states; no param is the idle running machine.
function DockFixture() {
  const params = new URLSearchParams(location.search);
  const live = params.get("live") === "1";
  const control = params.get("control") === "1";
  const running_ = live || control;
  const [variant, setVariant] = useState<"full" | "dock">("dock");
  const [closed, setClosed] = useState(false);
  // Mirror the shell: the transcript reserves the dock's reported height as bottom padding, which
  // is what the drag spec asserts follows the drag.
  const [dockInset, setDockInset] = useState(0);
  return (
    <main data-testid="shell-root" className="relative flex h-dvh flex-col bg-background">
      <div
        data-testid="transcript-layer"
        className="min-h-0 flex-1 overflow-y-auto p-6"
        style={variant === "dock" && !closed ? { paddingBottom: `${dockInset}px` } : undefined}
      >
        {Array.from({ length: 60 }, (_, i) => (
          <p key={i}>Transcript layer beneath the dock — line {i + 1}.</p>
        ))}
      </div>
      {closed ? (
        <p data-testid="dock-closed">Dock closed.</p>
      ) : (
        <ComputerOverlay
          bot={bot}
          computer={running_ ? { ...running, controlHolder: control ? "user" : "none" } : null}
          computerViewport={null}
          recordingSkill={null}
          teachBusy={false}
          hasControl={control}
          composerRunning={running_}
          sending={false}
          booting={false}
          sendError={null}
          embeddedScreenUrl={running_ ? "embedded-screen://desktop?code=fixture" : null}
          screenConnected={running_}
          screenPainted={running_}
          screenFrameRef={() => undefined}
          computerScreenError={null}
          computerBooting={null}
          onStopTeaching={() => undefined}
          onStopRun={() => undefined}
          onRelease={async () => undefined}
          onTakeControl={() => undefined}
          onStart={() => undefined}
          onRefreshTeaching={async () => undefined}
          onClose={() => setClosed(true)}
          variant={variant}
          headerRunState={running_ ? "working-live" : "idle"}
          runLive={running_}
          onOpenFull={() => setVariant("full")}
          onMinimize={() => {
            if (variant === "dock") setClosed(true);
            else setVariant("dock");
          }}
          onDockResize={setDockInset}
        />
      )}
    </main>
  );
}

void bootstrapI18n("en").then(() => {
  createRoot(document.getElementById("root")!).render(
    <I18nProvider i18n={i18n}>
      <DockFixture />
    </I18nProvider>,
  );
});
