import { useEffect, useState } from "react";

export const NARROW_LAYOUT_QUERY = "(max-width: 640px)";

function matches(): boolean {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
	return window.matchMedia(NARROW_LAYOUT_QUERY).matches;
}

export function useNarrowLayout(): boolean {
	const [narrow, setNarrow] = useState(matches);
	useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const mq = window.matchMedia(NARROW_LAYOUT_QUERY);
		const onChange = () => setNarrow(mq.matches);
		onChange();
		mq.addEventListener("change", onChange);
		return () => mq.removeEventListener("change", onChange);
	}, []);
	return narrow;
}
