"""Package finished platform builds as immutable local release candidates.

Packages follow docs/development/CLIENT_UPDATE_IMPLEMENTATION.md: the bundle is
the top level of each archive (no extra wrapper directory), Linux keeps the
executable bit, and the Android APK is the signed release build.

Run after `tools/build_client.py` succeeded for all three platforms. Publishing
to the in-app update channel (signed manifest + production data_dir) is a
separate production step and is NOT performed here.
"""
import argparse
import hashlib
import json
import shutil
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def zip_bundle(bundle: Path, target: Path) -> None:
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(bundle.rglob('*')):
            if path.is_file():
                archive.write(path, path.relative_to(bundle).as_posix())


def tar_bundle(bundle: Path, target: Path) -> None:
    with tarfile.open(target, 'w:gz') as archive:
        for path in sorted(bundle.rglob('*')):
            archive.add(path, arcname=path.relative_to(bundle).as_posix(),
                        recursive=False)


def pack(platform, source, version, manifest, destination):
    destination.mkdir(parents=True)
    suffix = {'windows': '-x64.zip', 'android': '.apk', 'linux': '.tar.gz'}[platform]
    name = f'LC_ELC-{platform.title()}-{version}{suffix}'
    target = destination / name
    if platform == 'windows':
        zip_bundle(source, target)
    elif platform == 'linux':
        tar_bundle(source, target)
    else:
        shutil.copyfile(source, target)
    shutil.copyfile(manifest, destination / 'SOURCE_MANIFEST.json')
    record = {
        'platform': platform,
        'file': target.relative_to(ROOT).as_posix(),
        'bytes': target.stat().st_size,
        'sha256': sha256(target),
        'version': version,
        'source_manifest': manifest.relative_to(ROOT).as_posix(),
        'source_tree_sha256': json.loads(manifest.read_text(encoding='utf-8'))['tree_sha256'],
        'release_status': 'built and packaged; device acceptance and update-channel publish pending',
    }
    (destination / 'ARTIFACT.json').write_text(
        json.dumps(record, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--version', required=True)
    parser.add_argument('--source-manifest', required=True, type=Path)
    for platform in ('windows', 'android', 'linux'):
        parser.add_argument('--' + platform, type=Path)
    args = parser.parse_args()
    import re
    if not re.fullmatch(r'\d+\.\d+\.\d+\+\d+', args.version):
        parser.error('version must use major.minor.patch+build')
    manifest = args.source_manifest.resolve()
    if not manifest.is_relative_to(ROOT / 'maintenance/registry') or not manifest.is_file():
        parser.error('select a registered source manifest')
    metadata = json.loads(manifest.read_text(encoding='utf-8'))
    if metadata.get('component') != 'client' or not metadata.get('tree_sha256'):
        parser.error('a frozen client source manifest is required')
    staging = ROOT / 'local/staging/client' / args.version
    if staging.resolve() != staging:
        parser.error('client staging directory must not be redirected')
    inputs = [(platform, getattr(args, platform)) for platform in ('windows', 'android', 'linux')
              if getattr(args, platform) is not None]
    if not inputs:
        parser.error('provide at least one platform build')
    for platform, source in inputs:
        if (staging / platform).exists():
            parser.error(f'{platform} candidate already exists')
        expected = source if platform == 'android' else source / ('lab_inventory_client.exe' if platform == 'windows' else 'lab_inventory_client')
        if not expected.is_file() or (platform == 'android' and expected.suffix != '.apk'):
            parser.error(f'missing {platform} build input')
    records = [pack(platform, source.resolve(), args.version, manifest, staging / platform)
               for platform, source in inputs]
    print(json.dumps(records, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
