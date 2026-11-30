"""Writing eval: Strategist + Writer/Editor on fixed (synthetic) research for the golden set, one post per channel.

Pass = first drafts average >= 4/5 on the Editor rubric AND >= 80% of first drafts pass the code checks
(banned words, figures not in the facts, length). The rubric is scored by the same local model that wrote the
drafts, so it is uncalibrated: read the drafts in the report it writes before trusting a pass.

    python -m api.evals                       # golden set (20 briefs, ~42 posts), about 15-25 minutes on the local GPU
    python -m api.evals --limit 5             # first 5 briefs only

Each run appends a summary line to history.jsonl (committed, so prompt versions can be compared) and writes the
drafts plus a CSV for human scoring to out/. Fill human_score (1-5) in the CSV, then `python -m api.evals.calibrate`.
"""
import csv
import json
import time
from datetime import datetime
from pathlib import Path

from ..agents import editor, production, strategist, writer
from ..llm import STRONG

HERE = Path(__file__).parent
SCORE_GATE, CHECK_GATE = 4.0, 0.8


def main(limit: int | None = None):
    fixtures = json.loads((HERE / "writing_fixtures.json").read_text(encoding="utf-8"))["fixtures"][:limit]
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
            rows.append({"id": len(rows) + 1, "fixture": f["name"], "channel": item["channel"], "title": out["draft"].title,
                         "first_score": first["score"], "first_clean": not first["flags"], "score": rev["score"],
                         "passed": rev["passed"], "rounds": out["rounds"], "tokens": sum(tokens), "secs": secs})
            print(f"  {item['channel']:<8} first {first['score']:.1f}{' FLAGS' if first['flags'] else '      '}"
                  f"  final {rev['score']:.1f} {'pass' if rev['passed'] else 'FAIL'}  {out['rounds']} rounds"
                  f"  {sum(tokens)} tok  {secs:.0f}s")
            report.append(f"## #{len(rows)} · {f['name']} · {item['channel']} · {out['draft'].title}\n\n"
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
    stamp = f"{datetime.now():%Y%m%d-%H%M}"
    out_dir = HERE / "out"
    out_dir.mkdir(exist_ok=True)
    path = out_dir / f"writing-gate-{stamp}.md"
    report.insert(1, f"**{'GATE PASS' if ok else 'GATE FAIL'}**: {summary}\n")
    path.write_text("\n".join(report), encoding="utf-8")
    with (out_dir / f"writing-gate-{stamp}-human.csv").open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)  # the human scores the final draft, the one a reviewer would approve
        w.writerow(["id", "fixture", "channel", "title", "editor_score", "human_score"])
        w.writerows([r["id"], r["fixture"], r["channel"], r["title"], r["score"], ""] for r in rows)
    with (HERE / "history.jsonl").open("a", encoding="utf-8") as fh:
        fh.write(json.dumps({"at": f"{datetime.now():%Y-%m-%d %H:%M}", "model": STRONG,
                             "prompts": [strategist.PROMPT_VERSION, writer.PROMPT_VERSION, editor.PROMPT_VERSION],
                             "fixtures": len(fixtures), "posts": n, "first_score": round(avg, 2), "first_clean": round(clean, 2),
                             "final_pass": round(final, 2), "tokens_per_post": round(sum(r["tokens"] for r in rows) / n),
                             "secs_per_post": round(sum(r["secs"] for r in rows) / n), "gate": ok}) + "\n")
    print(f"\n{summary}\n{'GATE PASS' if ok else 'GATE FAIL'} (drafts: {path}; score them in the -human.csv next to it)")
    return ok


if __name__ == "__main__":
    raise SystemExit(0 if main() else 1)
