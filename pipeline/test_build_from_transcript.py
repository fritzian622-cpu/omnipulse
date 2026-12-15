"""Offline checks for written-transcript highlights. Run: python pipeline/test_build_from_transcript.py"""
from build_from_transcript import build, clean

RAW = """December 9, 2026   Chairman Warsh’s Press Conference   PRELIMINARY
CHAIRMAN WARSH. Good day. The dollar is up on a trade-
weighted basis. Inflation is too high.
Page 2 of 9
ENDA CURRAN. Is the Fed behind the curve?
CHAIRMAN WARSH. Well, I'd say they’re wrong. We take this job seriously.
"""
M = {"headline": "h", "summary": "s", "why_it_matters": "w", "score": 50, "topics": ["economy"], "assets": []}
SPEC = {"speaker_label": "CHAIRMAN WARSH", "video": {"id": "v", "speaker": "Warsh"}, "moments": [
    {**M, "quote": "The dollar is up on a trade-weighted basis."},   # spans a line break: kept
    {**M, "quote": "Is the Fed behind the curve?"},                    # a reporter's words: dropped
    {**M, "quote": "Inflation is very high."},                         # altered quote: dropped
    {**M, "quote": "Well, I'd say they’re wrong."},                    # second turn: kept
]}


def test_only_exact_speaker_quotes_survive():
    out = build(clean(RAW, "Chairman Warsh’s Press Conference"), SPEC)
    assert [h["quote"] for h in out] == [SPEC["moments"][0]["quote"], SPEC["moments"][3]["quote"]]
    assert all(h["t"] is None for h in out)  # no invented timestamps
    assert [l["text"] for l in out[0]["transcript"] if l["hit"]] == ["The dollar is up on a trade-weighted basis."]


if __name__ == "__main__":
    test_only_exact_speaker_quotes_survive()
    print("ok")
