import { test } from "node:test";
import * as assert from "node:assert/strict";

import { buildDict, buildPairs, parseBanList } from "./ban-list.ts";

test("parseBanList extracts ids and meta", () => {
	const ban = parseBanList(
		JSON.stringify({
			source: "/models/x.gguf",
			vocabLength: 100,
			count: 2,
			predicate: "p",
			encoding: "e",
			generated: "2026-12-23",
			ids: [5, 95726],
		}),
	);
	assert.deepEqual(ban.ids, [5, 95726]);
	assert.equal(ban.meta.source, "/models/x.gguf");
	assert.equal(ban.meta.vocabLength, 100);
	assert.equal(ban.meta.generated, "2026-12-23");
});

test("parseBanList rejects malformed input", () => {
	assert.throws(() => parseBanList("not json"));
	assert.throws(() => parseBanList(JSON.stringify({ ids: [] })), /no ids/);
	assert.throws(() => parseBanList(JSON.stringify({})), /no ids/);
	assert.throws(() => parseBanList(JSON.stringify({ ids: [1, -2] })), /invalid token id/);
	assert.throws(() => parseBanList(JSON.stringify({ ids: [1.5] })), /invalid token id/);
	assert.throws(() => parseBanList(JSON.stringify({ ids: ["a"] })), /invalid token id/);
});

test("parseBanList rejects count/id mismatch, duplicates and bad vocabLength", () => {
	assert.throws(
		() => parseBanList(JSON.stringify({ ids: [1, 2], count: 3 })),
		/count 3 does not match 2/,
	);
	assert.throws(() => parseBanList(JSON.stringify({ ids: [1, 1] })), /duplicate token id: 1/);
	assert.throws(
		() => parseBanList(JSON.stringify({ ids: [1], vocabLength: -5 })),
		/invalid vocabLength/,
	);
	assert.throws(() => parseBanList(JSON.stringify({ ids: [1], count: 1.5 })), /invalid count/);
});

test("buildPairs and buildDict", () => {
	assert.deepEqual(buildPairs([1, 2], -100), [
		[1, -100],
		[2, -100],
	]);
	assert.deepEqual(buildDict([1, 2], -100), { "1": -100, "2": -100 });
});
