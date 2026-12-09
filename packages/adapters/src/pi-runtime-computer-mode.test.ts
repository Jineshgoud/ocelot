import type { AssistantMessage, Model, ToolCall, TranscriptContext } from "@earendil-works/pi-ai";
import { getCurrentTools } from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { createLogger, createTestSink, installLogger } from "@rakazo/logging";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvalPausedToolResult } from "./approval-effect.js";
import { builtinAgentTools } from "./builtin.tool-definition.js";
import { describeToolActivity } from "./pi-runtime-tools.js";

const fake = vi.hoisted(() => ({ models: new Map<string, unknown>(), stream: vi.fn() }));
vi.mock("@earendil-works/pi-ai/providers/all", () => ({
  builtinModels: () => ({
    getModel: (provider: string, id: string) => fake.models.get(`${provider}/${id}`),
    streamSimple: (...args: unknown[]) => fake.stream(...args),
  }),
}));
vi.mock("./pi-local-provider.js", () => ({ registerLocalProvider: (models: unknown) => models }));
vi.mock("./pi-openai-compatible-provider.js", () => ({
  OPENAI_COMPATIBLE_PROVIDER_ID: "openai-compatible",
  registerOpenAiCompatibleCatalog: (models: unknown) => models,
  registerOpenAiCompatibleRuntime: (models: unknown) => models,
}));

import { PiAgentRuntime } from "./pi-runtime.js";
import { computerTransitionTool } from "./pi-runtime-computer-mode.js";

function response(
  target: Model<"openai-completions">,
  name?: string,
  args = {},
  id = name,
  thinking?: string,
) {
  const message: AssistantMessage = {
    role: "assistant",
    api: target.api,
    provider: target.provider,
    model: target.id,
    content: name
      ? [{ type: "toolCall", id: id!, name, arguments: args }]
      : [{ type: "text", text: "Done." }],
    stopReason: name ? "toolUse" : "stop",
    timestamp: 1,
    usage: {
      input: 4,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 6,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  if (thinking) message.content.unshift({ type: "thinking", thinking, thinkingSignature: "sig" });
  if (name === "!error") {
    message.content = [];
    message.stopReason = "error";
    message.errorMessage = "403 Quota exceeded for this account.";
  }
  const stream = new AssistantMessageEventStream();
  if (message.stopReason === "error")
    stream.push({ type: "error", reason: "error", error: message });
  else stream.push({ type: "done", reason: message.stopReason as "stop" | "toolUse", message });
  stream.end(message);
  return stream;
}
function crossProviderRequest(reverse = false): AgentRunRequest {
  const input = request();
  const claude = {
    ...input.model,
    provider: "anthropic",
    id: "claude",
    connectionId: "claude-account",
    apiKey: "claude-key",
    thinkingLevel: "high" as const,
  };
  const codex = {
    provider: "openai-codex",
    id: "gpt",
    connectionId: "codex-account",
    thinkingLevel: "medium" as const,
    oauth: {
      credential: {
        type: "oauth" as const,
        access: "codex-token",
        refresh: "fake-refresh",
        expires: 9999999999999,
      },
    },
  };
  for (const config of [claude, codex])
    fake.models.set(`${config.provider}/${config.id}`, {
      ...(fake.models.get("test/main") as object),
      provider: config.provider,
      id: config.id,
      api: config.provider === "anthropic" ? "anthropic-messages" : "openai-codex-responses",
      baseUrl: config.provider === "anthropic" ? "https://claude.invalid" : "https://codex.invalid",
    });
  input.model = reverse ? codex : claude;
  input.computerModel = reverse ? claude : codex;
  input.onModelChange = vi.fn(async () => {});
  input.resolveFallbackModel = vi.fn(async (provider, id, connectionId) => {
    const match = [claude, codex].find(
      (c) => c.provider === provider && c.id === id && c.connectionId === connectionId,
    );
    if (!match) throw new Error("Missing pinned connection");
    return match;
  });
  return input;
}
function request(): AgentRunRequest {
  return {
    botId: "bot",
    threadId: "thread",
    runId: "mode-run",
    prompt: "Click the button",
    instructions: "",
    history: [],
    tools: builtinAgentTools.filter((t) =>
      ["browser_act", "computer_observe", "request_takeover", "run_subagent"].includes(t.name),
    ),
    model: { provider: "test", id: "main", apiKey: "fake-key", thinkingLevel: "high" },
    computerModel: { provider: "test", id: "computer", apiKey: "fake-key" },
    executeTool: vi.fn(async () => ({ ok: true })),
  };
}
async function run(input: AgentRunRequest, signal?: AbortSignal) {
  const events = [];
  for await (const event of new PiAgentRuntime().run(input, { signal })) events.push(event);
  return events;
}
beforeEach(() => {
  fake.stream.mockReset();
  fake.models.clear();
  for (const id of ["main", "computer", "backup", "text-only"])
    fake.models.set(`test/${id}`, {
      provider: "test",
      id,
      name: id,
      api: "openai-completions",
      baseUrl: "https://models.invalid/v1",
      reasoning: true,
      input: id === "text-only" ? ["text"] : ["text", "image"],
      contextWindow: 32768,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
});
function script(steps: Array<[string | undefined, Record<string, unknown>?]>) {
  fake.stream.mockImplementation((target: Model<"openai-completions">) => {
    const step = steps.shift();
    if (!step) throw new Error("Unexpected model call");
    return response(target, step[0], step[1]);
  });
}
it.each(["missing", "text-only", "wrong-provider", "implicit-key"])(
  "rejects invalid computer config: %s without model calls",
  async (variant) => {
    const input = request();
    if (variant === "wrong-provider") input.computerModel!.provider = "other";
    else if (variant === "implicit-key") input.computerModel!.apiKey = undefined;
    else input.computerModel!.id = variant;
    await expect(run(input)).rejects.toThrow(/Computer model/);
    expect(fake.stream).not.toHaveBeenCalled();
    expect(input.executeTool).not.toHaveBeenCalled();
  },
);
it.each([false, true])(
  "switches Claude/Codex roles with isolated auth, endpoints, effort and billing (reverse=%s)",
  async (reverse) => {
    const input = crossProviderRequest(reverse);
    const mainObserver = { beforeCall: vi.fn(async () => "main-reservation"), afterCall: vi.fn() };
    const computerObserver = {
      beforeCall: vi.fn(async () => "computer-reservation"),
      afterCall: vi.fn(),
    };
    input.model = { ...input.model, contextWindow: 64000, callObserver: mainObserver };
    input.computerModel = {
      ...input.computerModel!,
      contextWindow: 32000,
      callObserver: computerObserver,
    };
    script([
      ["enter_computer_mode", { goal: "Click" }],
      ["browser_act", { actions: [{ kind: "click", ref: "button-1" }] }],
      ["leave_computer_mode", { summary: "Clicked" }],
      [undefined],
    ]);
    await run(input);
    expect(fake.stream.mock.calls.map((c) => c[0].contextWindow)).toEqual([
      64000, 32000, 32000, 64000,
    ]);
    for (const [observer, config, reservation] of [
      [mainObserver, input.model, "main-reservation"],
      [computerObserver, input.computerModel, "computer-reservation"],
    ] as const) {
      expect(observer.beforeCall).toHaveBeenCalledTimes(2);
      expect(observer.beforeCall).toHaveBeenCalledWith(
        expect.objectContaining({ provider: config.provider, modelId: config.id }),
      );
      expect(observer.afterCall).toHaveBeenCalledTimes(2);
      expect(observer.afterCall).toHaveBeenCalledWith(
        reservation,
        expect.objectContaining({ inputTokens: 4, outputTokens: 2 }),
      );
    }
    const configs = [input.model, input.computerModel!, input.computerModel!, input.model];
    expect(
      fake.stream.mock.calls.map((c) => [c[0].provider, c[0].id, c[2].apiKey, c[2].reasoning]),
    ).toEqual(
      configs.map((c) => [
        c.provider,
        c.id,
        c.oauth?.credential.access ?? c.apiKey,
        c.thinkingLevel,
      ]),
    );
    expect(fake.stream.mock.calls.map((c) => c[0].baseUrl)).toEqual(
      configs.map((c) =>
        c.provider === "anthropic" ? "https://claude.invalid" : "https://codex.invalid",
      ),
    );
    expect(input.onModelChange).toHaveBeenNthCalledWith(
      1,
      input.computerModel!.provider,
      input.computerModel!.id,
      true,
    );
    expect(input.onModelChange).toHaveBeenNthCalledWith(
      2,
      input.model.provider,
      input.model.id,
      false,
    );
    expect(input.executeTool).toHaveBeenCalledTimes(1);
  },
);
it("enters the configured computer target after a different-provider main fallback", async () => {
  const input = crossProviderRequest();
  input.fallbackModels = [{ provider: "test", id: "backup", connectionId: "backup-account" }];
  input.resolveFallbackModel = vi.fn(async (provider, id, connectionId) => ({
    provider,
    id,
    connectionId,
    apiKey: "backup-key",
  }));
  script([
    ["!error"],
    ["enter_computer_mode", { goal: "Click" }],
    ["leave_computer_mode", { summary: "Done" }],
    [undefined],
  ]);
  await run(input);
  expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual(["claude", "backup", "gpt", "backup"]);
});
it("never uses main fallbacks when the computer target fails", async () => {
  const input = request();
  input.fallbackModels = [{ provider: "test", id: "backup" }];
  input.resolveFallbackModel = vi.fn(async (provider, id) => ({
    provider,
    id,
    apiKey: "fake-key",
  }));
  script([["enter_computer_mode", { goal: "Click" }], ["!error"]]);
  await expect(run(input)).rejects.toThrow();
  expect(input.resolveFallbackModel).not.toHaveBeenCalled();
  expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual(["main", "computer"]);
});
it("returns to the selected main fallback rather than retrying the failed primary", async () => {
  const input = request();
  input.fallbackModels = [{ provider: "test", id: "backup" }];
  input.resolveFallbackModel = async (provider, id) => ({
    provider,
    id,
    apiKey: "fake-key",
    thinkingLevel: "high",
  });
  script([
    ["!error"],
    ["enter_computer_mode", { goal: "Click" }],
    ["leave_computer_mode", { summary: "Done" }],
    [undefined],
  ]);
  await run(input);
  expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual([
    "main",
    "backup",
    "computer",
    "backup",
  ]);
});
it("keeps the default unset tool surface and prompt unchanged", async () => {
  const input = request();
  input.computerModel = undefined;
  script([["browser_act", { actions: [{ kind: "click", ref: "button-1" }] }], [undefined]]);
  await run(input);
  expect(input.executeTool).toHaveBeenCalledTimes(1);
  expect(getCurrentTools(fake.stream.mock.calls[0]![1].messages).map((t) => t.name)).not.toContain(
    "enter_computer_mode",
  );
});
it("auto-enters on a direct screen tool call even when main and computer are the same model", async () => {
  const input = request();
  input.computerModel!.id = "main";
  script([
    ["browser_act", { actions: [{ kind: "click", ref: "button-1" }] }],
    ["leave_computer_mode", { summary: "Done" }],
    [undefined],
  ]);
  await run(input);
  expect(input.executeTool).toHaveBeenCalledTimes(1);
  // The call dispatched on the computer target (effort medium) after auto-entry, so the
  // main model never had to spend a turn calling enter_computer_mode at high effort.
  expect(fake.stream.mock.calls.map((c) => c[2].reasoning)).toEqual(["high", "medium", "high"]);
});
it.each([false, true])(
  "resumes cross-provider takeover without repeating it (reverse=%s)",
  async (reverse) => {
    const input = crossProviderRequest(reverse);
    let checkpoint = "";
    input.onCheckpoint = async (capture) => {
      checkpoint = capture();
    };
    script([
      ["enter_computer_mode", { goal: "Sign in" }],
      ["request_takeover", { reason: "Sign in" }],
    ]);
    expect(await run(input)).toContainEqual(expect.objectContaining({ type: "takeover" }));
    const resumed = {
      ...input,
      turnCheckpoint: checkpoint,
      resumeToolResult: { content: [{ type: "text" as const, text: "Signed in" }] },
      resolveModel: async (provider: string, id: string) => ({ provider, id, apiKey: "fresh-key" }),
    };
    fake.stream.mockReset();
    script([["leave_computer_mode", { summary: "Signed in" }], [undefined]]);
    const events = await run(resumed);
    expect(events.some((e) => e.type === "takeover")).toBe(false);
    expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual([
      input.computerModel!.id,
      input.model.id,
    ]);
    expect(input.executeTool).not.toHaveBeenCalled();
  },
);
it.each(["missing", "wrong-account", "changed-auth"])(
  "fails closed on cross-provider resume when the target is %s",
  async (variant) => {
    const input = crossProviderRequest();
    let checkpoint = "";
    input.onCheckpoint = async (capture) => {
      checkpoint = capture();
    };
    script([
      ["enter_computer_mode", { goal: "Sign in" }],
      ["request_takeover", { reason: "Sign in" }],
    ]);
    await run(input);
    const resolve = input.resolveFallbackModel!;
    input.resolveFallbackModel = async (provider, id, connectionId) => {
      const target = await resolve(provider, id, connectionId);
      if (connectionId !== input.computerModel!.connectionId) return target;
      if (variant === "missing") throw new Error("Pinned connection unavailable");
      if (variant === "wrong-account") return { ...target, connectionId: "another-account" };
      return { ...target, oauth: undefined, apiKey: "unselected-key" };
    };
    fake.stream.mockReset();
    await expect(
      run({
        ...input,
        computerModel: undefined,
        turnCheckpoint: checkpoint,
        resumeToolResult: { content: [{ type: "text", text: "Signed in" }] },
      }),
    ).rejects.toThrow(/Pinned .*unavailable/);
    expect(fake.stream).not.toHaveBeenCalled();
    expect(input.executeTool).not.toHaveBeenCalled();
  },
);
it("rejects an unauthenticated cross-provider target without borrowing main tokens or backups", async () => {
  const input = crossProviderRequest();
  input.computerModel = { ...input.computerModel!, oauth: undefined };
  input.fallbackModels = [{ provider: "test", id: "backup" }];
  await expect(run(input)).rejects.toThrow(/authenticated configuration/);
  expect(fake.stream).not.toHaveBeenCalled();
  expect(input.resolveFallbackModel).not.toHaveBeenCalled();
});
it("cancellation in computer mode prevents further effects and model calls", async () => {
  const input = request();
  const controller = new AbortController();
  input.executeTool = vi.fn(async () => {
    controller.abort();
    return { ok: true };
  });
  script([
    ["enter_computer_mode", { goal: "Click" }],
    ["browser_act", { actions: [{ kind: "click", ref: "button-1" }] }],
  ]);
  await run(input, controller.signal).catch(() => undefined);
  expect(fake.stream).toHaveBeenCalledTimes(2);
  expect(input.executeTool).toHaveBeenCalledTimes(1);
});

it("auto-enters the user's own screen tools reached through use_tool", async () => {
  const input = request();
  input.tools = builtinAgentTools.filter((t) => t.name === "user_computer_observe");
  script([
    ["use_tool", { name: "user_computer_observe", arguments: { app: "Notes" } }],
    ["leave_computer_mode", { summary: "Done" }],
    [undefined],
  ]);
  await run(input);
  // The use_tool call to a computer tool auto-enters and runs, so no separate entry turn.
  expect(input.executeTool).toHaveBeenCalledTimes(1);
  expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual(["main", "computer", "main"]);
});
it("keeps the main model's own reasoning after computer work", async () => {
  const input = request();
  const steps: Array<[string | undefined, Record<string, unknown>?, string?]> = [
    ["enter_computer_mode", { goal: "Click" }, "main plan"],
    ["browser_act", { actions: [{ kind: "click", ref: "button-1" }] }, "computer plan"],
    ["leave_computer_mode", { summary: "Clicked" }],
    [undefined],
  ];
  const sent: string[][] = [];
  fake.stream.mockImplementation(
    (target: Model<"openai-completions">, context: { messages: AssistantMessage[] }) => {
      sent.push(
        context.messages.flatMap((message) =>
          message.role === "assistant"
            ? message.content.flatMap((part) => (part.type === "thinking" ? [part.thinking] : []))
            : [],
        ),
      );
      const [name, args, thinking] = steps.shift()!;
      return response(target, name, args, name, thinking);
    },
  );
  await run(input);
  expect(sent.at(-1)).toContain("main plan");
  expect(sent.at(-1)).not.toContain("computer plan");
});
it("finds screen tools only in computer mode", async () => {
  const input = request();
  input.tools = builtinAgentTools.filter((t) => ["open_path", "launch_app"].includes(t.name));
  script([
    ["find_tool", { query: "open a file" }],
    ["enter_computer_mode", { goal: "Open it" }],
    ["find_tool", { query: "open a file" }],
    ["leave_computer_mode", { summary: "Done" }],
    [undefined],
  ]);
  await run(input);
  const findResults = fake.stream.mock.calls
    .map(
      (c) =>
        (
          c[1] as {
            messages: Array<{ role: string; toolName?: string; content: Array<{ text?: string }> }>;
          }
        ).messages,
    )
    .at(-1)!
    .filter((message) => message.role === "toolResult" && message.toolName === "find_tool")
    .map((message) => message.content.map((part) => part.text ?? "").join(""));
  expect(findResults).toHaveLength(2);
  expect(findResults[0]).not.toContain("open_path");
  expect(findResults[1]).toContain("open_path");
});
it("switches main -> computer -> main before any GUI effect, preserving namespace and effort", async () => {
  const input = request();
  script([
    ["enter_computer_mode", { goal: "Click button" }],
    ["browser_act", { actions: [{ kind: "click", ref: "button-1" }] }],
    ["leave_computer_mode", { summary: "Clicked" }],
    [undefined],
  ]);
  await run(input);
  expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual([
    "main",
    "computer",
    "computer",
    "main",
  ]);
  expect(fake.stream.mock.calls.map((c) => c[2].reasoning)).toEqual([
    "high",
    "medium",
    "medium",
    "high",
  ]);
  const names = (ctx: TranscriptContext) => getCurrentTools(ctx.messages).map((t) => t.name);
  // The browser tools are offered in main mode so a direct call can auto-enter; the other
  // computer tools stay filtered there and appear only after the switch.
  expect(names(fake.stream.mock.calls[0]![1])).toContain("browser_act");
  expect(names(fake.stream.mock.calls[0]![1])).not.toContain("request_takeover");
  expect(names(fake.stream.mock.calls[1]![1])).toContain("browser_act");
  expect(names(fake.stream.mock.calls[1]![1])).toContain("request_takeover");
  expect(names(fake.stream.mock.calls[3]![1])).toContain("browser_act");
  expect(names(fake.stream.mock.calls[3]![1])).not.toContain("request_takeover");
  expect(input.executeTool).toHaveBeenCalledTimes(1);
  expect(vi.mocked(input.executeTool!).mock.calls[0]![2]).toBe('["pi-tool","main","browser_act"]');
});
it.each([false, true])(
  "restores cross-provider approved action once before inference (reverse=%s)",
  async (reverse) => {
    const input = crossProviderRequest(reverse);
    let checkpoint = "";
    let capture: (() => string) | undefined;
    let effects = 0;
    input.onCheckpoint = async (fn) => {
      capture = fn;
    };
    input.executeTool = vi.fn(async () => {
      checkpoint = capture!();
      return approvalPausedToolResult();
    });
    script([
      ["enter_computer_mode", { goal: "Click" }],
      ["browser_act", { actions: [{ kind: "click", ref: "button-1" }] }],
    ]);
    await run(input);
    expect(checkpoint).not.toContain("fake-key");
    expect(JSON.parse(checkpoint).computerMode.mode).toBe("computer");
    const resumed = {
      ...input,
      computerModel: undefined,
      turnCheckpoint: checkpoint,
      resolveModel: vi.fn(async (provider: string, id: string) => ({
        provider,
        id,
        apiKey: "fresh-key",
      })),
      executeTool: vi.fn(async () => {
        effects++;
        return { ok: true };
      }),
    };
    fake.stream.mockReset();
    script([["leave_computer_mode", { summary: "Clicked" }], [undefined]]);
    const implementation = fake.stream.getMockImplementation()!;
    fake.stream.mockImplementation((...args) => {
      expect(effects).toBe(1);
      return implementation(...args);
    });
    await run(resumed);
    expect(effects).toBe(1);
    expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual([
      input.computerModel!.id,
      input.model.id,
    ]);
    expect(vi.mocked(resumed.executeTool).mock.calls[0]?.slice(0, 4)).toEqual(
      vi.mocked(input.executeTool).mock.calls[0]?.slice(0, 4),
    );
  },
);
it("keeps the computer model's thinking when resuming an approval in computer mode", async () => {
  const input = request();
  let checkpoint = "";
  let capture: (() => string) | undefined;
  input.onCheckpoint = async (fn) => {
    capture = fn;
  };
  input.executeTool = vi.fn(async () => {
    checkpoint = capture!();
    return approvalPausedToolResult();
  });
  const steps: Array<[string, Record<string, unknown>]> = [
    ["enter_computer_mode", { goal: "Click" }],
    ["browser_act", { actions: [{ kind: "click", ref: "button-1" }] }],
  ];
  fake.stream.mockImplementation((target: Model<"openai-completions">) => {
    const [name, args] = steps.shift()!;
    const stream = response(target, name, args);
    if (name !== "browser_act") return stream;
    const reasoned = new AssistantMessageEventStream();
    void stream.result().then((message) => {
      message.content.unshift({
        type: "thinking",
        thinking: "Plan the click",
        thinkingSignature: "sig",
      });
      reasoned.push({ type: "done", reason: "toolUse", message });
      reasoned.end(message);
    });
    return reasoned;
  });
  await run(input);
  expect(JSON.parse(checkpoint).model).toBe("computer");
  fake.stream.mockReset();
  script([["leave_computer_mode", { summary: "Clicked" }], [undefined]]);
  await run({
    ...input,
    computerModel: undefined,
    turnCheckpoint: checkpoint,
    resolveModel: async (provider: string, id: string) => ({ provider, id, apiKey: "fresh-key" }),
    executeTool: vi.fn(async () => ({ ok: true })),
  });
  const [target, context] = fake.stream.mock.calls[0] as [
    Model<"openai-completions">,
    TranscriptContext,
  ];
  expect(target.id).toBe("computer");
  expect(
    context.messages.some(
      (message) =>
        message.role === "assistant" &&
        message.content.some(
          (part) => part.type === "thinking" && part.thinking === "Plan the click",
        ),
    ),
  ).toBe(true);
});

it("defines the mode switches the model sees", () => {
  const define = (mode: "main" | "computer") => {
    const { name, label, description, parameters } = computerTransitionTool(
      mode,
      () => {},
      new AbortController().signal,
    );
    return { name, label, description, parameters };
  };
  const text = (field: string) => ({
    type: "object",
    properties: { [field]: { type: "string", minLength: 1 } },
    required: [field],
    additionalProperties: false,
  });
  expect(define("main")).toEqual({
    name: "enter_computer_mode",
    label: "enter_computer_mode",
    description:
      "Hand off a concrete GUI goal to computer mode before any browser or desktop action. Call this alone; computer mode continues in the same run.",
    parameters: text("goal"),
  });
  expect(define("computer")).toEqual({
    name: "leave_computer_mode",
    label: "leave_computer_mode",
    description:
      "Finish computer work and return a summary to the main model in this same run. Call this alone.",
    parameters: text("summary"),
  });
});

it("auto-enters computer mode for a use_tool call to a computer tool outside it", async () => {
  const input = request();
  input.tools = builtinAgentTools.filter((t) => ["open_path", "launch_app"].includes(t.name));
  const toolResults: string[] = [];
  const toolEvents: Array<{ name: string }> = [];
  fake.stream.mockImplementation(
    (target: Model<"openai-completions">, context: TranscriptContext) => {
      toolResults.push(
        ...context.messages
          .filter((message) => message.role === "toolResult")
          .flatMap((message) =>
            message.content.map((part) => (part.type === "text" ? part.text : "")),
          ),
      );
      const step = fake.stream.mock.calls.length;
      if (step === 1)
        return response(target, "use_tool", {
          name: "open_path",
          arguments: { path: "https://example.com" },
        });
      return response(target, undefined);
    },
  );
  const events: Array<{ type: string; name?: string }> = [];
  for await (const event of new PiAgentRuntime().run(input, {
    signal: new AbortController().signal,
  }))
    events.push(event as { type: string; name?: string });
  for (const event of events) if (event.type === "tool") toolEvents.push(event as { name: string });

  // The use_tool call to a computer tool auto-enters and runs the real tool in the same
  // turn, so the model has to spend no extra turn calling enter_computer_mode.
  expect(input.executeTool).toHaveBeenCalledTimes(1);
  expect(toolResults).toContainEqual(expect.stringContaining('{"ok":true}'));
  expect(toolEvents.map((event) => event.name)).toEqual(["open_path"]);
});

it("leaves a tool trace for a use_tool computer call that auto-enters and runs", async () => {
  const input = request();
  input.tools = builtinAgentTools.filter((t) => ["open_path", "launch_app"].includes(t.name));
  fake.stream.mockImplementation(
    (target: Model<"openai-completions">, _context: TranscriptContext) => {
      if (fake.stream.mock.calls.length === 1)
        return response(target, "use_tool", {
          name: "open_path",
          arguments: { path: "https://example.com" },
        });
      return response(target, undefined);
    },
  );
  const events = await run(input);
  const toolEvents = events.filter(
    (event) => (event as { type: string }).type === "tool",
  ) as Array<{ name: string; args: Record<string, unknown> }>;

  // The call auto-entered and ran the real tool, leaving exactly one trace named for it.
  expect(toolEvents).toHaveLength(1);
  const [ran] = toolEvents;
  expect(ran).toMatchObject({ name: "open_path", args: { path: "https://example.com" } });
  expect(describeToolActivity(ran?.name ?? "", ran?.args)).toBe("Opening https://example.com");
  expect(input.executeTool).toHaveBeenCalledTimes(1);
});

it("keeps the plain not-found message for a non-computer tool", async () => {
  const input = request();
  input.tools = builtinAgentTools.filter((t) => ["open_path", "launch_app"].includes(t.name));
  const toolResults: string[] = [];
  fake.stream.mockImplementation(
    (target: Model<"openai-completions">, context: TranscriptContext) => {
      toolResults.push(
        ...context.messages
          .filter((message) => message.role === "toolResult")
          .flatMap((message) =>
            message.content.map((part) => (part.type === "text" ? part.text : "")),
          ),
      );
      if (fake.stream.mock.calls.length === 1)
        return response(target, "use_tool", { name: "not_a_real_tool", arguments: {} });
      return response(target, undefined);
    },
  );
  await run(input);
  expect(
    toolResults.some((text) => text.includes("not_a_real_tool is not available. Use a name")),
  ).toBe(true);
});

// fix4-2 (G4): a direct browser/screen tool call in main mode auto-enters computer mode
// and re-dispatches with the original arguments, proven with a stubbed `streamFn` and a
// mock `executeTool` — no live browser, no pi-core cooperation.
describe("auto-enter for a direct browser tool call", () => {
  const browserTools = ["browser_navigate", "browser_snapshot", "browser_act"];

  function browserRequest(): AgentRunRequest {
    const input = request();
    input.tools = builtinAgentTools.filter((t) =>
      [...browserTools, "enter_computer_mode", "request_takeover"].includes(t.name),
    );
    input.executeTool = vi.fn(async () => ({
      title: "Example Domain",
      url: "https://example.com",
    }));
    input.onModelChange = vi.fn(async () => {});
    return input;
  }

  // A single assistant message carrying every call: one parallel batch when no tool is
  // sequential, one sequential batch otherwise.
  function batch(
    target: Model<"openai-completions">,
    calls: Array<[string, Record<string, unknown>]>,
  ) {
    const message: AssistantMessage = {
      role: "assistant",
      api: target.api,
      provider: target.provider,
      model: target.id,
      content: calls.map(([name, arguments_], index) => ({
        type: "toolCall" as const,
        id: `${name}-${index}`,
        name,
        arguments: arguments_ as ToolCall["arguments"],
      })),
      stopReason: "toolUse",
      timestamp: 1,
      usage: {
        input: 4,
        output: 2,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 6,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = new AssistantMessageEventStream();
    stream.push({ type: "done", reason: "toolUse", message });
    stream.end(message);
    return stream;
  }

  function toolResultsOf(context: TranscriptContext): string[] {
    return context.messages
      .filter((message) => message.role === "toolResult")
      .flatMap((message) => message.content.map((part) => (part.type === "text" ? part.text : "")));
  }

  function offeredNames(callIndex: number): string[] {
    return getCurrentTools(fake.stream.mock.calls[callIndex]![1].messages).map((t) => t.name);
  }

  // Assertions 1–3: entry, re-dispatch exactly once with the original args, real result.
  it("enters computer mode and re-dispatches the same call with unchanged args", async () => {
    const input = browserRequest();
    const args = { url: "https://example.com" };
    script([["browser_navigate", args], [undefined]]);
    await run(input);

    // 1. Entry: onModelChange fired with the computer model; the next request offers the
    // full computer tool list (request_takeover is filtered in main mode).
    expect(input.onModelChange).toHaveBeenCalledWith(
      input.computerModel!.provider,
      input.computerModel!.id,
      true,
    );
    expect(offeredNames(1)).toContain("request_takeover");

    // 2. Re-dispatch exactly once, with the original args and a provided executionId.
    expect(input.executeTool).toHaveBeenCalledTimes(1);
    const [name, dispatchedArgs, executionId] = vi.mocked(input.executeTool!).mock.calls[0]!;
    expect(name).toBe("browser_navigate");
    expect(dispatchedArgs).toEqual(args);
    expect(typeof executionId).toBe("string");
    expect(executionId).toContain("browser_navigate");

    // 3. The real result reaches the model, not the miss or the rejection text.
    const results = toolResultsOf(fake.stream.mock.calls.at(-1)![1]);
    expect(results.some((text) => text.includes("Example Domain"))).toBe(true);
    expect(results.some((text) => text.includes("Tool browser_navigate not found"))).toBe(false);
    expect(results.some((text) => text.includes("needs computer mode"))).toBe(false);
  });

  // B1 regression: a leave_computer_mode returns the live mode to main, so a later direct
  // browser call must auto-enter AGAIN. A cached entry flag would swallow that second entry.
  it("re-enters computer mode after an explicit leave, then a direct browser call", async () => {
    const input = browserRequest();
    script([
      ["browser_navigate", { url: "https://first.example" }],
      ["leave_computer_mode", { summary: "Done" }],
      ["browser_navigate", { url: "https://second.example" }],
      [undefined],
    ]);
    await run(input);

    expect(input.onModelChange).toHaveBeenCalledTimes(3);
    const entries = vi
      .mocked(input.onModelChange!)
      .mock.calls.filter((call) => call[1] === input.computerModel!.id && call[2] === true);
    expect(entries).toHaveLength(2);
    for (const call of entries)
      expect(call).toEqual([input.computerModel!.provider, input.computerModel!.id, true]);
    expect(input.executeTool).toHaveBeenCalledTimes(2);
    const results = toolResultsOf(fake.stream.mock.calls.at(-1)![1]);
    expect(results.some((text) => text.includes("Example Domain"))).toBe(true);
  });

  // Assertion 4: no-computer negative. Without a computer target the browser tool is a plain
  // offered tool, so the call runs once with no entry and no miss.
  it("runs a browser tool once, with no entry, when no computer is configured", async () => {
    const input = browserRequest();
    input.computerModel = undefined;
    script([["browser_navigate", { url: "https://example.com" }], [undefined]]);
    await run(input);
    expect(input.onModelChange).not.toHaveBeenCalled();
    expect(input.executeTool).toHaveBeenCalledTimes(1);
    expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual(["main", "main"]);
    const results = toolResultsOf(fake.stream.mock.calls.at(-1)![1]);
    expect(results.some((text) => text.includes("Example Domain"))).toBe(true);
  });

  // Assertion 5: unknown-tool negative keeps pi-core's own not-found message.
  it("keeps pi-core's not-found for an unknown non-computer tool", async () => {
    const input = browserRequest();
    script([["nope_tool", {}], [undefined]]);
    await run(input);
    const results = toolResultsOf(fake.stream.mock.calls.at(-1)![1]);
    expect(results.some((text) => text.includes("Tool nope_tool not found"))).toBe(true);
    expect(input.executeTool).not.toHaveBeenCalled();
    expect(input.onModelChange).not.toHaveBeenCalled();
  });

  // Assertion 7: one batch with two browser calls enters once and dispatches both.
  it("enters once for a parallel browser_navigate + browser_snapshot batch", async () => {
    const input = browserRequest();
    const navArgs = { url: "https://example.com" };
    const snapArgs = { query: "login" };
    const dispatched: Array<[string, Record<string, unknown>]> = [];
    input.executeTool = vi.fn(async (name, args) => {
      dispatched.push([name, args as Record<string, unknown>]);
      return { ok: true, name };
    });
    fake.stream.mockImplementation((target: Model<"openai-completions">) =>
      fake.stream.mock.calls.length === 1
        ? batch(target, [
            ["browser_navigate", navArgs],
            ["browser_snapshot", snapArgs],
          ])
        : response(target, undefined),
    );
    await run(input);

    // One transition for the batch; both calls dispatched with their original args.
    expect(input.onModelChange).toHaveBeenCalledTimes(1);
    expect(input.onModelChange).toHaveBeenCalledWith(
      input.computerModel!.provider,
      input.computerModel!.id,
      true,
    );
    expect(dispatched.map(([name]) => name).sort()).toEqual([
      "browser_navigate",
      "browser_snapshot",
    ]);
    expect(dispatched.find(([name]) => name === "browser_navigate")?.[1]).toEqual(navArgs);
    expect(dispatched.find(([name]) => name === "browser_snapshot")?.[1]).toEqual(snapArgs);
  });

  // SF1 regression: a batch carrying a browser call (auto-enters) AND enter_computer_mode in the
  // same turn must switch once, not twice. The explicit tool's transition is a no-op because the
  // live mode already equals its target.
  it("enters once when a batch pairs a browser call with enter_computer_mode", async () => {
    const input = browserRequest();
    fake.stream.mockImplementation((target: Model<"openai-completions">) =>
      fake.stream.mock.calls.length === 1
        ? batch(target, [
            ["browser_navigate", { url: "https://example.com" }],
            ["enter_computer_mode", { goal: "Browse" }],
          ])
        : response(target, undefined),
    );
    await run(input);

    expect(input.onModelChange).toHaveBeenCalledTimes(1);
    expect(input.onModelChange).toHaveBeenCalledWith(
      input.computerModel!.provider,
      input.computerModel!.id,
      true,
    );
    expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual(["main", "computer"]);
    expect(offeredNames(1)).toContain("request_takeover");
  });

  // Assertion 9: the next provider request uses the computer model and full tool list.
  it("after auto-enter the next provider request uses the computer model and full tools", async () => {
    const input = browserRequest();
    script([["browser_navigate", { url: "https://example.com" }], [undefined]]);
    await run(input);
    expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual(["main", "computer"]);
    expect(offeredNames(1)).toEqual(expect.arrayContaining([...browserTools, "request_takeover"]));
  });

  // Assertion 10: a failed entry is cached; a second browser call reuses it, no re-provision.
  it("caches a failed entry for the run without a second provisioning attempt", async () => {
    const input = browserRequest();
    // The entry transition rejects (e.g. provisioning denied); a second browser call in the
    // SAME run must return the cached error rather than trying to provision again.
    input.onModelChange = vi.fn(async () => {
      throw new Error("provision denied");
    });
    fake.stream.mockImplementation((target: Model<"openai-completions">) =>
      fake.stream.mock.calls.length === 1
        ? batch(target, [
            ["browser_navigate", { url: "https://a.example" }],
            ["browser_navigate", { url: "https://b.example" }],
          ])
        : response(target, undefined),
    );
    await run(input);
    // One transition attempt total; the tool never dispatched; both calls got the error.
    expect(input.onModelChange).toHaveBeenCalledTimes(1);
    expect(input.executeTool).not.toHaveBeenCalled();
    const results = toolResultsOf(fake.stream.mock.calls.at(-1)![1]);
    const actionable = results.filter((text) =>
      text.includes("Computer mode could not start (provision denied)."),
    );
    expect(actionable).toHaveLength(2);
  });

  // Assertion 11: invalid args fail validation before the guard, so no entry.
  it("bad args never trigger entry; validation fails first", async () => {
    const input = browserRequest();
    // browser_navigate requires `url`; an empty object fails pi-core argument validation,
    // which runs before the execute guard.
    script([["browser_navigate", {}], [undefined]]);
    await run(input);
    expect(input.onModelChange).not.toHaveBeenCalled();
    expect(input.executeTool).not.toHaveBeenCalled();
  });

  // Assertion 8: a saved computer-mode turn resumes and its pending browser call runs
  // WITHOUT a second entry — restore already applied the mode, so auto-enter is a no-op.
  it("restores a computer-mode turn without a second entry for its pending browser call", async () => {
    const input = browserRequest();
    // ask_user pauses the turn mid computer mode so the checkpoint saves mode "computer".
    input.tools = builtinAgentTools.filter((t) =>
      [...browserTools, "enter_computer_mode", "request_takeover", "ask_user"].includes(t.name),
    );
    const capture: { fn?: () => string } = {};
    input.onCheckpoint = vi.fn(async (fn) => {
      capture.fn = fn;
    });
    // Enter computer mode, then pause on a question while in computer mode.
    fake.stream.mockImplementation((target: Model<"openai-completions">) => {
      const step = fake.stream.mock.calls.length;
      if (step === 1) return response(target, "enter_computer_mode", { goal: "gen" });
      return response(target, "ask_user", { question: "Which?", options: ["A", "B"] });
    });
    await run(input);
    const checkpoint = capture.fn!();
    expect(JSON.parse(checkpoint).computerMode.mode).toBe("computer");

    fake.stream.mockReset();
    // The resumed run answers the question, then calls a browser tool while already in mode.
    fake.stream.mockImplementation((target: Model<"openai-completions">) => {
      const step = fake.stream.mock.calls.length;
      if (step === 1) return response(target, "browser_navigate", { url: "https://example.com" });
      return response(target, undefined);
    });
    const resumed: AgentRunRequest = {
      ...input,
      computerModel: undefined,
      turnCheckpoint: checkpoint,
      resumeToolResult: { content: [{ type: "text", text: "A" }] },
      resolveModel: vi.fn(async (provider: string, id: string) => ({ provider, id, apiKey: "x" })),
      resolveFallbackModel: vi.fn(async (provider: string, id: string) => ({
        provider,
        id,
        apiKey: "x",
      })),
      executeTool: vi.fn(async () => ({ title: "Example Domain" })),
      onModelChange: vi.fn(async () => {}),
    };
    await run(resumed, new AbortController().signal);

    // The restore announces the saved computer model exactly once (its own onModelChange at
    // startup); the pending browser call adds NO entry transition, so the count stays at one.
    const entries = vi.mocked(resumed.onModelChange!).mock.calls.filter((call) => call[2] === true);
    expect(entries).toHaveLength(1);
    expect(vi.mocked(resumed.onModelChange!).mock.calls).toHaveLength(1);
    expect(resumed.executeTool).toHaveBeenCalledTimes(1);
    expect(fake.stream.mock.calls.map((c) => c[0].id)).toEqual(["computer", "computer"]);
  });

  // Assertion 12: with the rollback flag off, the old surface and the old miss return.
  it("with AUTO_ENTER_COMPUTER off, browser tools stay filtered and a direct call misses", async () => {
    vi.stubEnv("AUTO_ENTER_COMPUTER", "0");
    try {
      const input = browserRequest();
      script([["browser_navigate", { url: "https://example.com" }], [undefined]]);
      await run(input);
      // The pre-fix surface: browser tools are not offered in main mode.
      expect(offeredNames(0)).not.toContain("browser_navigate");
      expect(input.executeTool).not.toHaveBeenCalled();
      expect(input.onModelChange).not.toHaveBeenCalled();
      const results = toolResultsOf(fake.stream.mock.calls.at(-1)![1]);
      expect(results.some((text) => text.includes("Tool browser_navigate not found"))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
it("logs the resolved computer model and offered tools once per run", async () => {
  const sink = createTestSink();
  installLogger(createLogger({ service: "test", sinks: [sink], level: "debug" }));
  const input = request();
  script([
    ["enter_computer_mode", { goal: "Click" }],
    ["leave_computer_mode", { summary: "Done" }],
    [undefined],
  ]);
  await run(input);
  const assembly = sink.events.filter((event) => event.message === "Pi run tool assembly");
  expect(assembly).toHaveLength(1);
  expect(assembly[0]).toMatchObject({
    runId: "mode-run",
    mode: "main",
    computerConfigured: true,
    computerModel: "test/computer",
    // The browser/screen tools are offered in main mode now, so a direct call can auto-enter.
    computerToolsOffered: true,
  });
  installLogger(createLogger({ service: "test", level: "off", sinks: [] }));
});
