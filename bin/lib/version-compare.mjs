// AUTO-GENERATED FILE — 不要手改。
// 来源：shared/version-compare.ts（npm run build:server 编译产物整份搬运）
// 重新生成：npm run gen:bin-mirrors（npm run build:server 末尾也会跑）
// 守卫：tests/unit/bin-mirror.test.ts 与 dist/shared/version-compare.js 逐字节比对，漂移即红。
export function parseSemver(value) {
	const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value ?? "").trim());
	if (!match) return null;
	return {
		core: [Number(match[1]), Number(match[2]), Number(match[3])],
		prerelease: match[4] ? match[4].split(".") : [],
	};
}
function coreSegments(value) {
	return String(value ?? "")
		.trim()
		.replace(/^[vV]/, "")
		.split("+")[0]
		.split("-")[0]
		.split(".")
		.map((part) => Number.parseInt(part, 10) || 0);
}
function prereleaseOf(value) {
	const clean = String(value ?? "")
		.trim()
		.replace(/^[vV]/, "")
		.split("+")[0];
	const dash = clean.indexOf("-");
	return dash >= 0 ? clean.slice(dash + 1) : null;
}
export function compareVersions(a, b) {
	const cleanA = String(a ?? "").trim();
	const cleanB = String(b ?? "").trim();
	if (cleanA === cleanB) return 0;
	const segsA = coreSegments(cleanA);
	const segsB = coreSegments(cleanB);
	const maxLen = Math.max(segsA.length, segsB.length);
	for (let i = 0; i < maxLen; i += 1) {
		const x = segsA[i] ?? 0;
		const y = segsB[i] ?? 0;
		if (x !== y) return x > y ? 1 : -1;
	}
	const preA = prereleaseOf(cleanA);
	const preB = prereleaseOf(cleanB);
	if (preA === null && preB !== null) return 1;
	if (preA !== null && preB === null) return -1;
	if (preA === null || preB === null) return 0;
	const partsA = preA.split(".");
	const partsB = preB.split(".");
	const maxPreLen = Math.max(partsA.length, partsB.length);
	for (let i = 0; i < maxPreLen; i += 1) {
		const pa = partsA[i];
		const pb = partsB[i];
		if (pa === undefined) return -1;
		if (pb === undefined) return 1;
		if (pa === pb) continue;
		const isNumA = /^\d+$/.test(pa);
		const isNumB = /^\d+$/.test(pb);
		if (isNumA && isNumB) {
			const diff = Number.parseInt(pa, 10) - Number.parseInt(pb, 10);
			if (diff !== 0) return diff > 0 ? 1 : -1;
			continue;
		}
		if (isNumA !== isNumB) return isNumA ? -1 : 1;
		return pa > pb ? 1 : -1;
	}
	return 0;
}
export function isNewerVersion(candidate, current) {
	return compareVersions(candidate, current) > 0;
}
