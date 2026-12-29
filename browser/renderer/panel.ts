import { applySettings, call, reportError, type Settings } from "./common.js";
import { BROWSER_PANELS, type BrowserState } from "../contracts.js";
import { setPanelState, showPanel, usePanelLayer } from "./panels.js";
import { t } from "./i18n.js";

document.body.classList.add("pb-panel-layer");
usePanelLayer();

const params = new URLSearchParams(location.search);
const requested = params.get("panel");
const panel = BROWSER_PANELS.find((name) => name === requested);

const tabParam = params.get("tab");
const tab = tabParam === "passwords" || tabParam === "totp" ? tabParam : undefined;

if (!panel) {
	document.body.textContent = t("error");
} else {
	void (async () => {

		const [state, settings] = await Promise.all([call<BrowserState>("state"), call<Settings>("settings.get")]);
		applySettings(settings);
		setPanelState(state);
		await showPanel(panel, { tab });
	})().catch((error: Error) => {

		document.body.textContent = error.message;
		reportError(error);
	});
}
