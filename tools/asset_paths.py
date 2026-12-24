from pathlib import Path


def check_asset_directories():
    root = Path(__file__).resolve().parent.parent
    for base in (root, Path.cwd()):
        for name in ('assets', 'fonts'):
            path = base / 'public' / name
            if path.is_symlink() or path.resolve() != path:
                raise SystemExit(f'Refusing to extract through a directory link: {path}')
