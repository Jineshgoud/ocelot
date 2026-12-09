// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { Bot, ComputerStatus } from "@rakazo/contracts";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  BotAvatar: () => null,
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
}));
vi.mock("../../components/teach/TeachCaptureOverlay", () => ({ TeachCaptureOverlay: () => null }));
vi.mock("../../components/teach/TeachComputerOverlay", () => ({
  TeachComputerOverlayControl: () => null,
}));
vi.mock("../../components/teach/TeachRecordingChrome", () => ({
  TeachRecordingChrome: () => null,
  TeachStopButton: () => null,
}));

import { ComputerOverlay } from "./computer-overlay";

let container: HTMLDivElement;
let root: Root;

const bot = { id: "bot-1", name: "Ada", color: "ink", status: "idle" } as Bot;

function computer(state: ComputerStatus["state"]): ComputerStatus {
  return {
    botId: "bot-1",
    mode: "team",
    kind: "boat",
    state,
    controlHolder: "none",
    controlBotId: null,
    takeoverRequested: false,
    screenAvailable: false,
    screenWidth: 1280,
    screenHeight: 800,
    homeRevision: null,
    busyBotName: null,
    canUpdate: false,
    terminalAvailable: false,
  };
}

async function render(
  state: ComputerStatus["state"],
  onStart = vi.fn(),
  options: {
    hasControl?: boolean;
    shared?: boolean;
    variant?: "full" | "dock";
    onClose?: () => void;
    onMinimize?: () => void;
    onOpenFull?: () => void;
    composerRunning?: boolean;
    screenConnected?: boolean;
    screenPainted?: boolean;
    headerRunState?: "working-live" | "working-connecting" | "finished" | "idle";
  } = {},
) {
  await act(async () => {
    root.render(
      <ComputerOverlay
        bot={bot}
        computer={{ ...computer(state), ...(options.shared ? { shared: true } : {}) }}
        computerViewport={null}
        recordingSkill={null}
        teachBusy={false}
        hasControl={options.hasControl ?? false}
        composerRunning={options.composerRunning ?? false}
        sending={false}
        booting={false}
        sendError={null}
        embeddedScreenUrl={null}
        screenConnected={options.screenConnected ?? false}
        screenPainted={options.screenPainted ?? false}
        screenFrameRef={() => undefined}
        computerScreenError={null}
        computerBooting={null}
        onStopTeaching={() => undefined}
        onStopRun={() => undefined}
        onRelease={async () => undefined}
        onTakeControl={() => undefined}
        onStart={onStart}
        onRefreshTeaching={async () => undefined}
        onClose={options.onClose ?? (() => undefined)}
        variant={options.variant}
        headerRunState={options.headerRunState}
        runLive={false}
        onOpenFull={options.onOpenFull ?? (() => undefined)}
        onMinimize={options.onMinimize ?? (() => undefined)}
      />,
    );
  });
  return onStart;
}

function startButton() {
  return [...container.querySelectorAll("button")].find((button) => button.textContent === "Start");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("offers Start for a stopped computer instead of a bare label", async () => {
  const onStart = await render("stopped");
  expect(container.textContent).toContain("Computer is stopped");
  await act(async () => startButton()?.click());
  expect(onStart).toHaveBeenCalledOnce();
});

it("offers Start for an asleep computer", async () => {
  await render("suspended");
  expect(container.textContent).toContain("Computer is asleep");
  expect(startButton()).toBeDefined();
});

it("says sign-ins are shared while someone in a shared space has control", async () => {
  const note = () => container.querySelector('[data-testid="computer-shared-browser"]');
  await render("running", vi.fn(), { hasControl: true, shared: true });
  expect(note()?.textContent).toBe(
    "Sites you sign in to stay signed in for everyone in this space",
  );
  await render("running", vi.fn(), { hasControl: true });
  expect(note()).toBeNull();
  await render("running", vi.fn(), { shared: true });
  expect(note()).toBeNull();
});

it("keeps one screen node across full and dock so the screen is never reloaded", async () => {
  await render("running", vi.fn(), { variant: "full" });
  const entry = container.querySelector('[data-testid="computer-overlay-entry"]');
  const root_ = container.querySelector('[data-testid="computer-overlay"]');
  expect(entry?.className).toContain("contents");
  expect(root_?.className).toContain("fixed");
  await render("running", vi.fn(), { variant: "dock" });
  expect(container.querySelector('[data-testid="computer-overlay-entry"]')).toBe(entry);
  expect(container.querySelector('[data-testid="computer-overlay"]')).toBe(root_);
  expect(entry?.className).toContain("absolute");
  expect(entry?.className).toContain("36dvh");
  expect(root_?.className).not.toContain("fixed");
});

it("harden the full-view header so its controls receive the mouse", async () => {
  await render("running", vi.fn(), { variant: "full" });
  const chrome = container.querySelector('[data-testid="computer-chrome"]');
  expect(chrome?.className).toContain("pointer-events-auto");
  expect(chrome?.className).toContain("relative");
});

it("minimizes the full view from a visible button, not a close", async () => {  const onMinimize = vi.fn();
  const onClose = vi.fn();
  await render("running", vi.fn(), { variant: "full", onMinimize, onClose });
  const minimize = container.querySelector<HTMLButtonElement>(
    '[data-testid="computer-overlay-minimize"]',
  );
  expect(minimize?.getAttribute("aria-label")).toBe("Minimize");
  await act(async () => minimize?.click());
  expect(onMinimize).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});

it("closes the dock only from the dedicated close button", async () => {
  const onMinimize = vi.fn();
  const onClose = vi.fn();
  await render("running", vi.fn(), { variant: "dock", onMinimize, onClose });
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-testid="computer-overlay-close"]')?.click(),
  );
  expect(onClose).toHaveBeenCalledOnce();
  expect(onMinimize).not.toHaveBeenCalled();
});

function headerText() {
  return container.querySelector('[data-testid="computer-chrome"] span[dir="auto"]')?.textContent;
}

it("shows the run state in the header in dock and full view", async () => {
  const table = [
    { headerRunState: "working-live", expected: "Working — screen live" },
    { headerRunState: "working-connecting", expected: "Working — connecting…" },
    { headerRunState: "finished", expected: "Run finished — screen still live" },
    { headerRunState: "idle", expected: "Team Computer" },
  ] as const;
  for (const variant of ["dock", "full"] as const) {
    for (const row of table) {
      await render("running", vi.fn(), { variant, headerRunState: row.headerRunState });
      expect(headerText(), `${variant} ${row.headerRunState}`).toBe(row.expected);
    }
  }
});

it("keeps the old dock behaviour when headerRunState is absent", async () => {
  await render("running", vi.fn(), { variant: "dock" });
  expect(headerText()).toBe("Run finished — screen still live");
  await render("running", vi.fn(), { variant: "full" });
  expect(headerText()).toBe("Team Computer");
  await render("suspended", vi.fn(), { variant: "dock" });
  expect(headerText()).toBe("Team Computer");
});
