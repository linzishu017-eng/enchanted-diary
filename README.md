# Enchanted Diary

An AI-powered magical diary where handwritten or typed messages fade away like ink — and the diary writes back.

Write on an aged parchment page with an Apple Pencil, stylus, finger, mouse or keyboard. When you hand your words to the diary, the ink sinks into the page, and a reply slowly materialises in the diary's own handwriting.

It's an installable Progressive Web App, so it runs on iOS, iPadOS, Android and desktop browsers, and can be added to the home screen. Handwriting recognition and replies are powered by Claude.

## Features

- **A small, ordinary, sinister diary.** Inspired by the diary in the films: worn near-black leather with faint creases and rubbed, slightly damaged edges, tarnished pewter corner protectors, and a fang puncture with ink bled out around it. Inside are yellowed pages with darkened edges, foxing and paper grain. Touch the closed diary to open it.
- **Handwriting input.** Canvas and Pointer Events with pressure-sensitive strokes in dark brown-black ink, coalesced events for smooth lines, and palm rejection once a stylus is detected. The faint quill in the corner hands your words to the diary.
- **Pause-to-submit.** On by default. A pause of about three and a half seconds after the last stroke hands the words over, as in the film; the quill hands them over at once. It never fires while the pen is still on the page, and it can be turned off on the settings slip.
- **Handwriting recognition with Claude.** The ink is re-rendered as high-contrast black on white, cropped to the writing, and sent to Claude, which returns only the transcription (any language, including Chinese) and whether it was unsure.
- **Self-correcting reading.** When the fast model is unsure what was written, a stronger model (`claude-sonnet-5-5` by default) reads the page again, and the diary answers its best reading without interrupting the writer.
- **Optional read-back.** Off by default. On the settings slip, writers can ask to see what the diary read (when it is unsure, or always) and correct it before it answers.
- **Typing mode.** Toggle with the small, faded mark in the top-right corner of the page. The choice is remembered.
- **Settings ribbon.** A ribbon bookmark at the head of the page holds a slip with the pause-to-submit and read-back settings (and the passphrase, if the server requires one).
- **Magical ink disappearance.** Handwriting blurs and sinks into the page. Typed words fade out slightly out of step with each other.
- **Streamed replies.** Claude's reply streams from the server, and each letter surfaces from inside the paper as a diffuse stain, gathers into a wet, dark stroke, then dries. If the connection drops, what was already written stays on the page.
- **A living journal with a keeper.** The diary speaks from the memories of its keeper, the person it belongs to. It chats freely about greetings, thanks and playful nonsense, but anything about the keeper (who they are, their studies, work, projects, interests, opinions, life) is answered **only** from the keeper's knowledge base in `server/knowledge/`. When a fact is not written there, the diary says the page is sealed instead of guessing. See [How grounding works](#how-grounding-works).
- **Memory.** The last 20 turns are kept on the device and sent as context. "Make it forget me" on the cover erases them.
- **Demo mode.** Without an API key, the server answers with pre-written replies (handwriting is disabled), so you can try the whole experience.

## Project layout

```
client/   React + TypeScript + Vite + Tailwind CSS PWA (deploy to Vercel)
server/   Node.js + Express API — Claude handwriting recognition + replies (deploy to Render / Railway)
e2e/      Playwright browser tests (real client + real server + mock Anthropic API)
```

### API

| Endpoint | Body | Response |
|---|---|---|
| `GET /api/health` | – | `{ status, replies: "claude" \| "demo", handwriting: "enabled" \| "disabled", accessCode: boolean }` |
| `POST /api/recognize` | `{ image: "data:image/png;base64,..." }` (PNG or JPEG, ≤ `MAX_IMAGE_BYTES`) | `{ text, unclear }`. `503 handwriting_unavailable` when `ANTHROPIC_API_KEY` isn't set. |
| `POST /api/reply` | `{ message, history: [{ role: "writer" \| "diary", text }] }` | Newline-delimited JSON stream: `{"type":"delta","text":…}`, then `{"type":"done"}` or `{"type":"error","code":…}` |

Errors use stable codes (`ai_timeout`, `ai_busy`, `ai_misconfigured`, `rate_limited`, `daily_limit`, `access_code_required`, …) that the client turns into in-world messages.

### How grounding works

Every message to `/api/reply` goes through three steps on the server:

1. **Route.** Plain greetings, thanks and farewells skip straight to a reply. Anything else gets a small structured Claude call that decides whether it is *casual* or *personal* (about the keeper) and suggests search keywords. When the decision is unclear or unreadable, it counts as personal.
2. **Casual turns** stream straight from Claude with a persona that holds no memories of the keeper and is told never to state or guess anything about them, nor to act as a general assistant. The diary's fictional legend (files in `server/knowledge/lore/`) is included so it can play along with questions about itself.
3. **Personal turns** are grounded:
   - **Retrieve.** The keeper's knowledge base is split into passages at Markdown headings. Knowledge bases up to about 12,000 characters are sent whole; larger ones are searched with BM25 (English words, Chinese characters and bigrams).
   - **Compose.** Claude answers from those passages only, in its own words: it may paraphrase, summarise, combine and translate, but may not add facts. Lore passages are labelled as fiction and never count as facts about the keeper. The reply comes back with, for each fact, the passage id and an exact quote from the source.
   - **Check quotes.** The server confirms each quote really appears in the passage it cites.
   - **Verify.** A second Claude call checks the meaning, not the wording: every statement about the keeper must be supported by a cited fact passage, so a faithful paraphrase passes and an added name, place, date, preference or reason does not.
   - Only a reply that passes every step is written on the page. Otherwise, and whenever the knowledge base has nothing relevant, the diary answers with a mysterious refusal in the visitor's language that states nothing about the keeper.

Grounded replies are therefore checked before they are shown, then streamed to the page in word-sized pieces; casual replies stream as Claude writes them. No tools or web search are given to Claude. Logs record only the route and grounding outcome, never the text.

To change what the diary knows, edit the files in `server/knowledge/` (see its README). The keeper's facts are in `lin-personal-knowledge.md` and the diary's legend in `lore/`.

### Security and cost controls

- `ANTHROPIC_API_KEY` is read only by the server and passed to the Anthropic SDK. It is never sent to the browser, logged, or returned in errors.
- Inputs are validated: messages ≤ 2,000 characters, history ≤ 20 turns and 12,000 characters, images must really be PNG/JPEG (magic bytes and, for PNG, pixel dimensions are checked) and fit `MAX_IMAGE_BYTES`. Request bodies are size-limited per route.
- Browser requests from origins not in `ALLOWED_ORIGINS` are rejected (not just denied CORS headers), so other websites cannot spend your credit.
- Per-IP per-minute rate limit, per-IP daily cap, and a server-wide daily cap bound the worst-case bill. Each visitor may have only one AI request in flight, and the server handles at most `MAX_CONCURRENT_REQUESTS` at once. `DIARY_ACCESS_CODE` adds an optional passphrase; leave it empty for a public diary.
- Casual replies refuse to act as a general-purpose assistant (no essays, code, homework or world facts), so a public diary is not useful as a free chatbot.
- Every Anthropic call has a token cap (`REPLY_MAX_TOKENS`, `HANDWRITING_MAX_TOKENS`) and a timeout (`ANTHROPIC_TIMEOUT_MS`); upstream work is cancelled when the browser disconnects.
- Logs contain only event names, sizes, status codes and Anthropic request IDs — never diary text, images or keys.

## Getting started

Requires Node.js 20.19+.

```bash
npm install
cp server/.env.example server/.env   # add ANTHROPIC_API_KEY (optional — demo mode works without it)
npm run dev                          # API on :8787, app on http://localhost:5173
```

In development, Vite proxies `/api` to the local server.

### Configuration (`server/.env`)

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | – | Enables Claude. Without it the server runs in demo mode and handwriting is disabled. |
| `CLAUDE_REPLY_MODEL` | `claude-haiku-5-5` | Model for the diary's replies. |
| `CLAUDE_HANDWRITING_MODEL` | `claude-haiku-5-5` | Model for reading handwriting. |
| `CLAUDE_HANDWRITING_FALLBACK_MODEL` | `claude-sonnet-5-5` | Re-reads the page only when the first reading is unsure. `off` disables it. |
| `CLAUDE_EFFORT` | `low` | `low` … `max`: how much the model deliberates. Low keeps replies quick and cheap. |
| `REPLY_MAX_TOKENS` / `HANDWRITING_MAX_TOKENS` | `1024` | Per-request output caps (clamped to 256–4096). |
| `ANTHROPIC_TIMEOUT_MS` | `30000` | Timeout for each Anthropic request. |
| `ALLOWED_ORIGINS` | – | Comma-separated browser origins, e.g. `https://your-app.vercel.app`. In production, empty means same-origin only. |
| `RATE_LIMIT_PER_MINUTE` | `10` | Per-IP limit for the AI endpoints. |
| `DAILY_LIMIT_PER_IP` / `DAILY_LIMIT_TOTAL` | `200` / `2000` | Daily request ceilings (in memory, reset at UTC midnight). |
| `MAX_IMAGE_BYTES` | `1500000` | Largest handwriting image accepted. |
| `MAX_CONCURRENT_REQUESTS` | `4` | AI requests handled at once, server-wide; each visitor may have one in flight. |
| `DIARY_ACCESS_CODE` | – | Optional passphrase required on every AI request. Leave empty for a public diary. |
| `KNOWLEDGE_DIR` | `server/knowledge` | Folder holding the keeper's knowledge base. |
| `NODE_ENV` | – | Set to `production` in deployments. |

The client reads only `VITE_API_BASE_URL` (see `client/.env.example`). Leave it empty when the API is served from the same origin or proxied.

## Testing

```bash
npm run typecheck
npm test                      # Vitest: client + server unit and integration tests
npm run test:e2e              # Playwright: browser flows, device sizes, PWA updates
npm run smoke:anthropic --workspace server   # REAL Anthropic API (needs ANTHROPIC_API_KEY)
```

What each layer exercises:

| Suite | Talks to Anthropic? | Covers |
|---|---|---|
| `server/test/app.test.ts` | No — in-process fakes | Validation, image checks, size limits, origin/passphrase/rate/daily limits, streaming protocol, log hygiene |
| `server/test/claude.test.ts` | No — **mock** Anthropic API over HTTP, driven by the real SDK | Request shape (image block, persona, history, models, caps, effort), routing, grounded answers and every way they are rejected, streaming, refusals, `max_tokens`, 401/429/529 mapping, timeouts, dropped streams |
| `client/src/lib/__tests__` | No | API client parsing, interrupted streams, passphrase header, settings |
| `e2e/*.spec.ts` | No — **mock** Anthropic API | Typing and handwriting flows, both submission methods, read-back, memory, Chinese strokes, errors, layouts at desktop/iPhone/iPad sizes, service-worker updates |
| `server/test/knowledge.test.ts` | No | Knowledge base loading and chunking, retrieval in English and Chinese, quote checks, small-talk detection |
| `server/scripts/smoke-anthropic.ts` | **Yes** | Real recognition of the English and Chinese samples in `server/test/fixtures/`, real casual replies, answers grounded in an invented test persona, and refusals to invent missing facts |

The mock API cannot read images, so recognition *accuracy* is only checked by the smoke script. For e2e, run `npx playwright install chromium` once (or point `CHROMIUM_PATH` at an existing Chromium).

## Deployment

### Backend (Render or Railway)

**Render.** `render.yaml` is a Blueprint for the API. In the dashboard set:

- `ANTHROPIC_API_KEY` — required for Claude (otherwise demo mode).
- `ALLOWED_ORIGINS` — your frontend URL, e.g. `https://enchanted-diary.vercel.app`.
- `NODE_ENV=production` (already in the blueprint).
- `DIARY_ACCESS_CODE` only if you want a private diary (leave it empty for public visitors), and tune `DAILY_LIMIT_TOTAL` to your budget.

The blueprint uses Render's free plan with conservative limits for a public diary (5 messages a minute and 40 a day per IP, 300 a day in total, 4 in flight at once). Each message makes at most three short Claude calls. A free instance sleeps after 15 idle minutes, so the first request afterwards can take up to a minute, and a restart resets the in-memory daily counters.

**Railway.** Create a service with root directory `server/`; `server/railway.json` sets the build, start and health-check commands. Add the same variables.

Set a monthly spend limit on your Anthropic Console workspace as a final backstop.

### Frontend (Vercel)

Import the repo with root directory `client/` and set `VITE_API_BASE_URL` to your API URL, for example `https://enchanted-diary-api.onrender.com`. `client/vercel.json` handles SPA rewrites and cache headers: `sw.js`, `index.html` and the manifest are always revalidated, hashed assets are cached for a year.

### App updates

Installed apps check for a new version on launch, whenever they return to the foreground, and every 30 minutes. A new version is swapped in on the cover screen or while the app is in the background — never while the diary is open, so unsent ink is never lost.

### Installing on a device

- **iOS / iPadOS (Safari):** Share → *Add to Home Screen*.
- **Android (Chrome):** menu → *Install app*.
- **Desktop (Chrome / Edge):** use the install icon in the address bar.

The app shell and fonts are precached for instant launches. Replies and recognition need a connection.
