"""Verify existing release payloads and collect them in the main checkout."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil


ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / 'maintenance/registry'
DESTINATION = ROOT / 'releases/current'
CLIENT_RECORD = REGISTRY / 'client-update-2.0.0-39.json'
EDA_RECORD = REGISTRY / 'artifact-eda-4.6.0-20261204.json'


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(4 * 1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def matches(path, size, expected):
    return path.is_file() and path.stat().st_size == size and sha256(path) == expected


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def release_items():
    client = read_json(CLIENT_RECORD)
    version = client['version']
    channel = ROOT / 'local/staging' / f'client-channel-{version.replace("+", "-")}-signed'
    for platform, entry in client['releases'].items():
        filename = entry['filename']
        yield version, filename, entry['size'], entry['sha256'], (
            ROOT / 'releases/history' / version / filename,
            channel / 'releases' / entry['release_id'] / filename,
            ROOT / 'local/staging/client' / version / platform / filename,
            ROOT / 'clients' / platform / 'releases' / version / filename,
        )
    eda = read_json(EDA_RECORD)
    extension = ROOT / eda['file']
    yield eda['version'], extension.name, eda['bytes'], eda['sha256'], (
        ROOT / 'releases/history' / eda['version'] / extension.name,
        extension,
    )
    bundle = extension.with_name('lab-inventory-odoo_v4.6.0-bundle.zip')
    yield eda['version'], bundle.name, 149211, 'dbb53c4f8b3afce1f03f87fc4ccb5d0c74dd9ff766d91fcf967e342f15578639', (
        ROOT / 'releases/history' / eda['version'] / bundle.name,
        bundle,
    )


def collect(archive_current=False):
    if not (ROOT / '.git').is_dir():
        raise SystemExit('Run from the main checkout, not a linked worktree.')
    copies = []
    for version, filename, size, expected, candidates in release_items():
        current = DESTINATION / filename
        target = ROOT / 'releases/history' / version / filename if archive_current else current
        if target.is_symlink() or target.resolve() != target:
            raise SystemExit(f'Release target must not be redirected: {filename}')
        if target.exists():
            if not matches(target, size, expected):
                raise SystemExit(f'Existing release has different content: {filename}')
            source = target
        else:
            if archive_current:
                candidates = (current, *candidates)
            source = next((path for path in candidates if matches(path, size, expected)), None)
            if source is None:
                raise SystemExit(f'No registered copy found for {filename}')
        copies.append((source, target, size, expected))
    for source, target, size, expected in copies:
        if source != target:
            target.parent.mkdir(parents=True, exist_ok=True)
            with source.open('rb') as incoming, target.open('xb') as outgoing:
                try:
                    shutil.copyfileobj(incoming, outgoing)
                    outgoing.close()
                    if not matches(target, size, expected):
                        raise SystemExit(f'Release copy failed verification: {target.name}')
                except (OSError, SystemExit):
                    outgoing.close()
                    target.unlink()
                    raise
        print(f'{expected}  {target.relative_to(ROOT).as_posix()}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive-current', action='store_true',
                        help='Keep verified copies under releases/history/<version>.')
    collect(parser.parse_args().archive_current)


if __name__ == '__main__':
    main()
