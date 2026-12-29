(function () {
	if (window.__PI_PASSKEY_GATE__) return;
	if (location.protocol !== "https:" && location.protocol !== "http:") return;
	var container = navigator.credentials;
	if (!container) return;
	window.__PI_PASSKEY_GATE__ = true;

	var NAMES = ["create", "get"];
	NAMES.forEach(function (name) {
		var original = container[name];
		if (typeof original !== "function") return;
		var patched = function (options) {

			if (!options || !options.publicKey) return original.call(container, options);
			var api = window.__piPasskey;
			if (!api || api.version !== 1 || typeof api.confirm !== "function") return original.call(container, options);
			var approved;
			try {
				approved = Promise.resolve(api.confirm(name));
			} catch (_) {
				return original.call(container, options);
			}
			return approved.then(
				function (ok) {
					if (ok === false)
						throw new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
					return original.call(container, options);
				},
				function () {

					return original.call(container, options);
				},
			);
		};
		try {
			Object.defineProperty(patched, "name", { value: original.name });
			Object.defineProperty(patched, "length", { value: original.length });
			patched.toString = function () {
				return original.toString();
			};
		} catch (_) {}
		try {
			Object.defineProperty(container, name, { value: patched, configurable: true, writable: true });
		} catch (_) {}
	});
})();
