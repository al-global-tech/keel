import { useLayoutEffect, useRef, type RefObject } from "react";

const USER_SCROLL_IDLE_MS = 160;

export function useScrollFlip(projectScrollRef: RefObject<HTMLDivElement | null>, ready = true) {
	const sessionPositionsRef = useRef<Map<string, { top: number; isRunning: boolean }>>(new Map());
	const hydratedRef = useRef(false);
	const prevContainerRef = useRef<HTMLDivElement | null>(null);
	const scrollTopRef = useRef(0);
	const userScrollingUntilRef = useRef(0);

	useLayoutEffect(() => {
		const container = projectScrollRef.current;
		if (!container) return;
		const markUserScroll = () => {
			scrollTopRef.current = container.scrollTop;
			userScrollingUntilRef.current = performance.now() + USER_SCROLL_IDLE_MS;
		};
		const onScroll = () => {
			scrollTopRef.current = container.scrollTop;
		};
		container.addEventListener("scroll", onScroll, { passive: true });
		container.addEventListener("wheel", markUserScroll, { passive: true });
		container.addEventListener("touchstart", markUserScroll, { passive: true });
		container.addEventListener("touchmove", markUserScroll, { passive: true });
		return () => {
			container.removeEventListener("scroll", onScroll);
			container.removeEventListener("wheel", markUserScroll);
			container.removeEventListener("touchstart", markUserScroll);
			container.removeEventListener("touchmove", markUserScroll);
		};
	}, [projectScrollRef.current]);

	useLayoutEffect(() => {
		const container = projectScrollRef.current;
		if (!container) {
			prevContainerRef.current = null;
			return;
		}
		if (prevContainerRef.current !== container) {
			prevContainerRef.current = container;
			hydratedRef.current = false;
			sessionPositionsRef.current = new Map();
		}
		const preserveScroll = ready && hydratedRef.current;
		const previousScrollTop = scrollTopRef.current;

		const rows = container.querySelectorAll<HTMLElement>(".lp-row[data-session-key]");
		const currentPositions = new Map<string, { top: number; isRunning: boolean; el: HTMLElement }>();
		const prevPositions = sessionPositionsRef.current;

		const containerBox = container.getBoundingClientRect();
		const originTop = containerBox.top - container.scrollTop;

		rows.forEach((row) => {
			const key = row.getAttribute("data-session-key");
			if (!key) return;

			const isRunning = row.getAttribute("data-row-kind") === "conversation";
			currentPositions.set(key, { top: row.getBoundingClientRect().top - originTop, isRunning, el: row });
		});

		if (!ready || !hydratedRef.current) {
			if (ready) hydratedRef.current = true;
			const nextMap = new Map<string, { top: number; isRunning: boolean }>();
			for (const [key, val] of currentPositions.entries()) {
				nextMap.set(key, { top: val.top, isRunning: val.isRunning });
			}
			sessionPositionsRef.current = nextMap;
			scrollTopRef.current = container.scrollTop;
			return;
		}

		let promotedKey: string | null = null;
		let promotedDeltaY = 0;

		for (const [key, curr] of currentPositions.entries()) {
			const prev = prevPositions.get(key);
			if (prev && !prev.isRunning && curr.isRunning) {
				const deltaY = prev.top - curr.top;
				if (deltaY > 4) {
					promotedKey = key;
					promotedDeltaY = deltaY;
					break;
				}
			}
		}

		if (promotedKey) {
			const target = currentPositions.get(promotedKey);
			if (target) {
				const el = target.el;
				el.style.transform = `translateY(${promotedDeltaY}px)`;
				el.style.transition = "none";
				el.style.zIndex = "10";
				el.style.willChange = "transform";
				el.classList.add("session-row-promoting");

				void el.offsetHeight;

				requestAnimationFrame(() => {
					el.style.transition = "transform 0.38s cubic-bezier(0.16, 1, 0.3, 1)";
					el.style.transform = "translateY(0)";

					const onEnd = () => {
						el.style.transform = "";
						el.style.transition = "";
						el.style.zIndex = "";
						el.style.willChange = "";
						el.classList.remove("session-row-promoting");
						el.removeEventListener("transitionend", onEnd);
					};
					el.addEventListener("transitionend", onEnd, { once: true });
					setTimeout(onEnd, 420);
				});
			}

			for (const [key, curr] of currentPositions.entries()) {
				if (key === promotedKey) continue;
				const prev = prevPositions.get(key);
				if (prev && !prev.isRunning && !curr.isRunning) {
					const deltaY = prev.top - curr.top;
					if (deltaY > 4 && deltaY < 80) {
						const el = curr.el;
						el.style.transform = `translateY(${deltaY}px)`;
						el.style.transition = "none";
						void el.offsetHeight;
						requestAnimationFrame(() => {
							el.style.transition = "transform 0.32s cubic-bezier(0.16, 1, 0.3, 1)";
							el.style.transform = "translateY(0)";
							const onEnd = () => {
								el.style.transform = "";
								el.style.transition = "";
							};
							el.addEventListener("transitionend", onEnd, { once: true });
							setTimeout(onEnd, 360);
						});
					}
				} else if (prev && prev.isRunning && curr.isRunning) {
					const deltaY = prev.top - curr.top;
					if (Math.abs(deltaY) > 4 && Math.abs(deltaY) < 120) {
						const el = curr.el;
						el.style.transform = `translateY(${deltaY}px)`;
						el.style.transition = "none";
						void el.offsetHeight;
						requestAnimationFrame(() => {
							el.style.transition = "transform 0.32s cubic-bezier(0.16, 1, 0.3, 1)";
							el.style.transform = "translateY(0)";
							const onEnd = () => {
								el.style.transform = "";
								el.style.transition = "";
							};
							el.addEventListener("transitionend", onEnd, { once: true });
							setTimeout(onEnd, 360);
						});
					}
				}
			}
		}

		const isUserScrolling = performance.now() < userScrollingUntilRef.current;
		if (preserveScroll && promotedKey && !isUserScrolling && Math.abs(container.scrollTop - previousScrollTop) > 2) {
			container.scrollTop = previousScrollTop;
		}
		scrollTopRef.current = container.scrollTop;

		const nextMap = new Map<string, { top: number; isRunning: boolean }>();
		for (const [key, val] of currentPositions.entries()) {
			nextMap.set(key, { top: val.top, isRunning: val.isRunning });
		}
		sessionPositionsRef.current = nextMap;
	});
}
