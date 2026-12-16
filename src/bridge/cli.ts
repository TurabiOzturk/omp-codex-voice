import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { connectWebSocket } from "../openai/websocket-connection.ts";
import { playReply, SpeechPlayer } from "../voice/read-aloud.ts";
import { readLogin, SpeechBridge } from "./core.ts";

export const HELP = `Codex Voice (requires Bun and the project's existing dependencies)
  bun run src/bridge/cli.ts speak [text] [--voice marin] [--speed 1.2]
  pbpaste | bun run src/bridge/cli.ts speak
  bun run src/bridge/cli.ts serve
  bun run src/bridge/cli.ts status|stop|voices
Options: --socket PATH, --auth PATH (serve only)
serve runs in the foreground until Ctrl+C. No service is installed.
Default login: CODEX_HOME/auth.json or ~/.codex/auth.json (read-only).
Default socket: ~/.codex-voice/bridge.sock (same-user access only).
Text is sent to OpenAI, not synthesized locally.\n`;

export async function main(args: string[]) {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			socket: { type: "string" },
			auth: { type: "string" },
			voice: { type: "string" },
			speed: { type: "string" },
			help: { type: "boolean" },
		},
	});
	if (values.help || !positionals.length) {
		process.stdout.write(HELP);
		return;
	}
	const action = positionals.shift()!;
	const socket = resolve(
		values.socket ?? join(homedir(), ".codex-voice", "bridge.sock"),
	);
	if (action === "serve") {
		if (positionals.length || values.voice || values.speed)
			throw new Error("serve accepts only --socket and --auth");
		const authPath = resolve(
			values.auth ??
				join(
					process.env["CODEX_HOME"] ?? join(homedir(), ".codex"),
					"auth.json",
				),
		);
		// Validate access without refreshing, migrating, granting, or writing credentials.
		readLogin(authPath);
		mkdirSync(dirname(socket), { recursive: true, mode: 0o700 });
		const dir = lstatSync(dirname(socket));
		if (
			!dir.isDirectory() ||
			dir.isSymbolicLink() ||
			dir.uid !== process.getuid?.() ||
			(dir.mode & 0o077) !== 0
		)
			throw new Error(
				"Socket directory must be owned by you and private (0700); choose another --socket path",
			);
		try {
			lstatSync(socket);
			throw new Error(
				"Socket path already exists; never overwrite a running or stale socket",
			);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
		const bridge = new SpeechBridge(async (text, settings, signal) => {
			const auth = readLogin(authPath);
			const ws = await connectWebSocket(
				"wss://api.openai.com/v1/realtime?model=gpt-realtime",
				auth.headers,
				signal,
			);
			await playReply(ws, text, signal, settings, () => new SpeechPlayer());
		});
		const server = Bun.serve({
			unix: socket,
			maxRequestBodySize: 131072,
			fetch: (req) => bridge.handle(req),
			error: () => Response.json({ error: "Request failed" }, { status: 500 }),
		});
		chmodSync(socket, 0o600);
		const done = Promise.withResolvers<void>();
		const stop = () => done.resolve();
		process.once("SIGINT", stop);
		process.once("SIGTERM", stop);
		process.stdout.write(
			"Codex Voice ready on private Unix socket. Ctrl+C to stop.\n",
		);
		try {
			await done.promise;
		} finally {
			bridge.stop();
			await server.stop(true);
			process.removeListener("SIGINT", stop);
			process.removeListener("SIGTERM", stop);
			try {
				unlinkSync(socket);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
		}
		return;
	}
	if (values.auth) throw new Error("--auth is only accepted by serve");
	if (!["speak", "stop", "status", "voices"].includes(action))
		throw new Error("Unknown command; use --help");
	let body: string | undefined;
	if (action === "speak") {
		const text = positionals.length
			? positionals.join(" ")
			: await new Response(Bun.stdin.stream()).text();
		body = JSON.stringify({
			text,
			...(values.voice ? { voice: values.voice } : {}),
			...(values.speed ? { speed: Number(values.speed) } : {}),
		});
	} else if (positionals.length || values.voice || values.speed)
		throw new Error("Unexpected arguments");
	const response = await fetch(`http://localhost/${action}`, {
		unix: socket,
		signal: AbortSignal.timeout(10000),
		...(action === "speak"
			? {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: body!,
				}
			: action === "stop"
				? { method: "POST" }
				: {}),
	});
	if (!response.ok) {
		const data = (await response.json()) as { error?: string };
		throw new Error(data.error ?? `Bridge returned ${response.status}`);
	}
	process.stdout.write(`${JSON.stringify(await response.json())}\n`);
}
if (import.meta.main)
	main(process.argv.slice(2)).catch((error) => {
		process.stderr.write(
			`${error instanceof Error ? error.message : "Codex Voice failed"}\n`,
		);
		process.exitCode = 1;
	});
