"""Read a Windows client's active hot update over its packaged bundles, without modifying either tree."""
import errno
import json
import os
import shutil
import stat
import tempfile
import time
from contextlib import ExitStack, contextmanager
from pathlib import Path, PurePosixPath

import bundle_paths


PREFIX = '.sp-client-bundles-'


@contextmanager
def _owned_tree(parent):
    # Keep the original directory identity. Never sweep siblings or follow a replacement junction.
    path = Path(tempfile.mkdtemp(dir=parent, prefix=PREFIX))
    original = path.lstat()
    try:
        yield path
    finally:
        delays = (0, .05, .1, .2, .4, .8, 1.6)
        for delay in delays:
            if delay:
                time.sleep(delay)
            try:
                info = path.lstat()
                if (path.parent != parent or not path.name.startswith(PREFIX)
                        or not stat.S_ISDIR(info.st_mode) or not os.path.samestat(original, info)
                        or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                    raise RuntimeError(f'Refusing to remove replaced temporary directory: {path}')
                shutil.rmtree(path)
                break
            except OSError as error:
                if isinstance(error, FileNotFoundError) and not os.path.lexists(path):
                    break
                # Windows workers or a scanner may still have the last bundle open.
                if delay == delays[-1]:
                    raise


def _temporary(stack, parent):
    parent = Path(parent).absolute()
    for path in (parent, *parent.parents):
        info = path.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise OSError(f'Refusing a linked temporary directory: {path}')
    return stack.enter_context(_owned_tree(parent))


def _workspace(stack, base, selected, log):
    """Probe once, before creating thousands of files. Keep the chosen tree alive across yield."""
    tmp = _temporary(stack, tempfile.gettempdir())
    sample = next(iter(selected.values()))
    probe = tmp / 'probe'
    try:
        probe.symlink_to(sample)
    except OSError:
        pass
    else:
        probe.unlink()
        return tmp, lambda src, dst: dst.symlink_to(src)

    try:
        os.link(sample, probe)
    except OSError as error:
        cross_device = (error.errno == errno.EXDEV or getattr(error, 'winerror', None) == 17
                        or base.drive.lower() != tmp.drive.lower())
    else:
        probe.unlink()
        return tmp, os.link

    parents = [base.parents[2]] if cross_device else []
    if os.environ.get('SP_EXTRACT_TMP'):
        parents.append(Path(os.environ['SP_EXTRACT_TMP']))
    for parent in parents:
        try:
            candidate = _temporary(stack, parent)
            probe = candidate / 'probe'
            os.link(sample, probe)
        except OSError as error:
            log(f'client bundles: cannot hard-link in {parent}: {error}')
            continue
        probe.unlink()
        return candidate, os.link

    needed = sum(src.stat().st_size for src in selected.values())
    free = shutil.disk_usage(tmp).free
    message = (f'client bundles: copy requires {needed} bytes in {tmp}, {free} bytes free. '
               'Set SP_EXTRACT_TMP to a writable directory on the client volume for hard links.')
    if needed > free:
        raise OSError(errno.ENOSPC, message)
    log(message)
    return tmp, shutil.copy2


def resource_index(path):
    doc = json.loads(path.read_text(encoding='utf-8'))
    records = {}
    for rec in doc['abInfos']:
        name = rec['name']
        rel = PurePosixPath(name)
        if rel.is_absolute() or '..' in rel.parts or '\\' in name or ':' in name:
            raise ValueError(f'unsafe bundle path: {name}')
        records[name] = rec
    return doc, records


@contextmanager
def client_bundles(base, log=print):
    """The active indexes, not mtimes, select downloaded replacements. Missing updates never use stale base art.

    A temporary linked tree lets every existing job (including multiprocessing FX dependency scans) see one root.
    PlayCover, archived bundles and base-only installs retain their original paths.
    """
    base = Path(base).resolve()
    if base.parts[-3:] != ('StreamingAssets', 'AB', 'Windows'):
        yield base
        return
    hot = base.parents[2] / 'PersistentData' / 'Bundles'
    if not (hot / 'hot_update_list.json').is_file() or not (hot / 'persistent_res_list.json').is_file():
        yield base
        return
    current, active = resource_index(hot / 'hot_update_list.json')
    packaged, original = resource_index(base / 'hot_update_list.json')
    downloaded, installed = resource_index(hot / 'persistent_res_list.json')
    # The client's timestamp-prefixed version ids order releases; an old download cache cannot override a new base.
    if current['versionId'][:17] < packaged['versionId'][:17]:
        yield base
        return
    if (downloaded.get('manifestName'), downloaded.get('manifestVersion')) != (
            current.get('manifestName'), current.get('manifestVersion')):
        raise ValueError('hot update and installed resource indexes disagree')
    # The hot list names bundles without a hash; the packaged index names the file on disk.
    # An exact index key still wins. A plain name then finds that hashed row and file.
    original_logical = bundle_paths.logical_record_map(original)
    installed_logical = bundle_paths.logical_record_map(installed)
    selected, updated, missing = {}, 0, 0
    for name, rec in active.items():
        src = None
        got = bundle_paths.lookup_record(installed, installed_logical, name)
        if got is not None and got.get('hash') == rec['hash']:
            found = bundle_paths.resolve(hot, name)
            if found is not None:
                src = found
                updated += 1
        if src is None:
            got = bundle_paths.lookup_record(original, original_logical, name)
            if got is not None and got.get('hash') == rec['hash']:
                found = bundle_paths.resolve(base, name)
                if found is not None:
                    src = found
        if src is not None:
            selected[name] = src
        else:
            missing += 1
    selected['hot_update_list.json'] = hot / 'hot_update_list.json'
    log(f'client bundles: {packaged["versionId"]} + {current["versionId"]}; '
        f'{updated} downloaded, {len(selected) - 1 - updated} packaged, {missing} unavailable')
    with ExitStack() as stack:
        tmp, link = _workspace(stack, base, selected, log)
        root = tmp / 'Windows'
        root.mkdir()
        directories = {root}
        for name, src in selected.items():
            dst = root / name
            if dst.parent not in directories:
                dst.parent.mkdir(parents=True, exist_ok=True)
                directories.add(dst.parent)
            link(src, dst)
        yield root
