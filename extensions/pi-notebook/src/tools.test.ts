import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeMemoryFiles } from "./tools/memory-save.ts";
import { parseQuery } from "./tools/memory-search.ts";

test("related paths normalize, deduplicate, need not exist, and may point outside the project", () => {
	assert.deepEqual(
		normalizeMemoryFiles(["src/a.ts", "./src/b.ts", " ", "src/a.ts", "src/missing.ts"]),
		["src/a.ts", "./src/b.ts", "src/missing.ts"],
	);
	assert.deepEqual(
		normalizeMemoryFiles(["/opt/services/data/models/models.ini", "../outside", "src/a.ts"]),
		["/opt/services/data/models/models.ini", "../outside", "src/a.ts"],
	);
});

test("query parsing", () => {
	assert.deepEqual(parseQuery(" * "), { mode: "all" });
	assert.deepEqual(parseQuery("Handoff"), { mode: "handoff" });
	assert.deepEqual(parseQuery("M3, ~M1"), {
		mode: "refs",
		refs: ["M3", "~M1"],
	});
	assert.deepEqual(parseQuery("auth #cookies"), {
		mode: "keywords",
		words: ["auth", "#cookies"],
	});
	assert.deepEqual(parseQuery(""), { mode: "keywords", words: [] });
});
