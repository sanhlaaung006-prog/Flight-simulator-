#!/usr/bin/env python3
"""Cluster the line citations from several model reports.

The point of running more than one model over the same file is not to average
them. It is that their errors are independent: a claim two unrelated models make
about the same line is worth looking at, and a claim only one of them makes is
usually noise. This script does the clustering, so the reading time goes on the
converged candidates instead of all of them.

It needs no model and no network, only the report files.

Usage:
    python tools/panel_judge.py review/*/audit.md
    python tools/panel_judge.py --target flightModel.js review/*/*.md
"""

from __future__ import annotations

import argparse
import re
import sys
from collections import defaultdict
from pathlib import Path

# `flightModel.js:213`, `flightModel.js : 213`, or a bare `Line 213`.
CITATION = re.compile(
    r"(?:(?P<file>[A-Za-z0-9_./-]+\.js)\s*:\s*(?P<line>\d+))|(?:[Ll]ine\s+(?P<bare>\d+))"
)


def model_name(report: Path) -> str:
    """First line of the report body that names a model id, else the path."""
    for line in report.read_text(errors="replace").splitlines():
        found = re.search(r"`([\w./-]+/[\w.\-]+)`", line)
        if found:
            return found.group(1).split("/")[-1]
    return report.parent.name


def collect(reports: list[Path], target: str | None) -> dict[int, set[str]]:
    cites: dict[int, set[str]] = defaultdict(set)
    for report in reports:
        who = model_name(report)
        for match in CITATION.finditer(report.read_text(errors="replace")):
            name = match.group("file")
            if target and name and not name.endswith(target):
                continue
            line = match.group("line") or match.group("bare")
            if line:
                cites[int(line)].add(who)
    return cites


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("reports", nargs="+", type=Path)
    ap.add_argument("--target", default=None, help="only count citations of this file")
    ap.add_argument("--ledger", default=None, type=Path,
                    help="JSON file of {line: verdict} for claims already checked")
    ap.add_argument("--out", default="review/panel.md")
    args = ap.parse_args()

    reports = [r for r in args.reports if r.is_file()]
    if not reports:
        print("no report files found", file=sys.stderr)
        return 1

    cites = collect(reports, args.target)
    models = sorted({m for who in cites.values() for m in who})
    ledger = {}
    if args.ledger and args.ledger.is_file():
        import json
        ledger = {int(k): v for k, v in json.loads(args.ledger.read_text()).items()}

    converged = {ln: who for ln, who in cites.items() if len(who) > 1}
    ranked = sorted(cites.items(), key=lambda kv: (-len(kv[1]), kv[0]))

    rows = []
    for line, who in ranked:
        status = ledger.get(line, "unchecked")
        rows.append(f"| {line} | {len(who)} | {', '.join(sorted(who))} | {status} |")

    body = (
        "# panel: where the models agree\n\n"
        f"{len(reports)} reports, {len(models)} models ({', '.join(models)}).\n"
        f"{len(cites)} distinct lines cited; **{len(converged)} cited by more than one model**.\n\n"
        "Agreement is not truth — two models can share the same blind spot. It only sets\n"
        "the order in which a human checks.\n\n"
        "| line | cited by | models | status |\n"
        "|---:|---:|---|---|\n"
        + "\n".join(rows)
        + "\n"
    )

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(body)
    print(body)
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
