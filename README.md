# APEX

APEX is a local-first assistant project with a Windows Electron desktop app and a loopback-only Node.js API. It combines deterministic local actions, persistent conversation and task data, optional model providers, and optional voice components.

> **Capability note:** APEX is an active personal project. The capabilities below reflect the current code; roadmap ideas and mockups are not represented as shipped features.

## Current capabilities

- Chat with local conversational handling and SQLite-backed tasks, notes, reminders, knowledge, activity, and conversation history.
- Contextual retrieval from recent and persisted conversations, with deterministic local answers where evidence is available.
- Optional model-backed chat through OpenAI, Anthropic, DeepSeek, or a local OpenAI-compatible chat-completions server.
- OpenAI Responses API tool calling for supported APEX tools. Other provider integrations currently provide chat responses without APEX tool calling.
- Computer actions limited by application allowlists, project-path policy, and confirmation checks. Plan proposals are stored and inspectable; proposal execution is not implemented.
- Browser speech recognition where supported, with an optional local `faster-whisper` transcription fallback. Speech output uses the browser's installed system voices by default; Kokoro is an optional local path requiring additional model files and Python setup.
- Optional Gmail message reading through a supplied access token. This is not a complete OAuth connection flow; Gmail sending and general social-media automation are not implemented.
- Optional self-learning research that saves knowledge records. It does not train or update an AI model, and automatic saving does not mean a person verified the information.

APEX does not execute arbitrary shell commands. External model providers receive prompts when selected and enabled; use a local provider if you need prompts to stay on a machine you control.

## Requirements

- Node.js **22.13.0 or later**. APEX uses the built-in `node:sqlite` API without an experimental runtime flag; Node still classifies that API as experimental.
- Windows 10/11 for the packaged Electron launch script. The standalone Node API can be run on other platforms with a supported Node.js installation.
- Optional voice components have separate requirements described below.

## Quick start

From the project directory:

```powershell
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Generate a unique 256-bit API key in PowerShell and copy the printed value into the `API_KEY` entry in `.env`:

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$key = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
$rng.Dispose()
$key
```

Keep `.env` private. Do not paste the generated key into source code, screenshots, issues, or public logs. The example environment file leaves `API_KEY` blank intentionally. Standalone private API requests fail closed until a key is configured. Electron generates a process-local key in its main process when none is configured and gives its own UI a protected browser session; independent API clients still need the configured `X-API-Key`.

Start the standalone API and browser interface:

```powershell
npm start
```

Open `http://127.0.0.1:3000`. The server binds to loopback; it is not intended to be exposed directly to the public internet.

Start the Windows desktop app instead:

```powershell
npm run desktop
```

The desktop launcher uses the installed Electron package. A desktop shortcut can optionally be created with `powershell.exe -ExecutionPolicy Bypass -File scripts/create-shortcut.ps1`.

The server loads `.env` from the project root at startup. Restart it after changing configuration.

## API authentication

Private API routes require either the browser session issued to the same-origin UI or a valid `X-API-Key` header. A browser session is not shared with PowerShell, `curl`, or another native API client. Cookie-authenticated mutations also use the server's same-origin and request checks.

Example native request after setting `$apiKey` to the value in your local `.env`:

```powershell
$apiKey = (Get-Content .env | Where-Object { $_ -match '^API_KEY=' } | Select-Object -First 1).Substring(8)
$apiHeaders = @{ 'X-API-Key' = $apiKey }
Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/tasks' `
  -Method Post `
  -ContentType 'application/json' `
  -Headers $apiHeaders `
  -Body '{"title":"Review APEX"}'
```

`GET /health` and `GET /api` are minimal public endpoints. Application data and state-changing routes require authentication. Do not remove these checks when deploying or modifying the server.

## AI providers

Configure a provider in `.env`, select it in APEX Settings, and enable the agent/model feature there.

| Provider | Configuration | Current integration |
| --- | --- | --- |
| OpenAI | `OPENAI_API_KEY`, optional `OPENAI_MODEL` | Responses API chat and supported APEX tool calling |
| Anthropic | `ANTHROPIC_API_KEY` | Messages API chat; no APEX tool calling |
| DeepSeek | `DEEPSEEK_API_KEY` | Chat Completions API chat; no APEX tool calling |
| Local/custom | `LOCAL_AI_BASE_URL`, optional `LOCAL_AI_API_KEY` | OpenAI-compatible Chat Completions API; no APEX tool calling |

Provider request paths are implemented and covered with mocked requests. The model IDs offered by the UI and custom IDs must still be accepted by the provider; real service use depends on valid credentials, account access, current model availability, and provider-side limits. No live service verification is implied. APEX does not bundle model weights or an AI service. For a local model, start a compatible server separately and point `LOCAL_AI_BASE_URL` to its `/v1` API base.

## Voice

### Recognition

The interface uses Chromium's Web Speech recognition when available. When it is unavailable, voice transcription can use the local `faster-whisper` worker. Install its Python package:

```powershell
python -m pip install -r requirements.txt
```

Set `PRIME_PYTHON` if Python is not at the application's configured default (`C:/Python314/python.exe`). `PRIME_WHISPER_MODEL` selects the Whisper model; the helper defaults to `tiny.en` if unset. The first model use may download model data. Transcription runs on CPU with `int8` compute settings.

### Speech output

System speech synthesis uses the voices installed in the operating system and browser. The optional Kokoro path requires the Kokoro ONNX runner, its Python packages, and the `kokoro-v1.0.onnx` and `voices-v1.0.bin` files under `Voices/kokoro/`. Those model files and generated audio are intentionally excluded from Git. The current automatic runner lookup is Windows-specific; verify the Kokoro setup on your machine before selecting it as the default voice.

Microphone access requires explicit consent. Electron enforces microphone permission and mute state in the main process; the interface provides a persistent listening indicator and mute control.

## Data and privacy

The default SQLite database is `data/apex.db`; `PRIME_DB_PATH` can select another location. The `data/` directory is ignored by Git. Do not publish a database, `.env`, saved browser export, or personal screenshots. When an external AI provider is selected, relevant user messages and bounded context are sent to that provider to generate replies. Gmail uses the configured access token only for its implemented read path.

The server includes an authenticated API, request protections, local filesystem policy, permission checks, and confirmation gates. These reduce risk but are not an operating-system sandbox or a guarantee against all attacks. Keep APEX updated and bind it only to trusted local interfaces.

## Project map

```text
src/        API server, storage, conversation context, proposals, and security policies
public/     Web interface and browser assets
desktop/    Electron main process, preload bridge, and desktop security controls
scripts/    Whisper/Kokoro helpers and Windows shortcut utility
test/       Node.js automated regression and security tests
test-support/ Test fixtures and support utilities
```

The root architecture diagrams are retained as project documentation. The reasoning architecture diagram describes a proposed direction; in particular, its execution and verification flow is not an implemented autonomous plan executor. The learning-cycle diagram is explicitly conceptual/future-facing.

## Tests

Run the serial Node.js test suite:

```powershell
node --test --test-concurrency=1
```

GitHub Actions runs this command on pushes and pull requests using Windows and Node.js 22.13.0. Tests use synthetic data and mocked provider/service boundaries; they do not verify live provider accounts, hardware microphones, or every user's local voice installation.

## Current limitations and future work

- Proposal execution and autonomous multi-step computer control are not implemented.
- Anthropic, DeepSeek, and local-compatible providers currently answer chat requests but do not dispatch APEX tools.
- Gmail OAuth onboarding, sending, and background monitoring are not implemented by the current read-only Gmail bridge.
- WhatsApp, Instagram, Facebook, TikTok, and calendar automation are not implemented integrations; opening supported websites is not account connectivity.
- Self-learning stores sourced knowledge records; it does not fine-tune a model or guarantee independent verification.
- Kokoro model files and its Python environment must be installed separately.

These items are future work, not current product guarantees.
