import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	FiCheck,
	FiChevronRight,
	FiCopy,
	FiEdit2,
	FiMonitor,
	FiMoreHorizontal,
	FiRefreshCw,
	FiX,
} from "react-icons/fi";
import { copyText } from "../clipboard";
import { useT } from "../i18n";
import { useOverlayZIndex } from "../overlay-stack";
import { useEscapeKey } from "../shortcut-stack";
import { useFloatingPanel } from "../use-floating-panel";
import type { Device } from "./DeviceDirectory";

const PULL_TRIGGER = 84;
const PULL_MAX = 56;

const LONG_PRESS_MS = 480;

export type DevicePanelProps = {
	devices: Device[];
	error: string;
	currentDeviceId: string;

	targetOf: (deviceId: string) => string | undefined;
	onOpen: (event: React.MouseEvent<HTMLElement>, deviceId: string, desktop?: boolean) => void;
	onRemark: (deviceId: string, text: string) => Promise<boolean>;
	onRefresh: () => void;

	mobile: boolean;
};

function displayNameOf(device: Device): string {
	return device.remark?.trim() ? device.remark.trim() : device.name;
}

function shortId(id: string): string {
	return id.length > 12 ? id.slice(0, 8) : id;
}

export function DevicePanel({
	devices,
	error,
	currentDeviceId,
	targetOf,
	onOpen,
	onRemark,
	onRefresh,
	mobile,
}: DevicePanelProps) {
	const t = useT();
	const [editingId, setEditingId] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	const [saving, setSaving] = useState(false);
	const [menu, setMenu] = useState<{ device: Device; anchor: HTMLElement } | null>(null);
	const [copiedId, setCopiedId] = useState<string | null>(null);
	const [spinning, setSpinning] = useState(false);
	const [pull, setPull] = useState(0);
	const [pullReady, setPullReady] = useState(false);
	const [localError, setLocalError] = useState("");

	const scrollRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pressStart = useRef<{ x: number; y: number } | null>(null);
	const suppressClickUntil = useRef(0);
	const refreshRef = useRef(onRefresh);
	const pulledRef = useRef(0);

	useEffect(() => {
		refreshRef.current = onRefresh;
	}, [onRefresh]);

	function handleRefresh() {
		setSpinning(true);
		refreshRef.current();
		window.setTimeout(() => setSpinning(false), 900);
	}

	const menuZIndex = useOverlayZIndex(!!menu);
	const menuPanel = useFloatingPanel({
		open: !!menu,
		anchor: menu?.anchor ?? null,
		align: "right",
		gap: 4,
		onClose: () => setMenu(null),
	});

	useEscapeKey(() => {
		setEditingId(null);
		return true;
	}, !!editingId);

	useEffect(() => {
		if (!editingId) return;
		const el = inputRef.current;
		if (!el) return;
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
	}, [editingId]);

	useEffect(() => {
		const el = scrollRef.current;
		if (!el || !mobile) return;
		let startY = 0;
		let pulling = false;
		const onStart = (event: TouchEvent) => {
			if (el.scrollTop > 0 || event.touches.length !== 1) return;
			startY = event.touches[0].clientY;
			pulling = true;
			pulledRef.current = 0;
		};
		const onMove = (event: TouchEvent) => {
			if (!pulling) return;
			const distance = event.touches[0].clientY - startY;
			if (distance <= 0) {
				pulledRef.current = 0;
				setPull(0);
				setPullReady(false);
				return;
			}
			if (el.scrollTop > 0) {
				pulling = false;
				pulledRef.current = 0;
				setPull(0);
				setPullReady(false);
				return;
			}
			pulledRef.current = distance;
			setPull(Math.min(PULL_MAX, distance * 0.5));
			setPullReady(distance >= PULL_TRIGGER);
			if (distance > 8 && event.cancelable) event.preventDefault();
		};
		const onEnd = () => {
			if (!pulling) return;
			pulling = false;
			const reached = pulledRef.current >= PULL_TRIGGER;
			pulledRef.current = 0;
			setPull(0);
			setPullReady(false);
			if (reached) handleRefresh();
		};
		el.addEventListener("touchstart", onStart, { passive: true });
		el.addEventListener("touchmove", onMove, { passive: false });
		el.addEventListener("touchend", onEnd);
		el.addEventListener("touchcancel", onEnd);
		return () => {
			el.removeEventListener("touchstart", onStart);
			el.removeEventListener("touchmove", onMove);
			el.removeEventListener("touchend", onEnd);
			el.removeEventListener("touchcancel", onEnd);
		};
	}, [mobile]);

	function clearPress() {
		if (pressTimer.current) {
			clearTimeout(pressTimer.current);
			pressTimer.current = null;
		}
		pressStart.current = null;
	}

	function startEdit(device: Device) {
		setMenu(null);
		setLocalError("");
		setEditingId(device.id);
		setDraft(device.remark ?? "");
	}

	async function commitEdit(device: Device, text: string) {
		if (saving) return;
		setSaving(true);
		const ok = await onRemark(device.id, text.trim());
		setSaving(false);
		if (ok) {
			setEditingId(null);
			setDraft("");
		} else {
			inputRef.current?.focus();
		}
	}

	function onRowPointerDown(event: React.PointerEvent<HTMLLIElement>, device: Device) {
		if (!mobile) return;
		if (event.target instanceof Element && event.target.closest("button")) return;
		clearPress();
		pressStart.current = { x: event.clientX, y: event.clientY };
		pressTimer.current = setTimeout(() => {
			pressTimer.current = null;
			suppressClickUntil.current = Date.now() + 900;
			navigator.vibrate?.(8);
			startEdit(device);
		}, LONG_PRESS_MS);
	}

	function onRowPointerMove(event: React.PointerEvent<HTMLLIElement>) {
		const start = pressStart.current;
		if (!start) return;
		if (Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y) > 10) clearPress();
	}

	const editingDevice = editingId ? devices.find((device) => device.id === editingId) : undefined;
	const notice = localError || error;

	return (
		<div className={`dp-panel${mobile ? " is-mobile" : ""}`}>
			<div className="dp-head">
				<span className="dp-title">{t("devicePanel.title")}</span>
				<span className="dp-count">{devices.length}</span>
				<span className="dp-spacer" />
				<button
					type="button"
					className={`dp-icon dp-refresh${spinning ? " is-spinning" : ""}`}
					aria-label={t("deviceDirectory.refresh")}
					title={t("devicePanel.refreshHint")}
					onClick={handleRefresh}
				>
					<FiRefreshCw aria-hidden />
				</button>
			</div>

			{notice && (
				<p className="dp-notice" role="alert">
					{notice}
				</p>
			)}

			<div className="dp-scroll" ref={scrollRef}>
				<div className="dp-pull" style={{ height: pull }} aria-hidden={pull === 0}>
					{pull > 0 && (
						<span className="dp-pull-text">
							{pullReady ? t("devicePanel.releaseToRefresh") : t("devicePanel.pullToRefresh")}
						</span>
					)}
				</div>
				<ul className="dp-list">
					{devices.length === 0 && <li className="dp-empty">{t("devicePanel.empty")}</li>}
					{devices.map((device) => {
						const hasRemark = Boolean(device.remark?.trim());
						const displayName = hasRemark ? device.remark!.trim() : device.name;
						const isSelf = device.id === currentDeviceId;
						const isEditing = editingId === device.id;
						const menuOpen = menu?.device.id === device.id;

						const target = isSelf ? undefined : targetOf(device.id);
						const meta = [shortId(device.id), device.online ? "" : t("deviceHubOffline")].filter(Boolean).join(" · ");
						return (
							<li
								key={device.id}
								className={`dp-row${device.online ? "" : " is-off"}${isEditing ? " is-editing" : ""}`}
								onPointerDown={(event) => onRowPointerDown(event, device)}
								onPointerMove={onRowPointerMove}
								onPointerUp={clearPress}
								onPointerCancel={clearPress}
								onPointerLeave={clearPress}
							>
								<span className={`dp-dot${device.online ? " is-on" : ""}`} aria-hidden />
								{target && (
									<a
										className="dp-hit"
										href={target}
										target="_blank"
										rel="noopener noreferrer"
										aria-label={
											device.online
												? t("devicePanel.openDevice", { name: displayName })
												: t("devicePanel.openDeviceOffline", { name: displayName })
										}
										title={`${displayName} · ${device.id}`}
										onClick={(event) => {
											if (Date.now() < suppressClickUntil.current) {
												event.preventDefault();
												return;
											}
											onOpen(event, device.id);
										}}
									/>
								)}
								<span className="dp-main">
									<span className="dp-name">
										<strong title={displayName}>{displayName}</strong>
										{isSelf && <em className="dp-tag">{t("deviceDirectory.thisDevice")}</em>}
									</span>
									{isEditing && !mobile ? (
										<input
											ref={inputRef}
											className="dp-input"
											type="text"
											maxLength={80}
											value={draft}
											disabled={saving}
											placeholder={t("devicePanel.remarkPlaceholder")}
											onChange={(event) => setDraft(event.target.value)}
											onKeyDown={(event) => {
												if (event.key === "Enter") {
													event.preventDefault();
													void commitEdit(device, draft);
												}
												if (event.key === "Escape") {
													event.preventDefault();
													setEditingId(null);
												}
											}}
											onBlur={() => setEditingId(null)}
										/>
									) : (
										<span className="dp-sub" title={device.id}>
											{meta}
										</span>
									)}
								</span>
								<span className="dp-actions">
									{isEditing && !mobile ? (
										<>
											<button
												type="button"
												className="dp-icon"
												aria-label={t("devicePanel.saveRemark")}
												disabled={saving}
												onMouseDown={(event) => event.preventDefault()}
												onClick={() => void commitEdit(device, draft)}
											>
												<FiCheck aria-hidden />
											</button>
											<button
												type="button"
												className="dp-icon"
												aria-label={t("cancel")}
												disabled={saving}
												onMouseDown={(event) => event.preventDefault()}
												onClick={() => setEditingId(null)}
											>
												<FiX aria-hidden />
											</button>
										</>
									) : (
										<>
											{!isSelf && (
												<button
													type="button"
													className="dp-icon"
													aria-label={t("deviceDirectory.remoteDesktop")}
													title={t("deviceDirectory.remoteDesktop")}
													onClick={(event) => {
														clearPress();
														onOpen(event, device.id, true);
													}}
												>
													<FiMonitor aria-hidden />
												</button>
											)}
											<button
												type="button"
												className="dp-icon"
												aria-label={t("devicePanel.moreActions")}
												aria-haspopup="menu"
												aria-expanded={menuOpen}
												onClick={(event) => {
													clearPress();
													setLocalError("");
													setCopiedId(null);
													const anchor = event.currentTarget;
													setMenu((current) => (current?.device.id === device.id ? null : { device, anchor }));
												}}
											>
												<FiMoreHorizontal aria-hidden />
											</button>
										</>
									)}
								</span>
								{}
								{target ? <FiChevronRight className="dp-chev" aria-hidden /> : <span className="dp-chev" aria-hidden />}
							</li>
						);
					})}
				</ul>
			</div>

			{menu &&
				createPortal(
					<div
						ref={menuPanel.panelRef}
						style={{ ...menuPanel.style, zIndex: menuZIndex }}
						className="dp-menu"
						role="menu"
						aria-label={displayNameOf(menu.device)}
					>
						<button
							type="button"
							role="menuitem"
							onClick={() => {
								startEdit(menu.device);
							}}
						>
							<FiEdit2 aria-hidden />
							{menu.device.remark?.trim() ? t("deviceDirectory.editRemark") : t("deviceDirectory.setRemark")}
						</button>
						<button
							type="button"
							role="menuitem"
							onClick={() => {
								const { device } = menu;
								void copyText(device.id).then((ok) => {
									if (!ok) {
										setLocalError(t("devicePanel.copyFailed"));
										setMenu(null);
										return;
									}
									setCopiedId(device.id);
									setTimeout(() => {
										setCopiedId((current) => (current === device.id ? null : current));
										setMenu(null);
									}, 900);
								});
							}}
						>
							{copiedId === menu.device.id ? <FiCheck aria-hidden /> : <FiCopy aria-hidden />}
							{copiedId === menu.device.id ? t("copied") : t("devicePanel.copyDeviceId")}
						</button>
					</div>,
					document.body,
				)}

			{editingDevice && mobile && (
				<form
					className="dp-editbar"
					onSubmit={(event) => {
						event.preventDefault();
						void commitEdit(editingDevice, draft);
					}}
				>
					<input
						ref={inputRef}
						className="dp-editbar-input"
						type="text"
						maxLength={80}
						value={draft}
						disabled={saving}
						aria-label={t("devicePanel.remarkAria")}
						placeholder={t("devicePanel.remarkPlaceholderNamed", {
							name: editingDevice.remark?.trim() || editingDevice.name,
						})}
						onChange={(event) => setDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Escape") {
								event.preventDefault();
								setEditingId(null);
							}
						}}
					/>
					<button type="submit" className="dp-save" disabled={saving}>
						{saving ? t("saving") : t("save")}
					</button>
					<button
						type="button"
						className="dp-icon dp-cancel"
						aria-label={t("cancel")}
						disabled={saving}
						onClick={() => setEditingId(null)}
					>
						<FiX aria-hidden />
					</button>
				</form>
			)}
		</div>
	);
}
