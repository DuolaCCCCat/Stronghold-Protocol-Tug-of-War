"""Crop a local AVG PNG or named Unity sprite/texture. Never download game assets."""

import argparse
import sys
from pathlib import Path

from asset_paths import check_asset_directories

ROOT = Path(__file__).resolve().parents[1]


def load_image(source, name, alpha):
    from PIL import Image

    if source.suffix.lower() == ".png":
        if name or alpha:
            raise SystemExit("Texture names apply only to bundles")
        return Image.open(source).convert("RGBA")

    if not name:
        raise SystemExit("Specify --texture with the exact AVG sprite or Texture2D name")
    sys.path.insert(0, str(ROOT / "tools/local-extract"))
    import UnityPy
    import aklz4  # Registers the local client's compression codec.

    env = UnityPy.load(str(source))
    images = {}
    for obj in env.objects:
        if obj.type.name in ("Sprite", "Texture2D"):
            item = obj.read()
            if item.m_Name in (name, alpha):
                images[item.m_Name] = item.image
    if name not in images or (alpha and alpha not in images):
        raise SystemExit("Requested texture missing in bundle")
    image = images[name].convert("RGBA")
    if alpha:
        image.putalpha(images[alpha].getchannel("R"))
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("id", choices=("faust", "frost", "patriot"))
    parser.add_argument("source", type=Path)
    parser.add_argument("--texture")
    parser.add_argument("--alpha", help="Optional separate alpha texture")
    parser.add_argument("--crop", type=int, nargs=3, metavar=("X", "Y", "SIZE"),
                        help="Square in source pixels from top left. Omit for pre-cropped PNGs.")
    parser.add_argument("--out", type=Path, help="Standalone directory or .cache/commander-avatars")
    args = parser.parse_args()
    if args.out is None:
        check_asset_directories()
    out = (args.out or ROOT / ".cache/commander-avatars").absolute()
    target = out / (args.id + ".png")
    if target.resolve() != target or target.resolve() == args.source.resolve():
        raise SystemExit(f"Refusing linked or in-place output: {target}")

    image = load_image(args.source, args.texture, args.alpha)
    if args.crop:
        x, y, size = args.crop
        if min(x, y) < 0 or size <= 0 or x + size > image.width or y + size > image.height:
            raise SystemExit("Crop outside image")
        image = image.crop((x, y, x + size, y + size))
    elif image.size != (256, 256):
        raise SystemExit("Provide --crop X Y SIZE for the selected portrait")
    from PIL import Image
    out.mkdir(parents=True, exist_ok=True)
    image.resize((256, 256), Image.Resampling.LANCZOS).save(target)
    print(target)


if __name__ == "__main__":
    main()
