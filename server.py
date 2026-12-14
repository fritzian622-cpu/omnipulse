"""Serve OmniPulse and a /api/stocks endpoint backed by yfinance (github.com/ranaroussi/yfinance).

    pip install -r requirements.txt && python3 server.py   # http://localhost:8000

Yahoo has no browser-callable API (no CORS), so quotes are fetched here and cached for 60 s.
"""
import json
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import yfinance as yf

SYMBOLS = {
    "^GSPC": "S&P 500", "^DJI": "Dow 30", "^IXIC": "Nasdaq", "AAPL": "Apple", "MSFT": "Microsoft",
    "NVDA": "NVIDIA", "AMZN": "Amazon", "GOOGL": "Alphabet", "META": "Meta Platforms", "TSLA": "Tesla",
}
_cache = {"at": 0, "body": b""}


def quotes() -> list:
    tickers = yf.Tickers(" ".join(SYMBOLS))
    rows = []
    for sym, name in SYMBOLS.items():
        try:
            fi = tickers.tickers[sym].fast_info
            price, prev = fi.last_price, fi.previous_close
        except Exception:  # one bad symbol must not blank the table
            price = prev = None
        rows.append({"symbol": sym, "name": name, "price": price,
                     "change_pct": (price / prev - 1) * 100 if price and prev else None})
    return rows


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if any(part.startswith(".") for part in self.path.split("?")[0].split("/")):
            return self.send_error(404)  # never serve .git or other dotfiles
        if self.path.split("?")[0] != "/api/stocks":
            return super().do_GET()
        try:
            if time.time() - _cache["at"] > 60:
                rows = quotes()
                if all(r["price"] is None for r in rows):
                    raise RuntimeError("Yahoo Finance returned no prices")
                _cache.update(at=time.time(), body=json.dumps({"as_of": time.time(), "quotes": rows}).encode())
            code, body = 200, _cache["body"]
        except Exception as e:
            # serve the last good data if we have it; the page shows it as stale from as_of
            code, body = (200, _cache["body"]) if _cache["body"] else (502, json.dumps({"error": str(e)}).encode())
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    print("OmniPulse on http://localhost:8000")
    ThreadingHTTPServer(("", 8000), partial(Handler, directory=str(root))).serve_forever()
