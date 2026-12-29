import { useCallback, useEffect, useState } from "react";
import { deleteCustomCli, fetchCustomClis } from "../../../custom-clis";
import type { SavedCustomCli } from "../../../types";

export function useCustomClis(open: boolean) {
	const [customClis, setCustomClis] = useState<SavedCustomCli[]>([]);

	useEffect(() => {
		if (!open) return;
		const controller = new AbortController();
		void fetchCustomClis(controller.signal)
			.then((list) => {
				if (!controller.signal.aborted) setCustomClis(list);
			})
			.catch(() => {

			});
		return () => controller.abort();
	}, [open]);

	const removeCustomCli = useCallback((id: string) => {
		void deleteCustomCli(id)
			.then((list) => setCustomClis(list))
			.catch(() => {});
	}, []);

	return { customClis, removeCustomCli };
}
