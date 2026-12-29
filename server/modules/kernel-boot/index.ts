import { acquireKernelLock, formatLockDenied, releaseKernelLock } from "../../../shared/instance-lock.js";
import { sleep } from "../../async-utils.js";

const HANDOFF_WAIT_MS = 20_000;

export interface KernelBoot {

	startedAt: number;
	lockState: "held" | "disabled";
	lockPath: string | null;
}

export async function bootKernel(opts: {
	dataDir: string;
	port: number;
	cwd: string;
	version: string;
	restartChild: boolean;
}): Promise<KernelBoot> {
	const startedAt = Date.now();
	const acquire = () =>
		acquireKernelLock({
			dataDir: opts.dataDir,
			version: opts.version,
			cwd: opts.cwd,
			port: opts.port,
			now: startedAt,
		});
	let lock = acquire();
	if (lock.state === "denied" && opts.restartChild) {
		const deadline = Date.now() + HANDOFF_WAIT_MS;
		while (lock.state === "denied" && Date.now() < deadline) {
			await sleep(200);
			lock = acquire();
		}
	}
	if (lock.state === "denied") {
		console.error("");
		console.error("  [FATAL] 已有内核占用这份数据目录，已拒绝启动。");
		for (const line of formatLockDenied(lock.holder, lock.path)) console.error(line);
		console.error("");
		process.exit(1);
	}
	if (lock.state === "held") {

		process.once("exit", () => releaseKernelLock(opts.dataDir));
		console.log(`[kernel] data dir lock held: ${lock.path}`);
	}
	return {
		startedAt,
		lockState: lock.state === "disabled" ? "disabled" : "held",
		lockPath: lock.state === "held" ? lock.path : null,
	};
}
