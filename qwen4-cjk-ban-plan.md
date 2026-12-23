# Qwen4 CJK Token Ban — Implementation Plan

**Goal:** stop stock Qwen4-35B-A3B from leaking Chinese characters into output/tool-call arguments, without changing model, sampling, or speed.

**Status:** steps 1-4 DONE 2026-12-23 — ban list generated (66,394 ids), logit_bias format verified (**pair format, not dict** — dict costs 6-8s TTFT on beellama), extension `extensions/qwen4-cjk-guard/` built + unit-tested (179/179), docs written. Remaining: live test plan (step 5) via dev loop (commit → clone → /reload).

---

## 1. Problem & evidence

Qwen4-35B-A3B has a **model-weight defect**: CJK tokens (mostly Simplified Chinese) leak into non-CJK output, including tool-call arguments. Chinese inside a bash/edit command string breaks the tool call — functional impact, not cosmetic.

Evidence (researched 2026-12-23):
- **HF discussion #45** (official Qwen repo): same leak rate across vLLM/SGLang/llama.cpp, H100/DGX Spark, BF16/FP8/Q4–Q8, **even greedy decoding**. Model's own distribution ranks leak tokens 2–4 under rescore → not an engine/quant/prompt bug. https://huggingface.co/Qwen/Qwen4-35B-A3B/discussions/45
- **dev.to writeup** (Russian test): quant/MTP/KV ruled out. t=0: 1.4% of answers affected; t=0.7: 4.4%. presence_penalty: no effect. **logit_bias CJK ban: 0/200 leaks, no tool regression, −1% decode speed, clean text byte-identical.** https://dev.to/__9bd85532da9/qwen4-kept-writing-chinese-in-my-russian-answers-one-logitbias-fixed-it-5aob + gist: https://gist.github.com/ErnisBadmae/a870f2e8f57ab9f4880fca79ea703796
- **omlx #5972** (related agent symptom): 2nd tool call sometimes emitted in wrong tool-call dialect → tool call silently lost. https://github.com/jundot/omlx/issues/5972
- dev.to: tool calls 15/15 succeed at t=0; failures at t>0 (we run t=1.0 thinking mode per model card — card mandates it, do NOT lower).

**Model card audit (done):** our preset already matches official thinking-mode sampling exactly (temp 1.0 / top_p 0.95 / top_k 20 / min_p 0 / presence_penalty 0). Card warns presence_penalty > 0 → language mixing; we're at 0. The t=0.7/presence-1.5 numbers circulating are **non-thinking mode** — not applicable. **No sampling changes needed.**

## 2. Chosen approach

Ban CJK-range tokens via `logit_bias` on requests to the stock qwen4 model. Ban predicate (dev.to-proven): any token whose UTF-8 bytes contain a lead byte **0xE3–0xED** (covers U+3000–U+DFFF: CJK punctuation, kana, Han ideographs, Hangul). Safe precision: UTF-8 continuation bytes are 0x80–0xBF, never in 0xE3–0xED, so a hit always means a real CJK-range character (or invalid UTF-8). Fullwidth forms (U+FF00+, lead 0xEF), emoji (F0–F4), Cyrillic, Greek, Latin are NOT affected.

Expected effect (dev.to, same engine family): leaks → ~0, tool calls unaffected, ~1% slower decode, clean outputs byte-identical.

Known cost (accepted by user): legitimate CJK quotes/translations get blocked; CJK punctuation too. Workaround = disable injection when needed.

## 3. Key facts (iceland)

| Thing | Value |
|---|---|
| Server | beellama llama-server 0.5.2, iceland, `http://localhost:55262` (confirm port via `docker ps`) |
| Model | `qwen4-35b-a3b` (stock Q4_K_M, DFlash2, 1M ctx) — **the agent's own backend** |
| Weights | `/opt/services/data/models/qwen4-35b-a3b/Qwen4-35B-A3B-Q4_K_M.gguf` (split 3-way) |
| Vocab | 248,320 padded (model card); GGUF `tokenizer.ggml.tokens` length TBD at impl time |
| Presets | `/opt/services/data/models/models.ini` |
| Extension | `~/.pi/agent/git/github.com/0x1010-dev/pi-0x1010/extensions/pi-llama-think/` (index.ts ~404 lines, parse.ts) |
| pi docs | `/usr/lib/node_modules/pi/packages/coding-agent/docs/` — start: `extensions.md`, `custom-provider.md`, `sdk.md`, `models-configuration.md`, `llama-cpp.md` |

Extension facts (verified 2026-12-23): pi-llama-think registers a **provider** (`pi.registerProvider(createLlamaThinkProvider())`), builds model entries with `thinkingLevelMap` + chat-template kwargs (`enable_thinking`, `reasoning_effort`, `preserve_thinking`), talks to the server via `fetch(${this.serverUrl}${path})`. It does NOT currently build the raw chat-completions body — that happens in pi's core provider layer.

**Injection point RESOLVED (2026-12-23):** pi exposes a first-class extension hook `before_provider_request` (extensions.md; type `BeforeProviderRequestEvent { type, payload: unknown }` in `dist/core/extensions/types.d.ts`). It fires after pi builds the full request payload, before HTTP send; returning a value replaces the payload. Handlers run in extension load order; return `undefined` to keep payload. No model field on the event — gate on `payload.model` inside the OpenAI-format body. This makes pi-llama-think untouched and works with any provider serving the model.

## 4. Implementation steps

### Step 1 — Generate ban list
Parse `tokenizer.ggml.tokens` from the GGUF (offline; do NOT install system packages on iceland — use `pip install --user gguf`, a venv, or a throwaway container with python+gguf). Keep token IDs whose bytes intersect 0xE3–0xED.

```python
# sketch — adapt to whatever GGUF reader you use
import json
from gguf import GGUFReader  # or manual parse
r = GGUFReader("/opt/services/data/models/qwen4-35b-a3b/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf")
toks = r.fields["tokenizer.ggml.tokens"]  # list of str
ban = [i for i, t in enumerate(toks)
       if any(0xE3 <= b <= 0xED for b in t.encode("utf-8"))]
json.dump(ban, open("cjk-ban-ids.json", "w"))
print(len(ban), "of", len(toks))
```
Expect roughly 60–70k IDs (dev.to: 66,394/248,044 on tiktoken; GGUF vocab differs — trust the measured count).
Sanity checks: `/tokenize` "的" → its ID must be in the list; " the", "bash", emoji, Cyrillic samples must NOT be.

### Step 2 — Verify logit_bias format on beellama — DONE 2026-12-23
**Use the PAIR format: `"logit_bias": [[<id>, -100], ...]`. NOT the OpenAI dict format.**

Verified on live router (qwen4-35b-a3b loaded, /tmp test scripts):
- **Pair format** `[[id, -100], ...]` (66,394 entries, 1.06 MB): TTFT **0.25s** (baseline 0.15-0.7s — no measurable cost), blocks CJK 4/4 on a forced-的 prompt, blocks merged BPE variants, English clean, decode 38-50 tok/s (normal). Matches dev.to's ~1% claim (they used pairs on direct llama.cpp).
- **Dict format** `{"id": -100, ...}`: **TTFT 6.6-8.0s per request** — the beellama router takes a slow per-entry path for dicts (~+3s router parse + ~+3s instance). Fixed per-request cost (independent of completion length: 96- and 320-token runs both +3.1-3.3s instance-side). Decode unaffected. **Avoid.**
- Both formats accepted at ~1 MB; blocking confirmed for both; only pairs are fast.
- Single-token bias is INSUFFICIENT even when it works: merged BPE tokens leak ("的一" = single token 96424, not 95726). Full list covers them (they contain CJK bytes too).
- Bias value -100 sufficient (-1e30 same). `chat_template_kwargs: {"enable_thinking": false, "reasoning_effort": "off"}` needed for thinking-off tests (server default reasoning_effort=low conflicts with enable_thinking=false alone → 500).

GGUF tokenizer encoding discovery (step 1): this GGUF stores tokens in **GPT-2 byte-level-BPE unicode form** (`tokenizer.ggml.model=gpt2`): byte b → chr(b) for printable set (33-126, 161-172, 174-255), else chr(256+i) over sorted non-printable bytes. CJK lead bytes 0xE3-0xED (227-237, all ≥174) are stored AS-IS, so the ban predicate on the stored string = char in U+00E3-U+00ED. llama.cpp inverts at load (verified: /tokenize ground truth matches). Naive UTF-8-byte predicate on stored strings finds 0 tokens.

### Step 3 — Injection point (DECIDED)
**Chosen: standalone extension `extensions/qwen4-cjk-guard/` using pi's `before_provider_request` hook.**

```typescript
pi.on("before_provider_request", (event) => {
  const p = event.payload as { model?: string };
  if (p.model !== TARGET_MODEL) return;      // strict gate: model id match
  if (!banList || !enabled()) return;        // ban file loaded + toggle on
  return { ...p, logit_bias: banList };
});
```

Rationale (vs alternatives evaluated 2026-12-23):
- **Not inside pi-llama-think**: that extension is a generic llama.cpp provider (live discovery, any model/server); the ban is a workaround for one buggy checkpoint with a vocab-specific ban list that must be regenerated on model change. Separation keeps generic tooling clean.
- **Provider-agnostic**: hook fires for every provider; gating on `payload.model` works with llama-think, built-in llama.cpp, or any remote qwen4 host.
- **Rollback = toggle/unload**, no code change inside any other extension.
- Kills the reverse-proxy fallback (no extra long-running service — ops constraint: agent depends on this server).

Rejected alternatives: model-config passthrough (no per-model extra body params found); reverse proxy (extra hop + service to keep alive); server-side `--logit-bias` ini key (value passthrough unverified, 66k flags impractical).

Caveats: event payload is `unknown` and carries no model field — verify OpenAI-format body shape (`payload.model`) at impl time; hook fires for ALL providers — gate strictly (model id + ban file exists + toggle); ~1 MB payload per turn — measure latency (dev.to: fine on llama.cpp).

### Step 4 — Wire it up — DONE 2026-12-23
Extension `extensions/qwen4-cjk-guard/` (monorepo), auto-discovered via `pi.extensions: ["extensions/*/index.ts"]`:
- `index.ts` — pi factory: env knobs, ban-list load (bundled JSON via `import.meta.dirname`), `before_provider_request` wiring.
- `ban-list.ts` — parse `cjk-ban-ids.json`, `buildPairs`/`buildDict`.
- `inject.ts` — pure `applyGuard`/`toPairs`: gate on `payload.model`, merge+dedupe by id (idempotent re-fire), emit pairs (default) or dict.
- `cjk-ban-ids.json` — bundled ban list (66,394 ids, 526 KB), header records source GGUF + vocab length.
- `ban-list.test.ts`, `inject.test.ts` — unit tests (9 new; 179/179 pass; `tsc --noEmit` + prettier clean).
- Env: `QWEN4_CJK_GUARD=off` disables; `QWEN4_CJK_GUARD_FILE`/`_MODELS`/`_FORMAT` override path/targets/format.
- Scope default: **stock `qwen4-35b-a3b` only** (uncensored preset excluded for now — same vocab, ban harmless, add via `QWEN4_CJK_GUARD_MODELS` if desired).
- Docs: `docs/qwen4-cjk-guard.md`.

### Step 5 — Test plan
1. List sanity (step 1 checks).
2. Format/block verification (step 2).
3. End-to-end leak rate: 20 prompts × 3 runs with CJK detector (regex `[\u3000-\u9fff\uac00-\ud7af]`) on output, injection off vs on → expect >0 vs 0 (dev.to methodology).
4. Tool-call test: agent-style prompts forcing bash/edit calls → calls parse, args CJK-free.
5. Speed: `timings.predicted_per_second` before/after — expect ≈ −1%.
6. Edge: CJK quote request (confirm blocked, note workaround), emoji/Cyrillic/Greek unaffected, one clean English run byte-comparable.
7. Live soak: run pi normally on stock qwen4 for a day; no regressions in tool calls, thinking output, or speed.

## 5. Risks & notes
- Blocks legitimate CJK (accepted; toggle exists).
- ~1 MB request body per turn — verify no pi/llama-server latency issue (dev.to: fine on llama.cpp).
- Ban list is vocab-specific: regenerate if model/vocab changes (note the GGUF file + vocab length in the list file header).
- Reasoning/thinking output also gets banned — fine (English thinking); HF #45 shows leaks occur in thinking too.
- Do NOT touch sampling (card-compliant) or temperature (card mandates t=1.0 thinking; lowering trades quality for a problem the ban fixes outright).
- Server-side `--logit-bias` ini key exists but value passthrough unverified — don't rely on it without testing.

## 6. Rollback
Disable injection (toggle / remove wrapper). No server-side state; ban list file is inert. Zero risk to current setup.

## 7. References
- Model card (sampling + reasoning_effort + known params): https://huggingface.co/Qwen/Qwen4-35B-A3B
- HF discussion #45 (root cause, lm_head damping research, kataguru checkpoints): same page, thread
- dev.to ban writeup + gist (ban list scripts, paired-run methodology): links in §1
- note.com settings study (presence_penalty worsens mixing; tuned versions break tool calls): https://note.com/shugo/n/nbd9951489973
- omlx #5972 (tool-call dialect issue): https://github.com/jundot/omlx/issues/5972
- Alternatives evaluated & rejected this round: kataguru No-CJK-Bleed GGUF (stock-lineage fix baked in, but custom quants unverified for agentic use + DFlash2 drafter likely incompatible), uncensored preset switch (82 vs 114 tok/s, 512K ctx), language LoRAs (break parallel tool calls per note.com).