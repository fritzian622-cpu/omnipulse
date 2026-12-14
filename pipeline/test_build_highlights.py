"""Offline checks for the quote-verification step. Run: python -m pytest pipeline  (or python pipeline/test_build_highlights.py)"""
import json
import tempfile
from pathlib import Path

from build_highlights import Moment, build, chunk, locate, merge

# Real caption lines from youtube.com/watch?v=QYLVFhcx5Pc (Powell, FOMC, 2018-03-21).
SEGS = [
    {"t": 0.0, "text": "As you already know, we decided today to"},
    {"t": 2.04, "text": "raise the target rate for the federal"},
    {"t": 3.52, "text": "funds rate by 1/4 percentage point."},
    {"t": 6.0, "text": "Several factors are supporting the"},
    {"t": 7.56, "text": "outlook. Fiscal policy has become more"},
    {"t": 50.0, "text": "a later passage"},
]
INFO = {"id": "QYLVFhcx5Pc"}


def moment(**kw):
    base = dict(chunk_id=0, quote="", by_named_speaker=True, headline="h", summary="s",
                why_it_matters="w", score=80, topics=["economy"], assets=[])
    return Moment(**{**base, **kw})


def test_locate_spans_caption_lines_and_ignores_case_and_punctuation():
    assert locate("we decided today to raise the target rate", SEGS) == 0
    assert locate("Fiscal policy has become more", SEGS) == 4
    assert locate("funds rate by 1/4 percentage point", SEGS) == 2


def test_locate_rejects_invented_or_paraphrased_quotes():
    assert locate("we cut rates by half a point", SEGS) is None
    assert locate("", SEGS) is None


def test_build_keeps_verified_and_drops_the_rest():
    moments = [
        moment(quote="raise the target rate for the federal funds rate"),
        moment(quote="rates will fall next month"),                 # not in transcript
        moment(quote="Several factors", by_named_speaker=False),     # a reporter
        moment(chunk_id=9, quote="a later passage"),                 # bad chunk id
    ]
    out = build(INFO, SEGS, "Jerome Powell", moments)
    assert len(out) == 1 and out[0]["t"] == 2 and out[0]["id"] == "QYLVFhcx5Pc-2"
    assert len(chunk(SEGS)) == 2


def test_merge_replaces_same_video():
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "h.json"
        merge({"id": "a"}, [{"video_id": "a", "x": 1}], p)
        merge({"id": "a"}, [{"video_id": "a", "x": 2}], p)
        data = json.loads(p.read_text())
        assert data["highlights"] == [{"video_id": "a", "x": 2}] and len(data["videos"]) == 1


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("ok")
