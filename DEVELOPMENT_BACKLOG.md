# Liturgia Stream development backlog

Last updated: 2026-12-05. Local development; not released.
Check tasks after implementation and applicable verification. Record evidence and limitations. Keep recurring tasks open until release.

## 1. Streaming performance (highest priority)

- [x] Eliminate excessive frame generation from duplicate canvas rendering and capture loops.
- [x] Investigate FFmpeg's 664 discarded frames.
- [x] Benchmark frame-pacing optimization.
- [x] Eliminate or optimize intermediate VP8 encoding and decoding (opt-in direct browser H.264/AAC, live Restream verified).
- [x] Further reduce CPU usage (original average: 66.3%; latest 51.1% system-wide).
- [x] Investigate why GTX 1660 Super utilization is high despite integrated graphics selection.
- [x] Compare AMD AMF, NVIDIA NVENC and software encoding under identical conditions (local synthetic input).
- [x] Reduce encoder startup delay and unnecessary buffering (initial probe optimization).
- [ ] Repeat performance benchmarks after each major optimization.

## 2. Restream integration

- [x] Fix missing downstream platform delivery telemetry (live Restream test).
- [x] Investigate Restream's incorrect active destination count (live UI verified).
- [ ] Verify Facebook authorization-expiry monitoring.
- [ ] Verify automatic recovery from HTTP 502 errors against the actual API.
- [x] Improve stream health reporting, including actual encoder frame drops (live UI verified).
- [ ] Verify the Facebook privacy settings shortcut.
- [x] Test independent destination activation and deactivation during streaming (single real Facebook channel; multi-channel concurrent delivery remains unverified).
- [ ] Verify opt-in automatic destination restoration after actual reauthorization and manual retry without restarting the shared feed.
- [ ] Verify isolated in-app hyperlink windows, authenticated channel highlighting and browser fallback across platforms.

## 3. Scenes and source editor

- [x] Visually verify the FL Clash-inspired editing animations (source edit/reversal, reorder, removal; Windows Electron).
- [x] Refine drag-and-drop physics and source removal animations (mouse reorder, cancellation, removal verified in Electron).
- [x] Verify default scene editing and resetting (all three built-ins, live Electron UI).
- [x] Test scene list scrolling with numerous scenes (33-scene Electron fixture).
- [x] Verify consistent canvas sizing when selecting different sources (four aspect ratios, Electron).
- [x] Test custom aspect ratios and source-matched resolutions (16:9, 9:16, 1:1, 4:3; image matching).
- [ ] Verify multiple camera compositing with physical devices.

## 4. Audio system

- [x] Test simultaneous physical microphone inputs.
- [ ] Verify individual and master volume controls during broadcasts.
- [x] Add individual audio level meters (real-time synthetic signals, Electron).
- [x] Add clipping prevention (offline audio overload test).
- [ ] Handle disconnected and reconnected audio devices gracefully.
- [ ] Add per-source audio effects in a future update.
- [ ] Consider noise suppression, compression, equalization and audio delay controls.

## 5. Interface and animations

- [ ] Complete the Anime.js v4 animation overhaul.
- [ ] Ensure all animations are smoothly interruptible and reversible.
- [x] Animate dialog dismissals and list item removals (Electron smoke tests).
- [x] Eliminate animation resets caused by automatic interface refreshes (keyed Restream controls verified; broader visual audit remains open).
- [x] Verify Live tab layout at different window sizes (four Electron viewports).
- [x] Ensure only Stream Setup allows whole-page scrolling (all five tabs, four viewports).
- [x] Complete a visual audit of all tabs (Windows screenshots at 840x600 and 1440x900; 20 viewport checks).

## 6. Diagnostics and monitoring

- [x] Add a built-in performance monitoring panel (live Electron/Restream test).
- [x] Track application and encoder CPU, RAM, GPU and VRAM usage (Windows live verification).
- [x] Display rendering FPS, encoding FPS and outgoing FPS separately (actual broadcast verified).
- [x] Distinguish rendering lag, encoding lag and network-related frame loss (stage classification; separate provider loss telemetry).
- [x] Monitor encoder queues and network throughput (system interface counters and local queues).
- [x] Add exportable diagnostic reports (native Windows save and sanitized JSON verified).

## 7. Release preparation

- [ ] Complete regression and physical device testing.
- [ ] Verify the production Restream authentication broker.
- [ ] Review outstanding local changes.
- [ ] Commit and merge the development branch.
- [ ] Bump version to v0.1.12.
- [ ] Build and verify production installers.
- [ ] After Windows stabilizes, validate Linux and macOS from the same tagged commit via GitHub CI, including FFmpeg availability, camera/audio capture, GPU fallback, packaging and update metadata.
- [ ] Publish the release.

## Completion log

### 2026-12-05: Frame pacing

Single explicit frame pump; removed duplicate preview-loop output paints; skip hidden preview/editor canvases and thumbnails. Supports up to 60 FPS. All 97 automated tests passed.

30-second Restream tests, same scene and configured 1080p30/2000 Kbps/AMD AMF:
- Encoder discarded frames: 664 to 12 (including startup).
- System average CPU: 66.3% to 55.8%; peak: 84.4% to 69.7%.
- Stream private RAM: 450 to 361 MiB; private commit: 761 to 647 MiB.
- NVIDIA GPU average: 49.3% to 36.7%; VRAM: 1349 to 1308 MiB.
- Publisher dropped frames: zero in both tests.

Actual bitrate varied. Per-process CPU and integrated GPU attribution remain unreliable; downstream Facebook playback not independently verified.

Next: investigate VP8 intermediate transcoding. Development app running; broadcast stopped. No production deployment.

### 2026-12-05: Startup probing and H.264 feasibility

Bounded shared encoder probing to 512 KiB / 1 s and publisher probing to 512 KiB / 2.5 s. Preserved real-time publisher pacing. 98 automated tests passed; 30-second Restream run completed and stopped normally.
- Time from test connect request to observed live publisher: 13.20 s after frame pacing vs 10.15 s now (23.1% reduction; polling granularity about 1 s).
- System average CPU: 54.3%, peak 71.3%; private Electron RAM 355 MiB, NVIDIA GPU 37%. Encoder discarded 11 frames; publisher discarded zero.
- Downstream Facebook status still unavailable; no production deployment.

Electron 25 / Chromium 114 supports native H.264/Opus Matroska. Synthetic recording verified with FFprobe: 1080p constrained baseline, no B frames; FFmpeg copied H.264 to MPEG-TS and converted Opus to AAC successfully. However, keyframe gap of 3.27 s despite requesting 2 s means MediaRecorder passthrough is not yet a reliable substitute. Investigate explicit WebCodecs keyframe scheduling and muxing, or another direct capture path; preserve existing encoder selection and fallback. VP8 optimization remains open.

### 2026-12-05: GPU and direct WebCodecs feasibility

Chromium SystemInfo confirms ANGLE on GTX 1660 Super. Existing GPU preference intentionally applies only to packaged Windows executables, not npm start. Added actual rendering adapter to advanced encoder details and hide Windows-only preference on non-Windows platforms. No shared Electron registry changes.

WebCodecs synthetic 1080p30 test: software path encoded all 180 frames with explicit keyframes at 0/2/4 s, peak queue 4. Hardware path advertised support but emitted zero frames and an encoding error. Keep stable VP8-to-FFmpeg pipeline until a direct path passes runtime validation and performance comparisons; do not assume browser hardware support.

Existing v0.1.11 release assets verified for Windows EXE, Linux AppImage/DEB, macOS DMG/ZIP. Existing tag-triggered CI matrix runs tests on Windows, Ubuntu and macOS. No new builds until Windows is stable. Platform-specific acceleration must be optional; retain portable software fallback.

### 2026-12-05: Encoder comparison and runtime detection

Identical 12.5 s 1080p30 VP8/Opus synthetic clip, existing shared encoder configuration, target 2000 Kbps video. Unrestricted offline FFmpeg encoding (not full live-system CPU load):
- AMF: 209.69 fps, CPU time 2.922 s, peak RSS 147908 KiB, output 248.8 Kbps.
- NVENC: 335.95 fps, CPU time 1.406 s, peak RSS 368992 KiB, output 2146.4 Kbps.
- x264: 225.85 fps, CPU time 10.313 s, peak RSS 283716 KiB, output 519.7 Kbps.
All encoded 373 frames with four discards and no B frames; FFprobe verified max 2 s keyframe intervals, H.264 Level 4.1. Rate control differs; no visual quality equivalence asserted. NVENC uses least CPU time on this machine; retain explicit user choices.

Added runtime validation of compiled FFmpeg encoder entries by encoding three synthetic frames per candidate. Actual machine passed NVENC, AMF and x264; QSV excluded. Automatic choice remains NVENC, then QSV, AMF, x264 among usable encoders. Explicit choices do not silently switch. Revalidate full capture path and compare live-system load later. No production release.

### 2026-12-05: Raw transport feasibility and adaptive previews

Local synthetic direct raw BGRA transport via loopback WebSocket to FFmpeg AMF (video only) failed to sustain 1080p30: 138/180 frames accepted, 42 dropped, 1.14 GB transferred in 6.1 s. Chromium 114 returned BGRA even when requesting I420/NV12. Rejected this transport; no production capture changes. VP8 removal remains open.

Operator preview/editor backing canvas now matches displayed physical pixels, capped at configured output dimensions; preview pace follows configured FPS. Scene coordinates retain logical dimensions; full-size recording canvas is independent. Runtime verified 688x387 preview vs 1920x1080 output. 100 automated tests passed. New encoder availability UI verified after restart (NVENC, AMF, x264); adapter name not returned by app GPU info on this run.

30-second same-scene AMF Restream benchmark: system CPU average 51.06%, peak 67.11%; idle 29.01%. NVIDIA average 31.53%; VRAM 1288 MiB. Electron private RAM 392 MiB (higher than preceding 355 MiB run); commit 693 MiB. Encoder discarded 11 frames, publisher zero. Broadcast stopped normally. Actual system load and bitrate vary; no Facebook playback confirmation. No production release. Keep recurring benchmarks open.

### 2026-12-05: Restream event telemetry

Authenticated stream and chat WebSockets opened. Real shared-feed broadcast emitted updateIncoming, updateOutgoing and updateStatuses with non-null event IDs. Existing parser discarded them. Added per-event buckets, local feed start/stop lifecycle and conservative fresh-event association; concurrent ambiguous events remain unconfirmed. Regression test covers old and competing events, deletion and stop. 101 tests passed. Live 30-second retest reported Facebook active, CONNECTED and online=true, including at final live sample; broadcast stopped. UI count logic now receives confirmed delivery, but exact displayed count, Restream website count, viewer/bitrate accuracy and independent Facebook playback not separately verified. Removed per-message temporary logging from source. No production release.

### 2026-12-05: Destination count and authorization recovery

30-second live retest verified rendered text "Restream: 1/1 destinations confirmed live.", 1920x1080, 30 fps, Facebook CONNECTED and online=true. Stopped normally. Enabled channels counted separately from unknown selection and disabled-but-live channels; preflight requires explicitly enabled channels. 102 tests passed. Restream API docs specify bits/s but live raw values near 1200 produce a displayed 1 kbps, inconsistent with publisher bitrate; do not silently rescale without further evidence. Bitrate accuracy remains open.

Authorization monitor: validated documented chat error reason/status and 60-second heartbeat timeout; reconnect clears obsolete connection records while preserving known expiry until a new successful connection confirms recovery. Scope removal closes the chat socket. 103 tests passed, including simulated expiry and reconnect. Actual expired Facebook credentials not induced; keep verification task open. Existing 502 reconciliation test covers committed writes; additional retry test covers 502/503 then success and permanent 401. Real provider outage not induced. No production release.

### 2026-12-05: Recovery and in-app web windows

Added saved opt-in automatic restoration (default off), manual Retry destination, and per-channel guarded reassertion of enabled state following a confirmed authorization recovery. Does not toggle off a channel or restart the shared feed; actual reauthorization and delivery recovery remain to be tested. Added isolated HTTPS-only web windows, separate browser session, no app preload/Node integration, denied permissions, popup cap, and system-browser fallback. Restream channel highlighting uses an isolated JS world and only scrolls/outlines one exact visible destination match on the Channels page; never clicks controls or accesses login fields. Existing app OAuth remains external. Runtime smoke test confirmed separate Restream window and preference default off; redirected to login. Authenticated DOM and provider OAuth behavior not verified. Review/update Electron before shipping remote web content. Gateway recovery and local metrics tests passed; local metrics still need live verification. All 110 tests passed; no release.

### 2026-12-05: Local stream health live verification

30-second Restream broadcast using AMF at 1920x1080/30 FPS. Verified real UI reads separate FFmpeg encoder and publisher metrics. Final live sample: shared encoder 1146 frames, 30.48 fps, 1203.1 kbps, 11 discarded; Restream publisher 959 frames, 30.46 fps, 1044.3 kbps, zero discarded. Both speeds near real time. Facebook CONNECTED/online=true and UI 1/1 confirmed live. Broadcast stopped normally. Metrics are cumulative per process, not network packet loss. Restream reported bitrate remains inconsistent with local publisher bitrate; do not infer units from one sample. Aggregate manager state still says awaiting-input while the publisher is live; separate state model review remains needed. Existing 110 automated tests passed before this live verification. No production release.

### 2026-12-05: Independent channel toggle and privacy shortcut

Real Facebook destination tested using the application's existing channel switch. Restream shared publisher remained live and MediaRecorder recording during disable and re-enable. Before disable: encoder 414 frames/publisher 259, Facebook CONNECTED and online, UI 1/1. Disabled: encoder 749/publisher 563, Facebook DISCONNECTED and active=false, UI no enabled destinations. Restored: encoder 1327/publisher 1142, Facebook CONNECTED/online=true, UI 1/1. Frame counters never reset and publisher discarded zero frames. Restored original enabled selection and stopped test normally. Only one linked channel exists, so simultaneous delivery to a second platform was not tested. Actual expired authorization recovery remains separate.

Facebook Privacy settings button opened a separate in-app window at Facebook, redirected to login.php. No credentials entered or privacy settings changed. Authenticated business-integrations page still needs verification. No production changes.

### 2026-12-05: Source editor drag and removal

Compared the local FL Clash reference. Added a floating source ghost, edge autoscroll driven by requestAnimationFrame, sibling FLIP transitions, drop settling, Escape/blur/pointer cancellation without committing, and immediate source removal with a fading ghost and animated sibling movement. Fixed premature pointer-capture cancellation discovered in the actual Electron smoke test by capturing only after drag activation and handling pointer movement at window level. Temporary four-source scene with persistence disabled: mouse reorder committed correct reversed layer order, cancelled reorder preserved it, removal reduced four sources to three and ghost cleanup reached zero. Original scenes restored. Exact FL Clash visual parity, physical touch gestures, and long-list edge autoscroll still need verification. No release.

### 2026-12-05: Built-in scene reset and long scene lists

Actual Electron UI fixture with persistence disabled verified Camera, Camera + Liturgia and Liturgia Fullscreen source edits, cancelled reset retaining edits, confirmed reset restoring original layout exactly, and hidden built-in delete control. Added 30 temporary scenes (33 total), all cards 133 px, content height 4549 px. Initial test reproduced a 268 px unwanted scroll jump selecting the last scene. Preserve sceneList.scrollTop across rebuilds, restore focused card by ID with preventScroll. Retest passed: final card visible, selected, scroll remained 4198 px at a 351 px viewport. Expected clamping when viewport changes is allowed. Original scenes restored. All 110 automated tests passed. No production release.

### 2026-12-05: Canvas and mixer verification

Four canvas aspect ratios passed stable sizing and layer bounds tests. Source image match 720x1280 exact, 4000x2000 scaled to 3840x1920; unsupported extreme ratio rejected. Audio meters and individual/master mute and gain verified with two real-time synthetic signals; half gain reduced level by 6 dB. Offline compressor/ceiling test reduced peak 1.8 to 0.8213. Simulated track ended/reconnect preserved the other input and restored 20% gain and master mute. Both USB and Realtek microphone endpoints opened simultaneously with live tracks and live mixed destination; actual physical signal and USB removal not tested. No audio recorded or broadcast. Keep physical microphone, broadcast controls and physical disconnect verification open. Only one virtual camera available. 110 automated tests and syntax checks passed. No release.

### 2026-12-05: Operator motion and refresh stability

Anime.js v4 shared motion helper: cancel old animation jobs before starting replacements, animate dialog exits without delaying native close/focus restoration, clean up exit visuals, preserve keyed list nodes across identical refreshes. Applied to Restream setup/live destinations, channel rows, chat, and Worship discovery. Electron smoke tests passed: stable node identity, item removal and ghost cleanup, confirmation cancellation and acceptance, reopen during exit, rapid surface/mixer reversals, reduced motion, repeated actual Restream card renders retaining group and switch identity. All 110 tests in 19 suites passed; syntax checks passed. Whole-app animation audit, live chat and populated Worship discovery verification remain open, so do not mark all animations verified. No release.

### 2026-12-05: Responsive layout and first visual audit

Electron viewport tests across 840x600, 1024x768, 1440x900 and 1920x1080: Live preview remained aspect-correct; Scenes, Video and Audio stayed within the viewport; Stream Setup alone allowed document scrolling. Captured all tabs at 840x600 and 1440x900; inspected the minimum-size contact sheet. Fixed Scenes full-frame selection resize handle overflow (7 px), with handle inside the selection and screen-pixel-based hit area. Corrected oversized Restream auto-restore checkbox and reserved bottom space for the mixer dock on Scenes, Video and Audio; Setup bottom padding increased. Final 20 viewport checks passed for scrolling and bounds, checkbox measured 18x18, compact Scenes and Video panels end at y=544 with mixer dock at y=549. Syntax and all 110 automated tests passed. Full visual audit of dialogs, populated states and all captured sizes, physical resize gesture, and exact FL Clash animation parity remain open. No production deployment.

### 2026-12-05: Performance diagnostics live verification and process sampling

Panel verified during two short Restream broadcasts; Facebook 1/1 confirmed live and tests stopped normally. Latest sample: system CPU 57.4%, Electron CPU 19.2%, Electron summed working sets 919.2 MiB (not private RAM), render 30.5/30 FPS, mean synchronous paint 0.664 ms, encoder 30.8 FPS, publisher 31.0 FPS, encoder discarded 6, publisher discarded 0, pending IPC chunks 0, encoder pipe 0 KiB, publisher pipe 1468.9 KiB. Windows FFmpeg process sampler verified with actual PIDs and cumulative CPU time deltas normalized by logical processor count; encoder 1.2%/158.5 MiB working set, publisher 0.1%/18.2 MiB. Five-second process sampling cache; unsupported platforms return unavailable. Pipe backlog is not network loss or direct network throughput. Export includes whitelisted metrics and no destination names/keys/URLs, sanitization test passed; native save flow not verified. GPU/VRAM sampling, network measurement, full loss classification and export verification remain open. Syntax and 115 tests in 21 suites passed. No release.

### 2026-12-05: Release-readiness and Windows package audit

Fixed aggregate snapshot live status, stale encoder events, asynchronous startup recovery cleanup and the metrics IPC bridge. New regression passed; 119 tests in 22 suites plus syntax checks passed. Excluded root local test fixtures, captures, development tools and server broker/deploy code from client packaging; preserved local evidence. Windows x64 unpacked package built locally with publish=never. ASAR verification matched 16 runtime files byte-for-byte, required Anime.js/Font Awesome/WS assets present, zero forbidden entries, 2689 entries/22 MiB. Packaged startup on separate temporary user profile and loopback debug port passed: default three scenes, diagnostics, animation library, health helper and resource/hardware IPC available; idle and closed normally. Production broker rejected GET (405), plain-text POST (415), invalid JSON grant (400), all no-store. No valid token exchange attempted. No installer published or version bumped. Release blockers: Electron 25 is obsolete, especially for remote web content; upgrade and retest before shipping. Review full diff including removed legacy Facebook implementation, validate authenticated OAuth/reconnection and physical-device cases. Unpacked verification does not complete NSIS installer verification or the broker's positive auth flow.

### 2026-12-05: Electron 45 direct H.264/AAC live transport research

Chromium 156 on Electron 45.6.1 supports fragmented MP4 MediaRecorder H.264/AAC. Hardware-preferred WebCodecs produced all 180 frames with keyframes at 0/2/4 seconds (hardware use not independently established). Fixed probe data-URL parsing: codec list includes a comma. Incremental MP4 -> FFmpeg copy-only MPEG-TS output succeeded before recorder stopped. Two-second GOP: first TS 4.188 s, 378 video/583 audio packets, both start at 0, end difference 37.2 ms, strictly increasing DTS; one-second GOP: first TS 2.251 s, key intervals ~1.023 s, no warnings. Existing buildPublisherArgs copy-only real-time publisher wrote valid local FLV, first frame at 4.333 s, H.264/AAC 30 fps, 12.441 s, no publisher errors. Same synthetic 1080p30 scene/tone and 2 Mbps video/160 kbps audio output target: VP8/Opus -> AMF first TS 1.650 s, first publisher 4.462 s, 614596 input bytes, FFmpeg CPU 3.625 s, peak RSS 148484 KiB; direct MP4 first TS 2.257 s, publisher 4.333 s, 425792 input bytes, FFmpeg CPU rounded to 0.000 s, peak RSS 26976 KiB. FFmpeg peak RSS reduced 81.8%; browser CPU, encoding quality and actual GPU selection not yet compared. Local output only, no broadcast this pass. Preserve explicit AMF/NVENC/software choice; direct mode should be explicit experimental opt-in with capability check, MP4 initialization/header recovery, restart and validation. Do not check VP8 optimization off until integrated and verified. Electron 45 existing VP8 live Restream verified previous pass, state live then stopped. No release.

### 2026-12-05: Experimental direct browser H.264/AAC integrated

Added explicit browser_h264 encoder choice with MP4 capability and 1080p30 bounds, one-second keyframes, fragmented MP4 header checks, copy-only FFmpeg transport; default AMF/NVENC/software unchanged. Actual Restream 1080p30/2000k video/160k audio test confirmed Facebook 1/1, zero publisher discards and provider loss 0, stopped normally. Original h264_amf preference restored and idle verified. Compared 16 trailing samples of each 20-second broadcast at identical configured settings, same scene: AMF system CPU 41.81%, Electron CPU 9.83%, summed Electron working sets 1113.27 MiB, encoder CPU 1.54%, encoder working set 162.10 MiB; direct 37.86%, 6.86%, 980.80 MiB, 0% rounded, 15.18 MiB. Browser busiest GPU engine 9% vs 9.81%; AMF encoder engine 20%, direct FFmpeg GPU counter unavailable. Not controlled quality comparison; browser bitrate is variable, GPU selection unverified. Direct startup/header regression passed; additional simulated encoder restart rejects stale fragments and accepts fresh split initialization. Full suite before additional test 120/120; targeted manager suite after addition 22/22. Real encoder crash/recovery, sustained high-motion and bitrate/quality comparison, actual GPU hardware path, non-Windows support and final packaging remain open. No release.

### 2026-12-05: Direct transport recovery and capture lifecycle

Real local FFmpeg remuxer terminated while publishing synthetic 1080p H.264/AAC. Manager started replacement process, fresh MP4 recorder probe restored local publisher in 4.419 seconds after recorder restart; both flushed FLV outputs verified H.264 and AAC with ffprobe (187530 and 208014 bytes). Local file cleanup hit a Windows file lock after verification. No public broadcast interrupted. Renderer recorder startup/stop generation guards, shared shutdown promise, late device acquisition cleanup, current microphone gain/mute and guarded retry scheduling implemented. Electron cancellation smoke test passed (no recorder/audio/canvas retained, original video track ended); two-input synthetic mixer disconnect and recovery passed. Physical USB unplug and end-to-end renderer-driven real remuxer restart still need verification. No release.

### 2026-12-05: Source editor and tab visual audit

Electron 45 mouse resize verified at 840x600 and 1440x900. Reorder, cancellation and ghost removal passed after closing the mixer overlay; temporary fixture restored. All five tabs inspected via actual screenshots at 840x600 and 1440x900; 20 layout checks across four viewports found zero unexpected whole-page scrolling. Source normal/edit/rapid reversal verified with screenshots and geometry; hidden trash previously consumed 28px due to CSS specificity, corrected to 0px; edit trash 36px, actions collapse to 0px, text expands 284.75 to 374px and restores. FL Clash-inspired behavior verified, not pixel-exact parity. Fixed tall canvas source geometry limits in editor and persistence up to 3840px, round-trip regression passed. Syntax and 123/123 tests in 22 suites passed. All-tab audit covers current configured states, not every dialog, touch gesture, or physical-device state. No release.

### 2026-12-05: Recovery cancellation and web/animation race fixes
Generation and policy guards invalidate pending destination retries on feed reset or opt-out, clear stale status and prevent writes not yet dispatched. Four new regressions cover opt-out, reset, stop and dispatched-write completion; already dispatched API requests cannot be cancelled. Web highlight retries and animation updates ignore stale callbacks. Syntax checks plus 127/127 tests in 22 suites passed. Earlier Electron 45 Windows NSIS installer generated, 16 source files matched, zero forbidden files, packaged isolated startup passed. Installer unsigned and predates these latest patches; rebuild and install verification remain. Privacy shortcut opened Facebook login in isolated window; authenticated settings and actual expiry/recovery still pending. No production release.

### 2026-12-05: Physical audio, layout, high-motion transport and packaging matrix
Physical USB PnP and Realtek microphones simultaneously connected with live audio tracks and destination. Synthetic two-source mixer volume/mute and reconnect passed; physical unplug and actual broadcast volume control remain pending. Reduced-motion, mixer reversal and settled fixed-dock scrolling passed; 20 viewport/tab checks passed with no unintended whole-page scrolling. Local 1080p30 H.264/AAC high-motion remuxer forced termination recovered with new PID in 3.395 s after recorder restart, both FLVs verified H.264/AAC and stopped normally. No public stream. Production broker negative requests returned 405/400/415 with no-store; positive OAuth exchange not tested. Added non-publishing Windows/Linux/macOS package verification workflow, YAML parsed locally; CI not run. Git whitespace check passed with CRLF handling. No production release.

Rebuilt current Windows x64 NSIS locally: 116661759 bytes, 16 matched ASAR sources, zero forbidden files, isolated packaged startup passed. Unsigned, no in-place installation performed. Only one video input enumerated (OnePlus 12R virtual camera); multiple physical cameras unavailable. High-motion file samples 22.011 and 22.074 seconds, 667/670 video packets, 30 FPS reported, approximately 2.84 Mbps total bitrate. No tagged release or remote CI run.
