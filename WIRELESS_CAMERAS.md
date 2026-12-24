# Wireless phone cameras

Liturgia Stream uses the trusted HTTPS camera page on the Liturgia API for pairing and signaling, then receives video directly over WebRTC. There is no phone app, certificate installation, or cloud video relay.

## Create a camera
1. Open Video Devices, press +, and select Add wireless camera.
2. Give the slot a number and name. Add a Camera layer to a scene and select the slot in its camera-device menu.
3. Connect the phone and Stream computer to the same reachable local network, with internet access for the hosted signaling API.
4. Click the QR icon on the saved camera slot, scan it with the phone camera, and open the link. Grant camera permission, choose front/rear and quality, then connect. Bookmark the page to reconnect later.

## Operating
- Camera slots are saved independently of connected phones. A disconnected camera renders black and remains available in scenes. Reconnecting resumes the same layer without restarting the output.
- The API exchanges authenticated WebRTC session descriptions and short-lived session state; media is sent directly to Stream. No TURN relay is configured. Internet connectivity is required for pairing and ongoing signaling; direct connections require reachable network peers.
- Phone audio is optional. Before connecting, enable **Send phone microphone audio** on the phone page and grant microphone permission. Every saved camera has a dedicated named wireless microphone channel immediately, even if no phone has ever connected. New channels are muted; unmute the channel in the mixer when ready. Renaming or renumbering a camera updates its microphone label without changing its identity or saved effects. The channel stays visible and silent when offline or when phone microphone capture is off; remove the camera to delete its microphone. The phone preview and receiver playback sink remain muted locally, so audio goes only through the mixer. Volume, mute, EQ, effects and sync-delay inserts work like other inputs. Camera audio is independent of scene visibility. To turn off phone capture, disconnect, clear the microphone option and reconnect. Channel settings survive reconnection; deleting the camera removes its microphone channel.
- A pairing link is a private credential. Do not share it outside your team. Use the key icon to revoke the current link and disconnect its publisher. Each slot permits one phone at a time.
- Actual resolution and latency depend on phone capabilities, Wi-Fi quality and browser negotiation. Keep the phone page visible and the phone awake. A browser may suspend camera access while backgrounded or locked.
- Allow local/private-network traffic for Stream if prompted by the firewall. WebRTC negotiates local media ports. Guest network isolation may prevent peer connections.
- No system-level virtual webcam driver is installed; these sources exist inside Liturgia Stream.

## Hosted deployment
The `deploy/stream-camera` directory is served at `https://apiliturgia.jacqueb.me/stream-camera/`. New QR codes use a non-cacheable camera.php entry point with a per-dialog query nonce; legacy bookmarks still work. The server requires PHP and PDO SQLite, and stores temporary signaling state outside the document root. The application maintains its own private host identity and per-slot pairing credentials.

## Verification
Run `npm ci`, `npm run check`, `npm test`, and `npx electron devtools/wirelessCameraHostedSmoke.js`. The hosted smoke test creates an isolated Stream profile, verifies registration and QR generation, sends a fake Chromium camera through the real hosted HTTPS signaling service into a scene, disconnects and reconnects, then removes its test slot.

The separate local TLS smoke test (`npx electron devtools/wirelessCameraSmoke.js`) exercises the development-only local HTTPS transport. It does not install a CA or modify the operator's settings.

For an end-to-end hosted microphone test, run `npx electron devtools/wirelessCameraAudioHostedSmoke.js` after deploying the audio-enabled phone page. The smoke test verifies real audio samples, mute, effect settings, disconnection and reconnect using a generated microphone tone.

Before church deployment, confirm physical Android Chrome and iPhone Safari camera permissions, multiple simultaneous devices, and recovery on the church Wi-Fi.
