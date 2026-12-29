export interface ScmFileLike {
	path: string;
	x: string;
	y: string;
}

export type ScmFileKind = "staged" | "unstaged" | "untracked" | "both";

export function scmFileKind(f: ScmFileLike): ScmFileKind {
	if (f.x === "?" && f.y === "?") return "untracked";
	const staged = f.x !== " " && f.x !== "?";
	const unstaged = f.y !== " " && f.y !== "?";
	if (staged && unstaged) return "both";
	if (staged) return "staged";
	return "unstaged";
}

export function scmInStagedList(f: ScmFileLike): boolean {
	const kind = scmFileKind(f);
	return kind === "staged" || kind === "both";
}

export function scmInChangesList(f: ScmFileLike): boolean {
	const kind = scmFileKind(f);
	return kind === "unstaged" || kind === "untracked" || kind === "both";
}

export interface ScmChangeLists<T> {
	staged: T[];
	unstaged: T[];
}

export function splitScmFiles<T extends ScmFileLike>(files: readonly T[]): ScmChangeLists<T> {
	const staged: T[] = [];
	const unstaged: T[] = [];
	for (const f of files) {
		if (scmInStagedList(f)) staged.push(f);
		if (scmInChangesList(f)) unstaged.push(f);
	}
	return { staged, unstaged };
}

export function scmStatusLetter(f: ScmFileLike): string {
	const code = f.x !== " " && f.x !== "?" ? f.x : f.y;
	if (!code || code === " " || code === "?") return "U";
	return code;
}

export interface ScmStatLike {
	add: number;
	del: number;
}

export interface ScmStatSummary {
	count: number;
	add: number;
	del: number;
}

export function sumScmStats<T extends ScmFileLike>(
	files: readonly T[],
	stats: ReadonlyMap<string, ScmStatLike>,
): ScmStatSummary {
	let add = 0;
	let del = 0;
	for (const f of files) {
		const st = stats.get(f.path);
		if (!st) continue;
		add += st.add;
		del += st.del;
	}
	return { count: files.length, add, del };
}
