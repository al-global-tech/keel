import type { CSSProperties } from "react";
import { HostIcon } from "../../host-icon";

export interface ComposerModeChip {
	label: string;
	title: string;
	onDismiss: () => void;
}

const CHIP_STYLE: CSSProperties = {
	display: "inline-flex",
	alignItems: "center",
	gap: 4,
	fontSize: "var(--fs-11)",
	color: "var(--accent, #38bdf8)",
	background: "var(--accent-soft, rgba(56, 189, 248, 0.1))",
	padding: "2px 8px",
	borderRadius: 12,
	position: "absolute",
	right: 12,
	top: 8,
	cursor: "pointer",
	border: "1px solid var(--border, rgba(255, 255, 255, 0.1))",
	zIndex: 2,
};

export function ComposerModeChips({ chips }: { chips: ReadonlyArray<ComposerModeChip | null | false> }) {
	return (
		<>
			{chips.map((chip, index) =>
				chip ? (
					<button

						key={`${chip.label}-${index}`}
						type="button"
						style={CHIP_STYLE}
						onClick={chip.onDismiss}
						title={chip.title}
					>
						<HostIcon name="clipboard" /> {chip.label}{" "}
						<span style={{ marginLeft: 2, opacity: 0.7 }}>
							<HostIcon name="x" />
						</span>
					</button>
				) : null,
			)}
		</>
	);
}
