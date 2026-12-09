import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { AgentRunModel, AgentRunRequest } from "@rakazo/adapter-kit";
import { computerModeToolDefinition } from "./builtin.tool-definition.js";
import type { RuntimeModelTarget } from "./pi-runtime-models.js";
import {
  cardOutputCeiling,
  modelForCompletion,
  resolveRuntimeModel,
  sameModelTarget,
} from "./pi-runtime-models.js";
import { parametersFor } from "./pi-runtime-tool-parameters.js";
import type { ComputerModeCheckpoint, ComputerModeSelection } from "./turn-checkpoint.js";

export const COMPUTER_MODE_TOOLS = new Set([
  "computer_observe",
  "computer_act",
  "browser_navigate",
  "browser_snapshot",
  "browser_act",
  "open_path",
  "launch_app",
  "request_takeover",
  "user_computer_observe",
  "user_computer_act",
]);

/**
 * The browser and screen tools offered in main mode so a direct call reaches the adapter's
 * dispatch, where it auto-enters computer mode. `browser_snapshot` is the companion a
 * navigation needs to read the page; the other five stay filtered (they are entered for via
 * `enter_computer_mode`).
 */
export const AUTO_ENTER_TOOLS = new Set([
  "browser_navigate",
  "browser_snapshot",
  "browser_act",
  "computer_observe",
  "computer_act",
]);

/** Rollback switch for fix4-1: unset or "1" auto-enters, "0" filters all ten tools as before. */
export function autoEnterComputerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AUTO_ENTER_COMPUTER !== "0";
}

export type AutoEnterOutcome = "entered" | "unavailable";

/** Per-run entry state: one in-flight promise or a cached failure. */
export class ComputerModeEntry {
  private flight: Promise<AutoEnterOutcome> | undefined;
  private failure: Error | undefined;

  constructor(
    private readonly enter: () => Promise<void>,
    private readonly inComputerMode: () => boolean,
  ) {}

  /** Failures are cached for the whole run: no retries, no repeated provisioning. */
  async ensure(): Promise<AutoEnterOutcome> {
    // Read the LIVE mode, never a cached flag: a restored checkpoint may already be in mode.
    if (this.inComputerMode()) return "entered";
    if (this.failure) throw this.failure;
    // A parallel batch calls this at once; every caller awaits the SAME in-flight entry.
    if (!this.flight) {
      const flight = (async (): Promise<AutoEnterOutcome> => {
        try {
          await this.enter();
          return "entered";
        } catch (error) {
          const failure =
            error instanceof Error ? error : new Error(String(error ?? "unknown error"));
          this.failure = failure;
          return "unavailable";
        }
      })();
      this.flight = flight;
      flight.finally(() => {
        if (this.flight === flight) this.flight = undefined;
      });
    }
    await this.flight;
    if (this.failure) throw this.failure;
    return "entered";
  }
}

/** What the model is told when auto-enter could not start the computer target. */
export function computerModeUnavailableMessage(reason: string): string {
  return `Computer mode could not start (${reason}). The browser tools are unavailable in this run. Continue with web_fetch or tell the user.`;
}

export function computerSelection(config: AgentRunModel): ComputerModeSelection {
  return {
    provider: config.provider,
    id: config.id,
    connectionId: config.connectionId,
    auth: config.oauth ? "oauth" : "api-key",
    thinkingLevel: config.thinkingLevel,
  };
}

function validSelection(value: ComputerModeSelection): boolean {
  return Boolean(
    value &&
      typeof value.provider === "string" &&
      value.provider &&
      typeof value.id === "string" &&
      value.id &&
      (value.connectionId === undefined || typeof value.connectionId === "string") &&
      (value.auth === "oauth" || value.auth === "api-key") &&
      (value.thinkingLevel == null ||
        ["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(value.thinkingLevel)),
  );
}

/** Resolve pinned identities through the caller's authenticated resolver, never saved credentials. */
export async function restoreComputerModels(
  request: Pick<AgentRunRequest, "resolveFallbackModel" | "resolveModel">,
  state: ComputerModeCheckpoint,
) {
  if (
    state.version !== 1 ||
    !["main", "computer"].includes(state.mode) ||
    !validSelection(state.main) ||
    !validSelection(state.computer)
  )
    throw new Error("Unsupported computer mode checkpoint");
  const resolve = async (selection: ComputerModeSelection) => {
    const config = request.resolveFallbackModel
      ? await request.resolveFallbackModel(selection.provider, selection.id, selection.connectionId)
      : !selection.connectionId && request.resolveModel
        ? await request.resolveModel(selection.provider, selection.id)
        : undefined;
    if (
      !config ||
      !sameModelTarget(config, selection) ||
      computerSelection(config).auth !== selection.auth
    )
      throw new Error("Pinned computer mode model is unavailable");
    return { ...config, thinkingLevel: selection.thinkingLevel };
  };
  return { main: await resolve(state.main), computer: await resolve(state.computer) };
}

export function computerTarget(config: AgentRunModel): RuntimeModelTarget {
  // Explicit configuration only: never borrow the main role's or environment credentials.
  if (!config.oauth && !config.apiKey && config.provider !== "openai-compatible")
    throw new Error("Computer model requires an explicitly authenticated configuration");
  const selected = resolveRuntimeModel(config);
  if (!selected.model) throw new Error("Computer model is unavailable");
  if (!selected.model.input.includes("image") || config.acceptsImages === false)
    throw new Error("Computer model must support image input");
  return {
    config: { ...config, thinkingLevel: config.thinkingLevel ?? "medium" },
    models: selected.models,
    model: modelForCompletion(selected.model, config.maxTokens),
    cardMaxTokens: cardOutputCeiling(selected.model),
    apiKey: selected.apiKey,
    credentials: selected.credentials,
  };
}

export function computerTransitionTool(
  mode: "main" | "computer",
  transition: () => void | Promise<void>,
  signal: AbortSignal,
  enter?: ComputerModeEntry,
): AgentTool {
  const entering = mode === "main";
  const field = entering ? "goal" : "summary";
  const definition = computerModeToolDefinition(entering);
  return {
    name: definition.name,
    label: definition.name,
    description: definition.description,
    parameters: parametersFor(definition),
    executionMode: "sequential",
    execute: async (_id, args) => {
      signal.throwIfAborted();
      // Entering joins the same per-run entry the auto-enter guard uses, so a batch that also
      // carries a browser call makes one transition; leaving always switches back.
      if (entering && enter) await enter.ensure();
      else await transition();
      return {
        content: [{ type: "text", text: String((args as Record<string, unknown>)[field]) }],
        details: {},
      };
    },
  };
}
