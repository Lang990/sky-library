"""Exercise desktop release signing without user data, network calls or the real signing key."""
from hashlib import sha256
import json
from pathlib import Path
import plistlib
import shutil
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from tools import software_release as sr


class FeedFormatTests(unittest.TestCase):
    def test_versions(self):
        self.assertLess(sr.version_number('0.3.9'), sr.version_number('0.3.10'))
        for invalid in ('v1.0.0', '01.2.3', '1.0.1-beta', '0.3.4/../', '1.2', '10000.1.0', '１.2.3'):
            with self.assertRaises(ValueError):
                sr.version_number(invalid)

    def test_denied_redirects(self):
        for url in ('http://github.com/x', 'https://github.com@example.org/a', 'file:///tmp/package',
                    'https://github.com.bad.invalid/a'):
            with self.assertRaises(ValueError):
                sr.ReleaseRedirects().redirect_request(None, None, 302, '', None, url)


@unittest.skipUnless(shutil.which('openssl'), 'OpenSSL CLI required to sign desktop feeds')
class SignedFeedTests(unittest.TestCase):
    def test_public_keys_and_desktop_fixture(self):
        keys = sr.public_keys(sr.ROOT)
        fixture = sr.ROOT/'tests/fixtures/software-0.3.2.json'
        self.assertEqual(sr.verify(fixture.read_bytes(), keys[1])['version'], '0.3.2')
        # The first release is built before its artifacts are available to sign.
        manifest = sr.ROOT/sr.FEED
        if manifest.exists():
            sr.verify(manifest.read_bytes(), keys[1])

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        work = Path(directory.name)
        self.root, self.downloads, self.key = work/'source', work/'downloads', work/'fixture.pem'
        tools = self.root/'tools'
        tools.mkdir(parents=True)
        self.downloads.mkdir()
        self.generate_key(self.key)
        self.der = sr.openssl('rsa', '-in', self.key, '-RSAPublicKey_out', '-outform', 'DER')
        (tools/'update-public.b64').write_text(sr.encode(self.der), encoding='ascii')
        info = sr.openssl('rsa', '-in', self.key, '-modulus', '-noout')
        self.modulus = sr.encode(bytes.fromhex(info.decode().split('=')[1]))
        xml = f'<RSAKeyValue><Modulus>{self.modulus}</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>'
        (tools/'update-public.xml').write_text(xml, encoding='ascii')
        (tools/'reader-assets.json').write_text('["index.html","lunar-data.js"]', encoding='ascii')
        (self.root/'index.html').write_bytes(b'<html>sky</html>')
        (self.root/'docs').mkdir()
        for name in sr.SHARED.values():
            (self.root/name).write_bytes(b'Example')
        self.feed = self.root/sr.FEED

    @staticmethod
    def generate_key(path):
        subprocess.run(['openssl', 'genrsa', '-out', str(path), '2048'], check=True, capture_output=True)

    def make_archives(self, version='0.3.3', *, mac_version=None, windows_key=None, extra=False):
        checks = []
        for system in sr.PLATFORMS:
            name = sr.package_name(version, system)
            path = self.downloads/name
            prefix = path.stem + '/'
            files = {n: b'Example' for n in sr.SHARED}
            assets = {'index.html': b'<html>sky</html>', 'lunar-data.js': b'one\ntwo'}
            if system == 'macos':
                files.update(dict.fromkeys(sr.MAC_FILES, b'mac'))
                files[sr.MAC+'MacOS/SkyLibrary'] = struct.pack('>III16xI16x', 0xcafebabe, 2, 0x01000007, 0x0100000c)
                files[sr.MAC+'Info.plist'] = plistlib.dumps(dict(
                    CFBundleIdentifier='org.skylibrary.reader',
                    CFBundleShortVersionString=mac_version or version, ReaderUpdateKey=self.der,
                    ReaderAssetHashes={k: sha256(v).digest() for k, v in assets.items()}))
                library = sr.MAC+'Resources/Library/'
            else:
                files.update(dict.fromkeys(sr.WINDOWS_FILES, b'win'))
                files['SkyLibrary.exe'] = (struct.pack('<2s58xI', b'MZ', 64) + b'PE\0\0\x64\x86'
                                           + (windows_key or self.modulus.encode('ascii'))
                                           + (version + '.0\0').encode('utf-16le'))
                library = 'Library/'
                assets['lunar-data.js'] = b'one\r\ntwo'
                if extra:
                    files['../outside.txt'] = b'extra path'
            files.update({library+k: v for k, v in assets.items()})
            with zipfile.ZipFile(path, 'w') as archive:
                for key, data in files.items():
                    item = zipfile.ZipInfo(prefix+key)
                    item.external_attr = 0o100755 << 16
                    archive.writestr(item, data)
            checks.append(sha256(path.read_bytes()).hexdigest() + '  ' + name + '\n')
        (self.downloads/'SHA256SUMS.txt').write_bytes(''.join(checks).encode('ascii'))

    def sign(self, version='0.3.3', key=None):
        return sr.publish(self.root, version, '更新说明', key or self.key, self.downloads)

    def test_publish_verify_and_monotone_upgrade(self):
        self.make_archives('0.3.9')
        first = self.sign('0.3.9')
        pem = sr.public_keys(self.root)[1]
        saved = self.feed.read_bytes()
        self.assertEqual(sr.verify(saved, pem), first)
        for bad_version in ('0.3.9', '0.3.8'):
            with self.assertRaisesRegex(ValueError, '必须高于'):
                self.sign(bad_version)
        self.assertEqual(saved, self.feed.read_bytes())
        self.make_archives('0.3.10')
        with patch.object(sr.os, 'replace', side_effect=OSError('disk full')):
            with self.assertRaises(OSError):
                self.sign('0.3.10')
        self.assertEqual(saved, self.feed.read_bytes())
        self.sign('0.3.10')
        self.assertEqual(sr.verify(self.feed.read_bytes(), pem)['version'], '0.3.10')

    def test_tampered_signed_data_never_replaces_existing_feed(self):
        self.make_archives()
        self.sign()
        envelope = json.loads(self.feed.read_bytes())
        payload = sr.decode(envelope['payload']).replace(b'0.3.3', b'0.3.4')
        envelope['payload'] = sr.encode(payload)
        bad = json.dumps(envelope).encode('ascii')
        self.feed.write_bytes(bad)
        with self.assertRaises(ValueError):
            self.sign('0.3.5')
        self.assertEqual(self.feed.read_bytes(), bad)

    def test_bad_key_or_bundle(self):
        self.make_archives()
        wrong = self.key.with_name('untrusted.pem')
        self.generate_key(wrong)
        with self.assertRaisesRegex(ValueError, '不匹配'):
            self.sign(key=wrong)
        with self.assertRaisesRegex(ValueError, '仓库外'):
            self.sign(key=self.root/'LICENSE')
        path = self.downloads/sr.package_name('0.3.3', 'windows')
        path.write_bytes(path.read_bytes()+b'changed')
        with self.assertRaisesRegex(ValueError, 'SHA256SUMS'):
            self.sign()
        for arguments in ({'mac_version': '0.3.2'}, {'windows_key': b'other'}, {'extra': True}):
            self.make_archives(**arguments)
            with self.assertRaises(ValueError):
                self.sign()
        self.assertFalse(self.feed.exists())
