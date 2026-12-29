// AUTO-GENERATED FILE — 不要手改。
// 来源：server/shell-quote.ts（npm run build:server 编译产物整份搬运）
// 重新生成：npm run gen:bin-mirrors（npm run build:server 末尾也会跑）
// 守卫：tests/unit/bin-mirror.test.ts 与 dist/server/shell-quote.js 逐字节比对，漂移即红。
export function shellQuotePosix(value) {
	return `'${String(value).replace(/'/g, `'\\''`)}'`;
}
export function shellQuotePowerShell(value) {
	return `'${String(value).replace(/'/g, "''")}'`;
}
