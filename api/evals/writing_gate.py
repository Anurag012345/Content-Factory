"""Phase 2 gate: Strategist + Writer/Editor on fixed (synthetic) research for the 5 seed briefs, one post per channel.

Pass = first drafts average >= 4/5 on the Editor rubric AND >= 80% of first drafts pass the code checks
(banned words, figures not in the facts, length). The rubric is scored by the same local model that wrote the
drafts, so it is uncalibrated: read the drafts in the report it writes before trusting a pass.

    python -m api.evals.writing_gate          # about 10-20 minutes on the local GPU
"""
import json
import time
from datetime import datetime
from pathlib import Path

from ..agents import editor, production, strategist, writer
from ..llm import STRONG

HERE = Path(__file__).parent
SCORE_GATE, CHECK_GATE = 4.0, 0.8


def main():
    fixtures = json.loads((HERE / "writing_fixtures.json").read_text())["fixtures"]
    rows, report = [], [f"# Writing gate report\n\nModel `{STRONG}` · prompts {strategist.PROMPT_VERSION}, "
                        f"{writer.PROMPT_VERSION}, {editor.PROMPT_VERSION} · {datetime.now():%Y-%m-%d %H:%M}\n"]
    for f in fixtures:
        t = time.perf_counter()
        items, _ = strategist.run(f["brief"], f["brand_kit"], f["claims"])
        print(f"{f['name']}: {len(items)} slots planned in {time.perf_counter() - t:.0f}s")
        facts_by_id = {c["id"]: c for c in f["claims"] if c["kind"] != "keyword"}
        for item in items:
            facts = [facts_by_id[i] for i in item["claim_ids"] if i in facts_by_id] or list(facts_by_id.values())
            tokens = []
            t = time.perf_counter()
            out = production.produce(item, f["brand_kit"], facts, f["samples"], f["brief"]["goals"],
                                     log=lambda agent, o, usage, *a: tokens.append(usage.tokens))
            secs = time.perf_counter() - t
            first, rev = out["first"], out["review"]
            rows.append({"first_score": first["score"], "first_clean": not first["flags"], "passed": rev["passed"],
                         "rounds": out["rounds"], "tokens": sum(tokens), "secs": secs})
            print(f"  {item['channel']:<8} first {first['score']:.1f}{' FLAGS' if first['flags'] else '      '}"
                  f"  final {rev['score']:.1f} {'pass' if rev['passed'] else 'FAIL'}  {out['rounds']} rounds"
                  f"  {sum(tokens)} tok  {secs:.0f}s")
            report.append(f"## {f['name']} · {item['channel']} · {out['draft'].title}\n\n"
                          f"First draft {first['score']}/5, checks: {', '.join(first['flags']) or 'clean'}. "
                          f"Final {rev['score']}/5 after {out['rounds']} round(s), "
                          f"{'passed' if rev['passed'] else 'needs a human'}. Scores {rev['scores']}.\n\n"
                          f"Editor notes: {'; '.join(rev['notes']) or 'none'}\n\n{out['draft'].body}\n")

    n = len(rows)
    avg = sum(r["first_score"] for r in rows) / n
    clean = sum(r["first_clean"] for r in rows) / n
    final = sum(r["passed"] for r in rows) / n
    summary = (f"{n} posts · first-draft self-score {avg:.2f}/5 (uncalibrated, gate {SCORE_GATE}) · "
               f"first drafts passing code checks {clean:.0%} (gate {CHECK_GATE:.0%}) · passed after rewrites {final:.0%} · "
               f"per post {sum(r['tokens'] for r in rows) / n:.0f} tokens, {sum(r['secs'] for r in rows) / n:.0f}s, $0")
    ok = avg >= SCORE_GATE and clean >= CHECK_GATE
    out_dir = HERE / "out"
    out_dir.mkdir(exist_ok=True)
    path = out_dir / f"writing-gate-{datetime.now():%Y%m%d-%H%M}.md"
    report.insert(1, f"**{'GATE PASS' if ok else 'GATE FAIL'}**: {summary}\n")
    path.write_text("\n".join(report), encoding="utf-8")
    print(f"\n{summary}\n{'GATE PASS' if ok else 'GATE FAIL'} (spot-check the drafts: {path})")
    raise SystemExit(0 if ok else 1)


if __name__ == "__main__":
    main()
