export interface UsageSample {

	t: number;
	engine: string;
	cost: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;

	contextTokens: number;
}

export type UsageMetric = "cost" | "input" | "output" | "cacheRead" | "cacheWrite" | "contextTokens";

export const USAGE_METRICS: readonly UsageMetric[] = [
	"cost",
	"input",
	"output",
	"cacheRead",
	"cacheWrite",
	"contextTokens",
];

export const USAGE_ADDITIVE_METRICS: readonly UsageMetric[] = ["cost", "input", "output", "cacheRead", "cacheWrite"];

export type UsageMode = "delta" | "total";

export const USAGE_SAMPLE_LIMIT = 240;

export interface UsageStatsLike {
	cost?: number;
	tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
	contextUsage?: { tokens?: number | null };
}

function num(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function usageSampleOf(engine: string, stats: UsageStatsLike, t: number): UsageSample {
	return {
		t,
		engine: engine || "pi",
		cost: num(stats.cost),
		input: num(stats.tokens?.input),
		output: num(stats.tokens?.output),
		cacheRead: num(stats.tokens?.cacheRead),
		cacheWrite: num(stats.tokens?.cacheWrite),
		contextTokens: num(stats.contextUsage?.tokens),
	};
}

export function sameUsageSample(a: UsageSample, b: UsageSample): boolean {
	return (
		a.engine === b.engine &&
		a.cost === b.cost &&
		a.input === b.input &&
		a.output === b.output &&
		a.cacheRead === b.cacheRead &&
		a.cacheWrite === b.cacheWrite &&
		a.contextTokens === b.contextTokens
	);
}

export function appendUsageSample(
	list: readonly UsageSample[],
	sample: UsageSample,
	limit = USAGE_SAMPLE_LIMIT,
): UsageSample[] {
	const last = list[list.length - 1];
	if (last && sameUsageSample(last, sample)) return list as UsageSample[];
	const next = [...list, sample];
	return next.length > limit ? next.slice(next.length - limit) : next;
}

export const CONTEXT_ONLY_MIN_INTERVAL_MS = 2000;
export const CONTEXT_ONLY_MIN_TOKENS = 256;

export function isContextOnlyChange(prev: UsageSample, next: UsageSample): boolean {
	return (
		prev.engine === next.engine &&
		prev.cost === next.cost &&
		prev.input === next.input &&
		prev.output === next.output &&
		prev.cacheRead === next.cacheRead &&
		prev.cacheWrite === next.cacheWrite &&
		prev.contextTokens !== next.contextTokens
	);
}

export function shouldRecordContextOnly(prev: UsageSample, next: UsageSample): boolean {
	return (
		next.t - prev.t >= CONTEXT_ONLY_MIN_INTERVAL_MS &&
		Math.abs(next.contextTokens - prev.contextTokens) >= CONTEXT_ONLY_MIN_TOKENS
	);
}

export interface UsagePoint {
	t: number;
	engine: string;

	values: Record<UsageMetric, number>;
}

export function usagePoints(list: readonly UsageSample[], mode: UsageMode): UsagePoint[] {
	const prevByEngine = new Map<string, UsageSample>();
	return list.map((sample) => {
		const prev = prevByEngine.get(sample.engine);
		prevByEngine.set(sample.engine, sample);
		const values = {} as Record<UsageMetric, number>;
		for (const metric of USAGE_METRICS) {
			if (metric === "contextTokens" || mode === "total") {
				values[metric] = sample[metric];
				continue;
			}
			values[metric] = prev ? Math.max(0, sample[metric] - prev[metric]) : 0;
		}
		return { t: sample.t, engine: sample.engine, values };
	});
}

export interface UsageChart {

	count: number;
	times: number[];

	series: Array<{ metric: UsageMetric; values: number[] }>;
}

export function usageChart(
	list: readonly UsageSample[],
	options: { mode: UsageMode; engines?: readonly string[]; metrics?: readonly UsageMetric[] },
): UsageChart {
	const wanted = options.engines && options.engines.length > 0 ? new Set(options.engines) : null;
	const filtered = wanted ? list.filter((sample) => wanted.has(sample.engine)) : [...list];
	const points = usagePoints(filtered, options.mode);
	const metrics = options.metrics && options.metrics.length > 0 ? options.metrics : USAGE_METRICS;
	const series = metrics.map((metric) => ({ metric, values: [] as number[] }));
	const latest = new Map<string, UsagePoint["values"]>();
	for (const point of points) {
		if (options.mode === "total") latest.set(point.engine, point.values);
		for (const line of series) {
			const { metric } = line;
			if (metric === "contextTokens" || options.mode === "delta") {
				line.values.push(point.values[metric]);
				continue;
			}
			let sum = 0;
			for (const values of latest.values()) sum += values[metric];
			line.values.push(sum);
		}
	}
	return { count: points.length, times: points.map((point) => point.t), series };
}

export interface UsageEngineSummary {
	engine: string;

	samples: number;
	cost: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	contextTokens: number;
}

export function summarizeUsage(list: readonly UsageSample[], mode: UsageMode): UsageEngineSummary[] {
	const points = usagePoints(list, mode);
	const rows = new Map<string, UsageEngineSummary>();
	for (const point of points) {
		let row = rows.get(point.engine);
		if (!row) {
			row = {
				engine: point.engine,
				samples: 0,
				cost: 0,
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				contextTokens: 0,
			};
			rows.set(point.engine, row);
		}
		row.samples += 1;
		if (mode === "total") {
			row.cost = point.values.cost;
			row.input = point.values.input;
			row.output = point.values.output;
			row.cacheRead = point.values.cacheRead;
			row.cacheWrite = point.values.cacheWrite;
		} else {
			row.cost += point.values.cost;
			row.input += point.values.input;
			row.output += point.values.output;
			row.cacheRead += point.values.cacheRead;
			row.cacheWrite += point.values.cacheWrite;
		}
		row.contextTokens = point.values.contextTokens;
	}
	return [...rows.values()];
}

export function maxOf(values: readonly number[]): number {
	let max = 0;
	for (const value of values) if (value > max) max = value;
	return max;
}
