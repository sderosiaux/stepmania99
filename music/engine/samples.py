"""Fetch the original FreePats library into the sample cache, and verify the archive before unpacking."""

from pathlib import Path
from tempfile import TemporaryDirectory
from hashlib import sha256
import subprocess
import tarfile

source = (
    "https://freepats.zenvoid.org/Piano/SalamanderGrandPiano/SalamanderGrandPiano-SFZ+FLAC-V3+20200602.tar.gz"
)
with TemporaryDirectory() as tmp:
    f = Path(tmp) / "FreePats.tar.gz"
    subprocess.run(["curl", "-fSL", "--retry", "2", source, "-o", str(f)], check=True)
    with f.open("rb") as obj:
        h = sha256()
        for piece in iter(lambda: obj.read(1024**2), b""):
            h.update(piece)
    if h.hexdigest() != "b7760e168494cf095344e217b0af013fc449ad033abbbdf1c65211cf11dc038b":
        raise ValueError("Salamander archive checksum mismatch")
    with tarfile.open(f) as tar:
        tar.extractall("sounds", filter="data")
