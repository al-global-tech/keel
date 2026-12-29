import express from "express";
import type { Express } from "express";
import type { AuthSessionStore } from "../../auth-session.js";
import {
	buildPiWebTokenCookie,
	clearPiWebTokenCookies,
	isTlsRequest,
	TOKEN_COOKIE_MAX_AGE_SECONDS,
} from "../../auth-cookie.js";
import { AUTH_LOGIN_PATH, loginFailureLocation, sanitizeNextPath } from "../../auth-login.js";
import { authBlocked, noteAuthFailure, resetAuth } from "../../auth-throttle.js";
import { loadServerFileConfig, saveServerFileConfig, tokenWarning } from "../../server-config.js";
import { saveSetupConfig } from "../../setup-config.js";
import { renderSetupHtml } from "../../setup-page.js";
import { setupGate } from "../../setup-gate.js";
import type { RequestAuth } from "../request-auth/index.js";

export interface HttpAuthRoutesDeps {
	app: Express;
	getAuthToken: () => string;
	setAuthToken: (token: string) => void;
	authSessions: AuthSessionStore;
	closeSocketsForSids: (sids: Iterable<string>) => void;
	requestAuth: Pick<RequestAuth, "cookieToken" | "requestMasterTokens" | "sameSecret">;
	host: string;
	port: number;
	allowHosts: string[];
	allowOrigins: string[];
	dataDir: string;
}

export function mountHttpAuthRoutes(deps: HttpAuthRoutesDeps): void {
	const {
		app,
		getAuthToken,
		setAuthToken,
		authSessions,
		closeSocketsForSids,
		requestAuth,
		host,
		port,
		allowHosts,
		allowOrigins,
		dataDir,
	} = deps;
	const { cookieToken, requestMasterTokens, sameSecret } = requestAuth;

	app.get("/setup", setupGate, (_req, res) => {
		res.setHeader("Content-Type", "text/html; charset=utf-8");
		res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
		res.end(renderSetupHtml());
	});

	app.get("/api/setup/status", setupGate, (_req, res) => {
		res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
		const token = getAuthToken();
		res.json({
			ok: true,
			token,
			tokenSet: token.length > 0,
			tokenWarning: token ? tokenWarning(token) : "",
			host,
			port,
			allowHosts: allowHosts.join(","),
			allowOrigins: allowOrigins.join(","),
			configFile: `${dataDir}/server-config.json`,
		});
	});

	app.post("/api/setup/save", setupGate, async (req, res) => {
		const result = await saveSetupConfig(
			req.body,
			loadServerFileConfig(dataDir),
			{ token: getAuthToken(), host, port, allowHosts, allowOrigins },
			(next) => saveServerFileConfig(dataDir, next),
		);
		if (!result.ok) {
			res.status(result.status).json({ ok: false, error: result.error });
			return;
		}
		const prevToken = getAuthToken();
		setAuthToken(result.nextToken);
		if (result.tokenApplied || prevToken !== getAuthToken()) {
			closeSocketsForSids(authSessions.revokeAll());
		}
		if (getAuthToken()) {
			const { sid } = authSessions.create({
				ip: req.socket?.remoteAddress,
				userAgent: req.headers["user-agent"],
			});
			res.setHeader(
				"Set-Cookie",
				buildPiWebTokenCookie(encodeURIComponent(sid), TOKEN_COOKIE_MAX_AGE_SECONDS, isTlsRequest(req)),
			);
		} else if (result.tokenApplied) {
			res.setHeader("Set-Cookie", clearPiWebTokenCookies());
		}
		res.json({
			ok: true,
			tokenApplied: result.tokenApplied,
			restartRequired: result.restartRequired,
			saved: result.saved,
		});
	});

	app.post(AUTH_LOGIN_PATH, express.urlencoded({ extended: false, limit: "8kb" }), (req, res) => {
		const body = (req.body ?? {}) as Record<string, unknown>;
		const submitted = typeof body.token === "string" ? body.token.trim() : "";
		const next = sanitizeNextPath(body.next);
		const address = req.socket?.remoteAddress;

		if (authBlocked(address)) {
			res.redirect(303, loginFailureLocation(next));
			return;
		}
		if (getAuthToken() && submitted && sameSecret(submitted)) {
			resetAuth(address);
			const { sid } = authSessions.create({ ip: address, userAgent: req.headers["user-agent"] });
			res.setHeader(
				"Set-Cookie",
				buildPiWebTokenCookie(encodeURIComponent(sid), TOKEN_COOKIE_MAX_AGE_SECONDS, isTlsRequest(req)),
			);
			res.redirect(303, next);
			return;
		}
		if (getAuthToken() && submitted) noteAuthFailure(address);
		res.redirect(303, loginFailureLocation(next));
	});

	app.post("/__pi/session/exchange", (req, res) => {
		if (!getAuthToken()) {
			res.json({ ok: true, authRequired: false });
			return;
		}
		const address = req.socket?.remoteAddress;
		if (authBlocked(address)) {
			res.status(429).json({ ok: false, error: "too_many_attempts" });
			return;
		}
		const body = (req.body ?? {}) as Record<string, unknown>;
		const bodyToken = typeof body.token === "string" ? body.token.trim() : "";
		const candidates = [...requestMasterTokens(req), ...(bodyToken ? [bodyToken] : [])];
		if (candidates.some(sameSecret)) {
			resetAuth(address);
			const { sid, session } = authSessions.create({ ip: address, userAgent: req.headers["user-agent"] });
			res.setHeader(
				"Set-Cookie",
				buildPiWebTokenCookie(encodeURIComponent(sid), TOKEN_COOKIE_MAX_AGE_SECONDS, isTlsRequest(req)),
			);
			res.json({
				ok: true,
				sid,
				id: session.id,
				expiresAt: session.expiresAt,
				maxAge: TOKEN_COOKIE_MAX_AGE_SECONDS,
			});
			return;
		}
		noteAuthFailure(address);
		res.status(401).json({ ok: false, error: "unauthorized" });
	});

	app.get("/__pi/session", (req, res) => {
		const sid = cookieToken(req);
		const current = sid ? authSessions.peek(sid) : undefined;
		res.json({
			ok: true,
			authEnabled: Boolean(getAuthToken()),
			currentId: current?.id ?? null,
			sessions: getAuthToken() ? authSessions.list(sid) : [],
		});
	});

	app.post("/__pi/session/logout", (req, res) => {
		const sid = cookieToken(req);
		if (sid) {
			authSessions.revoke(sid);
			closeSocketsForSids([sid]);
		}
		res.setHeader("Set-Cookie", clearPiWebTokenCookies());
		res.json({ ok: true });
	});

	app.post("/__pi/session/revoke", (req, res) => {
		const body = (req.body ?? {}) as { all?: unknown; id?: unknown };
		const currentSid = cookieToken(req);
		if (body.all === true) {
			const revoked = authSessions.revokeAll();
			closeSocketsForSids(revoked);
			res.setHeader("Set-Cookie", clearPiWebTokenCookies());
			res.json({ ok: true, revoked: revoked.length });
			return;
		}
		const targetId = typeof body.id === "string" ? body.id.trim() : "";
		if (!targetId) {
			if (currentSid) {
				authSessions.revoke(currentSid);
				closeSocketsForSids([currentSid]);
			}
			res.setHeader("Set-Cookie", clearPiWebTokenCookies());
			res.json({ ok: true, revoked: Boolean(currentSid) });
			return;
		}
		const result = authSessions.revokeById(targetId);
		if (result.sid) {
			closeSocketsForSids([result.sid]);
			if (result.sid === currentSid) res.setHeader("Set-Cookie", clearPiWebTokenCookies());
		}
		res.json({ ok: true, revoked: result.revoked });
	});
}
