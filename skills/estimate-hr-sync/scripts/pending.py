"""Print new visible IDs without reading CVs. The server is authoritative."""
import argparse
from pathlib import Path
import re
import sys


def pending(folder, job, ids, limit):
    if folder.name not in {'Work.ua', 'Djinni'} or not job.isdecimal() or limit < 1:
        raise ValueError('Check provider, job and authorized count')
    known = set()
    for log in folder.glob('????-??-??/Импортировано.txt'):
        lines = log.read_text(encoding='utf8').splitlines()
        if not lines or not re.search(r'№\s*' + re.escape(job) + r'\b', lines[0]):
            raise ValueError('Verify journal job before opening candidates')
        known.update(pair[1] for line in lines if (pair := re.fullmatch(r'\d+ · (\d+)', line)))
    for item in ids:
        ident = item.strip()
        if not re.fullmatch(r'[1-9][0-9]{0,19}', ident):
            raise ValueError('Expected a numeric identifier')
        if ident not in known:
            known.add(ident)
            yield ident
            limit -= 1
            if not limit:
                return


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    parser.add_argument('--job', required=True)
    parser.add_argument('--limit', type=int, required=True)
    args = parser.parse_args()
    for ident in pending(args.folder.resolve(strict=True), args.job, sys.stdin, args.limit):
        print(ident)
