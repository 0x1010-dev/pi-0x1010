import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { buildDict, buildPairs, parseBanList, type BanList } from "./ban-list.ts";
import { applyGuard, type BiasFormat } from "./inject.ts";

/**
 * qwen4-cjk-guard
 *
 * Stops stock Qwen4-35B-A3B from leaking CJK tokens into output and tool-call
 * arguments (a model-weight defect, HF discussion #45) by injecting a logit_bias
 * ban on every request whose `model` matches. The ban list covers all token ids
 * whose bytes intersect the CJK range (UTF-8 lead bytes 0xE3-0xED). See
 * docs/qwen4-cjk-ban-plan.md for research, verification, and the generator.
 *
 * Design notes:
 * - Standalone extension on pi's `before_provider_request` hook; it does NOT
 *   touch pi-llama-think or any other provider. Gating is on `payload.model`,
 *   so it works with any provider serving the target model.
 * - Pair-form logit_bias ([[id, -100], ...]) — the beellama/llama.cpp fast
 *   path. The OpenAI dict form costs ~6-8s TTFT per request on the beellama
 *   router (verified; plan step 2).
 * - Env knobs:
 *     QWEN4_CJK_GUARD=off          disable entirely (CJK-quote workaround / rollback)
 *     QWEN4_CJK_GUARD_FILE=path    ban-list JSON (default: bundled cjk-ban-ids.json)
 *     QWEN4_CJK_GUARD_MODELS=a,b   target model ids (default: qwen4-35b-a3b)
 *     QWEN4_CJK_GUARD_FORMAT=dict  use OpenAI dict form (default: pairs)
 * - Known cost (accepted): legitimate CJK quotes/translations get blocked.
 * - The ban list is vocab-specific: regenerate it if the model/vocab changes
 *   (the JSON header records the source GGUF and vocab length).
 */

const DEFAULT_MODELS = "qwen4-35b-a3b";
const BIAS_VALUE = -100;
const DISABLE_VALUES = new Set(["0", "off", "false", "no"]);

export default function (pi: ExtensionAPI) {
	const toggle = (process.env.QWEN4_CJK_GUARD ?? "on").trim().toLowerCase();
	if (DISABLE_VALUES.has(toggle)) return;

	const file = process.env.QWEN4_CJK_GUARD_FILE ?? join(import.meta.dirname, "cjk-ban-ids.json");
	let banList: BanList;
	try {
		banList = parseBanList(readFileSync(file, "utf8"));
	} catch (err) {
		console.error(
			`qwen4-cjk-guard: disabled — could not load ${file}: ${
				err instanceof Error ? err.message : String(err)
			}`,
		);
		return;
	}

	const formatValue = (process.env.QWEN4_CJK_GUARD_FORMAT ?? "pairs").trim().toLowerCase();
	if (formatValue !== "pairs" && formatValue !== "dict") {
		console.error(
			`qwen4-cjk-guard: unknown QWEN4_CJK_GUARD_FORMAT=${formatValue}; using pairs`,
		);
	}
	const format: BiasFormat = formatValue === "dict" ? "dict" : "pairs";
	const models = new Set(
		(process.env.QWEN4_CJK_GUARD_MODELS ?? DEFAULT_MODELS)
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean),
	);
	if (models.size === 0) {
		console.error("qwen4-cjk-guard: disabled — QWEN4_CJK_GUARD_MODELS is empty");
		return;
	}
	const bias =
		format === "pairs"
			? buildPairs(banList.ids, BIAS_VALUE)
			: buildDict(banList.ids, BIAS_VALUE);

	pi.on("before_provider_request", (event) =>
		applyGuard(event.payload, { models, bias, format }),
	);
}
