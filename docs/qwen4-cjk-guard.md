# qwen4-cjk-guard

Stops stock **Qwen4-35B-A3B** from leaking CJK tokens into output and tool-call
arguments — a model-weight defect (HF discussion #45), not an engine/quant/prompt
bug. Chinese inside a bash/edit argument breaks the tool call, so this is
functional, not cosmetic.

Mechanism: inject a `logit_bias` ban on **every token whose bytes intersect the
CJK range** (UTF-8 lead bytes `0xE3–0xED`: CJK punctuation, kana, Han, Hangul)
into requests whose `model` matches. Proven on the same engine family: leaks →
~0, tool calls unaffected, clean outputs byte-identical, no measurable latency
cost with the pair format.

Full research, evidence, and verification live in [`qwen4-cjk-ban-plan.md`](../qwen4-cjk-ban-plan.md).

## How it works

- Pi extension on the [`before_provider_request`](https://github.com/earendil-works/pi) hook — fires
  after pi builds the full provider payload, before the HTTP send. Returns a
  replacement payload with `logit_bias` added.
- **Standalone**: does not touch `pi-llama-think` or any other provider. Gating
  is on `payload.model`, so it works with any provider serving the target model.
- **Pair form** `[[id, -100], ...]` — the beellama/llama.cpp fast path (~0.25s
  TTFT). The OpenAI dict form `{id: -100}` hits a per-entry slow path on the
  beellama router (~6–8s TTFT per request). Verified; see plan step 2.
- Ban list: `cjk-ban-ids.json` (bundled, ~66,394 ids). Vocab-specific — the JSON
  header records the source GGUF + vocab length for regeneration.

## Files

| File | Purpose |
|---|---|
| `index.ts` | pi factory: env knobs, ban-list load, hook wiring |
| `ban-list.ts` | parse `cjk-ban-ids.json`, build pairs/dict |
| `inject.ts` | pure payload gating + `logit_bias` injection/merge |
| `cjk-ban-ids.json` | banned token ids (bundled) |
| `*.test.ts` | unit tests (`npm test`) |

## Env knobs

| Var | Default | Effect |
|---|---|---|
| `QWEN4_CJK_GUARD` | `on` | `off`/`0`/`false`/`no` disables entirely (CJK-quote workaround / rollback) |
| `QWEN4_CJK_GUARD_FILE` | bundled `cjk-ban-ids.json` | ban-list JSON path |
| `QWEN4_CJK_GUARD_MODELS` | `qwen4-35b-a3b` | comma-separated target model ids |
| `QWEN4_CJK_GUARD_FORMAT` | `pairs` | `dict` for OpenAI dict form (slower on beellama) |

## Known cost (accepted)

Legitimate CJK quotes/translations and CJK punctuation get blocked. Workaround:
`QWEN4_CJK_GUARD=off` for a session. Fullwidth forms (U+FF00+, lead `0xEF`),
emoji, Cyrillic, Greek, Latin are **not** affected by the predicate.

## Regenerating the ban list

If the model/vocab changes: parse `tokenizer.ggml.tokens` from the GGUF (see
plan step 1 for the generator sketch + the GPT-2 byte-level-BPE encoding note),
keep ids whose stored string contains a char in `U+00E3–U+00ED`, and write the
JSON with the same header fields. Sanity-check against the live server's
`/tokenize` before shipping.