# AGENTS.md — `dsh-tavern-group-dm` Technical & AI Reference

This document contains the engineering architecture, host/client interfaces, token budgets, isolation invariants, and test workflows for **DSH Tavern Group DM (`dsh-tavern-group-dm`)**, intended for AI agents and maintainers.

For end-user installation and plain-language usage, see [README.md](./README.md) (繁體中文) or [README.zh-CN.md](./README.zh-CN.md) (简体中文).

---

## 1. Architecture & Runtime Overview

- **Host Target**: DSH Tavern v3.6+ native plugin system (Cordis `apply(ctx)` lifecycle, RPC endpoints, event hooks).
- **Runtime**: Pure Node.js ESM (`type: "module"`), **zero external npm dependencies** (`node:test` for tests).
- **Core Separation**: Narrative orchestration (Main Agent / DM) is decoupled from character cognition (each character card runs as an independent persistent `tavern.member` subagent).

```mermaid
flowchart LR
  Player["Player Input"] --> DM["Main Agent (DM Orchestrator)"]
  DM -->|"consult_characters (parallel wake)"| Pool["Actor Subagent Pool (tavern.member)"]

  subgraph Isolation["Strict Cognitive Isolation & Context"]
    direction TB
    A1["Actor A Subagent (witnessedTurns + private notes)"]
    A2["Actor B Subagent (custom model + L0 cache prefix)"]
    Lore["read_own_lore (on-demand retrieval)"]
    A1 --> Lore
    A2 --> Lore
  end

  Pool --> Isolation
  Isolation -->|"inner_thought, emotion, draft action/dialogue, exit intent"| DM

  DM -->|"fused prose or bubbles tags"| Render["Frontend Render + Collapsible Receipts"]
  Render -->|"onTurnSettled"| Settle["Commit witnessedTurns & receipts"]
  Settle -->|"at offscreen interval (phase: 'after')"| Offscreen["Offscreen Engine (offscreen-engine.mjs)"]
  Offscreen -->|"emit guideSource (interrupt_hook)"| DM
```

---

## 2. Core Primitives, Hooks & Protocols

### 2.1 Actor Subagent Pool (`lib/actor-pool.mjs`)
- Each cast member maps to a persistent `tavern.member` subagent identified by `memberKey` and generation `memberGen`.
- DM invokes `consult_characters` to wake selected present actors in parallel via `Promise.allSettled`.
- **Per-actor timeout circuit breaker**: `45s` per subagent; one slow/failing actor never blocks the turn.
- **25k Soft-Cap Auto-Compression**: When an actor's estimated accumulated context reaches `25,000` tokens, the next wake compresses witnessed relationships, promises, secrets, and pending tasks into `<= 1,200` tokens (`memorySummary`), increments `memberGen`, rotates `memberKey`, and releases the old session.

### 2.2 Card Compilation & On-Demand Lore (`lib/card-compiler.mjs`)
- **L0 Immutable Prefix Hard Cap (`<= 3,300` tokens)** for high Prompt Cache hit rate:
  - Character base persona budget: `<= 1,800` tokens.
  - Constant lorebook (`constant === true`) budget: `<= 1,500` tokens.
- Non-constant or overflow lorebook entries are compiled into a compact L0 title index placed in the prefix.
- Actors call `read_own_lore` on demand: uses Chinese bigram tokenization + title/keyword weighted scoring, returns at most the top `3` entries, and applies macro substitution and instruction tag filtering.

### 2.3 Cognitive Isolation & Timeline Sync (`lib/timeline-sync.mjs`)
- **Presence Isolation**: Only turns while an actor is marked `present: true` (`witnessedTurns`) are delivered as incremental history; offscreen events are never leaked into that actor's memory.
- **Timeline Operations**: Supports DSH `rollback`, `regenerate`, `edit`, and `fork`. Affected actors automatically rotate `memberKey` and rebuild memory losslessly from their witnessed turn summaries.
- **Anti-Spoiler**: Blurs `inner_thought`, private notes, and offscreen hooks in UI cards/bubbles (with per-item peek toggle) and forbids DM from reading thoughts marked private.

### 2.4 Output Modes & Rendering (`lib/dm-orchestrator.mjs`, `client.js`)
- **`fused`**: DM weaves actor drafts into third-person prose with a collapsible per-turn receipt drawer.
- **`bubbles`**: DM outputs scene narration and per-character bubbles using `[[group_reply:<charId>]]` / `[[char:<charId>]]` markers, with automatic fallback handling for unclosed or streaming output.

### 2.5 Offscreen Engine (`lib/offscreen-engine.mjs`)
- Offscreen actors with an enabled Agenda (`0/N` progress) advance in parallel during `onTurnSettled` (`phase: 'after'`) at the configured turn interval (default `4` turns, max `2` actors per cycle).
- When a milestone triggers, it emits an `interrupt_hook` via `guideSource` to the DM. Hooks are only consumed once the next foreground turn settles (`onTurnSettled`), preventing loss on cancel/retry.

### 2.6 Budget & Storage Redlines (`lib/cast-store.mjs`)
- `maxWakePerTurn`: default `3`, configurable `1–5`.
- `saveGameData` budget redline: strictly `< 58 KB`; verbose per-turn execution logs and receipts are offloaded to `saveTurnData`.

### 2.7 Blank Stage Card Installer (`lib/stage-card-installer.mjs`)
- On first plugin enable, safely writes `cards/group-dm-blank-stage.json` into the tavern character library without overwriting existing files or reviving user-deleted cards on restart.
- Provides RPC actions for manual one-click install/restore and fallback download of `assets/group-dm-blank-stage-v2.json`.

---

## 3. Directory & Module Map

```text
dsh-tavern-group-dm/
├── package.json                      # Plugin metadata & entrypoints (zero external npm deps)
├── index.mjs                         # Host entrypoint (Cordis apply, RPC handlers, event hooks)
├── client.js                         # Browser UI (3 Studio v2 themes, bubbles/receipts, zh-TW/zh-CN i18n,
│                                     # prefers-reduced-motion, :focus-visible)
├── README.md                         # User guide (Traditional Chinese)
├── README.zh-CN.md                   # User guide (Simplified Chinese)
├── AGENTS.md                         # This technical & AI reference
├── assets/
│   ├── banner.jpg                    # Project banner
│   └── group-dm-blank-stage-v2.json  # Standard SillyTavern V2 blank stage fallback
├── cards/
│   └── group-dm-blank-stage.json     # Built-in DSH workspace blank DM stage card (3 greetings)
├── lib/
│   ├── actor-pool.mjs                # Subagent pool, read_own_lore, 25k compression, 45s timeout breaker
│   ├── card-compiler.mjs             # Card compilation, macro substitution, L0 trimming, bigram lore search
│   ├── cast-store.mjs                # Persistent cast state (< 58 KB budget control)
│   ├── dm-orchestrator.mjs           # consult_characters tool, DM prompt assembly, turn settlement
│   ├── offscreen-engine.mjs          # Offscreen agenda engine & guideSource lifecycle
│   ├── stage-card-installer.mjs      # First-run stage card install & manual restore
│   └── timeline-sync.mjs             # Rollback/regenerate/edit/fork memory reconstruction
└── tests/
    ├── phase1-host.test.mjs          # Host flow, isolation, and budget tests
    ├── phase2-features.test.mjs      # Lore retrieval, 25k compression, and offscreen engine tests
    ├── stage-card-installer.test.mjs # Stage card auto-install and restore tests
    └── client-syntax.test.mjs        # Frontend syntax, UI rendering, and bubble parser tests
```

---

## 4. Verification Commands

Run syntax checks and the 23-test `node:test` suite from `dsh-tavern-group-dm/`:

```bash
npm test
node --check index.mjs client.js lib/*.mjs
node --test tests/*.test.mjs
```

- Modifying `client.js` usually takes effect on panel refresh; changes to `index.mjs` or `lib/*.mjs` require restarting the DSH Tavern server to reload hooks and RPC handlers.
- Story Mode requires Tool Calling enabled on the main DM model/stage card so the host agent can invoke `consult_characters`.
