"""Strategist agent: code lays out the calendar slots (dates x channels); the model fills each slot
with a topic, angle and keyword drawn from the approved research claims."""
from datetime import date, timedelta

from pydantic import BaseModel

from ..llm import STRONG, Usage, parse

PROMPT_VERSION = "strategist-v1"
DEFAULT_PER_MONTH = {"blog": 4, "linkedin": 8, "email": 4}
DAYS = 30


def slots(start: date, channels: list[str], per_month: dict[str, int]) -> list[dict]:
    """Spread each channel's posts evenly over the 30-day window. Code decides dates and counts, not the model."""
    out = []
    for ch in channels:
        n = per_month.get(ch) or DEFAULT_PER_MONTH.get(ch, 4)
        out += [{"date": start + timedelta(days=i * DAYS // n), "channel": ch} for i in range(n)]
    out.sort(key=lambda s: (s["date"], s["channel"]))
    return [{"slot_id": i, "date": s["date"].isoformat(), "channel": s["channel"]} for i, s in enumerate(out, 1)]


class Entry(BaseModel):
    slot_id: int
    title: str
    topic: str
    angle: str  # why this matters to the audience / what is different about this post
    keyword: str
    claim_ids: list[int]  # research claims the post draws on


class CalendarOut(BaseModel):
    entries: list[Entry]


SYSTEM = """You are the Strategist agent of a marketing agency. You plan a 30-day content calendar.
The slots (date and channel) are fixed: return exactly one entry per slot, using its slot_id.
For each slot pick a topic and angle that suit the channel and the client's goals, a target keyword, and the ids of
1 to 3 research claims the post will draw on. Use only claim ids from the list. Vary topics: do not repeat a topic
on the same channel. Titles are short and specific, without clickbait."""


def run(brief: dict, brand_kit: dict, claims: list[dict], note: str = "") -> tuple[list[dict], Usage]:
    start = date.fromisoformat(brief["start_date"])
    plan = slots(start, brief["channels"], brief.get("frequency", {}))
    claim_lines = "\n".join(f'{c["id"]}. [{c["kind"]}] {c["text"]}' for c in claims)
    slot_lines = "\n".join(f'slot {s["slot_id"]}: {s["date"]} {s["channel"]}' for s in plan)
    prompt = (f"<brief>\nNiche: {brief['niche']}\nGoals: {brief['goals']}\nAudience: {brand_kit.get('audience', '')}\n"
              f"Topics the brand covers: {', '.join(brand_kit.get('topics', []))}\n</brief>\n\n"
              f"<claims>\n{claim_lines}\n</claims>\n\n<slots>\n{slot_lines}\n</slots>"
              + (f"\n\nReviewer feedback on the previous calendar: {note}" if note else ""))
    out, usage = parse(CalendarOut, SYSTEM, prompt, model=STRONG)

    valid_claims = {c["id"] for c in claims}
    by_slot = {}
    for e in out.entries:
        if e.slot_id not in by_slot:  # first entry wins if the model repeats a slot
            by_slot[e.slot_id] = e
    items = []
    for s in plan:
        e = by_slot.get(s["slot_id"])
        if e:
            items.append({**s, "title": e.title, "topic": e.topic, "angle": e.angle, "keyword": e.keyword,
                          "claim_ids": [i for i in e.claim_ids if i in valid_claims][:3]})
    if len(items) < 0.8 * len(plan):
        raise RuntimeError(f"Strategist filled only {len(items)} of {len(plan)} slots")
    return items, usage
