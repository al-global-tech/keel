import type { SessionTreeEntry } from "../../types";

export const TREE_MIN_WIDTH = 340;
export const TREE_MAX_WIDTH = 900;
export const TREE_DEFAULT_WIDTH = 440;

export const TREE_BRANCH_COLORS = [
	"#a78bfa",
	"#38bdf8",
	"#f472b6",
	"#2dd4bf",
	"#fb923c",
	"#facc15",
	"#c084fc",
	"#4ade80",
] as const;

export const TREE_LANE_X = 16;
export const TREE_LANE_STEP = 14;

export function treeBranchColor(colorIndex: number): string {
	const count = TREE_BRANCH_COLORS.length;
	return TREE_BRANCH_COLORS[((colorIndex % count) + count) % count];
}

export function treeGutterWidth(maxLane: number): number {
	return Math.max(46, TREE_LANE_X + Math.max(0, maxLane) * TREE_LANE_STEP + 18);
}

export function shortBranchLabel(raw: string, max = 10): string {
	const flat = raw.replace(/\s+/g, " ").trim();
	if (!flat) return "";
	return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export function isToolOnlyMessage(node: Pick<SessionTreeEntry, "kind" | "role" | "preview" | "tools">): boolean {
	return (
		node.kind === "message" &&
		node.role === "assistant" &&
		!node.preview &&
		Array.isArray(node.tools) &&
		node.tools.length > 0
	);
}

function isInlineChild(node: SessionTreeEntry): boolean {
	if (node.kind === "message") return node.role === "toolResult" || node.role === "tool";
	if (node.kind === "other") return true;
	return node.kind === "custom" && !node.fillsEditor;
}

export interface SessionTreeBranch {
	id: string;

	root: SessionTreeEntry;
	isRootTree: boolean;

	treeIndex: number;
	colorIndex: number;

	count: number;

	active: boolean;
}

export interface SessionTreeLayoutRow {
	node: SessionTreeEntry;

	rowIndex: number;

	level: number;

	lane: number;
	branchId: string;
	treeIndex: number;

	isBranchRoot: boolean;
	hasChildren: boolean;
	collapsed: boolean;
}

export interface SessionTreeLayoutDivider {
	type: "divider";
	treeIndex: number;

	branchId: string;
	count: number;
	active: boolean;
}

export interface SessionTreeLayoutRowItem {
	type: "row";
	row: SessionTreeLayoutRow;
}

export type SessionTreeLayoutItem = SessionTreeLayoutDivider | SessionTreeLayoutRowItem;

export interface SessionTreeLayoutEdge {
	from: number;
	to: number;

	branchId: string;

	active: boolean;
}

export interface SessionTreeLayout {
	items: SessionTreeLayoutItem[];
	rows: SessionTreeLayoutRow[];
	edges: SessionTreeLayoutEdge[];
	branches: SessionTreeBranch[];
	maxLane: number;

	shown: number;
}

interface DraftRow {
	node: SessionTreeEntry;
	level: number;
	branchId: string;
	isBranchRoot: boolean;
	inline: DraftRow[];
	side: DraftRow[];
	trunk: DraftRow | null;
	rowIndex: number;
	lane: number;
	endRow: number;
	hasChildren: boolean;
	collapsed: boolean;
}

interface RootLayout {
	items: SessionTreeLayoutItem[];
	rows: SessionTreeLayoutRow[];
	edges: SessionTreeLayoutEdge[];
	branches: SessionTreeBranch[];
	maxLane: number;
}

function layoutRoot(
	root: SessionTreeEntry,
	treeIndex: number,
	collapsed: ReadonlySet<string>,
	takeColor: () => number,
): RootLayout {
	const draftRows: DraftRow[] = [];
	const branches: SessionTreeBranch[] = [];
	const branchById = new Map<string, SessionTreeBranch>();
	const register = (branch: SessionTreeBranch): void => {
		branches.push(branch);
		branchById.set(branch.id, branch);
	};

	const rootBranchId = `tree:${root.id}`;
	register({ id: rootBranchId, root, isRootTree: true, treeIndex, colorIndex: takeColor(), count: 0, active: false });

	const buildNode = (node: SessionTreeEntry, level: number, branchId: string, isBranchRoot: boolean): DraftRow => {
		const row: DraftRow = {
			node,
			level,
			branchId,
			isBranchRoot,
			inline: [],
			side: [],
			trunk: null,
			rowIndex: draftRows.length,
			lane: 0,
			endRow: 0,
			hasChildren: node.children.length > 0,
			collapsed: collapsed.has(node.id),
		};
		draftRows.push(row);
		const branch = branchById.get(branchId);
		if (branch) {
			branch.count += 1;
			if (node.active) branch.active = true;
		}

		if (row.hasChildren && !row.collapsed) {
			const kids = node.children;
			const activeKid = kids.find((kid) => kid.active);
			const plainKid = kids.find((kid) => !isInlineChild(kid));
			const trunk = activeKid ?? plainKid ?? null;
			for (const kid of kids) {
				if (kid === trunk) continue;
				if (isInlineChild(kid)) {
					row.inline.push(buildNode(kid, level + 1, branchId, false));
					continue;
				}
				const sideId = `branch:${kid.id}`;
				if (!branchById.has(sideId)) {
					register({
						id: sideId,
						root: kid,
						isRootTree: false,
						treeIndex,
						colorIndex: takeColor(),
						count: 0,
						active: false,
					});
				}
				row.side.push(buildNode(kid, level + 1, sideId, true));
			}
			if (trunk) row.trunk = buildNode(trunk, level + 1, branchId, false);
		}
		row.endRow = draftRows.length - 1;
		return row;
	};
	const rootRow = buildNode(root, 1, rootBranchId, false);

	const occupied: Array<Array<[number, number]>> = [];
	const allocLane = (start: number, end: number): number => {
		let lane = 1;
		for (;;) {
			const list = occupied[lane] ?? (occupied[lane] = []);
			if (!list.some(([a, b]) => start <= b && end >= a)) {
				list.push([start, end]);
				return lane;
			}
			lane += 1;
		}
	};
	let maxLane = 0;
	const assignLane = (row: DraftRow, lane: number): void => {
		row.lane = lane;
		if (lane > maxLane) maxLane = lane;
		for (const k of row.inline) assignLane(k, lane);
		for (const s of row.side) assignLane(s, allocLane(row.rowIndex, s.endRow));
		if (row.trunk) assignLane(row.trunk, lane);
	};
	assignLane(rootRow, 0);

	const edges: SessionTreeLayoutEdge[] = [];
	const walkEdges = (row: DraftRow): void => {
		for (const k of row.inline) {
			edges.push({
				from: row.rowIndex,
				to: k.rowIndex,
				branchId: k.branchId,
				active: row.node.active && k.node.active,
			});
			walkEdges(k);
		}
		for (const s of row.side) {
			edges.push({
				from: row.rowIndex,
				to: s.rowIndex,
				branchId: s.branchId,
				active: row.node.active && s.node.active,
			});
			walkEdges(s);
		}
		if (row.trunk) {
			edges.push({
				from: row.rowIndex,
				to: row.trunk.rowIndex,
				branchId: row.trunk.branchId,
				active: row.node.active && row.trunk.node.active,
			});
			walkEdges(row.trunk);
		}
	};
	walkEdges(rootRow);

	const rows: SessionTreeLayoutRow[] = draftRows.map((r) => ({
		node: r.node,
		rowIndex: r.rowIndex,
		level: r.level,
		lane: r.lane,
		branchId: r.branchId,
		treeIndex,
		isBranchRoot: r.isBranchRoot,
		hasChildren: r.hasChildren,
		collapsed: r.collapsed,
	}));
	const items: SessionTreeLayoutItem[] = rows.map((row) => ({ type: "row", row }));
	return { items, rows, edges, branches, maxLane };
}

export function buildSessionTreeLayout(
	roots: readonly SessionTreeEntry[],
	collapsed: ReadonlySet<string> = new Set(),
): SessionTreeLayout {
	let colorCursor = 0;
	const takeColor = (): number => colorCursor++;
	const items: SessionTreeLayoutItem[] = [];
	const rows: SessionTreeLayoutRow[] = [];
	const edges: SessionTreeLayoutEdge[] = [];
	const branches: SessionTreeBranch[] = [];
	let maxLane = 0;

	roots.forEach((root, index) => {
		const treeIndex = index + 1;
		const rootLayout = layoutRoot(root, treeIndex, collapsed, takeColor);
		const rootBranch = rootLayout.branches[0];
		if (index > 0 && rootBranch) {
			items.push({
				type: "divider",
				treeIndex,
				branchId: rootBranch.id,
				count: rootBranch.count,
				active: rootBranch.active,
			});
		}
		const offset = rows.length;
		for (const row of rootLayout.rows) {
			row.rowIndex += offset;
			rows.push(row);
		}
		for (const edge of rootLayout.edges) {
			edge.from += offset;
			edge.to += offset;
			edges.push(edge);
		}
		for (const item of rootLayout.items) items.push(item);
		branches.push(...rootLayout.branches);
		if (rootLayout.maxLane > maxLane) maxLane = rootLayout.maxLane;
	});

	return { items, rows, edges, branches, maxLane, shown: rows.length };
}

export function clampTreeWidth(width: number, viewport: number): number {
	const ceiling = Math.max(TREE_MIN_WIDTH, Math.min(TREE_MAX_WIDTH, Math.round(viewport - 96)));
	return Math.min(ceiling, Math.max(TREE_MIN_WIDTH, Math.round(width)));
}

const WIDTH_KEY = "pi-web-ui:session-tree:width";

export function readTreeWidth(): number {
	try {
		const raw = Number(localStorage.getItem(WIDTH_KEY));
		if (Number.isFinite(raw) && raw > 0) return clampTreeWidth(raw, window.innerWidth || TREE_MAX_WIDTH);
	} catch {}
	return TREE_DEFAULT_WIDTH;
}

export function saveTreeWidth(width: number): void {
	try {
		localStorage.setItem(WIDTH_KEY, String(Math.round(width)));
	} catch {}
}
