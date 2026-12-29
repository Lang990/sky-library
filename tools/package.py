"""Create release archives from an explicit allow-list. Never copy the working tree."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
VERSION = '0.2.0'
ASSETS = json.loads((ROOT / 'tools/reader-assets.json').read_bytes())
LABELS = {'portable': 'Portable', 'windows': 'Windows-x64', 'mac': 'macOS-universal'}
WIN = ('SkyLibrary.exe', 'SkyLibrary.exe.config', 'Microsoft.Web.WebView2.Core.dll',
       'Microsoft.Web.WebView2.WinForms.dll', 'runtimes/win-x64/native/WebView2Loader.dll')


def checked(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size == 0:
        raise ValueError('Missing or invalid release asset: ' + str(path))
    return path


def contents(kind):
    files = {'LICENSE': ROOT/'LICENSE', 'DATA.md': ROOT/'DATA.md',
             'START-HERE.txt': ROOT/'docs/start.txt'}
    if kind == 'mac':
        app = DIST/'Sky Library.app'
        subprocess.run(['/usr/bin/codesign', '--verify', '--strict', app], check=True)
        archs = subprocess.check_output(['lipo', '-archs', app/'Contents/MacOS/SkyLibrary']).decode()
        if not {'arm64', 'x86_64'} <= set(archs.split()):
            raise ValueError('Expected a universal macOS executable')
        for file in app.rglob('*'):
            if file.is_symlink():
                raise ValueError('Unexpected symlink')
            if file.is_file():
                name = file.relative_to(DIST).as_posix()
                if file.name not in set(ASSETS) | {'Info.plist', 'CodeResources', 'SkyLibrary', 'Reader.icns', 'SkyLibrary.icns'}:
                    raise ValueError('Unexpected app asset ' + name)
                files[name] = file
        for name in ASSETS:
            path = next(p for p in files.values() if p.name == name)
            if checked(path).read_bytes() != (ROOT/name).read_bytes():
                raise ValueError('Stale app asset ' + name)
    else:
        for name in ASSETS:
            if not re.fullmatch(r'index\.html|[a-zA-Z0-9_-]+\.(?:css|js)', name):
                raise ValueError('Invalid asset ' + name)
            files[('Library/' if kind == 'windows' else '') + name] = ROOT/name
    if kind == 'windows':
        base = ROOT/'windows/bin/Release/net48'
        for name in WIN:
            files[name] = base/name
        # Keep the x64 native loader next to the executable for .NET Framework as well.
        files['WebView2Loader.dll'] = checked(base/'runtimes/win-x64/native/WebView2Loader.dll')
        version = json.loads((ROOT/'windows/packages.lock.json').read_bytes())['dependencies']['.NETFramework,Version=v4.8']['Microsoft.Web.WebView2']['resolved']
        packages = Path(os.environ.get('NUGET_PACKAGES', str(Path.home()/'.nuget/packages')))
        for name in ('LICENSE.txt', 'NOTICE.txt'):
            files['WebView2-' + name] = packages/'microsoft.web.webview2'/version/name
    return files


def build(kind):
    files = contents(kind)
    stem = f'SkyLibrary-{VERSION}-{LABELS[kind]}'
    DIST.mkdir(exist_ok=True)
    path = DIST/(stem+'.zip')
    with tempfile.TemporaryDirectory(dir=DIST) as tmp:
        output = Path(tmp)/path.name
        with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=7) as archive:
            for name, file in sorted(files.items()):
                archive.write(checked(file), stem+'/'+name)
        with zipfile.ZipFile(output) as archive:
            if archive.testzip() or len(archive.namelist()) != len(files):
                raise ValueError('Archive check failed')
        os.replace(output, path)
    print(sha256(path.read_bytes()).hexdigest(), path.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('targets', choices=LABELS, nargs='+')
    for target in parser.parse_args().targets:
        build(target)
