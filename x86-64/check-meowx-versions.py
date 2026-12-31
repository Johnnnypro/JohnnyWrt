#!/usr/bin/env python3
"""Pin the vendor feed once per build, then reject any package drift."""
import argparse
import json
from pathlib import Path
import re
import sys

parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
parser.add_argument('--pin', action='store_true', help='write the four feed versions to the current CI checkout')
args = parser.parse_args()
source = args.source
lock = Path(__file__).with_name('meowx-versions.json')
expected = json.loads(lock.read_text())
if source.suffix == '.json':
    feed = json.loads(source.read_text())
    if feed['architecture'] != 'x86_64':
        sys.exit('Wrong vendor feed architecture')
    actual = feed['packages']
    if args.pin:
        versions = {name: actual[name] for name in expected}
        for name, version in versions.items():
            if not isinstance(version, str) or not re.fullmatch(r'[0-9][A-Za-z0-9._+~-]*', version):
                sys.exit(f'Invalid version for {name}')
        lock.write_text(json.dumps(versions, indent=2) + '\n')
        print('Pinned MeowX packages for this run:', versions)
        sys.exit(0)
else:
    if args.pin:
        parser.error('Only the vendor index can supply build versions')
    actual = dict(line.split(' - ', 1) for line in source.read_text().splitlines() if ' - ' in line)
for package, version in expected.items():
    if actual.get(package) != version:
        sys.exit(f'{package}: expected {version}, got {actual.get(package)}')
print('PASS: official MeowX package versions match:', expected)
