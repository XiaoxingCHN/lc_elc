"""Resolve live project paths from the component registry."""
import json
from pathlib import Path


def source_root(root: Path, component_id: str) -> Path:
    root = root.resolve()
    registry = root / 'maintenance/registry/components.json'
    components = json.loads(registry.read_text(encoding='utf-8'))['components']
    component = next(item for item in components if item['id'] == component_id)
    relative = Path(component['source_root'])
    target = (root / relative).resolve()
    if relative.is_absolute() or not target.is_relative_to(root) or not target.is_dir():
        raise ValueError(f'Missing or unsafe source root for {component_id}: {relative}')
    return target
