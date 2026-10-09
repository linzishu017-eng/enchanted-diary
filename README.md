# Enchanted Diary

An AI-powered magical diary where handwritten or typed messages fade away like ink — and the diary writes back.

Write on an aged parchment page with an Apple Pencil, stylus, finger, mouse or keyboard. When you hand your words to the diary, the ink sinks into the page, and a reply slowly materialises in the diary's own handwriting.

It's an installable Progressive Web App, so it runs on iOS, iPadOS, Android and desktop browsers, and can be added to the home screen.

## Features

- **A small, ordinary, sinister diary.** Inspired by the diary in the films: worn near-black leather with faint creases and rubbed, slightly damaged edges, tarnished pewter corner protectors, and a fang puncture with ink bled out around it. Inside are yellowed pages with darkened edges, foxing and paper grain. Touch the closed diary to open it.
- **Handwriting input.** Canvas and Pointer Events with pressure-sensitive strokes in dark brown-black ink, coalesced events for smooth lines, and palm rejection once a stylus is detected. Pausing for a few seconds hands the words to the diary, as in the film. A faint quill in the corner does the same.
- **Handwriting recognition.** The ink is re-rendered as high-contrast black on white, cropped, and sent to Google Cloud Vision (`DOCUMENT_TEXT_DETECTION` with handwriting language hints).
- **Typing mode.** Toggle with the small, faded mark in the top-right corner of the page. The choice is remembered.
- **Magical ink disappearance.** Handwriting blurs and sinks into the page. Typed words fade out slightly out of step with each other.
- **AI replies.** OpenAI's Responses API streams the reply, using a mysterious diary persona with safety guidance built in.
- **Ink that surfaces from the page.** Each letter of a reply starts as a diffuse stain inside the paper, gathers into a wet, very dark stroke, then dries, in an elegant copperplate hand that pauses at punctuation. When you start writing again, the old reply fades back into the page.
- **Memory.** The last 20 turns are kept on the device and sent as context. "Make it forget me" on the cover erases them.
- **Demo mode.** Without API keys, the server still answers with pre-written replies, so you can try the whole experience.

## Project layout

```
client/   React + TypeScript + Vite + Tailwind CSS PWA (deploy to Vercel)
server/   Node.js + Express API — OCR + AI replies (deploy to Render / Railway)
```

### API

| Endpoint | Body | Response |
|---|---|---|
| `GET /api/health` | – | `{ status, replies: "openai" \| "demo", handwriting: "enabled" \| "disabled" }` |
| `POST /api/recognize` | `{ image: "data:image/png;base64,..." }` | `{ text }`. Returns `501` when Vision isn't configured. |
| `POST /api/reply` | `{ message, history: [{ role: "writer" \| "diary", text }] }` | Newline-delimited JSON stream: `{"type":"delta","text":…}`, then `{"type":"done"}` or `{"type":"error"}` |

API keys stay on the server. The AI endpoints are rate-limited per IP.

## Getting started

Requires Node.js 20.19+.

```bash
npm install
cp server/.env.example server/.env   # add your keys (optional — demo mode works without them)
npm run dev                          # API on :8787, app on http://localhost:5173
```

In development, Vite proxies `/api` to the local server.

### Configuration (`server/.env`)

| Variable | Purpose |
|---|---|
| `OPENAI_API_KEY` | Enables AI replies. Without it, the server runs in demo mode. |
| `OPENAI_MODEL` | Defaults to `gpt-5.4-mini`. |
| `OPENAI_REASONING_EFFORT` | Optional (`minimal`/`low`/`medium`/`high`), for reasoning-capable models. |
| `GOOGLE_CLOUD_VISION_API_KEY` | Enables handwriting recognition. Use an API key restricted to the Cloud Vision API. |
| `VISION_LANGUAGE_HINTS` | Defaults to `en-t-i0-handwrit` (English handwriting model). |
| `ALLOWED_ORIGINS` | Comma-separated CORS allow-list, such as your Vercel URL. If empty, any origin is allowed. |
| `RATE_LIMIT_PER_MINUTE` | Per-IP limit for the AI endpoints. Defaults to 20. |

The client reads `VITE_API_BASE_URL` (see `client/.env.example`). Leave it empty when the API is served from the same origin or proxied.

## Scripts

```bash
npm run dev        # both apps in watch mode
npm run build      # production builds (client/dist, server/dist)
npm test           # Vitest suites for client and server
npm run typecheck
```

## Deployment

**Backend on Render.** `render.yaml` is a Blueprint for the API. Set `OPENAI_API_KEY`, `GOOGLE_CLOUD_VISION_API_KEY` and `ALLOWED_ORIGINS` in the dashboard.

**Backend on Railway.** Create a service with root directory `server/`. `server/railway.json` sets the build, start and health-check commands.

**Frontend on Vercel.** Import the repo with root directory `client/`. Set `VITE_API_BASE_URL` to your API URL, for example `https://enchanted-diary-api.onrender.com`. `client/vercel.json` handles SPA rewrites and service-worker caching headers.

### Installing on a device

- **iOS / iPadOS (Safari):** Share → *Add to Home Screen*.
- **Android (Chrome):** menu → *Install app*.
- **Desktop (Chrome / Edge):** use the install icon in the address bar.

The app shell and fonts are precached for instant launches. Replies and recognition need a connection.
