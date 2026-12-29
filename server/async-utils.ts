export function sleep(ms: number): Promise<void> {
	const delay = Math.max(0, Number(ms) || 0);
	return new Promise<void>((resolve) => {
		setTimeout(resolve, delay);
	});
}
