import { spawn } from "node:child_process";

export function npmCall(argv, { cwd } = {}) {
	const npmCli = process.env.npm_execpath;
	if (npmCli?.endsWith(".js")) return { command: process.execPath, argv: [npmCli, ...argv], shell: false, cwd };
	return { command: ["npm", ...argv].join(" "), shell: process.platform === "win32", cwd };
}

export function publishArgv(file, { otp = "", dryRun = false } = {}) {
	const argv = ["publish", file];
	if (dryRun) argv.push("--dry-run");
	if (otp) argv.push(`--otp=${otp}`);
	return argv;
}

function spawnChild({ command, argv, shell, cwd }, onData) {
	const child = shell
		? spawn(command, { cwd, shell: true, stdio: ["ignore", "pipe", "pipe"] })
		: spawn(command, argv ?? [], { cwd, stdio: ["ignore", "pipe", "pipe"] });
	child.stdout?.on("data", (chunk) => onData(chunk.toString()));
	child.stderr?.on("data", (chunk) => onData(chunk.toString()));
	return child;
}

export function runCollect(call, { echo = true } = {}) {
	return new Promise((done) => {
		let out = "";
		const child = spawnChild(call, (text) => {
			out += text;
			if (echo) process.stdout.write(text);
		});
		child.on("error", (err) => done({ code: 1, out: out + String(err) }));
		child.on("exit", (code) => done({ code: code ?? 1, out }));
	});
}

export function capture(call) {
	return new Promise((done) => {
		let out = "";
		const child = spawnChild(call, (text) => (out += text));
		child.on("error", () => done(""));
		child.on("exit", () => done(out.trim()));
	});
}
