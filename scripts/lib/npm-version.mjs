import { compareVersions } from "../../bin/lib/version-compare.mjs";

export { compareVersions };

export function evaluateNpmVersion({ name, version, doc }) {
	const problems = [];
	if (!doc) {
		problems.push(`registry 上找不到包 ${name}`);
		return { ok: false, problems, latest: null, hasVersion: false };
	}
	const latest = doc["dist-tags"]?.latest ?? null;
	const hasVersion = Boolean(doc.versions?.[version]);
	if (!hasVersion) problems.push(`registry 上没有 ${name}@${version}（当前 latest = ${latest ?? "无"}）`);
	if (latest && compareVersions(latest, version) !== 0 && compareVersions(latest, version) > 0) {
		problems.push(`registry 的 latest（${latest}）比待发版本（${version}）新：本地落后，先拉代码`);
	}

	if (hasVersion && latest && compareVersions(latest, version) < 0) {
		problems.push(`registry 有 ${version}，但 latest 还停在 ${latest}：npm i -g 不会装到这一版`);
	}
	return { ok: problems.length === 0, problems, latest, hasVersion };
}
