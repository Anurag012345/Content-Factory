"""Phase 1 gate: the Research agent cites >= 95% of its claims across the 5 seed briefs.
Calls Tavily and Claude for real (about 5 Claude calls + ~20 Tavily searches).

    python -m api.evals.research_gate
"""
import json
from pathlib import Path

from ..agents import research

GATE = 0.95


def main():
    briefs = json.loads((Path(__file__).parent / "briefs.json").read_text())
    total = cited = 0
    cost = 0.0
    for b in briefs:
        out, usage = research.run(b["brief"], b["brand_kit"])
        n = len(out["claims"])
        c = sum(x["source_url"] is not None for x in out["claims"])
        total, cited, cost = total + n, cited + c, cost + usage.cost_usd
        print(f"{b['name']:<32} {c}/{n} cited  ${usage.cost_usd:.3f}")
        for x in out["claims"]:
            if x["source_url"] is None:
                print(f"    uncited: {x['text']}")
    rate = cited / total if total else 0
    print(f"\ncitation rate {rate:.1%} (gate {GATE:.0%})  total ${cost:.3f}  prompt {research.PROMPT_VERSION}")
    print("GATE PASS" if rate >= GATE else "GATE FAIL")
    raise SystemExit(0 if rate >= GATE else 1)


if __name__ == "__main__":
    main()
