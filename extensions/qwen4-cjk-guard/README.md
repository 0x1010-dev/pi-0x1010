# qwen4-cjk-guard

Stops stock **Qwen4-35B-A3B** from leaking CJK tokens into output and
tool-call arguments — a model-weight defect (HF discussion #45). Chinese
inside a bash/edit argument breaks the tool call, so this is functional,
not cosmetic.

## How it works

- Pi extension on the `before_provider_request` hook: returns a replacement
  payload with a `logit_bias` ban on **every token whose bytes intersect the
  CJK range** (UTF-8 lead bytes `0xE3–0xED`).
- **Standalone**: gates on `payload.model`, works with any provider serving
  the target model. Does not touch `pi-llama-think`.
- **Pair form** `[[id, -100], ...]` — the beellama/llama.cpp fast path
  (~0.25s TTFT). The OpenAI dict form costs ~6–8s TTFT per request on the
  beellama router (verified).
- Ban list: bundled `cjk-ban-ids.json` (66,394 ids). Vocab-specific — the
  JSON header records the source GGUF + vocab length. Loading validates
  `count` against the payload and rejects duplicates.

## Env knobs

| Var | Default | Effect |
|---|---|---|
| `QWEN4_CJK_GUARD` | `on` | `off`/`0`/`false`/`no` disables entirely (CJK-quote workaround / rollback) |
| `QWEN4_CJK_GUARD_FILE` | bundled `cjk-ban-ids.json` | ban-list JSON path |
| `QWEN4_CJK_GUARD_MODELS` | `qwen4-35b-a3b` | comma-separated target model ids |
| `QWEN4_CJK_GUARD_FORMAT` | `pairs` | `dict` for OpenAI dict form (slower on beellama) |

## Files

| File | Purpose |
|---|---|
| `index.ts` | pi factory: env knobs, ban-list load, hook wiring |
| `ban-list.ts` | parse `cjk-ban-ids.json` (validated), build pairs/dict |
| `inject.ts` | pure payload gating + `logit_bias` injection/merge |
| `cjk-ban-ids.json` | banned token ids (bundled) |
| `*.test.ts` | unit tests (`npm test`) |

Full research + verification: [`docs/qwen4-cjk-ban-plan.md`](../../docs/qwen4-cjk-ban-plan.md).
Summary: [`docs/qwen4-cjk-guard.md`](../../docs/qwen4-cjk-guard.md).

## Known cost (accepted)

Legitimate CJK quotes/translations and CJK punctuation get blocked.
Workaround: `QWEN4_CJK_GUARD=off` for a session. Fullwidth forms, emoji,
Cyrillic, Greek, Latin are **not** affected.

## Regenerating the ban list

If the model/vocab changes: parse `tokenizer.ggml.tokens` from the GGUF
(see the plan for the generator sketch and the GPT-2 byte-level-BPE encoding
note), keep ids whose stored string contains a char in `U+00E3–U+00ED`, and
write the JSON with the same header fields. Sanity-check against the live
server's `/tokenize` before shipping.
