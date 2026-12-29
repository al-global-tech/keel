export const MEMORY_WRITES_PER_TURN = 2;
export const MEMORY_WRITES_PER_SESSION = 20;

export interface MemoryWriteQuota {

	beginTurn(): void;

	consume(): { ok: true } | { ok: false; reason: string };

	release(): void;
	snapshot(): { turn: number; session: number };
}

export function createMemoryWriteQuota(limits: { perTurn?: number; perSession?: number } = {}): MemoryWriteQuota {
	const perTurn = limits.perTurn ?? MEMORY_WRITES_PER_TURN;
	const perSession = limits.perSession ?? MEMORY_WRITES_PER_SESSION;
	let turn = 0;
	let session = 0;
	return {
		beginTurn() {
			turn = 0;
		},
		release() {
			if (turn > 0) turn -= 1;
			if (session > 0) session -= 1;
		},
		consume() {
			if (turn >= perTurn)
				return {
					ok: false,
					reason: `At most ${perTurn} memory writes per turn; keep the rest for later turns.`,
				};
			if (session >= perSession)
				return {
					ok: false,
					reason: `This session already wrote ${perSession} memories; promote or forget some before adding more.`,
				};
			turn += 1;
			session += 1;
			return { ok: true };
		},
		snapshot() {
			return { turn, session };
		},
	};
}
