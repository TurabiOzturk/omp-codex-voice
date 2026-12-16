import { readFileSync } from "node:fs";
import {
	READ_ALOUD_VOICES,
	type ReadAloudSettings,
	validSpeed,
} from "../config.ts";
import type { CodexVoiceAuth } from "../voice/auth.ts";

export function readLogin(path: string): CodexVoiceAuth {
	let token: string;
	let account: string | undefined;
	let exp: number;
	try {
		const doc = JSON.parse(readFileSync(path, "utf8"));
		token = doc.tokens.access_token;
		account = doc.tokens.account_id;
		const payload = token.split(".")[1];
		if (!payload) throw new Error();
		const claims = JSON.parse(
			Buffer.from(payload, "base64url").toString("utf8"),
		);
		exp = claims.exp;
		if (
			typeof token !== "string" ||
			typeof exp !== "number" ||
			!Number.isFinite(exp) ||
			(account !== undefined && typeof account !== "string")
		)
			throw new Error();
	} catch {
		throw new Error(
			"Existing Codex login unavailable; provide a valid Codex auth.json. No credentials were changed.",
		);
	}
	if (exp * 1000 <= Date.now() + 30000)
		throw new Error(
			"Existing Codex login expired; renew it separately. No credentials were changed.",
		);
	const headers = new Headers({
		authorization: `Bearer ${token}`,
		originator: "pi",
		"x-session-id": crypto.randomUUID(),
		"user-agent": "codex-voice-bridge",
	});
	if (account) headers.set("chatgpt-account-id", account);
	return {
		headers,
		baseUrl: "https://chatgpt.com/backend-api/codex",
		officialCodex: true,
	};
}

export type Speak = (
	text: string,
	settings: ReadAloudSettings,
	signal: AbortSignal,
) => Promise<void>;
export class SpeechBridge {
	private active: AbortController | undefined;
	private failed = false;
	constructor(private readonly speak: Speak) {}
	stop() {
		this.active?.abort();
		this.active = undefined;
		this.failed = false;
	}
	async handle(req: Request): Promise<Response> {
		const json = (body: unknown, status = 200) =>
			Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
		if (req.headers.has("origin"))
			return json({ error: "Browser requests are not allowed" }, 403);
		const path = new URL(req.url).pathname;
		if (req.method === "GET" && path === "/status")
			return json(
				this.failed
					? {
							state: "failed",
							error: "Speech failed; check login validity and Realtime access.",
						}
					: { state: this.active ? "speaking" : "idle" },
			);
		if (req.method === "GET" && path === "/voices")
			return json({
				voices: READ_ALOUD_VOICES,
				speed: { min: 0.25, max: 1.5 },
			});
		if (req.method !== "POST" || !["/speak", "/stop"].includes(path))
			return json({ error: "Not found" }, 404);
		if (path === "/stop") {
			this.stop();
			return json({ state: "idle" });
		}
		if (!req.headers.get("content-type")?.startsWith("application/json"))
			return json({ error: "Expected application/json" }, 415);
		let body;
		try {
			const reader = req.body?.getReader();
			if (!reader) throw new Error();
			const chunks: Uint8Array[] = [];
			let size = 0;
			while (true) {
				const part = await reader.read();
				if (part.done) break;
				size += part.value.byteLength;
				if (size > 131072) {
					await reader.cancel();
					throw new Error();
				}
				chunks.push(part.value);
			}
			body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
			if (!body || typeof body !== "object" || Array.isArray(body))
				throw new Error();
			if (
				typeof body.text !== "string" ||
				!body.text.trim() ||
				Buffer.byteLength(body.text) > 32768
			)
				throw new Error();
			if (body.voice !== undefined && !READ_ALOUD_VOICES.includes(body.voice))
				throw new Error();
			if (body.speed !== undefined && !validSpeed(body.speed))
				throw new Error();
		} catch {
			return json(
				{
					error:
						"Invalid request: text up to 32768 UTF-8 bytes, supported voice, speed 0.25–1.5",
				},
				400,
			);
		}
		if (this.active)
			return json(
				{ error: "Playback busy; stop it before submitting another request" },
				409,
			);
		const run = new AbortController();
		this.active = run;
		this.failed = false;
		void this.speak(
			body.text,
			{ voice: body.voice ?? "alloy", speed: body.speed ?? 1 },
			run.signal,
		)
			.catch(() => {
				if (this.active === run) this.failed = true;
			})
			.finally(() => {
				if (this.active === run) this.active = undefined;
			});
		return json({ state: "accepted" }, 202);
	}
}
