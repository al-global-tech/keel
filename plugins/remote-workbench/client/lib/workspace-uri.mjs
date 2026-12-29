export function normalizeRemotePath(username, rawPath) {
	const user = (username || "root").trim();
	const homeDir = user === "root" ? "/root" : `/home/${user}`;
	let raw = (rawPath ?? "").trim();
	if (!raw || raw === "~") {
		raw = homeDir;
	} else if (raw.startsWith("~/") || raw.startsWith("~\\")) {
		raw = `${homeDir.replace(/\/+$/, "")}/${raw.slice(2).replace(/\\/g, "/")}`;
	}
	raw = raw.replace(/\\/g, "/");
	if (!raw.startsWith("/")) raw = `/${raw}`;
	if (raw.length > 1 && raw.endsWith("/")) raw = raw.slice(0, -1);
	return raw;
}

export function buildRemoteWorkspaceUri(h, inputPath) {
	const username = (h.username || "root").trim();
	const host = (h.host || "127.0.0.1").trim();
	const port = parseInt(h.port, 10) || 22;
	const pathVal = normalizeRemotePath(username, inputPath);
	return `ssh://${username}@${host}:${port}${pathVal}`;
}
