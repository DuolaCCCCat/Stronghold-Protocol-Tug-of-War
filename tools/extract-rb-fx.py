"""Extend an installed local FX set with the RB roster's missing models."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).parent / 'local-extract'))
from bundles import client_bundles

root = Path(__file__).resolve().parents[1]

# These effects are requested by name in recruits, tactical and CommanderNativeFx.
# The operator prefab alone does not own a summoned unit's spawn/idle effects.
REQUIRED_FX = {
    'token_10033_ela_grzmot': {'token_ela_grzmot_birth_01', 'token_ela_grzmot_skill_03_hit_01'},
    'token_10019_nearl2_sword': {'token_nearl2_birth_01_start', 'token_nearl2_idle'},
    'token_10008_cqbw_box': {'cqbw_skill_02_birth', 'cqbw_skill_02_buff', 'cqbw_skill_02_die_01', 'cqbw_skill_02_hit_01'},
    'char_113_cqbw': {'cqbw_skill_03_start', 'cqbw_skill_03_range', 'cqbw_skill_03_buff', 'cqbw_skill_03_hit'},
}


def missing_models(models, index, characters):
    models = set(models).union(REQUIRED_FX)
    owners = {uid.split('_', 2)[2] for uid in models if uid.startswith('char_')}
    # character_table names summons token_<number>_<operator code>_<variant>.
    # Include every variant, even if it is absent from displayTokenDict.
    for uid in characters:
        parts = uid.split('_', 3)
        if len(parts) >= 3 and parts[0] == 'token' and parts[2] in owners:
            models.add(uid)
    return sorted(uid for uid in models if uid.startswith(('enemy_', 'char_', 'token_'))
                  and (uid not in index['units'] or not REQUIRED_FX.get(uid, set()).issubset(index['prefabs'])))


def model_ids(obj):
    if isinstance(obj, dict):
        if obj.get('modelId'):
            yield obj['modelId']
        for value in obj.values():
            yield from model_ids(value)
    elif isinstance(obj, list):
        for value in obj:
            yield from model_ids(value)


def build_manifest():
    # The extractor writes the groups for an incremental export next to
    # --manifest. Publish the union only after checking every file.
    target = root / 'data/local-fx.json'
    result = json.loads(target.read_text('utf8'))
    groups = result['groups']
    delta = json.loads((root / '.cache/local-fx.json').read_text('utf8'))
    for group, records in delta['groups'].items():
        groups.setdefault(group, {}).update(records)
    index = json.loads((root / 'public/assets/local/fx/index.json').read_text('utf8'))
    missing = set.union(*REQUIRED_FX.values()).difference(index['prefabs'])
    if missing:
        raise RuntimeError('Missing RB effect prefabs: ' + ', '.join(sorted(missing)))
    if groups['fx/prefabs'].keys() != index['prefabs'].keys():
        raise RuntimeError('FX manifest and local index do not agree')
    for group in groups.values():
        for entry in group.values():
            for field in ('path', 'half'):
                if entry.get(field) and not (root / 'public' / entry[field].lstrip('/')).is_file():
                    raise FileNotFoundError(entry[field])
    result['count'] = sum(map(len, groups.values()))
    pending = target.with_suffix('.tmp')
    pending.write_bytes(json.dumps(result, ensure_ascii=False, separators=(',', ':')).encode('utf8'))
    pending.replace(target)
    print('Published', result['count'], 'verified FX entries')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--game', type=Path)
    parser.add_argument('--sync', action='store_true', help='publish an existing incremental export')
    parser.add_argument('--jobs', type=int, default=4)
    args = parser.parse_args()
    if args.sync:
        return build_manifest()
    if not args.game:
        parser.error('--game must point to the AB/Windows folder')
    index = root / 'public/assets/local/fx/index.json'
    if not index.exists():
        parser.error('Install the local FX set with extract.py --only fx --fx-set used first.')
    installed = json.loads(index.read_text('utf8'))
    models = set()
    for name in ('rb_units_all', 'rb_config'):
        models.update(model_ids(json.loads((root / 'data' / (name + '.json')).read_text('utf8'))))
    table = root / '.cache/gamedata/excel/character_table.json'
    missing = missing_models(models, installed, json.loads(table.read_text('utf8')) if table.is_file() else {})
    print(f'{len(missing)} additional FX models requested', flush=True)
    if missing:
        # The child must exit (closing all UnityPy handles) before its parent removes links.
        with client_bundles(args.game) as active:
            subprocess.run([sys.executable, '-X', 'utf8', '-u', 'tools/local-extract/extract.py',
                            '--game', str(active), '--only', 'fx', '--fx-set', 'used',
                            '--fx-jobs', str(args.jobs), '--fx-units', ','.join(missing),
                            '--manifest', '.cache/rb-fx-manifest.json'], cwd=root, check=True)
        build_manifest()



from asset_paths import check_asset_directories

if __name__ == '__main__':
    check_asset_directories()
    main()
