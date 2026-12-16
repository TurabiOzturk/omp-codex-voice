import { expect, test } from "bun:test";
import {
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readLogin, SpeechBridge } from "../src/bridge/core.ts";

test("reads an existing login without changing it, and refuses expired credentials", () => {
	const dir = mkdtempSync(join(tmpdir(), "voice-auth-"));
	const path = join(dir, "auth.json");
	try {
		const token = (exp: number) =>
			`x.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.x`;
		const doc = JSON.stringify({
			tokens: {
				access_token: token(Date.now() / 1000 + 600),
				account_id: "example",
			},
		});
		writeFileSync(path, doc, { mode: 0o600 });
		expect(readLogin(path).headers.get("chatgpt-account-id")).toBe("example");
		expect(readFileSync(path, "utf8")).toBe(doc);
		writeFileSync(path, JSON.stringify({ tokens: { access_token: token(1) } }));
		expect(() => readLogin(path)).toThrow("expired");
		writeFileSync(path, "secret invalid json");
		expect(() => readLogin(path)).toThrow("Existing Codex login unavailable");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("validates local requests, excludes browser origins, and cancels playback", async () => {
	let calls = 0;
	let aborted = false;
	const bridge = new SpeechBridge(async (_text, _settings, signal) => {
		calls++;
		const done = Promise.withResolvers<void>();
		signal.addEventListener(
			"abort",
			() => {
				aborted = true;
				done.resolve();
			},
			{ once: true },
		);
		await done.promise;
	});
	const req = (
		path: string,
		body?: unknown,
		headers: Record<string, string> = {},
	) =>
		bridge.handle(
			new Request(`http://localhost${path}`, {
				method: body === undefined ? "GET" : "POST",
				headers: { "Content-Type": "application/json", ...headers },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			}),
		);
	expect(
		(await req("/speak", { text: "hello" }, { Origin: "https://example.com" }))
			.status,
	).toBe(403);
	for (const body of [
		{ text: "" },
		{ text: "hi", speed: 2 },
		{ text: "hi", voice: "invalid" },
		{ text: "x".repeat(33000) },
	])
		expect((await req("/speak", body)).status).toBe(400);
	expect(
		(await req("/speak", { text: "hello", voice: "marin", speed: 1.2 })).status,
	).toBe(202);
	expect(calls).toBe(1);
	expect((await req("/speak", { text: "other" })).status).toBe(409);
	expect((await req("/stop", {})).status).toBe(200);
	expect(aborted).toBe(true);
	expect(await (await req("/status")).json()).toEqual({ state: "idle" });
	bridge.stop();
});

test("CLI reaches a temporary Unix socket with OMP absent and no credentials", async () => {
	const dir = mkdtempSync(join(tmpdir(), "voice-sock-"));
	const socket = join(dir, "test.sock");
	const bridge = new SpeechBridge(async () => {});
	const server = Bun.serve({
		unix: socket,
		fetch: (req) => bridge.handle(req),
	});
	const cli = fileURLToPath(new URL("../src/bridge/cli.ts", import.meta.url));
	try {
		for (const command of ["status", "voices"]) {
			const proc = Bun.spawn(
				[process.execPath, cli, command, "--socket", socket],
				{ stdout: "pipe", stderr: "pipe" },
			);
			const text = await new Response(proc.stdout).text();
			expect(await proc.exited).toBe(0);
			expect(JSON.parse(text)).toHaveProperty(
				command === "status" ? "state" : "voices",
			);
		}
	} finally {
		await server.stop(true);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("foreground bridge creates a private socket and cleans up on shutdown", async () => {
	const dir = mkdtempSync(join(tmpdir(), "voice-server-"));
	const socket = join(dir, "bridge.sock");
	const auth = join(dir, "auth.json");
	const token = `x.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 600 })).toString("base64url")}.x`;
	const content = JSON.stringify({ tokens: { access_token: token } });
	writeFileSync(auth, content, { mode: 0o600 });
	const cli = fileURLToPath(new URL("../src/bridge/cli.ts", import.meta.url));
	const proc = Bun.spawn(
		[process.execPath, cli, "serve", "--socket", socket, "--auth", auth],
		{ stdout: "pipe", stderr: "pipe" },
	);
	try {
		const reader = proc.stdout.getReader();
		const first = await reader.read();
		expect(new TextDecoder().decode(first.value)).toContain(
			"Codex Voice ready",
		);
		reader.releaseLock();
		expect(statSync(socket).mode & 0o777).toBe(0o600);
		const response = await fetch("http://localhost/status", { unix: socket });
		expect(await response.json()).toEqual({ state: "idle" });
		expect(readFileSync(auth, "utf8")).toBe(content);
	} finally {
		proc.kill("SIGTERM");
		await proc.exited;
		rmSync(dir, { recursive: true, force: true });
	}
});

test("does not return upstream errors or requested text through status", async () => {
	const bridge = new SpeechBridge(async () => {
		throw new Error("Bearer PRIVATE requested text");
	});
	await bridge.handle(
		new Request("http://localhost/speak", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ text: "private" }),
		}),
	);
	await Promise.resolve();
	await Promise.resolve();
	const status = await bridge.handle(new Request("http://localhost/status"));
	expect(await status.text()).toBe(
		'{"state":"failed","error":"Speech failed; check login validity and Realtime access."}',
	);
});
