"""Extract only the locally installed Windows Doctor art into ignored cache.

Run from the repository with Python 3.10+, Pillow and the Windows AB directory
as the sole argument. Offsets below belong only to the named client hashes.
"""
import stat
import struct
import sys
from pathlib import Path

from PIL import Image


def block(data, mode):
    if mode == 0:
        return data
    if mode not in (2, 3, 4):
        raise ValueError("Unsupported UnityFS compression")
    out = bytearray()
    index = 0

    def length(n):
        nonlocal index
        if n == 15:
            while True:
                extra = data[index]
                index += 1
                n += extra
                if extra != 255:
                    break
        return n

    while index < len(data):
        token = data[index]
        index += 1
        literal, match = divmod(token, 16)
        if mode == 4:
            literal, match = match, literal
        size = length(literal)
        out.extend(data[index:index + size])
        index += size
        if index == len(data):
            break
        distance = int.from_bytes(data[index:index + 2], "big" if mode == 4 else "little")
        if not 0 < distance <= len(out):
            raise ValueError("Invalid UnityFS block")
        index += 2
        size = length(match) + 4
        out.extend((out[-distance:][:size] * (1 + size // distance))[:size])
    return out


def unpack(path):
    data = path.read_bytes()
    if not data.startswith(b"UnityFS\0"):
        raise ValueError(path)
    size = struct.unpack_from(">I", data, 38)[0]
    header = block(data[64:64 + size], 3)
    pos = (64 + size + 15) & ~15
    count = struct.unpack_from(">I", header, 16)[0]
    result = bytearray()
    for i in range(count):
        raw, packed, flags = struct.unpack_from(">IIH", header, 20 + i * 10)
        chunk = block(data[pos:pos + packed], flags & 63)
        if len(chunk) != raw:
            raise ValueError(path)
        result.extend(chunk)
        pos += packed
    split = struct.unpack_from(">Q", header, 32 + 10 * count)[0]
    return result[:split], result[split:]


def texture(data, offset, size, codec=(7, "BC7")):
    return Image.frombytes("RGBA", (size, size), bytes(data[offset:offset + size * size]),
                           "bcn", codec).transpose(Image.Transpose.FLIP_TOP_BOTTOM)


def reject_link(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return
    if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError(path)


def main(root):
    cache = Path(__file__).resolve().parents[2] / ".cache"
    rig = cache / "doctor"
    faces = cache / "commander-avatars"
    stem = "enemy_5076_izdoc"
    targets = [rig / (stem + ext) for ext in (".atlas", ".skel", ".png")]
    targets.extend([rig / "star.png", faces / "doctor.png"])
    for p in [cache, rig, faces, *targets]:
        reject_link(p)
    for directory in (rig, faces):
        directory.mkdir(exist_ok=True, parents=True)

    _, pixels = unpack(root / "avg/characters/avg_npc_048.c95299.ab")
    portrait = texture(pixels, 0, 1024)
    portrait.putalpha(texture(pixels, 1024 ** 2, 1024).getchannel(0))
    portrait.crop((389, 41, 635, 287)).resize((256, 256), Image.Resampling.LANCZOS).save(targets[4])

    # npcpack/npc_001_doctor is a still. The battle rig is in the enemy art bundle.
    data, pixels = unpack(root / "refs/arts/enm_art_26.07d404.ab")
    for path, offset in zip(targets, (310976, 4164624)):
        size = struct.unpack_from("<I", data, offset - 4)[0]
        if path.name.encode() not in data[offset - 32:offset]:
            raise ValueError(path)
        path.write_bytes(data[offset:offset + size])
    texture(pixels, 0x757A30, 352).save(targets[2])
    # enemy_5076_izdoc/material/star02.mat -> _MainTex star_61 (DXT5).
    _, pixels = unpack(root / "refs/fx/texture/star.67405a.ab")
    texture(pixels, 0x66F880, 128, (3, "DXT5")).save(targets[3])


if __name__ == "__main__":
    main(Path(sys.argv[1]))
