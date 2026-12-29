import { useEffect } from "react";
import { subscribeInlineToolContinue } from "../../components/InlineToolCard";

export function useInlineToolContinue(send: (msg: { type: "prompt"; text: string }) => void): void {
	useEffect(() => {
		return subscribeInlineToolContinue((text) => {
			send({ type: "prompt", text });
		});
	}, [send]);
}
