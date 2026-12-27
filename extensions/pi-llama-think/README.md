# pi-llama-think

Real per-level reasoning efforts for llama.cpp models in Pi's `/thinking` selector.

## Problem

Pi's built-in `llama.cpp` provider only sends a boolean `enable_thinking`, so
`/thinking` offers just `off` + `medium` for every model. Chat templates that
accept `reasoning_effort` (Qwen family, Muse Glimmer, …) ignore the
boolean granularity — and a user extension **cannot** override the built-in
provider (Pi loads built-ins last; last registration wins, and `llama.cpp` is
not `replaceable`).

## Approach

Registers a separate **`llama-think`** provider. Models appear as
`llama-think/<id>` alongside the built-in's `llama.cpp/<id>`; pick the
`llama-think` ones for real thinking levels.

For each loaded model, at refresh:

1. `GET /v1/models` — selectable models (loaded, sleeping, or unloaded
   autoload presets).
2. `GET /props?model=<id>` — chat template + `chat_template_caps`.
3. Accepted efforts: prefer `chat_template_caps.reasoning_effort_levels`,
   else parse the template's `raise_exception` guard (`parse.ts`).
4. `thinkingLevelMap` + `thinkingFormat: "chat-template"` sends a per-level
   `reasoning_effort` in `chat_template_kwargs`.

Templates with an `enable_thinking` switch send `omitWhenOff` (a bare
`reasoning_effort: "off"` is rejected by Qwen templates). Always-thinking
templates (no switch, e.g. Glimmer) map `off` to the weakest accepted effort
instead, since omitting the effort would default to the maximum.

A failing `/props` for one model degrades only that model (no thinking info);
it never fails the whole refresh.

## Setup

1. Run a llama.cpp router (e.g. beellama `server` with `--models-preset`).
2. `/login llama-think` once — enter the server URL (default
   `http://127.0.0.1:9931`). This provider cannot read the built-in
   `llama.cpp` credential; auth is separate.
3. Select a `llama-think/<id>` model and use `/thinking`.

Unloaded models show no thinking levels until loaded + a refresh — only
loaded models expose their chat template without side effects.

## Files

| File | Purpose |
|---|---|
| `index.ts` | pi wiring: auth, credential resolution, refresh/publish |
| `client.ts` | llama.cpp router client (`/models`, `/props`), URL normalization |
| `models.ts` | catalog → pi model mapping, refresh orchestration, concurrency cap |
| `parse.ts` | chat-template effort parsing + level mapping (pure) |
| `*.test.ts` | unit tests (`npm test`) |

Full investigation record: [`docs/pi-llama-think-implementation.md`](../../docs/pi-llama-think-implementation.md).

## Known limits

- Classifier models are intentionally not provided: their APIs live only
  under a wildcard subpath (`@earendil-works/pi-ai/api/*.lazy`) that does not
  resolve for installed extensions. Chat, thinking, streaming, and auth are
  unaffected.
- `maxTokens` is set to the context window, matching the built-in — it is a
  ceiling that Pi clamps request `maxTokens` to, not a requested output size.
