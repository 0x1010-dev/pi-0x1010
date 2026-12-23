import { test } from "node:test";
import * as assert from "node:assert/strict";

import { applyGuard, toPairs, type GuardOptions } from "./inject.ts";

const PAIRS: [number, number][] = [
	[95726, -100],
	[96424, -100],
];

function opts(overrides: Partial<GuardOptions> = {}): GuardOptions {
	return {
		models: new Set(["qwen4-35b-a3b"]),
		bias: PAIRS,
		format: "pairs",
		...overrides,
	};
}

test("applyGuard ignores non-object payloads", () => {
	assert.equal(applyGuard(undefined, opts()), undefined);
	assert.equal(applyGuard("x", opts()), undefined);
	assert.equal(applyGuard(null, opts()), undefined);
});

test("applyGuard ignores other models", () => {
	const payload = { model: "swift-1.5", messages: [] };
	assert.equal(applyGuard(payload, opts()), undefined);
});

test("applyGuard injects pairs for the target model without mutating input", () => {
	const payload = { model: "qwen4-35b-a3b", messages: [{ role: "user" }] };
	const out = applyGuard(payload, opts()) as { model: string; logit_bias: unknown };
	assert.deepEqual(out.logit_bias, PAIRS);
	assert.equal(out.model, "qwen4-35b-a3b");
	assert.equal("logit_bias" in payload, false);
});

test("applyGuard dict format output", () => {
	const payload = { model: "qwen4-35b-a3b" };
	const out = applyGuard(payload, opts({ bias: { "95726": -100 }, format: "dict" })) as {
		logit_bias: unknown;
	};
	assert.deepEqual(out.logit_bias, { "95726": -100 });
});

test("applyGuard merges and dedupes existing bias (idempotent re-fire)", () => {
	const payload = {
		model: "qwen4-35b-a3b",
		logit_bias: [
			[1, -50],
			[95726, -100],
		],
	};
	const out = applyGuard(payload, opts()) as { logit_bias: [number, number][] };
	assert.deepEqual(out.logit_bias, [
		[1, -50],
		[95726, -100],
		[96424, -100],
	]);
	const out2 = applyGuard({ ...payload, logit_bias: out.logit_bias }, opts()) as {
		logit_bias: [number, number][];
	};
	assert.deepEqual(out2.logit_bias, out.logit_bias);
});

test("applyGuard merges dict-form existing bias into pairs output", () => {
	const payload = { model: "qwen4-35b-a3b", logit_bias: { "7": -10 } };
	const out = applyGuard(payload, opts()) as { logit_bias: [number, number][] };
	assert.deepEqual(out.logit_bias, [[7, -10], ...PAIRS]);
});

test("toPairs normalizes shapes", () => {
	assert.equal(toPairs(undefined), undefined);
	assert.equal(toPairs(null), undefined);
	assert.deepEqual(toPairs([[1, -100]]), [[1, -100]]);
	assert.deepEqual(toPairs({ "1": -100 }), [[1, -100]]);
	assert.deepEqual(toPairs("junk"), undefined);
	assert.deepEqual(toPairs([["a", 1]]), []);
});
