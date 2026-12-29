export type RowStatusKind = "switching" | "question" | "streaming" | "error" | "running" | "unread";

export interface RowActivityFacts {

	switching?: boolean;

	streaming?: boolean;

	completionPending?: boolean;

	question?: boolean;

	error?: string | boolean | null;

	cliRunning?: boolean;

	unread?: boolean;
}

export function rowIsActive(facts: RowActivityFacts): boolean {
	return Boolean(facts.streaming || facts.completionPending || facts.cliRunning || facts.question);
}

export function rowStatusOf(facts: RowActivityFacts): RowStatusKind | undefined {
	if (facts.switching) return "switching";
	if (facts.question) return "question";
	if (facts.streaming || facts.cliRunning) return "streaming";
	if (facts.error) return "error";
	if (facts.completionPending) return "running";
	if (facts.unread) return "unread";
	return undefined;
}

export function rowErrorTitle(facts: RowActivityFacts): string | undefined {
	return typeof facts.error === "string" && facts.error.trim() ? facts.error : undefined;
}
