import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import { ENGINE_CATALOG } from "../../../../../shared/engine-catalog";
import { useT } from "../../../i18n";
import { useOverlayZIndex } from "../../../overlay-stack";
import { handoffDetailedCostNotice, handoffFidelityNotice } from "../../../../../shared/handoff";

export type HandoffMode = "direct" | "detailed";

export interface HandoffRequest {
	readonly conversationId: string;
	readonly engine: string;
	readonly detailed: boolean;
}

const SKIP_CONFIRM_KEY = "pi-web-ui:handoff-skip-confirm";

function readSkipConfirm(): boolean {
	try {
		return window.localStorage.getItem(SKIP_CONFIRM_KEY) === "1";
	} catch {
		return false;
	}
}

function writeSkipConfirm(value: boolean): void {
	try {
		if (value) window.localStorage.setItem(SKIP_CONFIRM_KEY, "1");
		else window.localStorage.removeItem(SKIP_CONFIRM_KEY);
	} catch {

	}
}

export function HandoffMenu({
	anchor,
	conversationId,
	conversationTitle,
	currentEngine,
	lang,
	onSend,
	onClose,
}: {
	anchor: { x: number; y: number };
	conversationId: string;
	conversationTitle: string;
	currentEngine: string;
	lang: "zh" | "en";
	onSend: (request: HandoffRequest) => void;
	onClose: () => void;
}): JSX.Element {
	const t = useT();
	const overlayZ = useOverlayZIndex(true);
	const rootRef = useRef<HTMLDivElement>(null);
	const [mode, setMode] = useState<HandoffMode | null>(null);
	const [confirming, setConfirming] = useState<{ engine: string; detailed: boolean } | null>(null);
	const [skipConfirm, setSkipConfirm] = useState(readSkipConfirm);

	const engines = useMemo(
		() =>
			Object.values(ENGINE_CATALOG)
				.filter((entry) => entry.id !== currentEngine)
				.map((entry) => ({ id: entry.id, name: entry.name })),
		[currentEngine],
	);

	const position = useMemo(() => {
		const width = confirming ? 320 : mode ? 420 : 200;
		const height = confirming ? 220 : 200;
		const maxX = typeof window === "undefined" ? anchor.x : Math.max(8, window.innerWidth - width - 8);
		const maxY = typeof window === "undefined" ? anchor.y : Math.max(8, window.innerHeight - height - 8);
		return { left: Math.min(anchor.x, maxX), top: Math.min(anchor.y, maxY), width };
	}, [anchor.x, anchor.y, confirming, mode]);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const pick = useCallback(
		(modePicked: HandoffMode, engine: string) => {
			if (skipConfirm) {
				onSend({ conversationId, engine, detailed: modePicked === "detailed" });
				onClose();
				return;
			}
			setConfirming({ engine, detailed: modePicked === "detailed" });
		},
		[conversationId, onClose, onSend, skipConfirm],
	);

	const confirm = useCallback(() => {
		if (!confirming) return;
		if (skipConfirm) writeSkipConfirm(true);
		onSend({ conversationId, engine: confirming.engine, detailed: confirming.detailed });
		onClose();
	}, [confirming, conversationId, onClose, onSend, skipConfirm]);

	const modes: Array<{ id: HandoffMode; label: string }> = [
		{ id: "direct", label: t("handoffDirect") },
		{ id: "detailed", label: t("handoffDetailed") },
	];

	return (
		<div
			style={{ position: "fixed", inset: 0, zIndex: overlayZ }}
			onMouseDown={(event) => {
				if (!rootRef.current?.contains(event.target as Node)) onClose();
			}}
		>
			<div
				ref={rootRef}
				style={{
					position: "fixed",
					left: position.left,
					top: position.top,
					width: position.width,
					background: "var(--panel-bg, #1f1f22)",
					border: "1px solid var(--border, #3a3a40)",
					borderRadius: 8,
					boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
					padding: 8,
					fontSize: 13,
				}}
			>
				<div style={{ opacity: 0.7, padding: "2px 6px 6px" }}>
					{t("handoffTo")} · {conversationTitle || conversationId}
				</div>

				{confirming ? (
					<div style={{ padding: "2px 6px" }}>
						<div style={{ marginBottom: 8 }}>{handoffFidelityNotice(lang)}</div>
						{confirming.detailed ? (
							<div style={{ marginBottom: 8, opacity: 0.85 }}>{handoffDetailedCostNotice(lang)}</div>
						) : null}
						<label style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 10 }}>
							<input
								type="checkbox"
								checked={skipConfirm}
								onChange={(event) => {
									setSkipConfirm(event.target.checked);
									writeSkipConfirm(event.target.checked);
								}}
							/>
							<span>{t("handoffDontAskAgain")}</span>
						</label>
						<div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
							<button type="button" onClick={() => setConfirming(null)}>
								{t("handoffBack")}
							</button>
							<button type="button" onClick={confirm} style={{ fontWeight: 600 }}>
								{t("handoffConfirm")} · {confirming.engine}
							</button>
						</div>
					</div>
				) : (
					<div style={{ display: "flex", gap: 8 }}>
						<div style={{ display: "flex", flexDirection: "column", minWidth: 150 }}>
							{modes.map((item) => (
								<button
									key={item.id}
									type="button"
									onMouseEnter={() => setMode(item.id)}
									onFocus={() => setMode(item.id)}
									onClick={() => setMode(item.id)}
									style={{
										textAlign: "left",
										padding: "6px 8px",
										borderRadius: 6,
										background: mode === item.id ? "var(--button-hover-bg, rgba(255,255,255,0.08))" : "transparent",
										border: "none",
										cursor: "pointer",
										color: "inherit",
									}}
								>
									{item.label}
								</button>
							))}
						</div>
						{mode ? (
							<div
								style={{
									display: "flex",
									flexDirection: "column",
									minWidth: 140,
									borderLeft: "1px solid var(--border, #3a3a40)",
									paddingLeft: 8,
								}}
							>
								{engines.map((engine) => (
									<button
										key={engine.id}
										type="button"
										onClick={() => pick(mode, engine.id)}
										style={{
											textAlign: "left",
											padding: "6px 8px",
											borderRadius: 6,
											background: "transparent",
											border: "none",
											cursor: "pointer",
											color: "inherit",
										}}
									>
										{engine.name}
									</button>
								))}
							</div>
						) : null}
					</div>
				)}
			</div>
		</div>
	);
}
