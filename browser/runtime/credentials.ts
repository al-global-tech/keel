import type { WebContents } from "electron";
import type { PasswordEntry } from "../storage/index.js";
import { isWebUrl } from "./urls.js";

export type PublicCredential = Omit<PasswordEntry, "password"> & { hasPassword: boolean };

export function publicCredential(entry: PasswordEntry): PublicCredential {
	const { password, ...rest } = entry;
	return { ...rest, hasPassword: Boolean(password) };
}

export async function fillCredential(contents: WebContents, entry: PasswordEntry): Promise<void> {
	const url = contents.getURL();
	if (!isWebUrl(url) || !isWebUrl(entry.url) || new URL(url).origin !== new URL(entry.url).origin)
		throw new Error("This credential belongs to a different website");
	const fill = (origin: string, username: string, secret: string): void => {
		if (location.origin !== origin) throw new Error("The page navigated to a different website");
		const box = (node: Element) => node.getBoundingClientRect();
		const visible = (node: HTMLInputElement) => {
			const rect = box(node);
			return rect.width > 0 && rect.height > 0;
		};
		const editable = (node: HTMLInputElement) =>
			!node.disabled &&
			!node.readOnly &&
			visible(node) &&
			!/^(hidden|submit|button|checkbox|radio|search|file)$/i.test(node.type);
		const candidates = [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')].filter(editable);
		if (candidates.length !== 1) throw new Error("Open a login form with a single password field first");
		const field = candidates[0];
		const container = field.form ?? document;
		const inputs = [...container.querySelectorAll<HTMLInputElement>("input")].filter(editable);
		const textish = inputs.filter((node) => ["text", "email", "tel", ""].includes(node.type.toLowerCase()));

		const before = textish.filter(
			(node) => node !== field && node.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
		);
		const user =
			inputs.find((node) => node.autocomplete === "username") ??
			inputs.find((node) => node.type.toLowerCase() === "email") ??
			before.at(-1) ??
			textish[0];
		const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		if (!set) throw new Error("This login form cannot be filled");
		for (const [node, value] of [
			[user, username],
			[field, secret],
		] as const) {

			if (!node || node.disabled || node.readOnly || !value) continue;
			set.call(node, value);
			node.dispatchEvent(new Event("input", { bubbles: true }));
			node.dispatchEvent(new Event("change", { bubbles: true }));
		}
	};
	await contents.executeJavaScript(
		`(${fill.toString()})(${JSON.stringify(new URL(url).origin)},${JSON.stringify(entry.username)},${JSON.stringify(entry.password)})`,
	);
}

export async function fillTotpCode(contents: WebContents, code: string): Promise<void> {
	if (!isWebUrl(contents.getURL())) throw new Error("Open the website you want to fill first");
	if (!/^\d{6,8}$/.test(code)) throw new Error("Invalid verification code");
	const fill = (value: string): void => {
		const visible = (node: Element) => {
			const box = node.getBoundingClientRect();
			return box.width > 0 && box.height > 0;
		};
		const editable = (node: HTMLInputElement) =>
			!node.disabled && !node.readOnly && visible(node) && !/^(hidden|submit|button|checkbox|radio)$/i.test(node.type);
		const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		if (!set) throw new Error("This page cannot be filled");
		const type = (node: HTMLInputElement, text: string): void => {
			set.call(node, text);
			node.dispatchEvent(new Event("input", { bubbles: true }));
			node.dispatchEvent(new Event("change", { bubbles: true }));
		};
		const inputs = [...document.querySelectorAll("input")].filter(editable);
		const otp = inputs.find((node) => node.autocomplete === "one-time-code");
		if (otp) {
			type(otp, value);
			otp.focus();
			return;
		}

		const cells = inputs.filter((node) => node.maxLength === 1 && /^\d*$/.test(node.value));
		if (cells.length >= value.length && cells.length >= 4) {
			[...value].forEach((digit, index) => type(cells[index], digit));
			cells[Math.min(value.length, cells.length) - 1]?.focus();
			return;
		}
		const hint = /one-?time|otp|totp|2fa|mfa|auth|verif|code|code|pin|token|验证码|校验码|动态码/i;
		const hinted = inputs.find((node) =>
			hint.test(
				[
					node.name,
					node.id,
					node.getAttribute("autocomplete") ?? "",
					node.getAttribute("aria-label") ?? "",
					node.placeholder,
				].join(" "),
			),
		);
		const target = hinted ?? (document.activeElement instanceof HTMLInputElement ? document.activeElement : undefined);
		if (!target || !editable(target)) throw new Error("Click the verification code field on the page first");
		type(target, value);
		target.focus();
	};
	await contents.executeJavaScript(`(${fill.toString()})(${JSON.stringify(code)})`);
}
