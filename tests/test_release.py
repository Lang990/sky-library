"""Keep the weekly UI, both native builds and public downloads in sync."""
import json
from pathlib import Path
import re
import unittest
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]


def source(name):
    return (ROOT / name).read_text(encoding='utf-8')


class WeeklyReleaseTests(unittest.TestCase):
    def test_downloads_match_both_desktop_versions(self):
        version = ElementTree.fromstring(source('windows/SkyLibrary.csproj')).findtext('.//Version')
        self.assertRegex(version, r'^\d+\.\d+\.\d+$')
        self.assertIn('version="' + version + '.0"', source('windows/app.manifest'))
        for file in ('tools/build_reader.py', 'tools/package.py'):
            self.assertIn('VERSION = "' + version + '"', source(file).replace("'", '"'))
        for file in ('tools/mac/Scholar.inc', 'windows/Scholar.cs'):
            self.assertIn('SkyLibrary/' + version, source(file))
        for file in ('boot.js', 'scholar.js', 'index.html'):
            self.assertEqual(set(re.findall(r'sky-([0-9]+[.][0-9]+[.][0-9]+)', source(file))), {version})
        workflow = source('.github/workflows/preview.yml')
        self.assertIn('gh release create v' + version + ' ', workflow)
        self.assertIn('releases/' + version + '.md', workflow)
        self.assertTrue((ROOT / 'releases' / (version + '.md')).is_file())
        self.assertIn('v' + version, source('docs/start.txt').splitlines()[0])
        for system in ('Windows-x64', 'macOS-universal', 'Portable'):
            self.assertIn(f'releases/download/v{version}/SkyLibrary-{version}-{system}.zip', source('README.md'))

    def test_weekly_components_reach_all_packages(self):
        assets = set(json.loads(source('tools/reader-assets.json')))
        references = set(re.findall(r'(?:src|href)="[.]/((?:weekly|scholar)[\w-]*[.](?:css|js))', source('index.html')))
        expected = {p.name for p in ROOT.iterdir() if p.name.startswith(('weekly', 'scholar'))
                    and p.suffix in ('.css', '.js')}
        self.assertIn('weekly.js', expected)
        self.assertEqual(references, expected)
        self.assertFalse(expected - assets)
        self.assertFalse(any(x.startswith('private-') for x in assets))
