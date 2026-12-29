import { useEffect, useState } from "react";
import { FiFolder, FiRotateCcw, FiSave } from "react-icons/fi";
import { requestJson } from "../../api-client";
import { useT } from "../../i18n";
import { FieldRow } from "./FieldRow";
import { HintTip } from "../HintTip";

interface FileManagerConfig {
	command: string;
	args: string[];
}

interface FileManagerState {
	configured: FileManagerConfig | null;
	detected: FileManagerConfig | null;
}

export function FileManagerSection() {
	const t = useT();
	const [command, setCommand] = useState("");
	const [args, setArgs] = useState("{path}");
	const [detected, setDetected] = useState<FileManagerConfig | null>(null);
	const [status, setStatus] = useState<"" | "saved" | "failed">("");

	useEffect(() => {
		let alive = true;
		void requestJson<FileManagerState>("/api/file-manager")
			.then((state) => {
				if (!alive) return;
				setDetected(state.detected);
				if (state.configured) {
					setCommand(state.configured.command);
					setArgs(state.configured.args.join(" "));
				}
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, []);

	const put = async (next: { command: string; args: string[] } | null): Promise<void> => {
		try {
			await requestJson("/api/file-manager", { method: "PUT", body: next ?? { command: "" } });
			setStatus("saved");
			if (!next) setCommand("");
		} catch {
			setStatus("failed");
		}
	};

	return (
		<div className="set-section">
			<div className="set-section-title">
				<FiFolder className="set-section-icon" />
				{t("settingsFileManager")}
				<HintTip text={t("settingsFileManagerDesc")} />
			</div>
			<FieldRow label={t("settingsFileManagerCommand")}>
				<input
					className="set-input"
					type="text"
					style={{ flex: 1, minWidth: 0 }}
					placeholder={detected?.command ?? "D:\\Tools\\YourFileManager.exe"}
					value={command}
					onChange={(e) => {
						setCommand(e.target.value);
						setStatus("");
					}}
				/>
			</FieldRow>
			<FieldRow label={t("settingsFileManagerArgs")} tip={t("settingsFileManagerArgsHint")}>
				<input
					className="set-input"
					type="text"
					style={{ flex: 1, minWidth: 0 }}
					placeholder="{path}"
					value={args}
					onChange={(e) => {
						setArgs(e.target.value);
						setStatus("");
					}}
				/>
			</FieldRow>
			{detected && !command && (
				<p className="set-hint" style={{ margin: "0 0 10px" }}>
					{t("settingsFileManagerDetected")}: {detected.command}
				</p>
			)}
			<div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
				<button
					type="button"
					className="set-save-btn"
					onClick={() => void put({ command, args: args.split(/\s+/).filter(Boolean) })}
				>
					<FiSave /> {t("settingsFileManagerSave")}
				</button>
				<button type="button" className="set-save-btn" onClick={() => void put(null)}>
					<FiRotateCcw /> {t("settingsFileManagerClear")}
				</button>
			</div>
			{status === "saved" && <p className="set-hint">{t("settingsFileManagerSaved")}</p>}
			{status === "failed" && <p className="set-hint">{t("settingsFileManagerFailed")}</p>}
		</div>
	);
}
