"""Export original enemy portraits from the local sprite packs for the Tug of War client."""

from pathlib import Path
from asset_paths import check_asset_directories

check_asset_directories()

import sys

sys.path.insert(0, str(Path(__file__).parent / 'local-extract'))
import extract
import aklz4
import UnityPy

root = Path('public/assets/local/rb/faces')
root.mkdir(parents=True, exist_ok=True)
for bundle in sorted((Path(sys.argv[1]) / 'spritepack').glob('icon_enemies_*.ab')):
    env = UnityPy.load(str(bundle))
    for obj in env.objects:
        if obj.type.name != 'Sprite':
            continue
        sprite = obj.read()
        name = extract.safe_name(sprite.m_Name)
        if name.startswith('enemy_'):
            sprite.image.save(root / (name + '.png'))
    print(bundle.name, len(list(root.glob('*.png'))))
