import { test } from "node:test";
import * as assert from "node:assert/strict";

import { DEFAULT_RESERVE_TOKENS, resolveThresholdFraction } from "../src/editor.ts";

const model = { provider: "openai", id: "gpt-5.1", contextWindow: 128000 };

test("resolveThresholdFraction: built-in default reserve when settings are absent", () => {
	assert.equal(DEFAULT_RESERVE_TOKENS, 16384, "pi SETTINGS_DEFAULTS.compaction.reserveTokens");
	assert.equal(resolveThresholdFraction(undefined, model), 1 - 16384 / 128000);
	assert.equal(resolveThresholdFraction({}, model), 1 - 16384 / 128000);
	assert.equal(resolveThresholdFraction({ compaction: {} }, model), 1 - 16384 / 128000);
});

test("resolveThresholdFraction: global reserve, then per-model override wins", () => {
	assert.equal(
		resolveThresholdFraction({ compaction: { reserveTokens: 20000 } }, model),
		1 - 20000 / 128000,
	);
	assert.equal(
		resolveThresholdFraction(
			{
				compaction: {
					reserveTokens: 20000,
					modelOverrides: { "openai/gpt-5.1": { reserveTokens: 8000 } },
				},
			},
			model,
		),
		1 - 8000 / 128000,
	);
});

test("resolveThresholdFraction: disabled compaction has no threshold", () => {
	assert.equal(resolveThresholdFraction({ compaction: { enabled: false } }, model), null);
	assert.equal(
		resolveThresholdFraction({ compaction: { enabled: false, reserveTokens: 1000 } }, model),
		null,
	);
});

test("resolveThresholdFraction: no model / no window / reserve covering the window -> null", () => {
	assert.equal(resolveThresholdFraction(undefined, undefined), null);
	assert.equal(resolveThresholdFraction(undefined, { ...model, contextWindow: 0 }), null);
	assert.equal(
		resolveThresholdFraction({ compaction: { reserveTokens: 128000 } }, model),
		null,
		"reserve >= window leaves no positive threshold",
	);
});
