"""Checks for the public bibliography format, independent of a private library."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools import export_public as ep


class PublicExportTests(unittest.TestCase):
    def sample(self):
        return {
            'title': 'An example of a comet', 'zhTitle': '示例彗星',
            'abstract': 'This is the abstract in the publication.',
            'sourceAbstract': 'This is the abstract in the publication.',
            'summary': '比较两次观测。', 'tags': ['彗星'],
            'innovation': ['采用两个滤光片。'], 'sources': ['arXiv'],
            'notes': 'private annotation',
            'links': {'ads': 'https://ui.adsabs.harvard.edu/search/q=private',
                      'arxiv': 'https://arxiv.org/search/?query=private',
                      'original': 'https://example.org/paper?read=123&tracking=private',
                      'irrelevant': 'https://example.org/private'},
            'sourceEvents': [{'kind': 'arxiv', 'date': '2024-06-05', 'request': 'private'}],
            'currentPublicationMetadata': {'published': {'date': '2024', 'precision': 'year',
                                                          'source': 'private'}},
        }

    def test_whitelist_applies_to_nested_fields_and_search_links(self):
        record = ep.work(self.sample(), 'reports')
        self.assertNotIn('private', json.dumps(record))
        self.assertNotIn('This is the abstract', json.dumps(record))
        self.assertNotIn('sourceAbstract', record)
        self.assertEqual(record['links']['original'], 'https://example.org/paper?read=123')
        self.assertEqual(record['currentPublicationMetadata']['published'],
                         {'date': '2024', 'precision': 'year'})
        self.assertEqual(record['summary'], '比较两次观测。')
        self.assertEqual(record['sourceEvents'], [{'kind': 'arxiv', 'date': '2024-06-05'}])

    def test_source_prose_is_not_an_editorial_note(self):
        excerpt = '这段内容用于验证导出时不会把原始摘要当作中文导读保存到分享包里。'
        row = self.sample()
        row.update(sourceAbstract=excerpt, abstract='文中提到' + excerpt,
                   summary=excerpt, innovation=[excerpt, '保留这条独立导读。'])
        public = ep.editorial(row)
        self.assertNotIn(excerpt, json.dumps(public, ensure_ascii=False))
        self.assertEqual(public['innovation'], ['保留这条独立导读。'])
        with self.assertRaises(ValueError):
            ep.work(dict(row, journal={'raw': 'private'}), 'reports')

    def test_links(self):
        self.assertEqual(ep.public_url('https://example.org/metadata?session_no=23&trace=private#page=2'),
                         'https://example.org/metadata?session_no=23#page=2')
        self.assertEqual(ep.public_url('https://example.org/paper?unknown=private'), 'https://example.org/paper')
        for url in ('file:///docs/notes', 'https://name@example.org/paper',
                    'https://127.0.0.1:4100/', 'https://localhost/paper', 'javascript:example()'):
            self.assertFalse(ep.public_url(url), url)

    def test_archive_integrity(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            src = root/'data'
            src.mkdir()
            (src/'reports.json').write_text('[]', encoding='utf8')
            for name in ('lunar', 'theses', 'periods'):
                source = {'works': [], 'categories': [], 'unrelated': 'private'}
                (src/(name+'.json')).write_text(json.dumps(source), encoding='utf8')
            (src/'coverage-evidence.json').write_text(json.dumps({
                'leads': ['private'], 'editions': {'20260101': ['w'+'1'*32, 'private']}}), encoding='utf8')
            with self.assertRaises(ValueError):
                ep.export(root, src)
            dest = root/'snapshot'
            ep.export(root, dest)
            with self.assertRaises(ValueError):
                ep.export(root, dest)
            for file in dest.glob('*.json'):
                self.assertNotIn('private', file.read_text(encoding='utf8'))
            self.assertEqual(json.loads((dest/'coverage-evidence.json').read_text(encoding='utf8')),
                             {'editions': {'20260101': ['w'+'1'*32]}})

    def test_shipped_bibliography_contains_no_search_logs(self):
        blocked = {'sourceAbstract', 'searchAudit', 'editorialSources', 'discoveryRoutes',
                   'matchedQueries', 'reverseRechecks', 'completenessReviews', 'userNotes',
                   'relevanceReasons', 'metadataRetrievedAt', 'leads', 'queueInfo'}

        def reject_private_fields(obj):
            found = blocked.intersection(obj)
            if found:
                self.fail('Unexpected export fields ' + repr(found))
            return obj

        for name in (*ep.FILES, 'coverage-evidence'):
            source = ROOT/'data'/(name+'.json')
            if name == 'coverage-evidence' and not source.exists():
                continue
            body = source.read_text(encoding='utf8')
            if ep.PRIVATE.search(body):
                self.fail('Check possible private content in ' + name)
            json.loads(body, object_hook=reject_private_fields)


if __name__ == '__main__':
    unittest.main()
