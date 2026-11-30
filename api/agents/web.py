"""Web access for agents: Tavily search and plain page fetch. Everything returned is untrusted data."""
import os
from html.parser import HTMLParser

import httpx


def search(query: str, max_results: int = 5) -> list[dict]:
    """Tavily search -> [{title, url, content}]. Calls the REST API directly (tavily-python pulls in a native tokenizer)."""
    r = httpx.post("https://api.tavily.com/search", timeout=30,
                   headers={"Authorization": f"Bearer {os.environ['TAVILY_API_KEY']}"},
                   json={"query": query, "max_results": max_results, "search_depth": "basic"})
    r.raise_for_status()
    return [{"title": x.get("title", ""), "url": x["url"], "content": x.get("content", "")} for x in r.json()["results"]]


class _Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts, self._skip = [], 0

    def handle_starttag(self, tag, attrs):
        self._skip += tag in ("script", "style", "noscript", "svg")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "svg") and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if not self._skip and data.strip():
            self.parts.append(data.strip())


def fetch_text(url: str, limit: int = 20000) -> str:
    """Visible text of a page, capped at `limit` chars."""
    r = httpx.get(url, timeout=20, follow_redirects=True, headers={"User-Agent": "ContentFactory/0.1"})
    r.raise_for_status()
    p = _Text()
    p.feed(r.text)
    return " ".join(p.parts)[:limit]
