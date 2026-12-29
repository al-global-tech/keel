import {
	initTheme,
	Theme,
	type ExtensionUIContext,
	type ExtensionUIDialogOptions,
} from "@earendil-works/pi-coding-agent";
import type { Component, OverlayHandle, OverlayOptions } from "@earendil-works/pi-tui";
import type { ServerMessage } from "../shared/protocol.js";
import { UiDialogTable } from "./core/runtime/domains/ui-bridge/dialogs.js";
import { UiOverlayTable } from "./core/runtime/domains/ui-bridge/overlays.js";
import { VirtualTuiBridge } from "./virtual-tui.js";

try {
	initTheme("dark", false);
} catch {}

const WIDGET_WIDTH = 80;

const ANSI_RE = /\[[0-9:;<=>?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

export function stripAnsi(s: string): string {
	return s.replace(ANSI_RE, "");
}

export const mockThemeProxy = new Proxy(
	{
		fg: (_color: string, text: string) => text,
		bold: (text: string) => text,
		italic: (text: string) => text,
		underline: (text: string) => text,
		inverse: (text: string) => text,
		strikethrough: (text: string) => text,
		dim: (text: string) => text,
		getThinkingBorderColor: (_level: string) => (text: string) => text,
		getBashModeBorderColor: () => (text: string) => text,
	},
	{
		get(target, prop) {
			if (prop in target) return (target as Record<string, unknown>)[prop as string];
			return (...args: unknown[]) => {
				const text = args[args.length - 1];
				return typeof text === "string" ? text : "";
			};
		},
	},
) as unknown as Theme;

const mockTui = new Proxy(
	{
		requestRender: () => {},
		render: () => {},
	},
	{
		get(target, prop) {
			if (prop in target) return (target as Record<string, unknown>)[prop as string];
			return () => {};
		},
	},
);

interface WidgetEntry {
	render: (width: number) => string[] | undefined;
	dispose?: () => void;

	key: string;

	convId: string | null;
}

interface StatusEntry {
	text: string;

	convId: string | null;
}

function entryId(convId: string | null, key: string): string {
	return `${convId ?? "\u0000global"}\u0000${key}`;
}

function keyOfEntryId(id: string): string {
	return id.slice(id.lastIndexOf("\u0000") + 1);
}

function defineThemeAccessor(context: object): void {
	Object.defineProperty(context, "theme", {
		get(): Theme {
			const key = Symbol.for("@earendil-works/pi-coding-agent:theme");
			const current = (globalThis as Record<symbol, unknown>)[key];
			return (current as Theme) ?? mockThemeProxy;
		},
		enumerable: true,
		configurable: true,
	});
}

export class WebUIContext {
	declare readonly theme: Theme;
	private widgets = new Map<string, WidgetEntry>();
	private lastLines = new Map<string, string[]>();
	private emit: (msg: ServerMessage) => void;
	private headless: boolean;

	private activeConversationId: () => string | null;

	private lastSeenConv: string | null | undefined = undefined;

	readonly overlays = new UiOverlayTable();
	readonly dialogs: UiDialogTable;

	constructor(
		emit: (msg: ServerMessage) => void,
		options: { headless?: boolean; activeConversationId?: () => string | null } = {},
	) {
		defineThemeAccessor(this);
		this.headless = options.headless === true;
		this.activeConversationId = options.activeConversationId ?? (() => null);
		this.emit = this.headless ? () => {} : emit;

		this.dialogs = new UiDialogTable({ emit: this.emit, headless: this.headless });
	}

	static headless(): WebUIContext {
		return new WebUIContext(() => {}, { headless: true });
	}

	private activeConversation(): string | null {
		const id = this.activeConversationId();
		return id ? id : null;
	}

	forConversation(convId: string): ExtensionUIContext {
		return {
			...this,
			setWidget: ((key: string, content: unknown, options?: unknown) =>
				this.mountWidget(convId, key, content, options)) as ExtensionUIContext["setWidget"],
			setStatus: ((key: string, text: string | undefined) =>
				this.mountStatus(convId, key, text)) as ExtensionUIContext["setStatus"],
		} as unknown as ExtensionUIContext;
	}

	setDynamicWidget(key: string, lines: () => string[]): void {
		this.widgets.set(entryId(null, key), { key, convId: null, render: () => lines() });
		this.lastLines.delete(entryId(null, key));
		this.push();
	}

	setWidget: ExtensionUIContext["setWidget"] = (key, content, options) => {
		this.mountWidget(null, key, content, options);
	};

	private mountWidget(convId: string | null, key: string, content: unknown, options?: unknown): void {
		void options;
		if (this.headless) return;
		const id = entryId(convId, key);
		if (content === undefined) {
			this.widgets.get(id)?.dispose?.();
			this.widgets.delete(id);
			this.lastLines.delete(id);
			this.push();
			return;
		}
		if (typeof content === "function") {
			let comp: { render?: (w: number) => string[] | undefined; dispose?: () => void } | undefined;
			try {
				comp = (content as (tui: unknown, theme: unknown) => unknown)(
					mockTui as never,
					mockThemeProxy as never,
				) as typeof comp;
			} catch {
				comp = undefined;
			}
			this.widgets.get(id)?.dispose?.();
			this.widgets.set(id, { key, convId, render: (w) => comp?.render?.(w), dispose: comp?.dispose });
		} else {
			this.widgets.get(id)?.dispose?.();
			this.widgets.set(id, { key, convId, render: () => content as string[] });
		}
		this.push();
	}

	private mountStatus(convId: string | null, key: string, text: string | undefined): void {
		const id = entryId(convId, key);
		if (text === undefined || text === "") {
			this.statuses.delete(id);
		} else {
			const clean = stripAnsi(text);
			if (clean === "") this.statuses.delete(id);
			else this.statuses.set(id, { text: clean, convId });
		}
		this.pushStatuses();
	}

	private visible<T extends { convId: string | null }>(entries: [string, T][], active: string | null): [string, T][] {
		return entries.filter(([, entry]) => entry.convId === null || entry.convId === active);
	}

	entryCount(conversationId: string | null): number {
		let count = 0;
		for (const entry of this.widgets.values()) if (entry.convId === conversationId) count += 1;
		for (const entry of this.statuses.values()) if (entry.convId === conversationId) count += 1;
		return count;
	}

	refresh(): void {
		const active = this.activeConversation();
		const switched = this.lastSeenConv !== undefined && this.lastSeenConv !== active;
		this.lastSeenConv = active;
		if (switched) {

			this.push();
			this.pushStatuses();
			return;
		}
		let changed = false;
		for (const [id, w] of this.visible([...this.widgets.entries()], active)) {
			let lines: string[] | undefined;
			try {
				lines = w.render(WIDGET_WIDTH);
			} catch {
				lines = undefined;
			}
			const prev = this.lastLines.get(id);
			if (JSON.stringify(lines ?? null) !== JSON.stringify(prev ?? null)) {
				this.lastLines.set(id, lines ?? []);
				changed = true;
			}
		}
		if (changed) this.push();
	}

	syncCurrent(): void {
		const active = this.activeConversation();
		if (this.visible([...this.widgets.entries()], active).length > 0) this.push();
		if (this.visible([...this.statuses.entries()], active).length > 0) this.pushStatuses();
	}

	releaseConversation(convId: string): void {

		const deadWidgets = Array.from(this.widgets).filter(([, entry]) => entry.convId === convId);
		const deadStatuses = Array.from(this.statuses).filter(([, entry]) => entry.convId === convId);
		if (deadWidgets.length === 0 && deadStatuses.length === 0) return;
		for (const [id, entry] of deadWidgets) {
			try {
				entry.dispose?.();
			} catch {}
			this.widgets.delete(id);
			this.lastLines.delete(id);
		}
		for (const [id] of deadStatuses) this.statuses.delete(id);

		if (this.activeConversation() === convId) {
			this.push();
			this.pushStatuses();
		}
	}

	transferConversation(from: string, to: string): void {
		if (from === to) return;

		const movingWidgets = Array.from(this.widgets).filter(([, entry]) => entry.convId === from);
		const movingStatuses = Array.from(this.statuses).filter(([, entry]) => entry.convId === from);
		if (movingWidgets.length === 0 && movingStatuses.length === 0) return;
		for (const [id, entry] of movingWidgets) {
			const lines = this.lastLines.get(id);
			this.widgets.delete(id);
			this.lastLines.delete(id);
			const next = entryId(to, entry.key);
			this.widgets.set(next, { ...entry, convId: to });
			if (lines) this.lastLines.set(next, lines);
		}
		for (const [id, entry] of movingStatuses) {
			this.statuses.delete(id);
			this.statuses.set(entryId(to, keyOfEntryId(id)), { text: entry.text, convId: to });
		}

		this.push();
		this.pushStatuses();
	}

	private push(): void {
		this.lastSeenConv = this.activeConversation();
		this.emit({ type: "widgets", widgets: this.snapshot() });
	}

	snapshot(): { key: string; lines: string[] }[] {
		const active = this.activeConversation();
		return this.visible([...this.widgets.entries()], active).map(([id, w]) => {
			let lines: string[] | undefined;
			try {
				lines = w.render(WIDGET_WIDTH);
			} catch {
				lines = undefined;
			}
			const clean = lines?.map(stripAnsi) ?? undefined;
			this.lastLines.set(id, clean ?? []);
			return { key: w.key, lines: clean ?? [] };
		});
	}

	notify = (message: string, type?: "info" | "warning" | "error", messageEn?: string): void => {
		this.emit({ type: "notice", level: type ?? "info", text: message, textEn: messageEn });
	};

	private statuses = new Map<string, StatusEntry>();

	setStatus = (key: string, text: string | undefined): void => {
		this.mountStatus(null, key, text);
	};

	private pushStatuses(): void {
		const active = this.activeConversation();

		this.lastSeenConv = active;
		this.emit({
			type: "statuses",
			statuses: this.visible([...this.statuses.entries()], active).map(([id, v]) => ({
				key: keyOfEntryId(id),
				text: v.text,
			})),
		});
	}

	statusSnapshot(): { key: string; text: string | undefined }[] {
		const active = this.activeConversation();
		return this.visible([...this.statuses.entries()], active).map(([id, v]) => ({
			key: keyOfEntryId(id),
			text: v.text,
		}));
	}

	select = (
		title: string,
		options: string[],
		opts?: ExtensionUIDialogOptions & { code?: { content: string; language?: string; hasRisk?: boolean } },
	): Promise<string | undefined> =>
		this.openDialog("select", title, [options], opts?.code) as Promise<string | undefined>;
	confirm = (
		title: string,
		message: string,
		opts?: ExtensionUIDialogOptions & { code?: { content: string; language?: string; hasRisk?: boolean } },
	): Promise<boolean> => this.openDialog("confirm", title, [message], opts?.code) as Promise<boolean>;
	input = (
		title: string,
		placeholder?: string,
		opts?: ExtensionUIDialogOptions & { code?: { content: string; language?: string; hasRisk?: boolean } },
	): Promise<string | undefined> =>
		this.openDialog("input", title, [placeholder ?? ""], opts?.code) as Promise<string | undefined>;

	private openDialog(
		kind: "select" | "confirm" | "input",
		title: string,
		args: unknown[],
		code?: { content: string; language?: string; hasRisk?: boolean },
	): Promise<string | boolean | null> {
		return this.dialogs.open(kind, title, args, code ? { code } : {});
	}

	resolveDialog(id: number, value: string | boolean | null): void {
		this.dialogs.resolve(id, value);
	}

	cancelPendingDialogs(): void {
		this.dialogs.cancelAll();
	}

	custom = async <T>(
		factory: (
			tui: any,
			theme: Theme,
			keybindings: any,
			done: (result: T) => void,
		) => (Component & { dispose?(): void }) | Promise<Component & { dispose?(): void }>,
		options?: {
			overlay?: boolean;
			overlayOptions?: OverlayOptions | (() => OverlayOptions);
			onHandle?: (handle: OverlayHandle) => void;
		},
	): Promise<T> => {
		if (this.headless) {
			options?.onHandle?.({
				hide: () => {},
				setHidden: () => {},
				isHidden: () => false,
				focus: () => {},
				unfocus: () => {},
				isFocused: () => false,
				getBounds: () => undefined,
			});
			return Promise.resolve(undefined as unknown as T);
		}

		let bridge: VirtualTuiBridge<T> | undefined;
		const id = this.overlays.register({
			feedInput: (data) => bridge?.feedInput(data),
			resize: (cols, rows) => bridge?.resize(cols, rows),
			cancel: () => bridge?.cancel(),
		});
		bridge = new VirtualTuiBridge<T>({
			id,
			onRender: (ansi) => {
				this.emit({ type: "tui_overlay_render", id, ansi });
			},
			onClose: () => {

				this.overlays.remove(id);
				this.emit({ type: "tui_overlay_close", id });
			},
		});

		if (options?.onHandle) {
			options.onHandle(bridge.createOverlayHandle());
		}

		try {
			const compResult = factory(bridge.createTuiFacade(), this.theme, bridge.keybindings, (result) =>
				bridge.done(result),
			);
			const comp = compResult instanceof Promise ? await compResult : compResult;
			if (comp) {
				bridge.setComponent(comp);
			}
			if (!bridge.isClosed) {
				this.emit({
					type: "tui_overlay_open",
					id,
					cols: bridge.cols,
					rows: bridge.rows,
					initialAnsi: bridge.getInitialAnsi(),
				});
			}
		} catch (err) {
			bridge.fail(err);
		}

		return bridge.promise;
	};

	handleTuiOverlayInput(id: number, data: string): void {
		this.overlays.input(id, data);
	}

	handleTuiOverlayResize(id: number, cols: number, rows: number): void {
		this.overlays.resize(id, cols, rows);
	}

	handleTuiOverlayCancel(id: number): void {
		this.overlays.cancel(id);
	}

	onTerminalInput = (): (() => void) => () => {};
	setWorkingMessage = (): void => {};
	setWorkingVisible = (): void => {};
	setWorkingIndicator = (): void => {};
	setHiddenThinkingLabel = (): void => {};
	setFooter = (): void => {};
	setHeader = (): void => {};
	setTitle = (): void => {};
	pasteToEditor = (): void => {};
	setEditorText = (): void => {};
	getEditorText = (): string => "";
	editor = async (): Promise<string | undefined> => undefined;
	addAutocompleteProvider = (): void => {};
	setEditorComponent = (): void => {};
	getEditorComponent = (): undefined => undefined;
	getAllThemes = (): { name: string; path: string | undefined }[] => [];
	getTheme = (_name: string): Theme | undefined => undefined;
	setTheme = (themeOrName: string | Theme): { success: boolean; error?: string } => {
		try {
			const name = typeof themeOrName === "string" ? themeOrName : themeOrName.name;
			if (name) {
				initTheme(name, false);
				return { success: true };
			}
			return { success: false, error: "Theme name missing" };
		} catch (err) {
			return { success: false, error: (err as Error).message };
		}
	};
	getToolsExpanded = (): boolean => false;
	setToolsExpanded = (): void => {};

	dispose(): void {
		for (const w of this.widgets.values()) {
			try {
				w.dispose?.();
			} catch {}
		}
		this.widgets.clear();
		this.statuses.clear();
		this.lastLines.clear();

		this.dialogs.cancelAll();
		this.overlays.cancelAll();
	}
}
