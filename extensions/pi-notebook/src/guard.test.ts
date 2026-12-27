import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FILES_REASON, guardToolCall, managedWriteChanged } from "./guard.ts";
import { appendManaged } from "./store.ts";

const home = "/Users/me";
const roots = [`${home}/.pi/agent/pi-notebook`];
const base = { cwd: "/repo", roots, agentsFiles: [], home };
const BLOCK = { action: "block", reason: FILES_REASON };

test("allows notebook reading and browsing but routes model file writes through tools", () => {
	const call = (toolName: string, path: string) =>
		guardToolCall({ ...base, toolName, input: { path } });
	assert.equal(call("read", ".pi/notebook/memories/0001-x.md"), undefined);
	assert.equal(call("ls", "/repo/.pi/notebook"), undefined);
	assert.deepEqual(call("edit", "/other/.pi/notebook/handoff.md"), BLOCK);
	assert.deepEqual(call("write", "~/.pi/agent/pi-notebook/global/memories/0001-x.md"), BLOCK);
	assert.equal(call("grep", `${home}/.pi/agent/pi-notebook`), undefined);
	assert.equal(call("read", "src/notebook.ts"), undefined);
	assert.equal(call("read", ".pi/settings.json"), undefined);
	assert.equal(call("read", "/Code/pi-notebook/src/index.ts"), undefined);
});

test("a file named `..foo` inside the notebook root is still blocked", () => {
	assert.deepEqual(
		guardToolCall({
			...base,
			toolName: "write",
			input: { path: `${home}/.pi/agent/pi-notebook/..foo` },
		}),
		BLOCK,
	);
});

test("shell reading and browsing do not trigger notebook guard warnings", () => {
	const bash = (command: string) =>
		guardToolCall({ ...base, toolName: "bash", input: { command } });
	assert.equal(bash("cat .pi/notebook/handoff.md"), undefined);
	assert.equal(bash(`ls ${home}/.pi/agent/pi-notebook`), undefined);
	assert.equal(bash("cd ~/Code/Personal/pi-notebook && npm test"), undefined);
	assert.equal(bash("ls .pi/skills"), undefined);
});

test("verifies the managed AGENTS.md section against the resulting file", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "nb-guard-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "AGENTS.md");
	appendManaged(file, "## Preferences", "use pnpm");
	const src = readFileSync(file, "utf8");
	const g = (toolName: string, input: Record<string, unknown>) =>
		guardToolCall({
			...base,
			cwd: dir,
			agentsFiles: [file],
			toolName,
			input: { path: "AGENTS.md", ...input },
		});

	const verdict = g("edit", {
		edits: [{ oldText: "- use pnpm", newText: "- use npm" }],
	});
	assert.equal(verdict?.action, "verify");
	if (verdict?.action !== "verify") {
		assert.fail("Expected a managed section snapshot");
	}
	assert.equal(managedWriteChanged(verdict.snapshot), false);
	writeFileSync(file, src.replace("## Preferences", "## Prefs"));
	assert.equal(managedWriteChanged(verdict.snapshot), false);
	writeFileSync(file, src.replace("- use pnpm", "- use npm"));
	assert.equal(managedWriteChanged(verdict.snapshot), true);
	writeFileSync(file, "# fresh");
	assert.equal(managedWriteChanged(verdict.snapshot), true);

	const created = g("write", { content: src });
	assert.equal(created?.action, "verify");
	if (created?.action !== "verify") {
		assert.fail("Expected a managed section snapshot");
	}
	writeFileSync(file, src);
	assert.equal(managedWriteChanged(created.snapshot), true);
	assert.equal(g("read", {}), undefined);
});

test("symlinks into the notebook root are blocked, and out of it are not smuggled", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "nb-guard-link-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const notebook = join(dir, "nb");
	const outside = join(dir, "outside");
	mkdirSync(notebook);
	mkdirSync(outside);
	symlinkSync(notebook, join(dir, "link-in"));
	symlinkSync(outside, join(dir, "link-out"));
	symlinkSync(outside, join(notebook, "escape"));
	const g = (toolName: string, input: Record<string, unknown>) =>
		guardToolCall({
			toolName,
			input,
			cwd: dir,
			roots: [notebook],
			agentsFiles: [],
		});
	assert.deepEqual(g("write", { path: join(dir, "link-in", "memories", "0001-x.md") }), BLOCK);
	assert.equal(g("write", { path: join(dir, "link-out", "plain.txt") }), undefined);
	// Lexically inside the notebook but resolving outside: still blocked.
	assert.deepEqual(g("write", { path: join(notebook, "escape", "plain.txt") }), BLOCK);
});
