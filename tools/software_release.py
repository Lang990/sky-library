"""Sign an already published Sky Library desktop release or verify its public feed."""
import argparse
import base64
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import struct
import subprocess
import tempfile
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler
from xml.etree import ElementTree
import zipfile

ROOT = Path(__file__).resolve().parents[1]
FEED = Path('software/v1.json')
RELEASES = 'https://github.com/Lang990/sky-library/releases/download/'
PLATFORMS = {'windows': 'Windows-x64', 'macos': 'macOS-universal'}
MAX_ZIP = 100 * 1024 * 1024
MAC = '天文文献库.app/Contents/'
WINDOWS_FILES = {'SkyLibrary.exe', 'SkyLibrary.exe.config', 'WebView2Loader.dll',
                 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll',
                 'runtimes/win-x64/native/WebView2Loader.dll', 'WebView2-LICENSE.txt',
                 'WebView2-NOTICE.txt'}
MAC_FILES = {MAC + name for name in ('Info.plist', 'MacOS/SkyLibrary',
                                      'Resources/Reader.icns', '_CodeSignature/CodeResources')}
SHARED = {'LICENSE': 'LICENSE', 'DATA.md': 'DATA.md', 'START-HERE.txt': 'docs/start.txt'}


def version_number(text):
    if not isinstance(text, str) or not re.fullmatch(r'(?:0|[1-9][0-9]{0,3})(?:[.](?:0|[1-9][0-9]{0,3})){2}', text):
        raise ValueError('需要三段数字版本号，例如 0.3.3')
    return tuple(map(int, text.split('.')))


def encode(value):
    return base64.b64encode(value).decode('ascii')


def decode(text):
    if not isinstance(text, str) or not text:
        raise ValueError('缺少 Base64 数据')
    return base64.b64decode(text, validate=True)


def openssl(*args, data=b''):
    proc = subprocess.run(['openssl', *args], input=data, capture_output=True)
    if proc.returncode:
        raise ValueError('OpenSSL 操作失败，请核对签名、公钥和密钥文件。')
    return proc.stdout


def public_keys(root):
    """Compare the two formats actually embedded by the OS-specific builders."""
    der = decode((root/'tools/update-public.b64').read_text('ascii').strip())
    args = ('rsa', '-RSAPublicKey_in', '-inform', 'DER')
    pem = openssl(*args, '-pubout', data=der)
    info = openssl(*args, '-text', '-modulus', '-noout', data=der)
    modulus = re.search(rb'Modulus=([a-fA-F0-9]+)', info)
    xml = ElementTree.parse(root/'tools/update-public.xml').getroot()
    if (xml.tag != 'RSAKeyValue' or sorted(c.tag for c in xml) != ['Exponent', 'Modulus']
            or not modulus or not re.search(rb'Exponent: 65537\b', info)
            or xml.findtext('Exponent') != 'AQAB' or len(modulus[1]) < 512
            or bytes.fromhex(modulus[1].decode()) != decode(xml.findtext('Modulus'))):
        raise ValueError('Mac 与 Windows 更新公钥不一致或格式错误')
    return der, pem, xml.findtext('Modulus').encode('ascii')


def metadata(obj):
    if (not isinstance(obj, dict) or set(obj) != {'schema', 'version', 'notes', *PLATFORMS}
            or type(obj['schema']) is not int or obj['schema'] != 1):
        raise ValueError('不支持的软件清单格式')
    version_number(obj['version'])
    notes = obj['notes']
    if (not isinstance(notes, str) or not notes.strip() or len(notes.encode('utf-16le')) > 3000
            or any(not c.isprintable() and c != '\n' for c in notes)):
        raise ValueError('请填写不超过 1500 个字符的版本说明')
    for platform in PLATFORMS:
        entry = obj[platform]
        if (not isinstance(entry, dict) or set(entry) != {'size', 'sha256'}
                or type(entry['size']) is not int or not 0 < entry['size'] <= MAX_ZIP
                or not isinstance(entry['sha256'], str) or not re.fullmatch('[a-f0-9]{64}', entry['sha256'])):
            raise ValueError('更新包元数据无效 ' + platform)
    return obj


def verify(envelope, pem):
    if len(envelope) > 32768:
        raise ValueError('软件清单过大')
    obj = json.loads(envelope)
    if not isinstance(obj, dict) or set(obj) != {'payload', 'signature'}:
        raise ValueError('软件清单缺少签名或内容')
    payload = decode(obj['payload'])
    with tempfile.TemporaryDirectory() as tmp:
        public, signature = Path(tmp)/'public.pem', Path(tmp)/'signature.bin'
        public.write_bytes(pem)
        signature.write_bytes(decode(obj['signature']))
        openssl('dgst', '-sha256', '-verify', public, '-signature', signature, data=payload)
    return metadata(json.loads(payload.decode('utf-8')))


def package_name(version, system):
    return f'SkyLibrary-{version}-{PLATFORMS[system]}.zip'


def check_zip(raw, root, version, system, keys):
    """Check the explicit release layout in memory, never extract downloaded content."""
    mac = system == 'macos'
    stem = package_name(version, system)[:-4] + '/'
    assets = json.loads((root/'tools/reader-assets.json').read_bytes())
    library = MAC + 'Resources/Library/' if mac else 'Library/'
    names = set(SHARED) | (MAC_FILES if mac else WINDOWS_FILES) | {library + a for a in assets}
    with zipfile.ZipFile(BytesIO(raw)) as z:
        if (len(z.infolist()) != len(names) or set(z.namelist()) != {stem + n for n in names}
                or any(not f.file_size or stat.S_ISLNK(f.external_attr >> 16) for f in z.infolist())
                or sum(f.file_size for f in z.infolist()) > 256 * 1024 * 1024 or z.testzip()):
            raise ValueError('安装包目录、体积或完整性异常 ' + system)
        for name, local in SHARED.items():
            if z.read(stem + name) != (root/local).read_bytes():
                raise ValueError('安装包随附文件与发布源码不一致 ' + name)
        if mac:
            plist = plistlib.loads(z.read(stem + MAC + 'Info.plist'))
            binary = z.read(stem + MAC + 'MacOS/SkyLibrary')
            if (len(binary) < 48 or struct.unpack_from('>II', binary) != (0xcafebabe, 2)
                    or {struct.unpack_from('>I', binary, pos)[0] for pos in (8, 28)} != {0x01000007, 0x0100000c}):
                raise ValueError('Mac 程序缺少 Intel 或 Apple 芯片架构')
            if (plist.get('CFBundleIdentifier') != 'org.skylibrary.reader'
                    or plist.get('CFBundleShortVersionString') != version
                    or plist.get('ReaderUpdateKey') != keys[0]
                    or not z.getinfo(stem + MAC + 'MacOS/SkyLibrary').external_attr >> 16 & 0o111):
                raise ValueError('Mac 应用标识、版本、启动权限或更新公钥无效')
        else:
            exe = z.read(stem + 'SkyLibrary.exe')
            pe = int.from_bytes(exe[60:64], 'little')
            if (not exe.startswith(b'MZ') or exe[pe:pe + 6] != b'PE\0\0\x64\x86'
                    or keys[2] not in exe or (version + '.0\0').encode('utf-16le') not in exe):
                raise ValueError('Windows 程序、版本或更新公钥无效')
        hashes = {}
        for name in assets:
            value = z.read(stem + library + name)
            if mac and sha256(value).digest() != plist.get('ReaderAssetHashes', {}).get(name):
                raise ValueError('Mac 应用内的文件校验不一致 ' + name)
            if not mac and name in ('lunar-data.js', 'theses-data.js'):
                value = value.replace(b'\r\n', b'\n')
            if not name.endswith('-data.js') and value != (root/name).read_bytes():
                raise ValueError('请切换到与安装包一致的发布源码 ' + name)
            hashes[name] = sha256(value).digest()
        return hashes


def archives(folder, root, version, keys):
    checks = {}
    for line in (folder/'SHA256SUMS.txt').read_text('ascii').splitlines():
        match = re.fullmatch(r'([0-9a-f]{64})  ([A-Za-z0-9_.-]+[.]zip)', line)
        if not match or match[2] in checks:
            raise ValueError('校验清单格式错误或文件名重复')
        checks[match[2]] = match[1]
    result, reference = {}, None
    for system in PLATFORMS:
        name = package_name(version, system)
        path = folder/name
        if name not in checks or path.is_symlink() or not 0 < path.stat().st_size <= MAX_ZIP:
            raise ValueError('缺少安装包校验或安装包无效 ' + name)
        raw = path.read_bytes()
        if sha256(raw).hexdigest() != checks[name]:
            raise ValueError('下载文件与 SHA256SUMS.txt 不符 ' + name)
        hashes = check_zip(raw, root, version, system, keys)
        if reference is not None and hashes != reference:
            raise ValueError('两端安装包的阅读器或内置题录不同')
        reference = hashes
        result[system] = {'size': len(raw), 'sha256': checks[name]}
    return result


class ReleaseRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dest = urlsplit(newurl)
        if dest.scheme != 'https' or dest.netloc not in {
                'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com',
                'github-releases.githubusercontent.com'}:
            raise ValueError('下载重定向到了未知地址')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(folder, version):
    opener = build_opener(ReleaseRedirects())
    for name in ['SHA256SUMS.txt', *(package_name(version, s) for s in PLATFORMS)]:
        limit = MAX_ZIP if name.endswith('.zip') else 16384
        with opener.open(RELEASES + 'v' + version + '/' + name, timeout=120) as response:
            data = response.read(limit + 1)
            if response.status != 200 or not 0 < len(data) <= limit:
                raise ValueError('下载返回异常 ' + name)
            (folder/name).write_bytes(data)


def publish(root, version, notes, key, folder=None):
    """Only write the verified envelope. No Git operation or upload takes place here."""
    target = root/FEED
    if target.parent.is_symlink() or target.is_symlink():
        raise ValueError('不能通过符号链接写入软件清单')
    if key.is_symlink() or key.resolve().is_relative_to(root.resolve()) or not key.is_file():
        raise ValueError('签名密钥须为仓库外的独立文件')
    keys = public_keys(root)
    previous = target.read_bytes() if target.exists() else None
    number = version_number(version)
    if previous is not None and number <= version_number(verify(previous, keys[1])['version']):
        raise ValueError('新版本必须高于当前软件清单版本')
    if openssl('rsa', '-in', key, '-RSAPublicKey_out', '-outform', 'DER') != keys[0]:
        raise ValueError('签名密钥与应用公钥不匹配')
    with tempfile.TemporaryDirectory() as tmp:
        if folder is None:
            folder = Path(tmp)
            download(folder, version)
        payload = metadata(dict(schema=1, version=version, notes=notes, **archives(folder, root, version, keys)))
    raw = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    signature = openssl('dgst', '-sha256', '-sign', key, data=raw)
    envelope = json.dumps(dict(payload=encode(raw), signature=encode(signature)), separators=(',', ':')).encode('ascii') + b'\n'
    if verify(envelope, keys[1]) != payload:
        raise ValueError('生成的软件清单未能通过自检')
    target.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        pending = Path(tmp)/target.name
        pending.write_bytes(envelope)
        if (target.read_bytes() if target.exists() else None) != previous:
            raise ValueError('软件清单已变化，请重新核对版本')
        os.replace(pending, target)
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--verify', action='store_true')
    mode.add_argument('--version', help='Published release number, without the v')
    parser.add_argument('--key', type=Path, help='Maintainer RSA key outside this repository')
    parser.add_argument('--notes', help='Short user-facing update summary')
    parser.add_argument('--archives', type=Path, help='Existing official downloads instead of fetching the two archives')
    args = parser.parse_args()
    try:
        if args.verify:
            if args.key is not None or args.notes is not None:
                parser.error('--verify does not use a private key or notes')
            keys = public_keys(ROOT)
            release = verify((ROOT/FEED).read_bytes(), keys[1])
            if args.archives:
                actual = archives(args.archives, ROOT, release['version'], keys)
                if any(actual[k] != release[k] for k in PLATFORMS):
                    raise ValueError('软件清单与安装包不匹配')
        else:
            if not args.key or not args.notes:
                parser.error('Signing requires --key and --notes')
            release = publish(ROOT, args.version, args.notes, args.key, args.archives)
    except (OSError, ValueError, ElementTree.ParseError, zipfile.BadZipFile, plistlib.InvalidFileException) as e:
        parser.error(str(e))
    print('软件清单已验证' if args.verify else '已生成并核对 software/v1.json', release['version'])
    for system in PLATFORMS:
        print(system, release[system]['size'], release[system]['sha256'])


if __name__ == '__main__':
    main()
