"""Add highlights from an official written transcript (e.g. a Fed press conference PDF) when captions are blocked.

    pdftotext -layout transcript.pdf t.txt
    python pipeline/build_from_transcript.py t.txt pipeline/moments/fomc-20261209.json

The moments file holds the video record and hand- or AI-picked moments. Each quote must appear exactly,
word for word, inside a turn spoken by `speaker_label`; anything else is dropped, never repaired.
Written transcripts carry no time marks, so highlights get t = null rather than a guessed timestamp.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_highlights import merge, OUT  # noqa: E402

SENT = re.compile(r"(?<=[.?!])\s+(?=[A-Z“\"])")


def clean(raw: str, header: str) -> str:
    lines = [l for l in raw.splitlines() if l.strip() and header not in l and not re.match(r"\s*Page \d+ of \d+", l)]
    text = "\n".join(l.strip() for l in lines)
    text = re.sub(r"(\w)-\n(\w)", r"\1-\2", text)  # line-end hyphen in a compound word: keep it
    return re.sub(r"\s+", " ", text)


def turns(text: str) -> list:
    """[(LABEL, words)] split on all-caps speaker labels such as 'CHAIRMAN WARSH.'"""
    parts = re.split(r"(?:^|\s)([A-Z][A-Z’'.-]+(?: [A-Z][A-Z’'.-]+)+)\. ", text)
    return list(zip(parts[1::2], parts[2::2]))


def excerpt(turn: str, quote: str, around: int = 2) -> list:
    """The quote's sentences plus `around` sentences each side, marking the quoted ones."""
    sents, spans, pos = SENT.split(turn), [], 0
    for s in sents:
        p = turn.index(s, pos)
        spans.append((p, p + len(s)))
        pos = p + len(s)
    a = turn.index(quote)
    z = a + len(quote)
    hits = [j for j, (p, q) in enumerate(spans) if p < z and q > a]
    lo, hi = max(0, hits[0] - around), min(len(sents), hits[-1] + around + 1)
    return [{"t": None, "text": sents[j], "hit": j in hits} for j in range(lo, hi)]


def build(text: str, spec: dict) -> list:
    own = [w for label, w in turns(text) if label == spec["speaker_label"]]
    out, dropped = [], 0
    for n, m in enumerate(spec["moments"]):
        turn = next((w for w in own if m["quote"] in w), None)
        if not turn:
            dropped += 1
            print("dropped (not found in the speaker's own words):", m["quote"][:70])
            continue
        out.append({"id": f"{spec['video']['id']}-q{n}", "video_id": spec["video"]["id"], "speaker": spec["video"]["speaker"],
                    **{k: m[k] for k in ("headline", "quote", "summary", "why_it_matters", "score", "topics", "assets")},
                    "t": None, "transcript": excerpt(turn, m["quote"])})
    print(f"kept {len(out)} highlights, dropped {dropped}")
    return out


if __name__ == "__main__":
    spec = json.loads(Path(sys.argv[2]).read_text())
    text = clean(Path(sys.argv[1]).read_text(), spec["header"])
    hl = build(text, spec)
    if hl:
        merge(spec["video"], hl, OUT)
