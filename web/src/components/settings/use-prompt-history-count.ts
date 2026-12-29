import { useEffect, useState } from "react";
import { loadPromptHistory } from "../../prompt-history";

function readCount(): number {
	try {
		return loadPromptHistory().length;
	} catch {
		return 0;
	}
}

export function usePromptHistoryCount(tab: string): { count: number; refresh: () => void } {
	const [count, setCount] = useState(readCount);
	const refresh = () => setCount(readCount());
	useEffect(() => {
		if (tab === "quick") refresh();
	}, [tab]);
	return { count, refresh };
}
