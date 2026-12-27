import { test } from "node:test";
import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { createGitStatusTracker, parseAheadBehind, parsePorcelain } from "../src/git.ts";

const run = promisify(execFile);
async function git(cwd: string, ...args: string[]): Promise<void> {
	await run("git", args, { cwd });
}

test("parsePorcelain: counts entries, ignores the trailing newline", () => {
	assert.equal(parsePorcelain(""), 0);
	assert.equal(parsePorcelain("M a.ts\n?? b.ts\n M c.ts\n"), 3);
	assert.equal(parsePorcelain("M a.ts\nM b.ts"), 2);
});

test("tracker: -uall counts each untracked file, dirty includes modifications", async () => {
	const dir = await mkdtemp(join(tmpdir(), "cbar-git-"));
	await git(dir, "init", "-q");
	await git(dir, "config", "user.email", "test@example.com");
	await git(dir, "config", "user.name", "test");
	await writeFile(join(dir, "tracked.txt"), "v1\n");
	await git(dir, "add", ".");
	await git(dir, "commit", "-qm", "init");

	await writeFile(join(dir, "tracked.txt"), "v2\n"); // modified
	await mkdir(join(dir, "fresh"));
	await writeFile(join(dir, "fresh", "a.txt"), "a\n");
	await writeFile(join(dir, "fresh", "b.txt"), "b\n"); // 2 untracked files, one dir

	const tracker = createGitStatusTracker(dir);
	assert.equal(tracker.get(), null, "no cache before first refresh");
	assert.deepEqual(await tracker.refresh(), { dirty: 3, ahead: 0, behind: 0 });
	assert.deepEqual(tracker.get(), { dirty: 3, ahead: 0, behind: 0 });
});

test("tracker: non-repo returns null and keeps cache", async () => {
	const dir = await mkdtemp(join(tmpdir(), "cbar-nongit-"));
	const tracker = createGitStatusTracker(dir);
	assert.equal(await tracker.refresh(), null);
	assert.equal(tracker.get(), null);
});

test("parseAheadBehind: left column = behind, right = ahead", () => {
	assert.deepEqual(parseAheadBehind("0\t0\n"), { ahead: 0, behind: 0 });
	assert.deepEqual(parseAheadBehind("2\t5\n"), { ahead: 5, behind: 2 });
	assert.deepEqual(parseAheadBehind("  3 \t 1 \n"), { ahead: 1, behind: 3 });
	assert.deepEqual(parseAheadBehind(""), { ahead: 0, behind: 0 });
});
