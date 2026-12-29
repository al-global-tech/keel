export interface PhoneUiNode {
	index: number;
	depth: number;
	text?: string;
	desc?: string;

	cls?: string;

	viewId?: string;
	clickable: boolean;
	editable: boolean;
	scrollable: boolean;
	enabled: boolean;
	selected: boolean;
	checked: boolean;
	focused: boolean;
	bounds: [number, number, number, number];
}

export interface PhoneUiDump {
	packageName: string;
	screen: { width: number; height: number };
	nodes: PhoneUiNode[];
}

export interface PhoneControlStatus {

	enabled: boolean;

	canScreenshot: boolean;
}

export interface PhoneScreenshot {

	data: string;
	width: number;
	height: number;
}

export type PhoneKey = "back" | "home" | "recents" | "notifications" | "quickSettings";

export interface PiPhoneControlPlugin {
	getStatus(): Promise<PhoneControlStatus>;

	openAccessibilitySettings(): Promise<void>;
	dump(options?: { maxDepth?: number; maxNodes?: number }): Promise<PhoneUiDump>;
	tap(options: { x: number; y: number }): Promise<void>;
	longPress(options: { x: number; y: number; durationMs?: number }): Promise<void>;
	swipe(options: { x1: number; y1: number; x2: number; y2: number; durationMs?: number }): Promise<void>;

	setText(options: { text: string }): Promise<void>;
	key(options: { name: PhoneKey }): Promise<void>;
	launchApp(options: { packageName: string }): Promise<void>;
	screenshot(options?: { maxWidth?: number }): Promise<PhoneScreenshot>;
}
