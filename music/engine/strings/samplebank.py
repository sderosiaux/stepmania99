"""Obtain the exact CC0 VS Chamber Orchestra Community Edition string takes by Sam
Gossner & Simon Dalzell (sample editing by Elan Hickler). Source and CC0 dedication:
https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e
"""

import json
import subprocess
import hashlib
from pathlib import Path
from urllib.parse import quote
from concurrent.futures import ThreadPoolExecutor

here = Path(__file__).resolve().parent
home = here / "takes"
home.mkdir(exist_ok=True)
tree = json.loads((here / "takes.json").read_text())


def ensure(item):
    name, path, sha = item
    dest = home / name

    def validate(raw):
        return hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest() == sha

    if dest.exists() and validate(dest.read_bytes()):
        return
    url = "https://raw.githubusercontent.com/sgossner/VSCO-2-CE/" + tree["sha"] + "/" + quote(path)
    data = subprocess.check_output(["curl", "-fsSL", "--retry", "3", "--max-time", "40", url])
    if not validate(data):
        raise ValueError(f"Unexpected VSCO sample checksum for {name}")
    dest.write_bytes(data)
    print("Downloaded", name, flush=True)


def ready():
    with ThreadPoolExecutor(max_workers=6) as pool:
        for _ in pool.map(ensure, tree["files"]):
            pass


if __name__ == "__main__":
    ready()
