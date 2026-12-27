import { test } from "node:test";
import * as assert from "node:assert/strict";

import { resolveCbarTarget } from "../index.ts";

test("resolveCbarTarget: explicit on/off, toggle default, unknown rejected", () => {
	assert.equal(resolveCbarTarget("on", false), true);
	assert.equal(resolveCbarTarget("OFF", true), false);
	assert.equal(resolveCbarTarget("", false), true);
	assert.equal(resolveCbarTarget(" toggle ", true), false);
	assert.equal(resolveCbarTarget("banana", false), undefined);
});
