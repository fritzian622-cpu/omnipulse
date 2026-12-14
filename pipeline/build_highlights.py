"""Turn one public speech video into scored, timestamped highlights for the OmniPulse feed.

    python pipeline/build_highlights.py URL --speaker "Jerome Powell" [--tier official|news|other]

1. yt-dlp reads the video's metadata and its captions (uploaded captions preferred over auto captions).
2. Claude picks market-relevant moments and must copy each quote verbatim from the transcript.
3. Every quote is checked against the transcript; one that is not found is dropped, never repaired.
4. Results are merged into data/highlights.json (earlier entries for the same video are replaced).

Nothing is downloaded but captions: highlights play through the source's own embed or a
timestamped link, so no clip is ever cut from the video.
"""
import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Literal

import anthropic
import yt_dlp
from pydantic import BaseModel, Field

OUT = Path(__file__).resolve().parent.parent / "data" / "highlights.json"
CHUNK_SECONDS = 45
Topic = Literal["crypto", "stocks", "economy", "policy", "regulation"]


class Moment(BaseModel):
    chunk_id: int = Field(description="id of the transcript chunk the quote is in")
    quote: str = Field(description="exact words copied from that chunk, 1-3 sentences")
    by_named_speaker: bool = Field(description="false if the words are a reporter, host or anyone else")
    headline: str = Field(description="neutral headline, max 12 words, no hype")
    summary: str = Field(description="one plain-English sentence on what was said")
    why_it_matters: str = Field(description="2-3 neutral sentences on the possible market relevance")
    score: int = Field(ge=1, le=100, description="importance to markets, economy or policy")
    topics: List[Topic]
    assets: List[str] = Field(description="tickers or assets named or clearly implied by the quote; empty if none")


class Moments(BaseModel):
    moments: List[Moment]


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s%$.]", "", text.lower())).strip()


def parse_json3(raw: dict) -> list:
    segs = []
    for ev in raw.get("events", []):
        text = "".join(s.get("utf8", "") for s in ev.get("segs") or []).replace("\n", " ").strip()
        if text:
            segs.append({"t": ev["tStartMs"] / 1000, "text": text})
    return segs


def chunk(segs: list) -> list:
    chunks = []
    for s in segs:
        if not chunks or s["t"] - chunks[-1][0]["t"] >= CHUNK_SECONDS:
            chunks.append([])
        chunks[-1].append(s)
    return chunks


def locate(quote: str, segs: list):
    """Return the segment index where the quote starts, or None if the quote is not in the transcript."""
    q = norm(quote)
    if not q:
        return None
    parts, starts, pos = [], [], 0
    for s in segs:
        n = norm(s["text"])
        starts.append(pos)
        parts.append(n)
        pos += len(n) + 1
    at = " ".join(parts).find(q)
    if at < 0:
        return None
    return max(i for i, p in enumerate(starts) if p <= at)


def fetch(url: str, browser: str = None):
    opts = {"quiet": True, "skip_download": True}
    if browser:  # yt-dlp's documented fix for "Sign in to confirm you're not a bot"
        opts["cookiesfrombrowser"] = (browser,)
    with yt_dlp.YoutubeDL(opts) as ydl:
        try:
            info = ydl.extract_info(url, download=False)
        except yt_dlp.utils.DownloadError as e:
            sys.exit(f"Could not read the video: {e}\nIf YouTube asks to confirm you're not a bot, add --cookies-from-browser chrome (or firefox, edge, safari).")
        tracks = (info.get("subtitles") or {}).get("en") or (info.get("automatic_captions") or {}).get("en") or []
        j3 = next((t for t in tracks if t.get("ext") == "json3"), None)
        try:
            raw = json.loads(ydl.urlopen(j3["url"]).read()) if j3 else None
        except Exception as e:
            print(f"yt-dlp caption download failed ({e}); trying youtube-transcript-api")
            raw = None
    if raw:
        return info, parse_json3(raw), "uploaded" if (info.get("subtitles") or {}).get("en") else "automatic"
    return info, *fallback_captions(info["id"])


def fallback_captions(video_id: str):
    """Second caption source: github.com/jdepoix/youtube-transcript-api."""
    from youtube_transcript_api import YouTubeTranscriptApi
    try:
        t = YouTubeTranscriptApi().fetch(video_id, languages=["en", "en-US", "en-GB"])
    except Exception as e:
        sys.exit(f"No English captions available ({type(e).__name__}). Audio transcription is not set up, so nothing was written.")
    segs = [{"t": s.start, "text": s.text.replace("\n", " ").strip()} for s in t.snippets if s.text.strip()]
    return segs, "automatic" if t.is_generated else "uploaded"


def ask_claude(speaker: str, title: str, chunks: list) -> list:
    transcript = "\n\n".join(
        f"[chunk {i} @ {int(c[0]['t'])}s]\n" + " ".join(s["text"] for s in c) for i, c in enumerate(chunks)
    )
    prompt = f"""This is the caption transcript of "{title}". The named speaker is {speaker}.

Pick only the moments where {speaker} says something genuinely important for financial markets, the economy,
companies or stocks, cryptocurrency, regulation or major public policy. Skip greetings, procedure, repetition,
and anything said by a reporter or host. Do not raise a score because a famous name or keyword appears;
score the substance (new information, a policy signal, a forecast, a commitment). Most speeches have only a few.

Copy each quote exactly as it appears in its chunk. Do not fix grammar, join chunks, or paraphrase.
Keep the headline, summary and why_it_matters neutral, and never present your interpretation as the speaker's words.

<transcript>
{transcript}
</transcript>"""
    client = anthropic.Anthropic()
    with client.messages.stream(
        model="claude-opus-5-5",
        max_tokens=64000,
        output_config={"effort": "high", "format": {"type": "json_schema", "schema": Moments.model_json_schema()}},
        messages=[{"role": "user", "content": prompt}],
    ) as stream:
        msg = stream.get_final_message()
    if msg.stop_reason != "end_turn":
        sys.exit(f"Claude stopped early ({msg.stop_reason}); nothing was written.")
    text = next(b.text for b in msg.content if b.type == "text")
    return Moments.model_validate_json(text).moments


def build(info: dict, segs: list, speaker: str, moments: list) -> list:
    chunks = chunk(segs)
    out, dropped = [], 0
    for m in moments:
        if not m.by_named_speaker or not 0 <= m.chunk_id < len(chunks):
            dropped += 1
            continue
        c = chunks[m.chunk_id]
        i = locate(m.quote, c)
        if i is None:  # quote not in the transcript: drop, never invent
            dropped += 1
            continue
        out.append({
            "id": f"{info['id']}-{int(c[i]['t'])}",
            "video_id": info["id"],
            "speaker": speaker,
            "headline": m.headline,
            "quote": m.quote,
            "summary": m.summary,
            "why_it_matters": m.why_it_matters,
            "score": m.score,
            "topics": m.topics,
            "assets": m.assets,
            "t": int(c[i]["t"]),
            "transcript": [{"t": int(s["t"]), "text": s["text"]} for s in c],
        })
    print(f"kept {len(out)} highlights, dropped {dropped} (unverified quote or not the named speaker)")
    return out


def video_record(info: dict, captions: str, speaker: str, tier: str) -> dict:
    ts = info.get("timestamp") or info.get("release_timestamp")
    return {
        "id": info["id"],
        "title": info.get("title"),
        "speaker": speaker,
        "channel": info.get("channel") or info.get("uploader"),
        "url": info.get("webpage_url"),
        "thumbnail": info.get("thumbnail"),
        "duration": info.get("duration"),
        "published": datetime.fromtimestamp(ts, timezone.utc).isoformat() if ts else None,
        "upload_date": info.get("upload_date"),
        "embeddable": info.get("playable_in_embed") is not False,
        "captions": captions,
        "source_tier": tier,
    }


def merge(video: dict, highlights: list, path: Path = OUT):
    data = json.loads(path.read_text()) if path.exists() else {"videos": [], "highlights": []}
    data["videos"] = [v for v in data["videos"] if v["id"] != video["id"]] + [video]
    data["highlights"] = [h for h in data["highlights"] if h["video_id"] != video["id"]] + highlights
    data["generated_at"] = datetime.now(timezone.utc).isoformat()
    data["model"] = "claude-opus-5-5"
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(data, indent=1))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("url")
    ap.add_argument("--speaker", required=True)
    ap.add_argument("--tier", choices=["official", "news", "other"], default="other",
                    help="official = the speaker's own channel or institution")
    ap.add_argument("--cookies-from-browser", metavar="BROWSER", help="chrome, firefox, edge, safari...")
    a = ap.parse_args()
    info, segs, captions = fetch(a.url, a.cookies_from_browser)
    moments = ask_claude(a.speaker, info.get("title", ""), chunk(segs))
    merge(video_record(info, captions, a.speaker, a.tier), build(info, segs, a.speaker, moments))
    print(f"wrote {OUT}")
