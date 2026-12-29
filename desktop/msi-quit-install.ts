import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const MSI_QUIT_INSTALL_WAIT_SECONDS = 120;

export const MSI_QUIT_INSTALL_POLL_MS = 500;

export const MSI_QUIT_INSTALL_MAX_PATH_LENGTH = 4096;

export function escapePsSingleQuoted(value: string): string {
	return value.replace(/'/g, "''");
}

function fail(reason: string): never {
	throw new Error(`invalid msi path: ${reason}`);
}

export function validateMsiPath(p: string): string {
	if (typeof p !== "string" || !p.trim()) fail("empty path");
	if (p.length > MSI_QUIT_INSTALL_MAX_PATH_LENGTH) fail("path too long");
	// eslint-disable-next-line no-control-regex
	if (/[\x00-\x1F\x7F]/.test(p)) fail("control characters");
	const abs = resolve(p);
	if (abs.length > MSI_QUIT_INSTALL_MAX_PATH_LENGTH) fail("path too long");
	if (!abs.toLowerCase().endsWith(".msi")) fail("not a .msi file");
	if (!existsSync(abs)) fail("file does not exist");
	return abs;
}

export function buildMsiQuitInstallScript(msiPath: string, appPid: number): string {
	if (!Number.isInteger(appPid) || appPid <= 0) throw new Error("invalid app pid");
	const msi = escapePsSingleQuoted(msiPath);
	const lines = [
		"# pi-web-ui: wait for the app to quit, then install the local MSI (FilesInUse bypass).",
		`$appPid = ${appPid}`,
		`$deadline = (Get-Date).AddSeconds(${MSI_QUIT_INSTALL_WAIT_SECONDS})`,
		"while ($true) {",
		"  try {",
		"    $null = Get-Process -Id $appPid -ErrorAction Stop",
		"  } catch {",
		"    break",
		"  }",
		"  if ((Get-Date) -ge $deadline) { break }",
		`  Start-Sleep -Milliseconds ${MSI_QUIT_INSTALL_POLL_MS}`,
		"}",
		`Start-Process -FilePath msiexec.exe -ArgumentList '/i', '${msi}', '/passive'`,
		"try { Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction Stop } catch { }",
		"",
	];
	return lines.join("\n");
}
