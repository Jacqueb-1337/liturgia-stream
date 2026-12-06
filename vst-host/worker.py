# SPDX-License-Identifier: GPL-3.0-or-later
"""Optional external VST3 processor. Fixed stereo float32 planar blocks."""
import sys, json, struct, math
import numpy as np
from pedalboard import load_plugin
FRAMES = 1024
SIZE = FRAMES * 2 * 4
def read_block(n):
    data = bytearray()
    while len(data) < n:
        chunk = sys.stdin.buffer.read(n - len(data))
        if not chunk:
            return None
        data.extend(chunk)
    return data
def main():
    plugin = load_plugin(sys.argv[1])
    rate = int(sys.argv[2])
    if getattr(plugin, "is_instrument", False):
        raise ValueError("Only audio effects are supported")
    # Prime the plugin and reject latency/buffering that cannot meet this bridge's contract.
    probe = np.zeros((2, FRAMES), dtype=np.float32)
    result = plugin.process(probe, rate, buffer_size=FRAMES, reset=True)
    if result.shape != probe.shape or getattr(plugin, "reported_latency_samples", 0):
        raise ValueError("Plugin requires unsupported latency or channel configuration")
    plugin.reset()
    params = plugin.parameters
    meta = [{"name": k, "value": float(v.raw_value)} for k,v in list(params.items())[:128] if math.isfinite(float(v.raw_value))]
    message = json.dumps(meta).encode("utf-8")
    sys.stdout.buffer.write(b"VST3" + struct.pack("<I", len(message)) + message)
    sys.stdout.buffer.flush()
    while True:
        header = read_block(4)
        if header is None:
            return
        length = struct.unpack("<I", header)[0]
        if length > 32768:
            raise ValueError("Invalid parameter frame")
        if length:
            payload = read_block(length)
            if payload is None:
                return
            for key, value in json.loads(payload).items():
                if key in params and isinstance(value, (float, int)) and math.isfinite(value) and 0 <= value <= 1:
                    params[key].raw_value = value
        data = read_block(SIZE)
        if data is None:
            return
        dry = np.frombuffer(data, dtype="<f4").reshape(2, FRAMES)
        wet = plugin.process(dry.copy(), rate, buffer_size=FRAMES, reset=False)
        if wet.shape != dry.shape or not np.isfinite(wet).all():
            raise ValueError("Plugin returned invalid audio")
        sys.stdout.buffer.write(np.asarray(wet, dtype="<f4", order="C").tobytes())
        sys.stdout.buffer.flush()
if __name__ == "__main__":
    main()
