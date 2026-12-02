# AGY Bots

Contact-roster style persistent AI bots embedded natively inside Antigravity Desktop via MCP Apps (`global` left-sidebar & `aux_pane` entrypoints).

## What It Adds

- **Roster & Inbox**: Pin and organize role-specific AI bots (`周报助手`, `PR 审查官`, `调研员`, or custom bots) instead of hunting through scattered conversations.
- **Per-Bot Markdown Memory**: Each bot owns a plain-text `<dataDir>/memory/<botId>.md` file injected into new conversations and editable directly from the **记忆** tab.
- **Native Antigravity Runtime**: Creates and tracks real Antigravity Desktop conversations (`ConversationService`) tagged with `["agy-bot", "bot:<botId>"]`, and sends follow-up turns via `agentapi send-message`.

## Install as Local Plugin

```bash
npm install
npm run build
ln -s "$(pwd)" ~/.gemini/config/plugins/agy-bots
```

Then open **AGY Bots** from the Antigravity left sidebar or the side pane `+` menu.

## Scripts

- `npm run build` — build single-file MCP App bundle (`dist/ui/index.html`)
- `npm test` — run unit and stdio MCP smoke tests

## Architecture & References

- [docs/DESIGN.md](docs/DESIGN.md) — v0.2 two-layer "Dots-for-AGY" architecture (top-level coordinator bot delegating to native Antigravity coding threads, Activity panel, handoff, and 3-tier behavior rules).
- [docs/REFERENCES.md](docs/REFERENCES.md) — landscape comparison (`OpenMausBot`, `DS-Bot`, `Codex Cloud / Dots`, `Claude Duet`, `Grok Bot`), 8-point source breakdown, and scope boundaries.
