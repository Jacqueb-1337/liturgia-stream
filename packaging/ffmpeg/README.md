# FFmpeg production packaging

CI compiles pinned FFmpeg 8.1.4 and dependencies from source and stages ffmpeg and ffprobe in the external resources/ffmpeg directory, with GPL licenses and build configuration. Liturgia invokes the binary as a separate executable, not a linked library. Corresponding source archives must be published alongside release installers. Review all redistribution obligations before publishing.

Hardware support depends on installed GPU drivers. Windows and Linux target NVENC, QSV and AMF; macOS targets VideoToolbox. Each build includes libx264, native AAC, and RTMPS. Linux uses host VA-API/DRM libraries. No separate system FFmpeg is required.

The CI matrix builds and verifies native binaries. Local development may use an existing system FFmpeg, but production packaging without staged binaries fails. Build with packaging/ffmpeg/build.sh using the platform toolchain defined in the prepare workflow.
