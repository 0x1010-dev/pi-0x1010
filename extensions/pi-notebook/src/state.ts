import { readFileSync } from "node:fs";
import { join } from "node:path";
import { notebookHome } from "./paths.ts";
import { atomicWrite } from "./store.ts";

export interface PersistentState {
	/** Project roots where the user chose "never ask". */
	declined: string[];
}

function statePath(): string {
	return join(notebookHome(), "state.json");
}

export function loadState(): PersistentState {
	try {
		const raw = JSON.parse(readFileSync(statePath(), "utf8"));
		return {
			declined: Array.isArray(raw.declined) ? raw.declined : [],
		};
	} catch {
		return { declined: [] };
	}
}

export function saveState(state: PersistentState): void {
	atomicWrite(statePath(), `${JSON.stringify(state, null, 2)}\n`);
}
