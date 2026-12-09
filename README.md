<p align="center">
  <img src="./apps/web/public/ocelot.svg" alt="Ocelot" width="96">
</p>

<h1 align="center">Ocelot</h1>

<p align="center"><strong>Agents that run on your metal.</strong></p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-f97316.svg" alt="License: Apache 2.0"></a>
  <img src="https://img.shields.io/badge/run_on-your_metal-0ea5e9.svg" alt="Runs on your metal">
  <img src="https://img.shields.io/badge/Node-%5E22%20%7C%20%5E24%20%7C%2026-339933.svg" alt="Node">
  <img src="https://img.shields.io/badge/pnpm-9.15-F69220.svg" alt="pnpm">
  <img src="https://img.shields.io/badge/Postgres-18-336791.svg" alt="Postgres 18">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6.svg" alt="TypeScript">
</p>

<p align="center">
  <img src="./docs/ocelot-starsky.png" alt="Ocelot under the stars" width="100%">
</p>

<p align="center"><em>Your model. Your computer. Your control.</em></p>

Most agent products are a chat box you rent from someone else: their model, their computer, their memory, their bill. Ocelot is the opposite shape. The entire stack, in a repo you can run. Your model keys. Your sandboxes. Your database. Your phone.

Bring your own model, bring your own computer, or run the whole thing on a laptop with Postgres in Docker. Nothing about the product assumes you are someone else's tenant.

## Demo

35-second tour: browser operation, live thinking state, optimistic send, model resolution, and the 2,510-test eval harness.

[▶ Watch the Ocelot demo](docs/demo.mp4)

## How it hangs together

```mermaid
flowchart TB
    subgraph Surfaces["Your surfaces"]
        Phone["Phone<br>Expo · iOS + Android"]
        Desktop["Desktop<br>Electron"]
        Web["Web<br>apps/web"]
        Chat["Chat<br>Slack · Telegram · WhatsApp · iMessage"]
    end
    API["apps/api<br>ORPC endpoints"]
    Worker["apps/worker<br>background runs"]
    Core["packages/core<br>threads · runs · approvals"]
    Adapters["packages/adapters<br>models · computers · chat"]
    DB["packages/db<br>Prisma + Postgres 18"]
    Memory["packages/memory<br>recall over time"]
    Supervisor["supervisor<br>computer sandboxes"]
    Computer["Computer<br>the agent sees and controls"]

    Phone --> API
    Desktop --> API
    Web --> API
    Chat --> API
    API --> Core
    API --> Adapters
    Worker --> Core
    Worker --> Adapters
    Core --> DB
    Adapters --> DB
    Adapters --> Memory
    Adapters --> Supervisor
    Supervisor --> Computer

    classDef surface fill:#fff7ed,stroke:#f97316,stroke-width:2px,color:#7c2d12
    classDef api fill:#eff6ff,stroke:#2563eb,stroke-width:2px,color:#1e3a8a
    classDef pkg fill:#f5f3ff,stroke:#7c3aed,stroke-width:2px,color:#4c1d95
    classDef data fill:#ecfdf5,stroke:#059669,stroke-width:2px,color:#064e3b
    classDef comp fill:#fdf2f8,stroke:#db2777,stroke-width:2px,color:#831843
    class Phone,Desktop,Web,Chat surface
    class API,Worker api
    class Core,Adapters pkg
    class DB,Memory data
    class Supervisor,Computer comp
```

One API, four surfaces, no feature forks. Your agent does not live in a browser tab. It answers in Slack, keeps working in the background while your laptop is shut, and shows the same thread wherever you open it.

## How a run works

```mermaid
flowchart LR
    You["You<br>send a message"] --> Think["Model thinks<br>DeepSeek · GLM · any provider"]
    Think --> Act["Tools act<br>browse · run · edit"]
    Act --> See["Computer screen<br>live view"]
    See --> Think
    Act --> Gate["Approval gate<br>big moves only"]
    Gate --> Done["Done<br>answer, steps, files"]
    Think --> Done

    classDef you fill:#fff7ed,stroke:#f97316,stroke-width:2px,color:#7c2d12
    classDef brain fill:#f5f3ff,stroke:#7c3aed,stroke-width:2px,color:#4c1d95
    classDef act fill:#eff6ff,stroke:#2563eb,stroke-width:2px,color:#1e3a8a
    classDef screen fill:#fdf2f8,stroke:#db2777,stroke-width:2px,color:#831843
    classDef gate fill:#fefce8,stroke:#ca8a04,stroke-width:2px,color:#713f12
    classDef done fill:#ecfdf5,stroke:#059669,stroke-width:2px,color:#064e3b
    class You you
    class Think brain
    class Act act
    class See screen
    class Gate gate
    class Done done
```

The model thinks, acts through tools, and watches the computer screen it controls. You see the thinking and every step as it happens, and anything consequential waits for your approval first.

## What I changed vs upstream Rakazo

Ocelot started as a fork of [elie222/rakazo](https://github.com/elie222/rakazo). I rebuilt three things on the fork:

- **Model resolution prefers the configured connection.** The agent uses the model connection you set up, instead of falling back silently to something else.
- **Optimistic send.** Messages appear instantly while the run works in the background, so the chat never feels stuck waiting.
- **Thinking state, surfaced.** You see the agent Working or Thinking with elapsed time, instead of a silent wait.

## Evaluation

- A 2,510-test web suite covers the app, plus Playwright end to end checks (24 of 24 passing).
- Shown at the Anurag University college showcase on Nov 27, 2026. The evaluators asked for a follow-up the next morning.
- Live demo is down right now while the hosting tunnel is being reconfigured. The app runs locally with the steps below.

---

## Windows into the same brain

| Surface | What it gives you |
|---|---|
| **Web** (`apps/web`) | The full workspace — threads, runs, approvals, files |
| **Desktop** (`apps/desktop`) | Electron, auto-updating, native shell around the same app |
| **Phone** (`apps/mobile`) | Expo client for iOS and Android |
| **Chat** (`packages/adapters`) | Slack, Telegram, WhatsApp and iMessage, as first-class transport |

## What makes it different

**The computer is pluggable, not implied.** Agents need somewhere to run. Ocelot treats that as an interface: Boxd, Boat, E2B desktops, Aliyun ECS/AppStream, or a local Docker sandbox. Swap the provider, keep the agent. Nothing is welded to one vendor's VM.

**Approval is architecture, not a checkbox.** Every consequential action can route through `action-approval`. There is an effect-key system so a retried action can't be double-applied, agent verification, and an explicit AI-consent layer with an audit trail. Content can be encrypted with your own KMS keys. Read [`docs/approvals.md`](docs/approvals.md) and [`docs/agent-verification.md`](docs/agent-verification.md). The thinking is documented, not buried.

**It is actually operable.** Not "works on my machine". There are forty-odd operator docs covering production deploys, backups, observability, secret managers (Infisical), fleet management, restricted networks, and upgrading. That is the difference between a demo and something you can leave running on a Tuesday night.

## What this fork adds

On top of the upstream platform, Ocelot adds three things that change how it feels to use:

- **Your configured model wins.** Model resolution prefers the connection you set up, so the bot runs on the model you chose.
- **Optimistic send.** Your message appears the moment you send it, instead of waiting for the round trip.
- **Thinking, out in the open.** A live thinking state with an elapsed timer, a steps panel that stays collapsed until you tap it, and the computer screen docked beside the chat. You can watch the agent work, resize the screen with a drag handle, and minimize it instead of losing it.

## Sixty seconds to running

Needs Node `^22.22.2 || ^24.0.0 || >=26.0.0` and pnpm `9.15.0` (via corepack), plus Postgres.

```bash
corepack enable
pnpm install
cp .env.example .env      # DATABASE_URL, BETTER_AUTH_SECRET (32+ chars), BETTER_AUTH_URL
pnpm db:generate
pnpm db:migrate
pnpm dev                  # web + api + worker, together
```

`pnpm dev` runs `scripts/dev.mjs`, which starts the web client, API and worker in one go.

## Bring your own everything

| Layer | Options |
|---|---|
| **Models** | Any provider you configure — keys stay yours (`docs/self-host-models.md`) |
| **Computers** | Boxd · Boat · E2B · Aliyun ECS / AppStream · local Docker |
| **Chat** | Slack · Telegram · WhatsApp · iMessage |
| **Integration** | Composio, plus a plugin system (`docs/build-a-plugin.md`) |
| **Secrets** | `.env`, or Infisical (`docs/infisical-secrets.md`) |

## Beyond the chat loop

`docs/` reads like the product itself: **memory** that persists across sessions, **routines** for scheduled work, **skills** and **plugins** to extend the agent, **spaces** and **groups** for multi-agent and multi-human setups, **voice and calls**, **fleet management** for running many agents, and **import-an-agent** for bringing one over from elsewhere.

## Scripts

| Command | Does |
|---|---|
| `pnpm dev` | Web + API + worker via `scripts/dev.mjs` |
| `pnpm build` | Turbo build across the workspace |
| `pnpm check` | Type and lint checks |
| `pnpm test` | Unit tests (node:test + vitest) |
| `pnpm test:integration`, `pnpm test:e2e` | Harness-driven suites |
| `pnpm db:generate`, `pnpm db:migrate` | Prisma generate / migrate |
| `pnpm sandbox:build` | Build the local computer sandbox image |

## Where to read next

Start with [`docs/getting-started.md`](docs/getting-started.md), then [`docs/computer.md`](docs/computer.md) for the sandbox model and [`docs/self-host-production.md`](docs/self-host-production.md) when you're ready to make it permanent.

---

## Built on Rakazo

Ocelot is built on the open-source [Rakazo](https://github.com/elie222/rakazo) platform, forked and rebranded under the Apache License 2.0. The upstream work is credited in [`NOTICE`](NOTICE), and the changes this fork makes are listed in [`OCELOT.md`](OCELOT.md).

Apache License 2.0 — see [`LICENSE`](LICENSE), [`NOTICE`](NOTICE) and [`OCELOT.md`](OCELOT.md).
