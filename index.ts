import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { readVoiceControlConfig } from "./src/config-store.ts";
import { DictationController } from "./src/voice/dictation/controller.ts";
import { registerReadAloud } from "./src/voice/read-aloud.ts";
import { registerCodexVoiceShortcuts } from "./src/voice/shortcuts.ts";

export default function codexDictation(pi: ExtensionAPI): void {
	const state = { config: readVoiceControlConfig() };
	const controller = new DictationController((text) =>
		pi.sendUserMessage(text),
	);
	const stopReading = registerReadAloud(pi, () => controller.active);
	const start = async (ctx: ExtensionContext): Promise<boolean> => {
		if (controller.active) return false;
		stopReading();
		state.config = readVoiceControlConfig();
		void controller.open(ctx, state.config);
		return controller.active;
	};

	registerCodexVoiceShortcuts(pi, state.config, () => state.config, {
		dictationActive: () => controller.active,
		startDictation: start,
		finishDictation: async () => controller.cancel(),
		toggleDictation: async (ctx) => {
			await start(ctx);
		},
		toggleRealtime: async () => {},
		realtimeStartPending: () => false,
		cancelRealtimeStart: async () => {},
		toggleInputMute: () => {},
		toggleServer: async () => {},
	});

	pi.registerCommand("voice", {
		description:
			"Live Codex dictation · Space mute · Space×2 edit · Enter send · Esc cancel",
		handler: async (_args, ctx) => {
			await start(ctx);
		},
	});

	pi.on("session_shutdown", () => controller.cancel());
}
