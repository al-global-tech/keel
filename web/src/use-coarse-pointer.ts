import { useEffect, useState } from "react";

export const COARSE_POINTER_QUERY = "(max-width: 640px), (pointer: coarse)";

function matches(): boolean {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
	return window.matchMedia(COARSE_POINTER_QUERY).matches;
}

export function useCoarsePointer(): boolean {
	const [coarse, setCoarse] = useState(matches);
	useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const query = window.matchMedia(COARSE_POINTER_QUERY);
		const onChange = () => setCoarse(query.matches);
		onChange();
		query.addEventListener("change", onChange);
		return () => query.removeEventListener("change", onChange);
	}, []);
	return coarse;
}
