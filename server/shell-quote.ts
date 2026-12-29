export function shellQuotePosix(value: string): string {
	return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function shellQuotePowerShell(value: string): string {
	return `'${String(value).replace(/'/g, "''")}'`;
}
