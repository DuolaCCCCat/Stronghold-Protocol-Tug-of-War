"""Exercise the Windows fallbacks without a game client, elevation or a second drive."""
import errno
import json
import os
from pathlib import Path
import runpy
import stat
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

tools = Path(__file__).resolve().parents[1] / 'tools'
sys.path[:0] = [str(tools / 'local-extract'), str(tools)]
import bundles
import fx
rb_fx = runpy.run_path(str(tools / 'extract-rb-fx.py'))
with patch.dict(sys.modules, {'PIL': SimpleNamespace(Image=None)}):
    import doctor


class LocalExtractionTest(unittest.TestCase):
    def test_cleanup_after_worker_exit(self):
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp).resolve()
            sibling = parent / (bundles.PREFIX + 'other')
            sibling.mkdir()
            remove = bundles.shutil.rmtree
            attempts = []

            def busy(path):
                attempts.append(path)
                if len(attempts) < 3:
                    raise PermissionError('worker handle busy')
                remove(path)

            with (patch.object(bundles.shutil, 'rmtree', side_effect=busy),
                  patch.object(bundles.time, 'sleep') as sleep,
                  self.assertRaisesRegex(RuntimeError, 'worker failed')):
                with bundles._owned_tree(parent) as tree:
                    (tree / 'Windows').mkdir()
                    (tree / 'Windows/test.ab').write_bytes(b'test')
                    raise RuntimeError('worker failed')
            self.assertEqual(attempts, [tree] * 3)
            self.assertEqual(sleep.call_count, 2)
            self.assertEqual(list(parent.iterdir()), [sibling])
            with self.assertRaisesRegex(RuntimeError, 'replaced'):
                with bundles._owned_tree(parent) as tree:
                    tree.rename(parent / 'renamed')
                    tree.mkdir()
            self.assertTrue(tree.is_dir())

    def test_recruit_fx_without_tokens_json(self):
        ela = 'token_10033_ela_grzmot'
        table = {ela: {'skills': [{'skillId': 'sktok_ela_3'}]},
                 'token_10012_rosmon_shield': {}, 'token_99999_other_unit': {}}
        required = rb_fx['REQUIRED_FX']
        missing = rb_fx['missing_models']
        index = {'units': {'char_100_rosmon': {}}, 'prefabs': {}}
        roster = ['char_100_rosmon']
        selected = missing(roster, index, table)
        self.assertEqual(set(selected), {ela, 'token_10012_rosmon_shield', 'token_10008_cqbw_box',
                                         'token_10019_nearl2_sword', 'char_113_cqbw'})
        index['units'].update(dict.fromkeys(selected, {}))
        index['prefabs'] = dict.fromkeys(set.union(*required.values()), {})
        self.assertFalse(missing(roster, index, table))
        del index['prefabs']['token_ela_grzmot_birth_01']
        self.assertEqual(missing(roster, index, table), [ela])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / '.cache/gamedata/excel/character_table.json'
            path.parent.mkdir(parents=True)
            path.write_text(json.dumps(table), encoding='utf8')
            with patch.object(fx.subprocess, 'check_output', return_value=b'[]'):
                self.assertEqual(fx.game_data(tmp)['tokenSkills'][ela], ['sktok_ela_3'])

    def test_cross_volume(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            system, override, client = root / 'temp', root / 'override', root / 'Arknights_Data'
            base = client / 'StreamingAssets/AB/Windows'
            hot = client / 'PersistentData/Bundles'
            for folder in (system, override, base, hot):
                folder.mkdir(parents=True)
            a, b = dict(name='base.ab', hash='a'), dict(name='hot.ab', hash='b')
            for path, files in [(base / 'hot_update_list.json', [a]),
                                (hot / 'hot_update_list.json', [a, b]),
                                (hot / 'persistent_res_list.json', [b])]:
                path.write_text(json.dumps(dict(versionId='20261224000000000', abInfos=files)), encoding='utf8')
            (base / 'base.ab').write_bytes(b'base')
            (hot / 'hot.ab').write_bytes(b'hot')
            real_link, create = os.link, bundles._temporary
            readonly = False

            def link(src, dst):
                if system in dst.parents:
                    error = OSError(errno.EXDEV, 'different volume')
                    error.winerror = 17
                    raise error
                return real_link(src, dst)

            def directory(stack, parent):
                if readonly and parent == client:
                    raise PermissionError('read only')
                return create(stack, parent)

            with (patch.object(tempfile, 'gettempdir', return_value=str(system)),
                  patch.object(Path, 'symlink_to', side_effect=PermissionError(1314, 'denied')) as symlink,
                  patch.dict(os.environ, {'SP_EXTRACT_TMP': str(override)}),
                  patch.object(bundles.shutil, 'copy2', side_effect=AssertionError('copied data')),
                  patch.object(bundles, '_temporary', side_effect=directory),
                  patch.object(os, 'link', side_effect=link)):
                with self.assertRaisesRegex(RuntimeError, 'FX'):
                    with bundles.client_bundles(base, lambda _: None) as view:
                        self.assertEqual(view.name, 'Windows')
                        self.assertEqual(view.parent.parent, client)
                        self.assertTrue((view / 'base.ab').samefile(base / 'base.ab'))
                        self.assertTrue((view / 'hot.ab').samefile(hot / 'hot.ab'))
                        raise RuntimeError('FX')
                symlink.assert_called_once()
                self.assertFalse(view.exists())
                readonly = True
                with bundles.client_bundles(base, lambda _: None) as view:
                    self.assertEqual(view.parent.parent, override)
                    self.assertTrue((view / 'hot.ab').samefile(hot / 'hot.ab'))
                os.environ['SP_EXTRACT_TMP'] = ''
                with patch.object(bundles.shutil, 'disk_usage', return_value=SimpleNamespace(free=0)):
                    with self.assertRaisesRegex(OSError, 'SP_EXTRACT_TMP'):
                        with bundles.client_bundles(base, lambda _: None):
                            self.fail('insufficient space')
            self.assertEqual((hot / 'hot.ab').read_bytes(), b'hot')
            for folder in [system, client, override]:
                self.assertFalse(list(folder.glob('.sp-client-bundles-*')))

    def test_pre_312_lstat_only(self):
        for mode, attrs in [(stat.S_IFLNK, 0), (stat.S_IFDIR, stat.FILE_ATTRIBUTE_REPARSE_POINT)]:
            path = SimpleNamespace(lstat=lambda: SimpleNamespace(st_mode=mode, st_file_attributes=attrs))
            with self.assertRaises(ValueError):
                doctor.reject_link(path)
        with tempfile.TemporaryDirectory() as tmp:
            doctor.reject_link(Path(tmp))
            doctor.reject_link(Path(tmp) / 'missing')


if __name__ == '__main__':
    unittest.main()
