# Wireless phone cameras

Liturgia Stream hosts a local HTTPS phone camera page and receives video directly with WebRTC. No cloud service, phone application, or internet connection is required after onboarding.

## Create a camera
1. Open Video Devices, press +, and select Add wireless camera.
2. Give the slot a number and name. Add a Camera layer to a scene and select the slot in its camera-device menu.
3. In Wireless camera setup, select the LAN interface shared with the phones. Reserve this address in your router (or enter a stable DNS hostname resolving to it).
4. Generate a local certificate, or import a PEM server certificate/chain and matching key already trusted by the phones. If using the local certificate, export the public CA certificate and transfer it to the phone using a trusted channel. Never share the server-key.pem file.
5. Android: install the exported CA certificate in the device's security/certificate settings. iOS: install the certificate profile and enable full trust in Settings > General > About > Certificate Trust Settings. Device administration policy may prevent adding a CA. Only trust a certificate you generated yourself; remove it when no longer needed.
6. In Stream, click the QR icon on the camera slot. Scan using the phone camera, open the link in the browser, grant camera permission, choose front/rear and quality, and connect. Bookmark the page to reconnect later.

## Operating
- Camera slots are saved independently from connected phones. A disconnected camera renders black and remains available in scenes. Reconnecting resumes the same layer without restarting the output.
- Phone audio is never captured. Use your regular audio inputs.
- A pairing link is a private credential. Do not share it outside your team. Use the key icon to revoke the current link and disconnect its publisher. Each slot permits one phone at a time.
- The actual camera resolution and latency depend on phone capabilities, Wi-Fi quality and browser negotiation. Keep the phone page visible and the phone awake. A browser may suspend camera access while backgrounded or locked.
- Allow incoming local/private-network traffic for Stream if prompted by the firewall. TCP 8765 serves the camera page and signaling; WebRTC negotiates local UDP media ports. Do not port-forward or expose the listener to the internet. Guest network isolation can prevent peer connections.
- The generated local server certificate lasts 365 days. Its root signing key is discarded, so renewing requires a new certificate and one-time phone trust setup. An imported trusted certificate is an alternative. Changing the hostname/IP or revoking a link can invalidate bookmarks.
- No system-level virtual webcam driver is installed; these sources exist inside Liturgia Stream.

## Release verification
Run `npm ci`, `npm run check`, `npm test`, and `npx electron devtools/wirelessCameraSmoke.js`. The isolated smoke test creates a temporary Stream profile and camera certificate, uses a fake Chromium camera, verifies actual received video and scene routing, and disconnects/reconnects the same slot. It does not install a CA or change the operator's configuration.

Before deploying to a church, confirm real Android Chrome and iPhone Safari camera access, certificate installation, multiple simultaneous devices, and recovery over the church Wi-Fi.