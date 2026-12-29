export function createSummaryStore({ apiBase, idleMs = 60_000, activeMs = 15_000, fetchImpl }) {
	const doFetch = fetchImpl ?? ((...args) => fetch(...args));

	let data = null;

	let inflight = null;

	let timer = null;
	let holders = 0;
	let disposed = false;

	const listeners = new Set();

	const url = (force) => `${apiBase}/summary${force ? "?force=1" : ""}`;

	function emit() {
		for (const fn of [...listeners]) {
			try {
				fn(data);
			} catch {

			}
		}
	}

	async function apply(force) {
		const res = await doFetch(url(force), { credentials: "same-origin" });
		const payload = await res.json();
		if (!res.ok || payload?.ok === false) throw new Error(payload?.error || `HTTP ${res.status}`);
		data = payload;
		emit();
		return payload;
	}

	function refresh(force = false) {
		if (disposed) return Promise.resolve(data);
		if (inflight) return inflight;
		inflight = apply(force).finally(() => {
			inflight = null;
		});
		return inflight;
	}

	function subscribe(fn) {
		listeners.add(fn);
		if (data) {
			try {
				fn(data);
			} catch {

			}
		}
		return () => listeners.delete(fn);
	}

	function intervalMs() {
		return holders > 0 ? activeMs : idleMs;
	}

	function schedule() {
		if (disposed) return;
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			if (disposed) return;
			if (typeof document !== "undefined" && document.visibilityState === "hidden") {
				schedule();
				return;
			}
			void refresh(false)
				.catch(() => {

				})
				.finally(schedule);
		}, intervalMs());

		if (timer && typeof timer === "object" && typeof timer.unref === "function") timer.unref();
	}

	function hold() {
		holders += 1;
		schedule();
		void refresh(false).catch(() => {});
		let released = false;
		return () => {
			if (released) return;
			released = true;
			holders = Math.max(0, holders - 1);
			schedule();
		};
	}

	function start() {
		if (disposed || timer) return;
		schedule();
		void refresh(false).catch(() => {});
	}

	function stop() {
		disposed = true;
		if (timer) clearTimeout(timer);
		timer = null;
		listeners.clear();
	}

	return { refresh, subscribe, hold, start, stop, get: () => data, intervalMs };
}
