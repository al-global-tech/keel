import { createContext, useContext, type ReactNode } from "react";

const TurnStreamingContext = createContext(false);

export function TurnStreamingProvider({ streaming, children }: { streaming: boolean; children: ReactNode }) {
	return <TurnStreamingContext.Provider value={streaming}>{children}</TurnStreamingContext.Provider>;
}

export function useTurnStreaming(): boolean {
	return useContext(TurnStreamingContext);
}
