const DUP_PREFIX = /^([^/]+)\/\1\/(.+)$/;

export function normalizeModelId(value) {
	const s = String(value ?? "").trim();
	if (!s) return "";
	const m = DUP_PREFIX.exec(s);
	return m ? `${m[1]}/${m[2]}` : s;
}
