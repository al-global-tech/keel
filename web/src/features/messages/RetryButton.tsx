import { FiRefreshCw } from "react-icons/fi";
import { useT } from "../../i18n";
import { useArmToFire } from "./use-arm-to-fire";

export function RetryButton({ onRetry }: { onRetry: () => void }) {
	const t = useT();
	const { armed, tap, cancel } = useArmToFire(onRetry);
	if (armed) {
		return (
			<span className="arm-confirm" role="group">
				<button type="button" className="msg-retry-btn arm-yes" onClick={tap}>
					{t("retryConfirm")}
				</button>
				<button type="button" className="msg-retry-btn arm-no" onClick={cancel}>
					{t("cancel")}
				</button>
			</span>
		);
	}
	return (
		<button type="button" className="msg-retry-btn" title={t("retryLastTip")} onClick={tap}>
			<FiRefreshCw /> {t("retryNow")}
		</button>
	);
}
