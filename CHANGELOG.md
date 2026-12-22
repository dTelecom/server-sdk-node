# Changelog

## 0.4.4 (Unreleased)

- Raised the minimum version of `ws` to 8.23.4 to address two denial-of-service vulnerabilities. Refresh your lockfile and run `npm ls ws` to verify the version used by this SDK.

## 0.4.3 (2026-12-18)

- Fixed participant display names on join and during updates. The SDK now reads the name from field 9 of the dTelecom protocol. A participant can change or clear their display name without changing their identity.
- Raised the minimum versions of `protobufjs` to 7.6.6 and `ws` to 8.23.2 to address security advisories. Update your lockfile when upgrading the SDK.

## 0.4.2 (2026-12-01)

- Fixed memory corruption when one process handles more than one call. Every Opus encoder and decoder read and wrote its audio outside its own memory, in a heap that all of them share, so two overlapping calls could damage each other's codec state: `Opus encode failed` with `Encode error: Bad argument` or `Aborted()` after `celt … assertion failed`, `memory access out of bounds`, distorted audio, and in the worst case a process that stopped answering. The cause was the JavaScript wrapper of the `opusscript` package; the SDK now uses that package's libopus build through its own binding, and the audio it produces is byte for byte the same. Upgrade if your process ever runs two calls at once.
- Packets longer than 30 ms (40, 60 and 120 ms) now decode within the decoder's own memory, and codecs keep working after the shared heap grows (about 150 codecs alive at once).
- `AudioSource`: frames captured after `destroy()` (or after the track was stopped or unpublished) are dropped. Before, such a frame created a new encoder that was never freed. Create a new `AudioSource` to publish again.
- `opusscript` is pinned to 0.1.1, the build the binding was written for.

## 0.4.1 (2026-11-28)

- Include the Apache License 2.0 text in the installed npm package.

## 0.4.0 (2026-11-26)

- Pass Cloud’s ordered `fallbackUrls` to `room.connect(wsUrl, token, { fallbackUrls })`. If a node is unreachable, the SDK tries the next distinct endpoint with the same token. An authorization rejection ends the attempt. Existing calls with a single URL still work.
- After transport loss, the SDK tries the serving node first and then the remaining ranked nodes. It restores published audio tracks when the connection returns and emits `reconnecting` and `reconnected`. Pass renewed credentials to `room.updateConnectionToken(token, fallbackUrls)` for future reconnects.

## 0.3.3 (2026-11-23)

- A bot that joins a room where someone already publishes now receives that track. `Room.connect()` added its listeners only after the connection was up, so tracks and participant updates the node sent during the join (about 5 seconds of ICE) were lost: an agent that joined after the user turned the microphone on heard nothing until something made the node renegotiate. Listeners are now in place before the join; participant updates from that window are applied in order once the join completes, and tracks that arrived before their participant was known are matched at once.

## 0.3.2 (2026-11-17)

- `publishTrack()` rejects at once with "Participant lacks canPublish" when the token does not allow publishing. The node drops such a request without an answer, so the call used to wait.

## 0.3.1 (2026-11-16)

- `disconnected` reports why the node ended the session: `participant_removed` (`RoomService.RemoveParticipant`, which dTelecom Cloud uses a minute after an unextended token expires), `duplicate_identity`, `room_deleted`, `server_shutdown`; `server_initiated` when the node gives no reason. Before, a leave from the node was reported as `client_initiated`. Leaving with `room.disconnect()` is still `client_initiated`.

## 0.3.0 (2026-11-16)

Breaking: requires Node.js 22 or later (werift 0.27 does).

- `npm install @dtelecom/server-sdk-node` works in a fresh project again. Since 0.2.1 the package ran `patch-package` after install, which it did not depend on, so the install failed with "patch-package: command not found".
- werift 0.22.8 → 0.27.0. werift now keeps checking that the connection is alive when single replies are lost (RFC 7675), which our werift patch was meant to do; the patch is gone. That patch never applied in installed copies of the SDK.
- ICE candidates from the node arrive with an empty `sdpMid`; the SDK drops it so werift 0.27 matches them by line index (werift 0.22 did this itself). Without it no candidate is added and the connection never forms.
- Opus encoding uses opusscript only; `@discordjs/opus` is no longer a dependency. Its 0.9.0 has no prebuilt binary for Node 20 or later, so installs without a C++ toolchain were already on opusscript, which encodes a 20 ms frame in about 0.1 ms. DTX is on.
- `publishData()` works before any track is published: the first call sets up the publisher connection, whose offer carries the data channels, and waits for the channel to open (15 s by default, `timeoutMs` per call). Before, a bot that had not published a track lost its messages without an error.
- `publishData()` now rejects instead of dropping the message silently: when the participant lacks `canPublishData`, when the channel is closed, or when it does not open in time. `LocalParticipant.permissions` holds what the token allows, as the node reports it.
- Publisher negotiations run one at a time, so a data channel negotiation and a track publish cannot overlap.

Earlier versions are described in their commit messages.
