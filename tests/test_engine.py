"""CLI boundaries, privacy and integrity tests. All writes stay in temporary folders."""
import contextlib
import datetime as dt
import io
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import urllib.error

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cometbot as cb
from tools import library_backups, reviewed, write_lock


def card(**kwargs):
    record = dict(title="Example comet observation", zhTitle="示例彗星观测", authors="Demo",
                  journal="Example Archive", date="2026-01-02", category="core",
                  publicationType="preprint", arxivId="2601.00001", abstract="演示摘要",
                  summary="演示总结", tags=["演示"], innovation=["演示研究方法"])
    record.update(kwargs)
    return record


def sample(*articles, monday="2025-12-29"):
    return dict(weekStart=monday, articles=list(articles))


class EngineTests(unittest.TestCase):
    def setUp(self):
        sandbox = TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name).resolve() / "example 库"
        self.root.mkdir()
        self.data = self.root / "data" / "reports.json"
        self.data.parent.mkdir()
        self.data.write_bytes(b"[]\n")

    def test_default_timezone_works_without_iana_database(self):
        args = cb.make_parser().parse_args(["collect", "--run-date", "2026-01-05"])
        with patch.object(cb, "ZoneInfo", side_effect=cb.ZoneInfoNotFoundError):
            self.assertEqual(cb.week_range(args), (dt.date(2025, 12, 29), dt.date(2026, 1, 4)))
            self.assertEqual(cb.timezone_for(cb.DEFAULT_TIMEZONE).utcoffset(None), dt.timedelta(hours=8))
            self.assertEqual(cb.timezone_for("UTC"), dt.timezone.utc)
            with self.assertRaises(ValueError):
                cb.timezone_for("No/Zone")
        for dates in [["--start", "2025-12-29"],
                      ["--start", "2026-01-02", "--end", "2026-01-05"]]:
            with self.assertRaises(ValueError):
                cb.week_range(cb.make_parser().parse_args(["collect", *dates]))

    def test_collect_is_not_publication(self):
        output = self.root / "drafts" / "draft.json"
        args = cb.make_parser().parse_args(["collect", "--output", str(output), "--run-date", "2026-01-05"])
        with patch.object(cb, "ROOT", self.root), patch.object(cb, "load_reports", return_value=[]), \
                patch.object(cb, "collect_papers", return_value=([card()], {})) as fetch, \
                patch.object(cb, "publish") as publish, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cb.collect_command(args), 0)
            payload = json.loads(output.read_bytes())
            self.assertEqual(payload["dateRange"]["start"], "2025-12-29")
            self.assertEqual(len(payload["weekEventsAfterHistoryDiff"]), 1)
            with self.assertRaises(ValueError):
                reviewed.preview(payload, [])
            for target in [self.data, output, self.data.parent / "new.json"]:
                args.output = str(target)
                with self.assertRaises(ValueError):
                    cb.collect_command(args)
            fetch.assert_called_once()
            publish.assert_not_called()
        self.assertEqual(self.data.read_bytes(), b"[]\n")

    def test_ads_header_does_not_follow_redirects_or_leak_in_error(self):
        message = b"sensitive"
        failure = urllib.error.HTTPError("https://example.org", 500, "", {}, io.BytesIO(message))
        with patch.object(cb.urllib.request, "urlopen", side_effect=failure) as fetch:
            with self.assertRaises(RuntimeError) as result:
                cb.request_json("https://example.org", {"Authorization": "sensitive"})
        self.assertNotIn("sensitive", str(result.exception))
        request = fetch.call_args.args[0]
        self.assertNotIn("Authorization", request.headers)
        self.assertIn("Authorization", request.unredirected_hdrs)

    @patch.object(cb.time, "sleep")
    def test_rate_limits_do_not_trigger_further_requests(self, _):
        day = dt.date(2025, 12, 29)
        for historical in (False, True):
            audit = {}
            with patch.object(cb, "request_text_retry", side_effect=RuntimeError("HTTP 429")) as fetch:
                if historical:
                    cb.fetch_arxiv_historical_submissions(day, day, [], audit)
                else:
                    cb.fetch_arxiv(day, day, 10, [], audit)
            fetch.assert_called_once()
            self.assertGreater(audit["arxiv"]["deferredQueries"], 0)
        with patch.object(cb, "request_json_retry", side_effect=RuntimeError("HTTP 429")) as fetch:
            audit = {}
            cb.verify_candidate_dois([{"doi": "10.1234/example"}, {"doi": "10.1234/example2"}], [], audit)
            fetch.assert_called_once()
            self.assertEqual(audit["doiVerification"]["deferred"], ["10.1234/example2"])

    def test_editorial_gate_and_version_merge(self):
        first, count = reviewed.preview(sample(card()), [])
        self.assertEqual((first[0]["id"], count), ("2026-w01", 1))
        rerun, count = reviewed.preview(sample(card()), first)
        self.assertEqual((rerun, count), (first, 0))
        later = card(publicationType="journal-article", date="2026-01-08", doi="10.1234/example")
        updated, count = reviewed.preview(sample(later, monday="2026-01-05"), first)
        self.assertEqual((len(updated), count), (2, 1))
        self.assertEqual(updated[1]["articles"][0]["doi"], "10.1234/example")
        self.assertEqual(updated[0]["articles"][0]["sourceEvents"][0]["kind"], "formal")
        self.assertFalse(first[0]["articles"][0].get("doi"))
        for bad in [dict(date="2026-01"), dict(date="2026-01-06"), dict(datePrecision="month"),
                    dict(arxivId="2601.00001v2"), dict(sourceAbstract="private"),
                    dict(innovation=[]), dict(recordUrl="file:///tmp/test")]:
            with self.assertRaises(ValueError):
                reviewed.preview(sample(card(**bad)), [])

    def test_import_preview_is_read_only(self):
        path = self.root / "review.json"
        path.write_text(json.dumps(sample(card())), encoding="utf-8")
        with patch.object(cb, "load_reports", return_value=[]), patch.object(cb, "publish") as publish, \
                contextlib.redirect_stdout(io.StringIO()):
            reviewed.import_week(path, False)
            publish.assert_not_called()
            reviewed.import_week(path, True)
            publish.assert_called_once()

    def test_no_other_writer_and_no_stale_lock_after_failure(self):
        with write_lock.exclusive_writer(self.root, timeout=0):
            with self.assertRaises(RuntimeError):
                with write_lock.exclusive_writer(self.root, timeout=0):
                    self.fail("Concurrent lock granted")
        with write_lock.exclusive_writer(self.root, timeout=0):
            self.assertTrue(self.data.exists())

    def test_failed_publish_restores_previous_files(self):
        import library_catalog, lunar, theses
        reader = self.root / "reports-data.js"
        reader.write_bytes(b"old")
        def broken():
            self.data.write_bytes(b"changed")
            reader.write_bytes(b"partial")
            lunar.OUTPUT.write_bytes(b"new")
            raise ValueError("failed validation")

        with patch.object(cb, "REPORTS_JS_PATH", reader), patch.object(cb, "DATA_PATH", self.data), \
                patch.object(cb, "ROOT", self.root), patch.object(cb, "save_reports"), \
                patch.object(lunar, "OUTPUT", self.root / "lunar-data.js"), \
                patch.object(theses, "OUTPUT", self.root / "theses-data.js"), \
                patch.object(theses, "build", side_effect=broken), self.assertRaises(ValueError):
            cb.publish([])
        self.assertEqual(self.data.read_bytes(), b"[]\n")
        self.assertEqual(reader.read_bytes(), b"old")
        self.assertFalse((self.root / "lunar-data.js").exists())

    def test_restore_and_incremental_retention(self):
        (self.root / ".env").write_text("private", encoding="utf-8")
        for number in range(1, 6):
            self.data.write_bytes(json.dumps([number]).encode())
            version = library_backups.checkpoint(self.root, "test")
            self.assertEqual(number, version)
            self.assertEqual(library_backups.checkpoint(self.root, "same"), version)
        self.assertEqual(library_backups.verify(self.root), 5)
        self.assertEqual(len(list((self.root / library_backups.STORE).glob("full-*.zip"))), 3)
        restored = library_backups.restore(self.root, 1, self.root.parent / "restored")
        self.assertFalse((restored / ".env").exists())
        self.assertEqual(json.loads((restored / "data/reports.json").read_bytes()), [1])
        self.assertEqual(json.loads(self.data.read_bytes()), [5])


if __name__ == "__main__":
    unittest.main()
