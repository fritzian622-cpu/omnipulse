# OmniPulse AI

A clean financial dashboard (purple-and-neutral, Yahoo Finance-style layout) with a VIP speech feed that shows only the moments that matter, each with a timestamp link back to the original video.

Plain HTML/CSS/JS, no build step.

```bash
python3 -m http.server 8000        # then open http://localhost:8000
```

## Pages
- **Markets**: top 20 cryptocurrencies, live from the CoinGecko public API, refreshed every 60 s. Shows a stale-data warning if a refresh fails and an error if there was never any data.
- **VIP Speeches**: highlight cards (speaker, thumbnail, headline, publish date, timestamp, length, AI importance score, topics/assets, AI summary) with Watch Highlight, Watch Original Video, Read Transcript and Expand Summary. Filters: Top 3/5/10/All, speaker, and topic (crypto, stocks, economy, policy, regulation).
- **Settings**: font (Inter default, Roboto, Arial, Open Sans, IBM Plex Sans, system), text size (S/M/L/XL), heading size and number size. Saved in localStorage.

## Adding a speech
```bash
pip install -r pipeline/requirements.txt
ant auth login                      # or set ANTHROPIC_API_KEY
python pipeline/build_highlights.py "https://www.youtube.com/watch?v=..." --speaker "Jerome Powell" --tier official
```
How it stays honest:
- Transcript = the video's own captions (uploaded captions preferred; automatic ones are labelled as such).
- Claude must copy each quote verbatim; `locate()` checks it against the captions and **drops** any quote it can't find, plus anything said by a reporter or host. The timestamp comes from the caption line where the quote starts, not from the model.
- Scores and summaries are labelled AI. "Expand Summary" keeps the direct quote and the AI interpretation separate.
- No video is downloaded or cut. "Watch Highlight" opens YouTube's own embed at the timestamp, and only on click. If the uploader disabled embedding, it opens the timestamped link instead.
- Ranking = score × source weight (official 1.0, news 0.95, other 0.85).

Tests: `cd pipeline && python test_build_highlights.py`

## Related repos this builds on
- [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp): video metadata and caption tracks (used).
- [anthropics/anthropic-sdk-python](https://github.com/anthropics/anthropic-sdk-python): scoring with structured output (used).
- [fritzian622-cpu/stream-clipper](https://github.com/fritzian622-cpu/stream-clipper): same "find the moments, don't watch the whole thing" idea for Twitch chat spikes. Its ffmpeg clip step is the model to follow if a source ever explicitly allows clipping.
- [SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper) / [m-bain/whisperX](https://github.com/m-bain/whisperX): next step for videos with no captions, and for speaker diarization (WhisperX) so attribution isn't left to the model.
- [jdepoix/youtube-transcript-api](https://github.com/jdepoix/youtube-transcript-api): a lighter caption fetcher if yt-dlp gets blocked.

## Not built yet
- Stock quotes: no free, keyless, browser-callable stock API exists. Add one (e.g. Finnhub, Polygon, Alpha Vantage) through a small server that keeps the key out of the browser.
- Sources other than YouTube, and audio-only sources.
