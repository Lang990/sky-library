"""Data feed regression tests. No network access or changes to the real feed."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tools import feed


def sample():
    return {
        'catalog': {'works': [
            {'id': 'a', 'aliases': ['a1', 'a2'], 'title': '样本甲'},
            {'id': 'b', 'aliases': ['b1'], 'title': '样本乙'}],
            'newestWeek': '2026-w52', 'weekCount': 1},
        'reports': [{'id': '2026-w52', 'articles': [{'title': '样本甲'}]}],
        'lunar': [{'id': 'all', 'articles': []}, {'id': '2026-w51', 'articles': []}],
        'theses': {'works': [{'title': '样本乙'}], 'asOf': '2026'}
    }


class FeedTests(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.folder = Path(scratch.name)
        self.before = sample()
        self.manifest = feed.base_manifest(self.before)
        self.after = sample()
        self.after['catalog'].update(newestWeek='2026-w53', weekCount=2)
        self.after['catalog']['works'].insert(0, {'id': 'c', 'aliases': [], 'title': '样本丙'})
        self.after['reports'].insert(0, {'id': '2026-w53', 'articles': [{'title': '样本丙'}]})
        self.after['reports'][1]['articles'][0]['title'] = '甲的勘误'
        self.after['lunar'][0]['articles'].append({'title': '月闪'})
        self.after['theses']['asOf'] = '2026-12'

    def write(self, manifest, body):
        path = self.folder / (manifest['patches'][-1]['sha256'] + '.json')
        path.write_bytes(body)
        return path

    def replay(self, manifest):
        return feed.replay(self.before, manifest, self.folder)

    def test_asset_loader_reads_exact_json_only(self):
        for part, name in feed.GLOBALS.items():
            text = 'window.' + name + ' = ' + json.dumps(self.before[part]) + ';\n'
            (self.folder / (part+'-data.js')).write_text(text, encoding='utf-8')
        self.assertEqual(feed.read_snapshot(self.folder), self.before)
        for bad in ('[]; alert("oops")', '{"works":[],"works":[]}'):
            (self.folder / 'theses-data.js').write_text('window.SMALL_BODY_THESES = ' + bad + ';',
                                                      encoding='utf-8')
            with self.assertRaises(ValueError):
                feed.read_snapshot(self.folder)

    def test_no_patch_for_unchanged_data(self):
        self.assertEqual(feed.make_patch(self.before, sample(), self.manifest), (self.manifest, None))

    def test_incremental_replay_and_later_corrections(self):
        m1, body = feed.make_patch(self.before, self.after, self.manifest)
        self.assertEqual(m1['week'], '2026-w52')
        self.assertEqual(m1['count'], 2)
        self.assertEqual(m1['patches'][0]['added'], 1)
        self.assertNotIn('样本乙', body.decode())
        self.write(m1, body)
        self.assertEqual(self.replay(m1), self.after)
        latest = deepcopy(self.after)
        latest['catalog']['works'][1]['title'] += ' · 新版'
        latest['reports'][1]['articles'][0]['title'] += ' · 新版'
        m2, body = feed.make_patch(self.after, latest, m1)
        self.write(m2, body)
        self.assertEqual(m2['patches'][-1]['week'], '2026-w53')
        self.assertEqual(m2['patches'][-1]['changed'], 1)
        self.assertEqual(m2['patches'][-1]['added'], 0)
        self.assertEqual(self.replay(m2), latest)
        self.assertEqual(self.before, sample())
        self.assertEqual(len(m1['patches']), 1)
        self.assertEqual(self.manifest['patches'], [])
        with self.assertRaises(ValueError):
            feed.make_patch(self.before, latest, m1)

    def test_doi_upgrade_and_partial_alias_replacement(self):
        self.after['catalog']['works'][1].update(id='doi-key', aliases=['a2', 'new'])
        self.after['catalog']['coverage'] = {'editions': {'20261231': ['doi-key']}}
        original = deepcopy(self.after)
        kept = feed.retain_aliases(self.before, self.after)
        self.assertEqual(kept['catalog']['works'][1],
                         dict(id='a', aliases=['a1', 'a2', 'doi-key', 'new'], title='样本甲'))
        self.assertEqual(kept['catalog']['coverage']['editions']['20261231'], ['a'])
        self.assertEqual(self.after, original)
        manifest, body = feed.make_patch(self.before, self.after, self.manifest)
        self.write(manifest, body)
        self.assertEqual(self.replay(manifest), kept)
        self.assertIsNone(feed.make_patch(kept, self.after, manifest)[1])

    def test_index_movement_is_not_a_revision(self):
        self.before['catalog']['works'][0]['events'] = [{'role': 'formal', 'index': 1}]
        self.after['catalog']['works'][1]['events'] = [{'role': 'formal', 'index': 2}]
        self.manifest = feed.base_manifest(self.before)
        manifest, body = feed.make_patch(self.before, self.after, self.manifest)
        self.assertEqual(manifest['patches'][0]['changed'], 0)
        self.write(manifest, body)
        self.assertEqual(self.replay(manifest), self.after)

    def test_lost_or_ambiguous_keys_and_deleted_weeks(self):
        for op in ('deletion', 'merge', 'split', 'duplicate', 'weekly', 'lunar', 'theses'):
            candidate = deepcopy(self.after)
            works = candidate['catalog']['works']
            if op == 'deletion':
                works.pop()
            elif op == 'merge':
                works[1]['aliases'].append(works.pop()['id'])
            elif op == 'split':
                works[0]['aliases'].append(works[1]['aliases'].pop())
            elif op == 'duplicate':
                works[0]['aliases'].append('b1')
            elif op == 'weekly':
                candidate['reports'].pop()
                candidate['catalog']['weekCount'] -= 1
            elif op == 'lunar':
                candidate['lunar'].pop()
            else:
                candidate['theses']['works'].pop()
            with self.subTest(op=op), self.assertRaises(ValueError):
                feed.make_patch(self.before, candidate, self.manifest)

    def test_download_validation(self):
        manifest, body = feed.make_patch(self.before, self.after, self.manifest)
        with self.assertRaises(ValueError):
            self.replay(manifest)
        self.write(manifest, body[:-1] + b'0')
        with self.assertRaises(ValueError):
            self.replay(manifest)
        self.write(manifest, body)
        for key, wrong in [('seq', True), ('added', 0), ('week', '2024-w09'), ('after', {}),
                           ('count', 0), ('sha256', '../other')]:
            m = deepcopy(manifest)
            m['patches'][0][key] = wrong
            with self.subTest(field=key), self.assertRaises(ValueError):
                self.replay(m)
        self.assertEqual(self.before, sample())

    def test_malformed_ops_rejected_even_with_valid_digest(self):
        manifest, body = feed.make_patch(self.before, self.after, self.manifest)
        for op in [['set', ['constructor'], 'bad'], ['set', ['__proto__'], {}],
                   ['set', ['works', -1], {}], ['set', ['works', True], {}],
                   ['splice', ['works'], 0, 99, []], ['execute', [], '']]:
            decoded = json.loads(body)
            decoded['ops']['catalog'].append(op)
            changed = json.dumps(decoded).encode()
            m = deepcopy(manifest)
            m['patches'][0].update(sha256=sha256(changed).hexdigest(), bytes=len(changed))
            self.write(m, changed)
            with self.subTest(op=op), self.assertRaises(ValueError):
                self.replay(m)
        self.assertEqual(self.before, sample())

    def test_no_executable_links_or_markup(self):
        for url in ('javascript:void(0)', 'file:///private/notes.json', 'http://example.org/p',
                    'https://example.org/reader.js?download=yes',
                    'https://example.org/reader%2Emjs', 'https://user@example.org/p',
                    'https://127.0.0.1/session', '//example.org/script'):
            self.after['reports'][0]['articles'][0]['links'] = {'record': url}
            with self.subTest(url=url), self.assertRaises(ValueError):
                feed.make_patch(self.before, self.after, self.manifest)
        self.after['reports'][0]['articles'][0]['links'] = {'record': 'https://example.org/p'}
        for title in ('<script src="https://example.org/a.js"></script>', '<svg onload="example()">',
                      '<img src="https://example.org/x">', 'data:text/html,example'):
            self.after['reports'][0]['articles'][0]['title'] = title
            with self.subTest(title=title), self.assertRaises(ValueError):
                feed.make_patch(self.before, self.after, self.manifest)

    def test_unsafe_json(self):
        for value in [0.5, 2**53, -2**53, {'prototype': True}, {'__proto__': False}, {'constructor': 1}]:
            self.after['theses']['misc'] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                feed.hashes(self.after)


if __name__ == '__main__':
    unittest.main()
