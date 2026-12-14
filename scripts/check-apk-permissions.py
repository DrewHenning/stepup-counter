#!/usr/bin/env python3
"""
Check which Android permissions a built APK requests.

Usage: python3 scripts/check-apk-permissions.py path/to/app.apk

Reads the APK's compiled AndroidManifest.xml directly (no Android SDK needed)
and lists every <uses-permission>. Exits with status 1 if the APK requests
anything outside the allowed list, e.g. INTERNET, so the app's privacy
promise (camera, plus the microphone only for video sound; no network) can
be verified for any build.
"""
import struct
import sys
import zipfile

# Permissions the app is allowed to request.
ALLOWED = {
    "android.permission.CAMERA",
    "android.permission.VIBRATE",
    # Only asked for if the athlete turns on sound for workout videos.
    "android.permission.RECORD_AUDIO",
}
# Added by AndroidX to every app; lets only this app send itself internal
# broadcasts. Not a user-facing permission.
ALLOWED_SUFFIXES = (".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",)

RES_STRING_POOL = 0x0001
RES_XML_START_ELEMENT = 0x0102
TYPE_STRING = 0x03


def read_string_pool(buf: bytes, off: int) -> list[str]:
    _, header_size, _ = struct.unpack_from("<HHI", buf, off)
    count, _, flags, strings_start, _ = struct.unpack_from("<IIIII", buf, off + 8)
    utf8 = flags & 0x100
    offsets = struct.unpack_from(f"<{count}I", buf, off + header_size)
    out = []
    for o in offsets:
        p = off + strings_start + o
        if utf8:
            p += 2 if buf[p] & 0x80 else 1  # UTF-16 length (unused)
            n = buf[p]
            if n & 0x80:
                n = ((n & 0x7F) << 8) | buf[p + 1]
                p += 2
            else:
                p += 1
            out.append(buf[p : p + n].decode("utf-8", "replace"))
        else:
            n = struct.unpack_from("<H", buf, p)[0]
            p += 2
            if n & 0x8000:
                n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", buf, p)[0]
                p += 2
            out.append(buf[p : p + 2 * n].decode("utf-16le", "replace"))
    return out


def requested_permissions(apk_path: str) -> list[str]:
    buf = zipfile.ZipFile(apk_path).read("AndroidManifest.xml")
    off = 8  # skip the XML file header
    strings: list[str] = []
    perms = []
    while off < len(buf):
        chunk_type, _, chunk_size = struct.unpack_from("<HHI", buf, off)
        if chunk_type == RES_STRING_POOL and not strings:
            strings = read_string_pool(buf, off)
        elif chunk_type == RES_XML_START_ELEMENT:
            _, name, attr_start, attr_size, attr_count = struct.unpack_from("<iiHHH", buf, off + 16)
            if strings[name].startswith("uses-permission"):
                for i in range(attr_count):
                    a = off + 16 + attr_start + i * attr_size
                    _, attr_name, raw, _, _, value_type, data = struct.unpack_from("<iiiHBBI", buf, a)
                    if strings[attr_name] == "name":
                        perms.append(strings[raw] if raw >= 0 else strings[data] if value_type == TYPE_STRING else str(data))
        off += chunk_size
    return perms


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__.strip())
        return 2
    perms = requested_permissions(sys.argv[1])
    bad = [p for p in perms if p not in ALLOWED and not p.endswith(ALLOWED_SUFFIXES)]
    for p in perms:
        print(("  NOT ALLOWED  " if p in bad else "  ok           ") + p)
    print("INTERNET requested:", "android.permission.INTERNET" in perms)
    if bad:
        print(f"FAIL: {len(bad)} permission(s) outside the allowed list.")
        return 1
    print("PASS: only allowed permissions are requested.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
