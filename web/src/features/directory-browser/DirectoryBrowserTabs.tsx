import { FiX } from "react-icons/fi";
import { HostIcon } from "../../host-icon";
import { useT } from "../../i18n";

export function DirectoryBrowserTabs({
	supportsRemoteSsh,
	activeTab,
	onSelect,
	onClose,
}: {
	supportsRemoteSsh: boolean;
	activeTab: "local" | "remote";
	onSelect: (tab: "local" | "remote") => void;
	onClose: () => void;
}) {
	const t = useT();
	if (!supportsRemoteSsh) {
		return (
			<div className="cwd-mode-tabs cwd-mode-tabs-single">
				<div className="cwd-mode-tab active" style={{ cursor: "default" }}>
					<HostIcon name="laptop" /> {t("workspaceModeLocal")}
				</div>
				<button type="button" className="cwd-close" title={t("close")} aria-label={t("close")} onClick={onClose}>
					<FiX />
				</button>
			</div>
		);
	}
	return (
		<div className="cwd-mode-tabs">
			{(["local", "remote"] as const).map((mode) => (
				<button
					key={mode}
					type="button"
					className={`cwd-mode-tab ${activeTab === mode ? "active" : ""}`}
					onClick={() => onSelect(mode)}
				>
					<HostIcon name={mode === "local" ? "laptop" : "browser"} />{" "}
					{mode === "local" ? t("workspaceModeLocal") : t("workspaceModeRemote")}
				</button>
			))}
			<button type="button" className="cwd-close" title={t("close")} aria-label={t("close")} onClick={onClose}>
				<FiX />
			</button>
		</div>
	);
}
