#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
prefix="$work/prefix"
out="$root/ffmpeg-bundle"
src="$work/sources"
mkdir -p "$prefix" "$src" "$out"
cd "$work"
if [[ "$(uname -s)" == Darwin ]]; then export MACOSX_DEPLOYMENT_TARGET=11.0; fi
jobs="${FFMPEG_JOBS:-4}"
version=8.1.4
archive="ffmpeg-$version.tar.xz"
curl --fail --location --retry 3 "https://ffmpeg.org/releases/$archive" -o "$src/$archive"
expected=8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac
actual="$(openssl dgst -sha256 "$src/$archive" | awk '{print $NF}')"
[[ "$actual" == "$expected" ]] || { echo "FFmpeg source checksum mismatch"; exit 1; }
tar -xf "$src/$archive"
checkout() {
  local name="$1" url="$2" rev="$3"
  git init -q "$work/$name"
  git -C "$work/$name" fetch --depth 1 "$url" "$rev"
  git -C "$work/$name" checkout --detach FETCH_HEAD
  [[ "$(git -C "$work/$name" rev-parse HEAD)" == "$rev" ]] || { echo "Pinned commit mismatch for $name: expected $rev"; exit 1; }
  git -C "$work/$name" archive --format=tar.gz --prefix="$name/" -o "$src/$name.tar.gz" HEAD
}
checkout x264 https://code.videolan.org/videolan/x264.git b35605ace3ddf7c1a5d67a2eb553f034aef41d55
export PKG_CONFIG_PATH="$prefix/lib/pkgconfig:$prefix/share/pkgconfig"
export PKG_CONFIG_ALLOW_SYSTEM_CFLAGS=1
(cd x264; ./configure --prefix="$prefix" --enable-static --enable-pic --disable-cli --disable-opencl; make -j"$jobs"; make install)
flags=(--enable-gpl --enable-version3 --disable-nonfree --disable-shared --enable-static --disable-autodetect --enable-libx264 --enable-pthreads --disable-ffplay --disable-doc --pkg-config-flags=--static)
case "$(uname -s)" in
  Darwin)
    export MACOSX_DEPLOYMENT_TARGET=11.0
    flags+=(--enable-videotoolbox --enable-securetransport)
    target="macos-$(uname -m)"
    ;;
  Linux|MINGW*|MSYS*)
    checkout nvcodec https://github.com/FFmpeg/nv-codec-headers.git c69278340ab1d5559c7d7bf0edf615dc33ddbba7
    (cd nvcodec; make PREFIX="$prefix" install)
    checkout amf https://github.com/GPUOpen-LibrariesAndSDKs/AMF.git 16f7d73e0b45c473e903e46981ed0b91efc4c091
    mkdir -p "$prefix/include/AMF"
    cp -R amf/amf/public/include/. "$prefix/include/AMF/"
    checkout vpl https://github.com/intel/libvpl.git c45b5d786bf7cdabbe49ff1bab78693ad78feb78
    # MinGW UCRT provides secure string functions; only old MSVC needs these macros.
    if [[ "$(uname -s)" != Linux ]]; then
      header="$work/vpl/libvpl/src/windows/mfx_dispatcher_defs.h"
      grep -q '^#if _MSC_VER < 1400' "$header"
      sed -i 's/^#if _MSC_VER < 1400/#if defined(_MSC_VER) \&\& _MSC_VER < 1400/' "$header"
      git -C "$work/vpl" diff > "$src/vpl-mingw.patch"
    fi
    cmake -S vpl -B vpl-build -G Ninja -DBUILD_SHARED_LIBS=OFF -DBUILD_TESTS=OFF -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$prefix" -DCMAKE_INSTALL_LIBDIR=lib
    cmake --build vpl-build --parallel "$jobs"
    cmake --install vpl-build
    flags+=(--enable-ffnvcodec --enable-nvenc --enable-amf --disable-filter=amf_capture --enable-libvpl --extra-libs=-lstdc++)
    if [[ "$(uname -s)" == Linux ]]; then
      checkout openssl https://github.com/openssl/openssl.git 45e844fa2a14ec92d146bd8f5778ac130b6625fb
      (cd openssl; ./config --prefix="$prefix" --libdir=lib no-shared no-tests no-module; make -j"$jobs"; make install_sw)
      flags+=(--enable-openssl --enable-vaapi --enable-libdrm)
      target="linux-$(uname -m)"
    else
      flags+=(--enable-schannel --enable-d3d11va --enable-dxva2)
      target=windows-x86_64
    fi
    ;;
  *) echo "Unsupported build platform"; exit 1 ;;
esac
cd "$work/ffmpeg-$version"
ldflags="-L$prefix/lib"
if [[ "$target" == windows-* ]]; then ldflags="$ldflags -static"; fi
./configure "${flags[@]}" --extra-cflags="-I$prefix/include" --extra-ldflags="$ldflags"
make -j"$jobs"
ext=""
if [[ "$target" == windows-* ]]; then ext=.exe; fi
cp "ffmpeg$ext" "ffprobe$ext" "$out/"
cp COPYING.GPLv3 COPYING.GPLv2 COPYING.LGPLv2.1 COPYING.LGPLv3 LICENSE.md "$out/"
chmod +x "$out/ffmpeg$ext" "$out/ffprobe$ext"
mkdir -p "$out/licenses"
for dep in x264 nvcodec amf vpl openssl; do
  [[ -d "$work/$dep" ]] || continue
  mkdir -p "$out/licenses/$dep"
  find "$work/$dep" -maxdepth 1 -type f \( -iname 'license*' -o -iname 'copying*' -o -iname 'notice*' \) -exec cp {} "$out/licenses/$dep/" \;
done
"$out/ffmpeg$ext" -version > "$out/build-info.txt"
"$out/ffmpeg$ext" -buildconf >> "$out/build-info.txt" 2>&1
cp "$root/packaging/ffmpeg/build.sh" "$src/"
cp config.h ffbuild/config.mak "$src/"
# Publish the exact source and build recipe as a separate release asset.
mkdir -p "$root/ffmpeg-sources"
tar -czf "$root/ffmpeg-sources/ffmpeg-$target-source.tar.gz" -C "$src" .
printf 'FFmpeg 8.1.4, GPL-3.0-or-later; corresponding source: ffmpeg-%s-source.tar.gz\n' "$target" > "$out/SOURCE.txt"
