import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { after, test } from "node:test";
import { createRuntime, locate } from "./runtime.ts";
import { projectScope } from "./paths.ts";
import { getEntry, initScope, readManaged, saveEntry } from "./store.ts";
import { registerForgetCommand } from "./commands/forget.ts";
import { registerInitCommand } from "./commands/init.ts";
import { registerPrefsCommand, registerRememberCommand } from "./commands/rules.ts";

const root = mkdtempSync(join(tmpdir(), "nb-cmds-"));
after(() => rmSync(root, { recursive: true, force: true }));
process.env.PI_CODING_AGENT_DIR = join(root, "agent");
let next = 0;

type Handler = (args: string, ctx: ExtensionContext) => Promise<unknown>;

function harness(cwdOverride?: string) {
	process.env.PI_CODING_AGENT_DIR = join(root, `agent-${++next}`);
	const cwd = cwdOverride ?? join(root, `project-${++next}`);
	if (!cwdOverride) {
		mkdirSync(join(cwd, ".git"), { recursive: true });
	}
	const commands = new Map<string, Handler>();
	const pi = new Proxy(
		{},
		{
			get(_target, key) {
				if (key === "registerCommand") {
					return (name: string, def: { handler: Handler }) =>
						commands.set(name, def.handler);
				}
				throw new Error(`Unexpected pi access: ${String(key)}`);
			},
		},
	) as ExtensionAPI;
	const rt = createRuntime(pi);
	rt.session.reset();
	const notes: { message: string; type?: string }[] = [];
	let selection: string | undefined;
	let editorResult: string | undefined;
	let confirmResult = true;
	let inputResult: string | undefined;
	const ctx = new Proxy(
		{},
		{
			get(_target, key) {
				if (key === "cwd") return cwd;
				if (key === "hasUI") return true;
				if (key === "ui") {
					return {
						notify(message: string, type?: string) {
							notes.push({ message, type });
						},
						async select(_title: string, options: string[]) {
							return selection ?? options[0];
						},
						async input() {
							return inputResult;
						},
						async editor(_title: string, _prefill: string) {
							return editorResult;
						},
						async confirm() {
							return confirmResult;
						},
						setStatus() {},
						setWidget() {},
						theme: { fg: (_scope: string, text: string) => text },
					};
				}
				throw new Error(`Unexpected ctx access: ${String(key)}`);
			},
		},
	) as ExtensionContext;
	registerInitCommand(rt);
	registerRememberCommand(rt);
	registerPrefsCommand(rt);
	registerForgetCommand(rt);
	return {
		ctx,
		notes,
		run: (name: string, args = "") => commands.get(name.replace(/^\//, ""))!(args, ctx),
		set selection(v: string | undefined) {
			selection = v;
		},
		set editor(v: string | undefined) {
			editorResult = v;
		},
		set confirm(v: boolean) {
			confirmResult = v;
		},
		set input(v: string | undefined) {
			inputResult = v;
		},
	};
}

function initProject(h: ReturnType<typeof harness>) {
	initScope(projectScope({ root: h.ctx.cwd, name: "test" }, "repo"));
	return locate(h.ctx.cwd).scope!;
}

test("/nb:init creates a repo notebook and reports when one exists", async () => {
	const h = harness();
	await h.run("/nb:init", "repo");
	assert.equal(existsSync(join(h.ctx.cwd, ".pi", "notebook", "memories")), true);
	await h.run("/nb:init", "repo");
	assert.match(h.notes.at(-1)?.message ?? "", /already exists/);
});

test("/nb:init refuses directories without a git root", async () => {
	const plain = join(root, `plain-${++next}`);
	mkdirSync(plain, { recursive: true });
	const h = harness(plain);
	await h.run("/nb:init", "repo");
	assert.match(h.notes.at(-1)?.message ?? "", /Not inside a git repository/);
	assert.equal(existsSync(join(plain, ".pi", "notebook")), false);
});

test("/nb:remember writes a convention to the project and a preference globally", async () => {
	const h = harness();
	const scope = initProject(h);
	h.selection = `Convention (${basename(h.ctx.cwd)} only)`;
	await h.run("/nb:remember", "use pnpm, not npm");
	assert.deepEqual(readManaged(scope.agentsFile), ["use pnpm, not npm"]);

	h.selection = "Preference (everywhere)";
	await h.run("/nb:remember", "answer briefly");
	assert.deepEqual(readManaged(locate(h.ctx.cwd).global.agentsFile), ["answer briefly"]);
});

test("/nb:remember reports Already recorded on duplicate", async () => {
	const h = harness();
	initProject(h);
	h.selection = "Preference (everywhere)";
	await h.run("/nb:remember", "answer briefly");
	await h.run("/nb:remember", "answer briefly");
	assert.deepEqual(readManaged(locate(h.ctx.cwd).global.agentsFile), ["answer briefly"]);
	assert.match(h.notes.at(-1)?.message ?? "", /Already recorded/);
});

test("/nb:prefs clearing all rules notifies Cleared, empty on empty is a no-op", async () => {
	const h = harness();
	initProject(h);
	h.selection = "Preferences (everywhere)";
	h.editor = "- use pnpm";
	await h.run("/nb:prefs");
	assert.deepEqual(readManaged(locate(h.ctx.cwd).global.agentsFile), ["use pnpm"]);
	h.editor = "";
	await h.run("/nb:prefs");
	assert.deepEqual(readManaged(locate(h.ctx.cwd).global.agentsFile), []);
	assert.match(h.notes.at(-1)?.message ?? "", /Cleared all/);
});

test("/nb:remember prompts for input when no argument is given", async () => {
	const h = harness();
	initProject(h);
	h.selection = "Preference (everywhere)";
	h.input = "prefer concise replies";
	await h.run("/nb:remember");
	assert.deepEqual(readManaged(locate(h.ctx.cwd).global.agentsFile), ["prefer concise replies"]);
});

test("/nb:prefs replaces the managed rules from the editor", async () => {
	const h = harness();
	initProject(h);
	h.selection = "Preferences (everywhere)";
	h.editor = "- use pnpm\n- answer briefly";
	await h.run("/nb:prefs");
	assert.deepEqual(readManaged(locate(h.ctx.cwd).global.agentsFile), [
		"use pnpm",
		"answer briefly",
	]);

	h.editor = undefined;
	await h.run("/nb:prefs");
	assert.deepEqual(readManaged(locate(h.ctx.cwd).global.agentsFile), [
		"use pnpm",
		"answer briefly",
	]);
});

test("/nb:forget deletes after confirmation and keeps on decline", async () => {
	const h = harness();
	const scope = initProject(h);
	saveEntry(scope, "Obsolete", "No longer true.");
	assert.ok(getEntry(scope, 1));

	h.confirm = true;
	await h.run("/nb:forget", "M1 obsolete");
	assert.equal(getEntry(scope, 1), undefined);

	saveEntry(scope, "Keep me", "Still true.");
	h.confirm = false;
	await h.run("/nb:forget", "M2 keep");
	assert.ok(getEntry(scope, 2));
});

test("/nb:forget without refs shows usage", async () => {
	const h = harness();
	initProject(h);
	await h.run("/nb:forget", "no refs here");
	assert.match(h.notes.at(-1)?.message ?? "", /Usage: \/nb:forget/);
});
