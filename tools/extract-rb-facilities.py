"""Read local sandbox trap prefabs' mesh and material dependencies."""

import argparse
import json
import os
import stat
import sys
from pathlib import Path
from asset_paths import check_asset_directories

# Mesh and Material PPtrs resolved from btl_pfb_tokens_{2,3,5} in the supplied build.
FACILITIES = [
    ('engineeringBay', 44, -2687174587993145308, -8182343753828579202),
    ('pylon', 49, -5873751180198400172, -1646036030383662543),
    # trap_609_xb2opwr2 (高效能源增幅装置), not the basic trap_609_xb2opwr.
    ('ghostAcademy609', 60, -1731785773014459532, -1303761871359707660),
    # trap_639_xb2ohfct (高效能源转化装置)
    ('converter639', 63, -85753847087162745, 1945333673736183754),
]


def reject_link(path):
    # lstat also detects dangling junctions on Python versions before is_junction().
    try:
        info = path.lstat()
    except FileNotFoundError:
        return
    if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise SystemExit(f'Refusing to extract through a link: {path}')


def destination(directory):
    if directory is None:
        check_asset_directories()
        dest = Path.cwd() / 'public/assets/local/rb'
    else:
        if not directory.strip():
            raise SystemExit('--dest requires a directory')
        dest = Path(os.path.abspath(directory))
    for path in (*reversed(dest.parents), dest):
        reject_link(path)
    if directory is not None:
        # Check both the spelling and the canonical path (including Windows aliases).
        resolved = dest.resolve()
        for base in (Path.cwd(), Path(__file__).resolve().parent.parent):
            assets = base / 'public/assets'
            if dest.is_relative_to(assets) or resolved.is_relative_to(assets.resolve()):
                raise SystemExit('--dest must be outside public/assets')
    return dest


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('ab_windows', type=Path)
parser.add_argument('--dest', help='Output directory outside public/assets, e.g. .cache/rb-facilities')
parser.add_argument('--only', help='Comma-separated facility keys')
args = parser.parse_args()
keys = {entry[0] for entry in FACILITIES}
selected = keys if args.only is None else {key.strip() for key in args.only.split(',')}
if selected - keys:
    parser.error('Unknown facility key(s): ' + ', '.join(sorted(selected - keys)))
dest = destination(args.dest)

sys.path.insert(0, str(Path(__file__).parent / 'local-extract'))
import aklz4
import bundle_paths
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

root = args.ab_windows / 'arts/maps/common/trap'
dest.mkdir(exist_ok=True, parents=True)
for key, bundle, mesh, material in FACILITIES:
    if key not in selected:
        continue
    source = bundle_paths.resolve(root, f'trap_{bundle}.ab')
    if source is None:
        print('Missing local trap bundle:', key)
        continue
    env = UnityPy.load(str(source))
    objs = {o.path_id: o for o in env.objects}
    h = MeshHandler(objs[mesh].read())
    h.process()
    data = {
        'model': objs[mesh].read().m_Name,
        'normals': [round(v, 5) for row in h.m_Normals for v in row[:3]],
        'positions': [round(v, 5) for row in h.m_Vertices for v in row[:3]],
        'uv': [round(v, 6) for row in h.m_UV0 for v in row[:2]],
        'indices': [i for group in h.get_triangles() for tri in group for i in tri]
    }
    for k, value in objs[material].read_typetree()['m_SavedProperties']['m_TexEnvs']:
        ref = value['m_Texture']['m_PathID']
        if k in ('_MainTex', '_EmissionMap') and ref in objs:
            filename = key + k + '.png'
            reject_link(dest / filename)
            objs[ref].read().image.save(dest / filename)
            data[k] = filename
    if '_MainTex' not in data:
        print('Missing local trap texture:', key)
        continue
    output = dest / (key + '.json')
    reject_link(output)
    output.write_text(json.dumps(data, separators=(',', ':')))
    print(key, h.m_VertexCount, data['_MainTex'])
