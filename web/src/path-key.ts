export const normalizeSessionPathKey = (p?: string | null): string => {
	if (!p) return "";
	return p.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
};
