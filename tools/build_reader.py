"""Build a universal 天文文献库.app, or smoke-test it in a temporary folder."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
MAC = ROOT / "tools" / "mac"
OUTPUT = ROOT / "dist"
NAME = "天文文献库"
BUNDLE = NAME + ".app"
IDENTIFIER = "org.skylibrary.reader"
VERSION = "0.3.3"
MINIMUM = "13.0"
CLANG = ("/usr/bin/clang", "-fobjc-arc", "-Os", f"-mmacosx-version-min={MINIMUM}",
         "-Wno-deprecated-declarations", "-framework", "Cocoa")


def run(*args, **kwargs):
    subprocess.run([str(x) for x in args], check=True, **kwargs)


def bundle_assets(folder):
    # Only these files become readable by WKWebView. Never copy the project tree.
    names = json.loads((ROOT / "tools/reader-assets.json").read_text(encoding="utf-8"))
    hashes = {}
    folder.mkdir()
    for name in names:
        if not re.fullmatch(r"index\.html|[a-zA-Z0-9][a-zA-Z0-9_.-]*\.(?:js|css)", name):
            raise ValueError(f"Invalid reader asset name: {name!r}")
        path = ROOT / name
        if path.is_symlink() or not path.is_file() or not path.stat().st_size:
            raise RuntimeError(f"Missing or invalid {name}. Run python3 cometbot.py build first.")
        with path.open("rb") as source, (folder / name).open("xb") as target:
            shutil.copyfileobj(source, target)
        hashes[name] = hashlib.sha256((folder / name).read_bytes()).digest()
    if "index.html" not in hashes:
        raise ValueError("Missing index.html in reader-assets.json")
    return hashes


def build(folder, test, identity):
    app = folder / BUNDLE
    contents = app / "Contents"
    resources = contents / "Resources"
    resources.mkdir(parents=True)
    hashes = bundle_assets(resources / "Library")
    binary = contents / "MacOS/SkyLibrary"
    binary.parent.mkdir()
    arch = ["-DREADER_TEST=1"] if test else ["-arch", "arm64", "-arch", "x86_64"]
    run(*CLANG, *arch, "-framework", "WebKit", "-framework", "UniformTypeIdentifiers",
        "-framework", "Security", "-lsqlite3", MAC / "Library.m", "-o", binary)
    info = dict(CFBundleDevelopmentRegion="zh_CN", CFBundleIdentifier=IDENTIFIER,
                CFBundleName=NAME, CFBundleDisplayName=NAME, CFBundlePackageType="APPL",
                CFBundleVersion="6", CFBundleShortVersionString=VERSION,
                CFBundleExecutable=binary.name, LSMinimumSystemVersion=MINIMUM,
                NSHighResolutionCapable=True, ReaderAssetHashes=hashes,
                ReaderUpdateKey=base64.b64decode((ROOT / "tools/update-public.b64").read_bytes().strip(),
                                                 validate=True))
    iconset = folder / "Reader.iconset"
    iconset.mkdir()
    run(*CLANG, MAC / "Icon.m", "-o", folder / "icon")
    run(folder / "icon", MAC / "Icon.svg", iconset)
    run("/usr/bin/iconutil", "-c", "icns", iconset, "-o", resources / "Reader.icns")
    info["CFBundleIconFile"] = "Reader.icns"
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))
    signing = ["--timestamp=none"] if identity == "-" else ["--timestamp"]
    run("/usr/bin/codesign", "--force", "--sign", identity, "--options", "runtime",
        *signing, app)
    run("/usr/bin/codesign", "--verify", "--strict", app)
    return binary


def test_package(folder):
    """Exercise the real archive layout and codesign checks without touching a real install."""
    release = '9999.0.0'
    root = folder / ('SkyLibrary-' + release + '-macOS-universal')
    candidate = root / BUNDLE
    shutil.copytree(folder / BUNDLE, candidate)
    path = candidate / 'Contents/Info.plist'
    info = plistlib.loads(path.read_bytes())
    info['CFBundleShortVersionString'] = release
    path.write_bytes(plistlib.dumps(info))
    run('/usr/bin/codesign', '--force', '--sign', '-', '--options', 'runtime', candidate)
    with zipfile.ZipFile(folder / 'mock-update.zip', 'w', zipfile.ZIP_DEFLATED) as package:
        for file in candidate.rglob('*'):
            if file.is_file():
                package.write(file, file.relative_to(folder))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test", action="store_true", help="Run a disposable WebKit integration test")
    parser.add_argument("--identity", default="-", help="Code-signing identity (default: ad hoc)")
    parser.add_argument("--preview", action="store_true", help="Save the test reader preview to docs/preview.jpg")
    args = parser.parse_args()
    if args.preview and not args.test:
        parser.error("--preview requires --test")
    if sys.platform != "darwin":
        parser.error("Build on macOS with Xcode Command Line Tools installed.")
    if OUTPUT.is_symlink():
        parser.error("Refusing to build through a dist symlink")
    OUTPUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".reader-", dir=OUTPUT) as td:
        folder = Path(td)
        binary = build(folder, args.test, "-" if args.test else args.identity)
        if args.test:
            test_package(folder)
            # Optional live smoke test includes two search requests and a pause before paging.
            budget = 165 if os.getenv("SKY_LIVE_CHECK") == "1" else 90
            run(binary, *(["--preview"] if args.preview else []), timeout=budget, cwd=ROOT)
            return
        target = OUTPUT / BUNDLE
        old = folder / "previous.app"
        if target.is_symlink():
            raise RuntimeError("Refusing to replace a symlink")
        if target.exists():
            info = plistlib.loads((target / "Contents/Info.plist").read_bytes())
            if info.get("CFBundleIdentifier") != IDENTIFIER:
                raise RuntimeError("Destination belongs to a different application")
            target.rename(old)
        try:
            (folder / BUNDLE).rename(target)
        except OSError:
            if old.exists():
                old.rename(target)
            raise
        print(target)


if __name__ == "__main__":
    main()
