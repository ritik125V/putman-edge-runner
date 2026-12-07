# Putman Edge Runner ⚡

Open-source, stateless **Cloudflare Workers** and **Node.js** HTTP execution relay for [Putman](https://github.com/ritik125V/Putman).

When running Putman in a web browser against public third-party APIs, browsers block cross-origin requests missing CORS headers and prevent reading `Set-Cookie` headers. **Putman Edge Runner** executes those public HTTP steps server-to-server, captures cookies/headers/media payloads cleanly, and returns structured step telemetry with zero database or Redis dependencies.

## Features
- **100% Stateless**: Zero database, Redis, or authentication state required.
- **0-CORS Public API Relay**: Runs natively on Cloudflare's global Workers network (or standalone Node.js).
- **Rich Payload & Media Support**: JSON parsing, HTML/SVG text payloads, and inline base64 previews (`image/*`, `application/pdf`, `audio/*`, `video/*` up to `2.5 MB`).
- **Cookie & Variable Carryover**: Captures `Set-Cookie` headers (handling commas inside `Expires`) and resolves `{{variable}}` templates + JSONPath expressions (`$.data.items[0].id`).
- **SSRF Protection**: Blocks loopback, `localhost`, RFC1918 private subnets, cloud metadata IPs (`169.254.169.254`), and non-HTTP(S) schemes by default.

---

## Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Health check and runner metadata |
| `GET` | `/` | Service status and available endpoints |
| `POST` | `/api/execute-step` | Execute a single [`IWorkflowStepData`](src/runnerEngine.ts) step |
| `POST` | `/api/execute-flow` | Execute a multi-step workflow sequentially |

---

## Deploy to Cloudflare Workers

### 1. Install Dependencies
```bash
npm install
```

### 2. Local Development
```bash
cp .dev.vars.example .dev.vars
npm run dev
```

### 3. Deploy to Cloudflare
```bash
npx wrangler login
npm run deploy
```

#### Optional: Auto-Deploy via Cloudflare Workers Git Integration
In **Cloudflare Dashboard → Workers & Pages → Settings → Build**:
- **Build command**: `npm ci && npm run typecheck && npm test`
- **Deploy command**: `npx wrangler deploy`
- **Production branch**: `main`

### 4. Connect to Putman
In your Putman web deployment (Vercel, Docker, or `.env.local`), point `NEXT_PUBLIC_API_RUNNER_URL` to your deployed Worker's `/api` base URL:
```env
NEXT_PUBLIC_API_RUNNER_URL=https://putman-edge-runner.<your-subdomain>.workers.dev/api
```

---

## Self-Host with Node.js

```bash
cp .env.example .env
npm install
npm start
# Listening on http://localhost:5001
```

## Configuration (Optional)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ALLOWED_ORIGINS` | `*` | Comma-separated list of allowed browser origins |
| `ALLOW_PRIVATE_TARGETS` | `false` | Set `"true"` only for trusted local private-network testing |
| `PORT` | `5001` | Port for standalone Node.js mode (`npm start`) |

## Verification

```bash
npm run typecheck
npm test
```

## License
MIT License — see [LICENSE](LICENSE).
