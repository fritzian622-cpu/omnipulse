# OmniPulse AI

A clean financial dashboard (purple-and-neutral, Yahoo Finance-style layout) with a VIP speech feed that shows only the moments that matter, each with a timestamp link back to the original video.

Plain HTML/CSS/JS, no build step, plus one small Python server for stock quotes.

```bash
pip install -r requirements.txt
python3 server.py                  # then open http://localhost:8000
```

## Layout (v2, dark radar)
Dark graphite with teal accents (☀️ switches to light). Bottom nav: **Radar**, **Paper Lab**, **Settings**. Radar tabs: All Radar, Pump.fun Live, VIP Speeches, Stocks & Crypto, AI Assistant.
- **Live data**: DexScreener (token prices, newest pump.fun tokens, search), PublicNode Solana RPC (mint/freeze authority), CoinGecko (SOL and top-20 crypto), yfinance via `server.py` (stocks). Refreshes every 10 s.
- **1–100 check** (`score.js`, tested in `score.test.js`): mint authority 20, freeze authority 15, liquidity 25, 24h volume 15, pair age 15, buy/sell balance 10. Shows its breakdown; `*` means authorities aren't checked yet. Top-10 holders needs a paid Solana node, so it shows "—".
- **Paper Lab**: practice trades at live prices from $10,000; no real money, fees or slippage. Saved on the device.
- **AI Assistant**: Claude (claude-opus-5-5) with your own Anthropic API key, kept in the browser and sent only to Anthropic. It sees only the data on screen.

## Pages (v1)
- **Markets**: major US indices and large-cap stocks (Yahoo Finance via yfinance, through `server.py`; may be delayed) and the top 20 cryptocurrencies (CoinGecko public API), refreshed every 60 s. Edit `SYMBOLS` in `server.py` to change the stock list. Shows a stale-data warning if a refresh fails and an error if there was never any data.
- **VIP Speeches**: highlight cards (speaker, thumbnail, headline, publish date, timestamp, length, AI importance score, topics/assets, AI summary) with Watch Highlight, Watch Original Video, Read Transcript and Expand Summary. Filters: Top 3/5/10/All, speaker, and topic (crypto, stocks, economy, policy, regulation).
- **Settings**: font (Inter default, Roboto, Arial, Open Sans, IBM Plex Sans, system), text size (S/M/L/XL), heading size and number size. Saved in localStorage.

## Adding a speech
```bash
pip install -r pipeline/requirements.txt
ant auth login                      # or set ANTHROPIC_API_KEY
python pipeline/build_highlights.py "https://www.youtube.com/watch?v=..." --speaker "Jerome Powell" --tier official
# if YouTube says "confirm you're not a bot": add --cookies-from-browser chrome
```
How it stays honest:
- Transcript = the video's own captions (uploaded captions preferred; automatic ones are labelled as such). If yt-dlp can't download them, youtube-transcript-api is tried next.
- Claude must copy each quote verbatim; `locate()` checks it against the captions and **drops** any quote it can't find, plus anything said by a reporter or host. The timestamp comes from the caption line where the quote starts, not from the model.
- Scores and summaries are labelled AI. "Expand Summary" keeps the direct quote and the AI interpretation separate.
- No video is downloaded or cut. "Watch Highlight" opens YouTube's own embed at the timestamp, and only on click. If the uploader disabled embedding, it opens the timestamped link instead.
- Ranking = score × source weight (official 1.0, news 0.95, other 0.85).

Tests: `cd pipeline && python test_build_highlights.py`

## Open-source repos used
| Repo | License | Used for |
|---|---|---|
| [ranaroussi/yfinance](https://github.com/ranaroussi/yfinance) | Apache-2.0 | stock and index quotes in `server.py` |
| [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp) | Unlicense | video metadata and captions |
| [jdepoix/youtube-transcript-api](https://github.com/jdepoix/youtube-transcript-api) | MIT | fallback caption source |
| [anthropics/anthropic-sdk-python](https://github.com/anthropics/anthropic-sdk-python) | MIT | scoring highlights with structured output |

## Worth adding next
- [m-bain/whisperX](https://github.com/m-bain/whisperX) or [MahmoudAshraf97/whisper-diarization](https://github.com/MahmoudAshraf97/whisper-diarization): transcribe videos with no captions and label who is speaking, so reporter questions are removed by audio, not by the model. Needs the audio file and ideally a GPU.
- [gadicc/yahoo-finance2](https://github.com/gadicc/yahoo-finance2) (MIT): the same Yahoo data for a Node backend, if the server moves to Node.
- [fritzian622-cpu/stream-clipper](https://github.com/fritzian622-cpu/stream-clipper): your ffmpeg clip step, for sources that explicitly allow clipping.

## Not built yet
- Sources other than YouTube, and audio-only sources.
