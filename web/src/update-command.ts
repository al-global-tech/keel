interface UpdateTarget {
	name: string;
	kind: "webui" | "pi-core" | "package" | "git-extension" | "plugin" | "engine";
	source?: string;
	pluginId?: string;
}

export function buildUpdateCommand(targets: UpdateTarget[]): string {
	return targets
		.map((t) =>
			t.kind === "package"
				? `pi update npm:${t.name}`
				: t.kind === "git-extension"
					? `pi update ${toGitUpdateArg(t.source ?? t.name)}`
					: t.kind === "plugin"
						? `keel install ${t.source ?? t.name} --name ${t.pluginId ?? t.name} --force`
						: `npm i -g ${t.name}@latest`,
		)
		.join("; ");
}

function toGitUpdateArg(source: string): string {
	return source.startsWith("git:") ? source : `git:${source}`;
}
