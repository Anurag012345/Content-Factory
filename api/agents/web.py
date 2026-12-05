"""Web access for agents: Tavily search and plain page fetch. Everything returned is untrusted data."""
import ipaddress
import os
import socket
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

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


def check_public_url(url: str) -> None:
    """Raise ValueError unless url is http(s) and its host is on the public internet, so a client-supplied URL
    can't make the server call localhost, the cloud metadata address or the internal network.
    ponytail: resolves before the request, so DNS rebinding could still slip through; pin the IP if that matters.
    ALLOW_PRIVATE_URLS=1 turns it off for local webhook testing."""
    if os.getenv("ALLOW_PRIVATE_URLS"):
        return
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise ValueError("URL must start with http:// or https://")
    try:
        addrs = {a[4][0] for a in socket.getaddrinfo(u.hostname, u.port or 443, type=socket.SOCK_STREAM)}
    except socket.gaierror:
        return  # does not resolve, so the request will fail on its own
    if not all(ipaddress.ip_address(a).is_global for a in addrs):
        raise ValueError("URL points to a private or local address")


def fetch_text(url: str, limit: int = 20000) -> str:
    """Visible text of a page, capped at `limit` chars. Redirects are followed by hand so each hop is checked."""
    for _ in range(5):
        check_public_url(url)
        r = httpx.get(url, timeout=20, headers={"User-Agent": "ContentFactory/0.1"})
        if not r.is_redirect:
            break
        url = urljoin(url, r.headers["location"])
    else:
        raise ValueError("too many redirects")
    r.raise_for_status()
    p = _Text()
    p.feed(r.text)
    return " ".join(p.parts)[:limit]
