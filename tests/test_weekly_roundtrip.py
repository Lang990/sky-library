"""Exercise a skipped week + correction across the Python and JS implementations."""
import copy
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from tools import feed, weekly_update as weekly


class WeeklyTransfer(unittest.TestCase):
    @unittest.skipUnless(shutil.which('node'), 'Install Node.js to test the complete reader')
    def test_offline_roundtrip(self):
        data = weekly.load_base()
        old = data['catalog']['works'][0]
        fresh = copy.deepcopy(data)
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            channel = folder/'test'
            channel.mkdir()
            path = channel/weekly.MANIFEST
            manifest = feed.base_manifest(data)
            path.write_text(json.dumps(manifest), encoding='utf8')
            self.assertFalse(weekly.prepare(data,data,fresh,manifest,channel,True))
            cat = fresh['catalog']
            cat['newestWeek'] = '2026-w53'
            cat['weekCount'] += 1
            test = dict(cat['works'][0], id='w'+'0'*32, aliases=[], title='Synthetic test record',
                        sources=['comet'], events=[dict(source='comet',week='2026-w53',index=0)])
            cat['works'].insert(0, test)
            cat['eventCount'] += 1
            fresh['reports'].insert(0, dict(id='2026-w53',articles=[dict(title=test['title'])]))
            # Simulate a record gaining a DOI. The next export chooses a new primary.
            cat['works'][1].update(id='w'+'1'*32,aliases=[old['id']],summary='第一批')
            weekly.prepare(data,data,fresh,manifest,channel,True)
            first = json.loads(path.read_bytes())
            self.assertEqual(first['patches'][0]['added'],1)
            self.assertEqual(first['patches'][0]['bytes'] < 50000,True)
            active = feed.replay(data,first,channel)
            self.assertEqual(active['catalog']['works'][1]['id'],old['id'])
            fresh['lunar'][0]['articles'][0]['summary']='月闪核对'
            fresh['theses']['works'][0]['summary']='学位论文核对'
            cat['works'][1]['summary']='第二批'
            weekly.prepare(data,active,fresh,first,channel,True)
            self.assertEqual(len(json.loads(path.read_bytes())['patches']),2)
            subprocess.run(['node','tests/week_transfer.js',str(channel)],
                           cwd=weekly.ROOT,timeout=100,check=True)


if __name__=='__main__':
    unittest.main()
