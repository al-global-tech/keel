export function canOpenInEditor(path: string): boolean {
	if (!path || typeof path !== "string") return false;
	const p = path.trim();
	if (!p || p === "@root" || p === "/" || p === "." || p === "..") return false;
	if (p.startsWith("/") || p.startsWith("\\")) return false;
	if (/^[A-Za-z]:($|[\\/])/.test(p)) return false;
	if (p.split(/[\\/]/).some((seg) => seg === "..")) return false;
	return true;
}
