import { useEffect, useState } from "react";
import { appUrl } from "../base-url";
import { useT } from "../i18n";
import { parseKernelStatus, splitKernelUptime, type KernelStatusModel } from "../kernel-status";

export function KernelStatusCard() {
	const t = useT();
	const [model, setModel] = useState<KernelStatusModel | null>(null);

	useEffect(() => {
		let alive = true;
		void fetch(appUrl("/api/health"))
			.then((response) => (response.ok ? response.json() : null))
			.then((body: unknown) => {
				if (alive) setModel(parseKernelStatus(body));
			})
			.catch(() => {
				if (alive) setModel({ tone: "unknown" });
			});
		return () => {
			alive = false;
		};
	}, []);

	if (!model) return null;
	return (
		<div className="set-row set-field-row">
			<span className="set-row-name">{t("kernelStatusTitle")}</span>
			<span title={t("kernelStatusHint")}>{describe(model, t)}</span>
		</div>
	);
}

type Translate = ReturnType<typeof useT>;

function describe(model: KernelStatusModel, t: Translate): string {
	if (model.tone === "unknown") return t("kernelStatusUnknown");
	const parts: string[] = [];
	if (model.tone === "supervised") parts.push(model.supervisor ?? t("kernelStatusSupervised"));
	else parts.push(t("kernelStatusStandalone"));
	if (model.version) parts.push(`v${model.version}`);
	const uptime = splitKernelUptime(model.uptimeMs);
	if (uptime && uptime.unit === "minutes")
		parts.push(
			uptime.minutes < 1 ? t("kernelUptimeUnderMinute") : t("kernelUptimeMinutes", { minutes: uptime.minutes }),
		);
	if (uptime && uptime.unit === "hours")
		parts.push(t("kernelUptimeHours", { hours: uptime.hours, minutes: uptime.minutes }));
	if (uptime && uptime.unit === "days") parts.push(t("kernelUptimeDays", { days: uptime.days, hours: uptime.hours }));
	return parts.join(" · ");
}
