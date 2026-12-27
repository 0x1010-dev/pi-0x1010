import { execFile } from "node:child_process";

export interface GitStatus {
	/** Modified + staged + untracked entries. */
	dirty: number;
	/** Commits ahead of the upstream branch; 0 when there is no upstream. */
	ahead: number;
	/** Commits behind the upstream branch; 0 when there is not. */
	behind: number;
}

function git(cwd: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile("git", args, { cwd, timeout: 5000 }, (err, stdout) => {
			if (err) reject(err);
			else resolve(stdout);
		});
	});
}

/** Parse `git status --porcelain` output -> dirty entry count. */
export function parsePorcelain(porcelain: string): number {
	return porcelain.split("\n").filter((l) => l.length > 0).length;
}

/** Parse `rev-list --left-right --count` output ("behind\tahead") -> counts. */
export function parseAheadBehind(out: string): { ahead: number; behind: number } {
	const [b, a] = out.trim().split(/\s+/);
	return { behind: Number(b) || 0, ahead: Number(a) || 0 };
}

/**
 * Cached git working-tree status for the footer.
 *
 * `refresh()` runs git off the render path and returns a promise that
 * resolves once the result lands in the cache, so callers can re-render
 * when fresh data arrives. Refreshes serialize on a chain — never overlap,
 * never dropped: a refresh requested while one is in flight runs right
 * after it. Refresh on agent_start / agent_settled / every 5 s — never
 * per render.
 */
export function createGitStatusTracker(cwd: string) {
	let cached: GitStatus | null = null;
	let chain: Promise<unknown> = Promise.resolve();

	function refresh(): Promise<GitStatus | null> {
		const run = chain.then(async (): Promise<GitStatus | null> => {
			try {
				// -uall: count each untracked file, not just its directory.
				const porcelain = await git(cwd, ["status", "--porcelain", "-uall"]);
				let ahead = 0;
				let behind = 0;
				try {
					// "rev-list --left-right --count @{upstream}...HEAD" -> "behind\tahead"
					const out = await git(cwd, [
						"rev-list",
						"--left-right",
						"--count",
						"@{upstream}...HEAD",
					]);
					({ ahead, behind } = parseAheadBehind(out));
				} catch {
					// No upstream (or not a git repo branch): leave 0/0.
				}
				cached = { dirty: parsePorcelain(porcelain), ahead, behind };
			} catch {
				// Not a git repo / git missing: keep last known.
			}
			return cached;
		});
		chain = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	return {
		refresh,
		get: (): GitStatus | null => cached,
	};
}
