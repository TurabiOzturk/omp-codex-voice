# Changelog

## Unreleased

- Add an opt-in foreground Unix-socket speech bridge and CLI, using an existing Codex login read-only without an OMP process.

## 0.2.4

- Choose settings or playback from `/read-aloud`. Pick voice and speed from menus instead of typing values. Playback and F8 now pause and resume instead of restarting.

## 0.2.3

- Set a persistent voice and playback speed with `/read-aloud voice marin speed 1.2`. Use `/read-aloud settings` to see available choices.

## 0.2.2

- Move read-aloud to F8 so terminals that drop the Option modifier don't open history instead.

## 0.2.1

- Press Ctrl+Alt+R or run `/read-aloud` to hear the latest OMP reply through Codex Realtime. Repeat to stop.

## 0.2.0

- Fix the `isKeyRelease` startup error and restore the dictation panel on OMP 19.6.1 and newer 19.x versions. OMP 18 users should stay on v0.1.0.
- Keep double-Space working in terminals that report key releases between taps.

## 0.1.0

- Initial OMP dictation fork of Pi Voice.
- Stream transcription using `gpt-live-transcribe` and OMP's existing Codex OAuth login.
- Keep the transcript panel open across sends while the agent responds.
- Open with `/voice` or double-Space; Space mutes, Enter sends, and Escape exits.
- Finish with double-Space to edit the finalized message in OMP's normal textbox without sending.
- Preserve editor drafts and recover available text after transcription errors.
- Ship the dictation entry point and native helper sources without inactive LAN or voice-conversation modules.
