export const MIRRORS = [
	{
		distPath: "dist/shared/hide-console-windows.js",
		targetPath: "bin/lib/hide-console-windows.mjs",
		source: "shared/hide-console-windows.ts",
		guard: "tests/unit/bin-mirror.test.ts",
	},
	{
		distPath: "dist/server/shell-quote.js",
		targetPath: "bin/lib/shell-quote.mjs",
		source: "server/shell-quote.ts",
		guard: "tests/unit/bin-mirror.test.ts",
	},
	{
		distPath: "dist/shared/data-dir.js",
		targetPath: "bin/lib/data-dir.mjs",
		source: "shared/data-dir.ts",
		guard: "tests/unit/bin-mirror.test.ts",
	},
	{
		distPath: "dist/shared/version-compare.js",
		targetPath: "bin/lib/version-compare.mjs",
		source: "shared/version-compare.ts",
		guard: "tests/unit/bin-mirror.test.ts",
	},
	{
		distPath: "dist/shared/env-compat.js",
		targetPath: "bin/lib/env-compat.mjs",
		source: "shared/env-compat.ts",
		guard: "tests/unit/bin-mirror.test.ts",
	},
	{

		distPath: "dist/shared/instance-lock.js",
		targetPath: "bin/lib/instance-lock.mjs",
		source: "shared/instance-lock.ts",
		guard: "tests/unit/bin-mirror.test.ts",
	},
];
