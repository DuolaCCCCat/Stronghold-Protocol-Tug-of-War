"""Install the Holy Fool FX from a local PC client without modifying shared assets."""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools/local-extract'))
import fx

KEYS = ['enemy_hlystp_skill01_range', 'enemy_hlystp_skill01_end', 'enemy_hlystp_skill02_hit']
OUT = ROOT / 'public/rb/local-kingdom'
PREFIX = '/rb/local-kingdom/fx/'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--game', type=Path, required=True, help='Arknights_Data/StreamingAssets/AB/Windows')
    args = parser.parse_args()
    base = args.game.resolve()
    hot = base.parents[2] / 'PersistentData/Bundles'
    if not (base / 'pkgrps').is_dir():
        parser.error('Expected an AB/Windows folder')
    if OUT.resolve() != OUT or any(p.is_symlink() or getattr(p, 'is_junction', lambda: False)()
                                   for p in OUT.rglob('*')):
        raise RuntimeError('Output must be a local directory, not linked assets')
    roots = [base]
    if base.parts[-3:] == ('StreamingAssets', 'AB', 'Windows') and hot.is_dir():
        roots.insert(0, hot)
    assets = {}
    for root in reversed(roots):
        assets.update(fx.scan_cabs(root))
    source = dict(prefabs={}, meshes={}, textures={})
    for root in roots:
        for path in sorted((root / 'pkgrps').glob('btl_pfb_fx_enemy_*.ab'), reverse=True):
            rel = path.relative_to(root).as_posix()
            names = fx._containers((root, rel))[-1]
            keys = [key for key in KEYS if key in names and key not in source['prefabs']]
            if not keys:
                continue
            entries, textures, meshes, log = fx._export_worker(
                (root, OUT, assets, rel, keys, 'webp'), names)
            for line in log:
                print(line)
            for key, item in entries.items():
                print(key, rel, item['liveParticles'], 'particles,', len(item['textures']), 'textures')
                source['prefabs'][key] = PREFIX + item['file']
            for key, item in textures.items():
                source['textures'][key] = dict(url=PREFIX + item['file'], info=item)
                if item.get('half'):
                    source['textures'][key]['half'] = PREFIX + item['half']
            for key, item in meshes.items():
                source['meshes'][key] = PREFIX + item['file']
            if len(source['prefabs']) == len(KEYS):
                fx.write_atomic(OUT / 'source.json', json.dumps(source, separators=(',', ':')).encode('utf8'))
                return
    raise RuntimeError('Missing Holy Fool effects: ' + str(set(KEYS) - source['prefabs'].keys()))


if __name__ == '__main__':
    main()
