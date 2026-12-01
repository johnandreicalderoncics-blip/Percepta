from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path


_SCRIPT_PATH = Path(__file__).parents[1] / "scripts" / "fill_rate_report.py"
_SPEC = spec_from_file_location("fill_rate_report", _SCRIPT_PATH)
_MODULE = module_from_spec(_SPEC)
_SPEC.loader.exec_module(_MODULE)


def test_effective_snapshots_prefers_latest_append_only_refresh():
    runs = [{"run_id": "run-1", "sample_size": 100}]
    history = [
        {
            "run_id": "run-1",
            "category_id": "hashtag-id",
            "value": "old",
            "count": 8,
            "rank": 1,
        }
    ]
    refreshes = [
        {
            "run_id": "run-1",
            "refresh_id": "refresh-old",
            "sample_size": 100,
            "refreshed_at": "2026-12-01T10:00:00+00:00",
        },
        {
            "run_id": "run-1",
            "refresh_id": "refresh-new",
            "sample_size": 100,
            "refreshed_at": "2026-12-01T11:00:00+00:00",
        },
    ]
    refresh_rows = [
        {
            "refresh_id": "refresh-old",
            "category_id": "hashtag-id",
            "value": "older",
            "frequency": 7,
            "rank": 1,
        },
        {
            "refresh_id": "refresh-new",
            "category_id": "hashtag-id",
            "value": "newest",
            "frequency": 3,
            "rank": 1,
        },
    ]

    snapshot = _MODULE.effective_snapshots(
        runs, history, refreshes, refresh_rows
    )["run-1"]

    assert snapshot["sample_size"] == 100
    assert snapshot["rows"] == [
        {
            "category_id": "hashtag-id",
            "value": "newest",
            "count": 3,
            "rank": 1,
        }
    ]


def test_effective_snapshots_uses_history_without_a_refresh():
    history_row = {
        "run_id": "run-1",
        "category_id": "keyword-id",
        "value": "craft",
        "count": 4,
        "rank": 1,
    }

    snapshot = _MODULE.effective_snapshots(
        [{"run_id": "run-1", "sample_size": 100}],
        [history_row],
        [],
        [],
    )["run-1"]

    assert snapshot == {"sample_size": 100, "rows": [history_row]}
