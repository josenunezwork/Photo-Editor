"""What differs between two Photoshop files, read without any code of the kit, of ag-psd or of the app.

    python secondReader.py <before.psd> <after.psd>      (Pillow is used too when it is installed)

Compares layers by their number (`lyid`) part by part, as stored bytes, and prints one line of JSON.
"""
import json
import pathlib
import struct
import sys


def layers(path):
    raw = pathlib.Path(path).read_bytes()
    assert raw[:4] == b"8BPS" and raw[4:6] == b"\0\1", "a .psd is expected"
    height, width = struct.unpack(">II", raw[14:22])
    at = 26
    for _ in range(2):  # color mode data, image resources
        at += 4 + struct.unpack_from(">I", raw, at)[0]
    whole, info = struct.unpack_from(">II", raw, at)
    end = at + 4 + whole
    if not whole or not info:
        return {"size": [width, height], "layers": []}
    at += 8
    count = abs(struct.unpack_from(">h", raw, at)[0])
    at += 2
    found = []
    for _ in range(count):
        top, left, bottom, right, channels = struct.unpack_from(">iiiiH", raw, at)
        at += 18
        sizes = [struct.unpack_from(">hI", raw, at + 6 * n) for n in range(channels)]
        at += 6 * channels
        assert raw[at:at + 4] == b"8BIM"
        blend, opacity, clipping, flags = raw[at + 4:at + 8].decode(), raw[at + 8], raw[at + 9], raw[at + 10]
        extra = struct.unpack_from(">I", raw, at + 12)[0]
        at += 16
        stop, parts = at + extra, {"place": (left, top, right, bottom), "blend": blend, "opacity": opacity, "clipping": clipping, "hidden": bool(flags & 2)}
        for part in ("mask", "ranges"):
            size = struct.unpack_from(">I", raw, at)[0]
            parts[part] = raw[at + 4:at + 4 + size]
            at += 4 + size
        at += (raw[at] + 4) // 4 * 4
        while at + 12 <= stop:
            if raw[at:at + 4] not in (b"8BIM", b"8B64"):
                at += 1
                continue
            key, size = raw[at + 4:at + 8].decode("latin1"), struct.unpack_from(">I", raw, at + 8)[0]
            parts[key] = raw[at + 12:at + 12 + size]
            at += 12 + size
        assert at <= stop + 3
        at = stop
        name = parts.get("luni", b"\0\0\0\0")
        found.append({"name": name[4:4 + 2 * struct.unpack(">I", name[:4])[0]].decode("utf-16-be").rstrip("\0"), "id": struct.unpack(">I", parts["lyid"])[0] if "lyid" in parts else None,  # some programs write none
                      "mark": struct.unpack(">I", parts["lsct"][:4])[0] if "lsct" in parts else 0, "parts": parts, "sizes": sizes})
    for layer in found:
        if layer["id"] is None:
            layer["id"] = layer["name"]
        for channel, size in layer.pop("sizes"):
            layer["parts"][f"channel {channel}"] = raw[at:at + size]
            at += size
    assert at <= end, "the layers reach beyond their part of the file"
    return {"size": [width, height], "layers": found}


def unpack(data, width, height):
    """One 8-bit channel, unpacked; it has to give every pixel and use up every byte."""
    packing, at = struct.unpack(">H", data[:2])[0], 2
    if packing == 0 or not width * height:
        assert packing == 0 and len(data) - 2 in (0, width * height), "a channel has the wrong length"
        return data[2:]
    assert packing == 1, "only plain and PackBits channels are read here"
    rows, out = struct.unpack_from(f">{height}H", data, at), bytearray()
    at += 2 * height
    for row, size in enumerate(rows):
        stop = at + size
        while at < stop:
            count = data[at]
            at += 1
            if count < 128:
                out += data[at:at + count + 1]
                at += count + 1
            elif count > 128:
                out += data[at:at + 1] * (257 - count)
                at += 1
        assert at == stop and len(out) == (row + 1) * width, "a row of a channel is damaged"
    assert at == len(data), "bytes are left over after a channel"
    return bytes(out)


def check_pixels(layer):
    left, top, right, bottom = layer["parts"]["place"]
    for key, data in layer["parts"].items():
        if key in ("channel -1", "channel 0", "channel 1", "channel 2"):
            unpack(data, right - left, bottom - top)
        elif key == "channel -2":
            top, left, bottom, right = struct.unpack(">iiii", layer["parts"]["mask"][:16])
            unpack(data, right - left, bottom - top)


def seen_by_pillow(path):
    """The finished picture, and the names and places of the layers. Its layer pixels are not used: it expects a filling byte after odd channels."""
    try:
        from PIL import Image
    except ImportError:
        return None
    image = Image.open(path)
    return image.convert("RGBA").tobytes(), [(name, tuple(box)) for name, _mode, box, _tiles in image.layers]


def compare(before, after):
    old, new = layers(before), layers(after)
    by_id = {layer["id"]: layer for layer in old["layers"] if layer["mark"] != 3}
    report = {"size": new["size"], "same": [], "changed": {}, "new": [], "order": [layer["name"] for layer in reversed(new["layers"]) if layer["mark"] != 3]}
    seen = set()
    for layer in new["layers"]:
        if layer["mark"] == 3:
            continue
        was = by_id.get(layer["id"])
        if was is None or layer["id"] in seen:
            report["new"].append(layer["name"])
            check_pixels(layer)
            continue
        seen.add(layer["id"])
        keys = [key for key in {**was["parts"], **layer["parts"]} if was["parts"].get(key) != layer["parts"].get(key)]
        if keys:
            report["changed"][was["name"]] = sorted(keys)
            check_pixels(layer)
        else:
            report["same"].append(layer["name"])
    report["gone"] = [layer["name"] for number, layer in by_id.items() if number not in seen]
    pillow = seen_by_pillow(before), seen_by_pillow(after)
    if all(pillow):
        report["finishedPictureChanged"] = pillow[0][0] != pillow[1][0]
        # Pillow leaves out marks and layers without pixels.
        painted = [(layer["name"], layer["parts"]["place"]) for layer in new["layers"]]
        report["pillowAgrees"] = all((name, box) in painted for name, box in pillow[1][1]) and len(pillow[1][1]) > 0
    return report


if __name__ == "__main__":
    print(json.dumps(compare(sys.argv[1], sys.argv[2]), ensure_ascii=False))
