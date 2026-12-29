export const ARM_WINDOW_MS = 3500;

export const ARM_MIN_MS = 300;

export type ArmDecision = "arm" | "fire" | "ignore";

export function armDecision(
	armedAt: number | null,
	now: number,
	windowMs: number = ARM_WINDOW_MS,
	minMs: number = ARM_MIN_MS,
): ArmDecision {

	if (armedAt === null || now - armedAt > windowMs) return "arm";
	if (now - armedAt < minMs) return "ignore";
	return "fire";
}
