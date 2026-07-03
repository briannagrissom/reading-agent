# 📚 Reading Agent

An AI agent that finds books and articles worth your time. Type in a topic you're interested in — the agent searches the web and comes back with:

- **Books** — shown with cover art, user ratings, an Amazon link to buy, and a link to a free PDF when one legitimately exists online (or a note that it isn't freely available).
- **Articles** — shown with an image, a short summary, a link to read online, and whether it's behind a paywall.

Built for a hackathon on top of the Claude Agent SDK.

## How it works

```
Browser (React/Vite, src/)
   │  POST /api/search { topic }        (vite proxies /api → :8787)
   ▼
Express server (server/index.mjs, port 8787)
   │  1. Claude Agent SDK query() + WebSearch → curated books & articles (strict JSON)
   │  2. Enrichment: Google Books / Open Library → covers + ratings (no API keys)
   ▼
SearchResponse (contract: src/searchTypes.ts) → rendered as visual cards
```

The backend uses the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk), which reuses your local **Claude Code login** — no `ANTHROPIC_API_KEY` setup needed.

## Running it

Prerequisites: Node.js ≥ 18 and a logged-in Claude Code installation.

```bash
npm install

# Terminal 1 — backend
npm run server

# Terminal 2 — frontend
npm run dev
```

Open http://localhost:5173, type a topic (e.g. "stoicism"), and give the agent a minute or two to search.

Optional: set `AGENT_MODEL` (e.g. `AGENT_MODEL=claude-opus-4-8 npm run server`) to pin the model the search agent uses; by default it inherits your Claude Code default model.

## Project layout

| Path | What it is |
|---|---|
| `src/` | React frontend (search UI, book & article cards) |
| `src/searchTypes.ts` | Shared API contract between frontend and server |
| `server/index.mjs` | Express backend: agent search + book enrichment |
| `agents/`, `cloud-functions/` | Legacy EdgeOne starter-template code (unused) |
