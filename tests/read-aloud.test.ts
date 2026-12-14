import { expect, test } from "bun:test";
import {
	latestReply,
	playReply,
	SpeechPlayer,
} from "../src/voice/read-aloud.ts";
import { FakeSocket } from "./helpers/fake-socket.ts";

test("reads only visible text from the latest completed assistant reply", () => {
	const entry = (role: string, text: string, stopReason = "stop") => ({
		type: "message",
		message: {
			role,
			stopReason,
			content: [
				{ type: "thinking", thinking: "not for speech" },
				{ type: "text", text },
			],
		},
	});
	expect(
		latestReply([
			entry("assistant", "old"),
			entry("assistant", "New reply.\n```ts\nsecret()\n```"),
			entry("user", "private"),
			entry("assistant", "partial", "aborted"),
			entry("assistant", "tool preamble", "toolUse"),
		] as never[]),
	).toBe("New reply.");
	expect(latestReply([])).toBeUndefined();
});

test("pausing holds queued audio until resume, even after generation ends", async () => {
	const samples: number[] = [];
	const player = new SpeechPlayer(() => ({
		write(pcm) {
			samples.push(...pcm);
		},
		stop() {},
		async end() {},
	}));
	player.write(new Float32Array([1]));
	player.togglePause();
	player.write(new Float32Array([2, 3]));
	const finished = player.end();
	expect(samples).toEqual([1]);
	player.togglePause();
	await finished;
	expect(samples).toEqual([1, 2, 3]);
});

test("stopping a paused reply discards queued audio and releases the waiter", async () => {
	const player = new SpeechPlayer(() => {
		throw new Error("unexpected playback");
	});
	player.togglePause();
	player.write(new Float32Array([1]));
	const finished = player.end();
	player.stop();
	await finished;
	expect(player.paused).toBe(false);
});

test("waits for voice and speed to be applied before requesting speech", async () => {
	const socket = new FakeSocket();
	const run = new AbortController();
	const playing = playReply(socket, "Hello", run.signal, {
		voice: "marin",
		speed: 1.2,
	});
	expect(socket.sent.map((raw) => JSON.parse(raw))).toEqual([
		{
			type: "session.update",
			session: {
				type: "realtime",
				audio: { output: { voice: "marin", speed: 1.2 } },
			},
		},
	]);
	socket.emit("message", { data: '{"type":"session.updated"}' });
	expect(JSON.parse(socket.sent[1]!).type).toBe("response.create");
	run.abort();
	await playing;
});

function setup(text = "Hello") {
	const socket = new FakeSocket();
	const controller = new AbortController();
	const samples: number[] = [];
	let stopped = false;
	const playing = playReply(
		socket,
		text,
		controller.signal,
		{ voice: "alloy", speed: 1 },
		() => ({
			write(pcm) {
				samples.push(...pcm);
			},
			stop() {
				stopped = true;
			},
			async end() {},
		}),
	);
	const emit = (event: object) =>
		socket.emit("message", { data: JSON.stringify(event) });
	emit({ type: "session.updated" });
	const audio = () =>
		emit({ type: "response.output_audio.delta", delta: "AIAAQA==" });
	const finish = () =>
		emit({ type: "response.done", response: { status: "completed" } });
	return {
		socket,
		controller,
		playing,
		samples,
		stopped: () => stopped,
		audio,
		finish,
		emit,
	};
}

test("plays PCM in order and stops accepting audio immediately on cancel", async () => {
	const h = setup();
	h.audio();
	h.controller.abort();
	h.audio();
	await h.playing;
	expect(h.samples).toEqual([-1, 0.5]);
	expect(h.stopped()).toBe(true);
});

test("requests long replies one passage at a time without conversation history", async () => {
	const h = setup("One sentence. ".repeat(140) + "Last sentence.");
	expect(h.socket.sent).toHaveLength(2);
	for (let i = 0; i < 10; i++) {
		h.audio();
		h.finish();
		if (h.socket.sent.length === i + 2) break;
	}
	await h.playing;
	const requests = h.socket.sent
		.slice(1)
		.map((raw) => JSON.parse(raw).response);
	expect(requests.length).toBeGreaterThan(1);
	expect(requests.every((r) => r.conversation === "none")).toBe(true);
	expect(requests.at(-1).input[0].content[0].text).toEndWith("Last sentence.");
});

test("a failed response discards queued audio and reports the reason", async () => {
	const h = setup();
	h.audio();
	h.emit({
		type: "response.done",
		response: {
			status: "failed",
			status_details: { error: { message: "Quota exceeded" } },
		},
	});
	await expect(h.playing).rejects.toThrow("Quota exceeded");
	expect(h.stopped()).toBe(true);
});
