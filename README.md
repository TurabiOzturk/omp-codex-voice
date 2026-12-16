# OMP Codex Voice

Live dictation and on-demand read-aloud for [Oh My Pi](https://github.com/can1357/oh-my-pi), using your existing Codex login. Speak, watch the transcript, then send or edit it.

## Install

For OMP 19.6.1 or later in the 19.x series:

```sh
omp install github:TurabiOzturk/omp-codex-voice#main
```

If you're staying on OMP 18.12 or later in the 18.x series, use `#v0.1.0` instead of `#main`.

Restart OMP. Sign in to `openai-codex` through OMP if you haven't already. Disable any other plugin registering `/voice`.

Bundled audio helpers support macOS arm64 and Linux x64 with glibc and ALSA. Uses the system's default input device. Microphone permission is required.

## Use

Open `/voice` or double-tap Space.

| Key | Action |
| --- | --- |
| Space | Mute / resume |
| Double-Space | Finish and move the message to the normal editor, unsent |
| Enter | Send and keep listening |
| Escape | Discard the current dictation and exit |
| Arrows / Page keys | Scroll |

Double-Space means two taps within 400 ms. The panel waits for the final words before sending or returning to the editor.

Voice mode stays open while the agent responds. Wait for **Listening** after each send. Existing draft text is included in the first message; cancellation preserves it. Connection errors recover available text into the editor.

Mute stops forwarding new audio, but capture stays open and earlier audio may still produce text. Escape cannot retract audio already sent. Transcription requires OpenAI to accept your Codex OAuth credentials; the receiving agent can use any provider.

## Read aloud

Type `/read-aloud` and choose **settings** or **playback**.

- **settings** lets you pick a voice or playback speed (0.25×–1.5×). Choices persist for new readings. Defaults: `alloy` at 1×.
- **playback** starts, pauses, or resumes the latest completed reply. **F8** (Fn+F8 on Macs with media keys) does the same. Close dictation first. Playback never opens the microphone.

Only on request, the plugin sends the reply text to OpenAI's `gpt-realtime` using your Codex login. It skips thinking, tool calls and triple-backtick code blocks. The AI voice can paraphrase or omit words. Realtime access and usage limits may differ from dictation.

## Standalone local speech bridge

Runs without an OMP process. Requires Bun and the project's existing dependencies, including OMP's JavaScript SDK/native audio library. No new packages, login grants, launch agents, or system settings are installed or configured by the bridge.

From this checkout, start it yourself in a terminal:

```sh
bun run voice serve
```

This runs in the foreground; Ctrl+C stops speech and removes its socket. It reads the existing Codex CLI login at `$CODEX_HOME/auth.json` or `~/.codex/auth.json`. This is **not** OMP's encrypted credential database. To use a different existing Codex login file, pass `--auth /path/to/auth.json`. The bridge never creates, refreshes, copies or updates credentials. Missing, expired, or unsupported login files fail closed; renew them separately in the application that owns the login.

In another terminal:

```sh
bun run voice speak "Your build finished." --voice marin --speed 1.2
pbpaste | bun run voice speak
bun run voice status
bun run voice stop
bun run voice voices
```

A successful `speak` returns `accepted`, not playback completion. Poll `status` for `speaking`, `idle`, or `failed`. One request plays at a time; another receives HTTP 409 until you stop or finish the current one. Voice defaults to alloy, speed to 1; plugin settings are not modified. The bridge supports speak/stop, not pause/resume controls.

For a macOS Shortcut, use **Run Shell Script**, set its working directory to this checkout, and pipe the Shortcut input into `bun run voice speak`. No Accessibility permissions or global shortcuts are configured automatically.

Other local assistants can execute that CLI or call HTTP over its Unix socket:

```sh
curl --unix-socket "$HOME/.codex-voice/bridge.sock" \
  -H 'Content-Type: application/json' \
  --data '{"text":"Hello","voice":"marin","speed":1.2}' \
  http://localhost/speak
```

Endpoints: `POST /speak`, `POST /stop`, `GET /status`, `GET /voices`.
Text is limited to 32 KiB UTF-8, and speed to 0.25–1.5. Errors and status never include requested text or credentials. No transcript logging.

Default socket: `~/.codex-voice/bridge.sock`. Both server and CLI accept `--socket PATH`; its directory must already be private to your user or be newly created by the server. Existing socket paths are never overwritten. Remove a stale socket yourself only after confirming no bridge is running.

There is **no TCP port, CORS access, or bearer-token endpoint**. The directory is 0700 and the socket 0600; processes running as your user can invoke it. Browser-origin requests are rejected. Local transport does not mean local synthesis: requested text is transmitted to OpenAI. Codex OAuth Realtime access is not guaranteed and may have separate usage limits. AI-generated speech can paraphrase.

For CLI usage without starting anything:

```sh
bun run voice --help
```

## Model

STT uses `gpt-live-transcribe`, configured in `buildDictationSessionUpdate()` in [transcriber.ts](src/voice/dictation/transcriber.ts). There is no model setting in JSON. Before changing it, check streaming event handling: committed-turn models are not drop-in replacements. Preserve Codex OAuth; no separately billed API-key fallback.

## Credits

Forked from Giuseppe Rodriguez's Pi Voice, itself a fork of Igor Warzocha's pi-gippity-control. Panel styling follows OMP's `/live`.

[MIT](LICENSE). Native helpers include Apache-2.0 code from [OpenAI Codex](https://github.com/openai/codex); see [third-party notices](THIRD-PARTY-NOTICES.txt) and [licenses](licenses/).
