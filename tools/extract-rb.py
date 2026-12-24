"""Read local AB/Windows bundles. Only write to ignored local assets."""
import json
import re
import sys

from pathlib import Path
from asset_paths import check_asset_directories

check_asset_directories()


sys.path.insert(0, str(Path(__file__).parent / 'local-extract'))
import extract
import bundle_paths
import aklz4
import UnityPy

ab = Path(sys.argv[1])
out = Path('public/assets/local')
manifest = {}


def complete_model(folder):
    for skeleton in folder.glob('*.skel'):
        atlas = skeleton.with_suffix('.atlas')
        if not atlas.is_file() or not skeleton.stat().st_size:
            continue
        pages = [line for line in atlas.read_text('utf-8-sig').splitlines() if line.endswith('.png')]
        if pages and all((folder / page).is_file() for page in pages):
            return True
    return False


# RB lane defenders can be refreshed without exporting the operator collection.
if '--outpost' in sys.argv:
    enemy = 'enemy_1179_aruarw_2'
    for kind, cid, bundles in [
        ('enemy', enemy, sorted((ab / 'refs/arts').glob('enm_art_*.ab'))),
    ]:
        sub = 'spine/' + kind + '/' + cid
        if all((out / sub / (cid + ext)).is_file() for ext in ('.skel', '.atlas', '.png')):
            print('Already extracted:', sub)
            continue
        for file in bundles:
            env = UnityPy.load(str(file))
            if not any('/' + cid + '.' in k or '/' + cid + '_' in k for k in env.container):
                continue
            objs = {o.path_id: o for o in env.objects}
            for obj in objs.values():
                if obj.type.name != 'MonoBehaviour':
                    continue
                data = obj.read_typetree()
                if data.get('m_Name', '').lower() == cid + '_skeletondata':
                    if extract.write_spine(objs, data, sub, cid, out, manifest, print):
                        print(file.name, sub)
                        break
            else:
                continue
            break
        else:
            raise SystemExit('Missing local Spine: ' + cid)
    sys.exit()

for op in json.loads(Path('data/rb_operator_overrides.json').read_text('utf8'))['mobileOperators']:
    cid = op['charId']
    bundle = bundle_paths.resolve(ab, 'chararts/' + cid + '.ab')
    if bundle is None:
        print('Missing local operator bundle:', cid)
        continue
    env = UnityPy.load(str(bundle))
    objs = {o.path_id: o for o in env.objects}
    sub = 'spine/op/' + cid + '/front'
    if not complete_model(out.parent / sub):
        ref = next((v for k, v in env.container.items() if k.endswith('/' + cid + '/defaultskin.prefab')), None)
        for face, _, ptr in extract.prefab_spine_nodes(ref.read_typetree(), objs) if ref else []:
            if face.lower() == 'front' and not ptr.get('m_FileID'):
                extract.write_spine(objs, objs[ptr['m_PathID']].read_typetree(), sub, cid, out, manifest, print)
                break
    for obj in objs.values():
        if obj.type.name != 'MonoBehaviour':
            continue
        data = obj.read_typetree()
        skel = objs.get((data.get('skeletonJSON') or {}).get('m_PathID'))
        if skel and skel.type.name == 'TextAsset' and skel.read().m_Name.startswith('build_'):
            print(cid, extract.write_spine(objs, data, 'spine/move/' + cid, cid, out, manifest, print))
            break

if '--operators' in sys.argv:
    sys.exit()
for file in sorted((ab / 'refs/arts').glob('enm_art_*.ab')):
    env = UnityPy.load(str(file))
    objs = {o.path_id: o for o in env.objects}
    for path, ref in env.container.items():
        match = re.search(r'/(enemy_\w+)_SkeletonData\.asset$', path, re.I)
        if not match:
            continue
        cid = match[1]
        sub = 'spine/enemy/' + cid
        if any(complete_model(root / sub) for root in [out, out.parent]):
            continue
        try:
            extract.write_spine(objs, ref.read_typetree(), sub, cid, out, manifest, print)
        except Exception as err:
            print(cid, err)
    print(file.name, len(manifest))
