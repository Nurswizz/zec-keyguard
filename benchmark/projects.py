"""Scans the projects from projects.txt at fixed commits. Prints where findings are, never the secrets.

Needs git and about 600 MB of free space.
Usage: python3 benchmark/projects.py <keyguard>
"""

import json
import os
import subprocess
import sys
import tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def scan(keyguard, root, project, commit):
    directory = root / project.replace("/", "_")
    git = ["git", "-C", directory]
    env = {**os.environ, "GIT_LFS_SKIP_SMUDGE": "1", "GIT_TERMINAL_PROMPT": "0"}
    subprocess.run(["git", "init", "-q", directory], check=True)
    subprocess.run([*git, "fetch", "-q", "--depth", "1", f"https://github.com/{project}", commit], check=True, env=env)
    subprocess.run([*git, "checkout", "-q", "FETCH_HEAD"], check=True, env=env)
    files = subprocess.run([*git, "ls-files"], check=True, capture_output=True, text=True).stdout.count("\n")
    result = subprocess.run([keyguard, "--json", directory], capture_output=True, text=True)
    return project, files, json.loads(result.stdout)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    keyguard = Path(sys.argv[1]).resolve()
    projects = [line.split() for line in Path(__file__).with_name("projects.txt").read_text().splitlines()]
    kinds, total = Counter(), 0
    with tempfile.TemporaryDirectory() as root, ThreadPoolExecutor(4) as pool:
        for project, files, findings in pool.map(lambda item: scan(keyguard, Path(root), *item), projects):
            print(f"\n{project}: {len(findings)} findings, {files} files")
            for (path, kind), count in Counter((f["path"], f["kind"]) for f in findings).most_common():
                print(f"  {count:3}  {kind:30}{path}")
            kinds.update(f["kind"] for f in findings)
            total += files
    print(f"\nTOTAL: {kinds.total()} findings, {total} files")
    for kind, count in kinds.most_common():
        print(f"  {count:3}  {kind}")


if __name__ == "__main__":
    main()
