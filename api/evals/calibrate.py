"""Is the Editor's score a usable judge? Compare it with human scores of the same drafts.

    python -m api.evals.calibrate                     # every filled api/evals/out/*-human.csv
    python -m api.evals.calibrate path/to/one.csv

Calibrated = at least 50 human-scored drafts, mean absolute gap <= 0.75 points, and the Editor agrees with the
human on pass/fail (score >= 4) for at least 80% of drafts. Until then, treat the Editor score as a hint only.
"""
import csv
import sys
from pathlib import Path
from statistics import correlation

PASS, MIN_N, MAX_GAP, MIN_AGREE = 4.0, 50, 0.75, 0.8


def load(paths) -> list[tuple[float, float]]:
    pairs = []
    for p in paths:
        with open(p, encoding="utf-8") as fh:
            pairs += [(float(r["editor_score"]), float(r["human_score"])) for r in csv.DictReader(fh)
                      if r["human_score"].strip()]
    return pairs


def report(pairs: list[tuple[float, float]]) -> tuple[bool, str]:
    n = len(pairs)
    if n < 2:
        return False, f"{n} human-scored drafts; fill human_score (1-5) in the -human.csv files first"
    gap = sum(abs(e - h) for e, h in pairs) / n
    agree = sum((e >= PASS) == (h >= PASS) for e, h in pairs) / n
    bias = sum(e - h for e, h in pairs) / n
    try:
        r = f"{correlation([e for e, _ in pairs], [h for _, h in pairs]):.2f}"
    except Exception:  # every score identical on one side
        r = "n/a"
    ok = n >= MIN_N and gap <= MAX_GAP and agree >= MIN_AGREE
    return ok, (f"{n} drafts (need {MIN_N}) · mean gap {gap:.2f} (max {MAX_GAP}) · pass/fail agreement {agree:.0%} "
                f"(min {MIN_AGREE:.0%}) · Editor scores {abs(bias):.2f} {'higher' if bias >= 0 else 'lower'} than humans "
                f"on average · correlation {r}")


if __name__ == "__main__":
    files = sys.argv[1:] or sorted((Path(__file__).parent / "out").glob("*-human.csv"))
    ok, line = report(load(files))
    print(f"{line}\n{'CALIBRATED' if ok else 'NOT CALIBRATED'}")
    raise SystemExit(0 if ok else 1)
