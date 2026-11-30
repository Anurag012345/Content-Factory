"""python -m api.evals [--limit N]: run the writing eval on the golden set, then compare with earlier runs."""
import argparse
import json

from .writing_gate import HERE, main

p = argparse.ArgumentParser()
p.add_argument("--limit", type=int, help="only the first N briefs (quick check)")
ok = main(p.parse_args().limit)

print("\nHistory (prompts: strategist, writer, editor)")
print(f"{'when':<17} {'prompts':<38} {'posts':>5} {'first':>5} {'clean':>5} {'final':>5} {'tok/post':>8} {'s/post':>6}")
for line in (HERE / "history.jsonl").read_text(encoding="utf-8").splitlines()[-10:]:
    h = json.loads(line)
    print(f"{h['at']:<17} {', '.join(h['prompts']):<38} {h['posts']:>5} {h['first_score']:>5} {h['first_clean']:>5.0%} "
          f"{h['final_pass']:>5.0%} {h['tokens_per_post']:>8} {h['secs_per_post']:>6}")
raise SystemExit(0 if ok else 1)
