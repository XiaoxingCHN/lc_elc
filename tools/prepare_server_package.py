"""Assemble the standard Ubuntu deployment tree from a frozen server manifest."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

from project_paths import source_root
from repo_check import portable_sha


ROOT = Path(__file__).resolve().parents[1]


def assemble(manifest_path, output, root=ROOT):
    output = output.resolve()
    staging = (root / 'local/staging').resolve()
    if not output.is_relative_to(staging) or output == staging or output.exists():
        raise ValueError('Choose a new directory under local/staging.')
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    if manifest.get('component') != 'server':
        raise ValueError('A frozen server manifest is required.')
    deployment = source_root(root, 'server-ops')
    addons = source_root(root, 'odoo')
    planned = {}
    for name, expected in manifest['files'].items():
        path = (root / name).resolve()
        if path.is_relative_to(addons):
            relative = Path('odoo_addons') / path.relative_to(addons)
        elif path.is_relative_to(deployment):
            relative = path.relative_to(deployment)
        else:
            raise ValueError(f'File outside current server sources: {name}')
        if relative in planned or not path.is_file() or portable_sha(path) != expected:
            raise ValueError(f'Missing, duplicated or changed frozen source: {name}')
        planned[relative] = (path, expected)
    for entry in ('install_offline.sh', 'upgrade_modules.sh', 'odoo_backup.py',
                  'odoo_addons/lab_team_web/__manifest__.py', 'crawler/requirements.txt'):
        if Path(entry) not in planned:
            raise ValueError(f'Incomplete server manifest: {entry}')
    output.mkdir(parents=True)
    for relative, (source, expected) in planned.items():
        target = output / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        if portable_sha(target) != expected:
            raise ValueError(f'File changed during staging: {relative}')
    record = {
        'source_manifest': manifest_path.name,
        'source_manifest_sha256': hashlib.sha256(manifest_path.read_bytes()).hexdigest(),
        'source_tree_sha256': manifest['tree_sha256'],
        'files': {name.as_posix(): expected for name, (_, expected) in sorted(planned.items())},
    }
    (output / 'PACKAGE_MANIFEST.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-manifest', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    record = assemble(args.source_manifest, args.output)
    print(f'Staged {len(record["files"])} verified server files in {args.output}')


if __name__ == '__main__':
    main()
