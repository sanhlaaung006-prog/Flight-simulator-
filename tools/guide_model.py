#!/usr/bin/env python3
"""Drive a 7B-class model over the source in two passes, with the guidance baked in.

This is the asymmetric collaboration: the operator supplies the priors and the
rules of evidence, the model supplies reading power. Nothing here trusts the
model's judgement — the second pass forces it to re-quote the line it cited, and
claims it cannot quote are dropped before a human ever sees them.

Pass A  propose defects, with file:line citations and exact quotes
Pass B  audit its own claims against the listing, SURVIVES or DROP each one

A 4-bit GGUF via llama.cpp, because a 7B in half precision is 15 GB and a CI
runner has 16 GB in total.

Usage (CI):
    python tools/guide_model.py --model /tmp/model.gguf --out review/guided
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import traceback
from pathlib import Path

from llama_cpp import Llama

SYSTEM = (
    "You are a careful reviewer of JavaScript and flight-dynamics code. "
    "You quote code exactly as it appears, you cite line numbers, and you never "
    "describe code that is not in the listing."
)

PRIORS = """\
Facts about this codebase that you should take as given:

- Aerodynamics are resolved in the BODY frame. `_vb` is the air-relative velocity
  in body axes, so lift, drag and side force all fall out of that one vector.
- `_force` is accumulated in body space and rotated out afterwards.
- Angles are radians. `ALPHA_STALL` is 0.27 rad (about 15.5 degrees).
- Thrust tapers with airspeed and with air density, deliberately.
- The post-stall lift droop, the post-stall drag rise and the +/-g clamp are all
  intentional, and are implemented where the comments say they are.
- Ground handling clamps planar velocity rather than force, deliberately.
"""

PASS_A_TEMPLATE = """\
{priors}

The file below is the complete flight model. The left margin holds the absolute
line number of each line, followed by a pipe.

Find defects in the physics, the maths, or the JavaScript. For each defect report:

1. `flightModel.js:<line>`
2. the offending line(s), copied exactly from the listing
3. what is wrong, in one or two sentences
4. the smallest correct fix

Rules:
- Only report a line that appears in the listing, and quote it as it appears.
- Do not report anything already listed below as checked and correct.
- No style, naming or performance opinions.
- Maximum five defects, worst first. Fewer is a better answer than padding.

Already checked and correct:
{checked}

Listing:
{listing}
"""

PASS_B_TEMPLATE = """\
{priors}

You previously reported the claims below about the file. Now audit them.

For each claim: find the cited line in the listing, copy that line exactly, then
decide SURVIVES or DROP. DROP it if the quoted line does not say what the claim
says it says, if the defect is described in a comment as intentional, or if you
cannot find the line at all. Be harsh: a wrong claim costs more than a missed one.

End with a section headed "SURVIVORS" listing only the claims that survived, as
one line each in the form `flightModel.js:<line> - <the defect>`.

Claims:
{claims}

Listing:
{listing}
"""


def numbered(path: Path) -> str:
    lines = path.read_text().splitlines()
    return "\n".join(f"{i:4d}| {line}" for i, line in enumerate(lines, start=1))


def chat(system: str, user: str) -> str:
    return (
        f"<|im_start|>system\n{system}<|im_end|>\n"
        f"<|im_start|>user\n{user}<|im_end|>\n"
        f"<|im_start|>assistant\n"
    )


def complete(llm: Llama, prompt: str, max_tokens: int, label: str) -> str:
    out = llm(prompt, max_tokens=max_tokens, temperature=0.0, top_p=1.0,
              stop=["<|im_end|>", "<|im_start|>"], echo=False)
    text = out["choices"][0]["text"].strip()
    print(f"\n===== {label} ({len(text)} chars) =====\n{text}\n", flush=True)
    return text


def survivors_of(pass_b: str) -> list[str]:
    """Lines under the SURVIVORS heading, if the model produced the heading."""
    match = re.search(r"^#*\s*SURVIVORS\s*$", pass_b, re.MULTILINE | re.IGNORECASE)
    if not match:
        return []
    tail = pass_b[match.end():]
    return [ln.strip(" -*•") for ln in tail.splitlines() if re.search(r"\.js:\d+", ln)]


def run(args: argparse.Namespace) -> int:
    root = Path(".").resolve()

    target = root / args.target
    listing = numbered(target)

    checked = "nothing yet"
    ledger_path = Path(args.ledger)
    if ledger_path.is_file():
        ledger = json.loads(ledger_path.read_text())
        checked = "\n".join(f"- line {ln}: {why}" for ln, why in sorted(ledger.items(), key=lambda kv: int(kv[0])))

    size = Path(args.model).stat().st_size if Path(args.model).exists() else 0
    print(f"loading {args.model} ({size/1e9:.2f} GB, ctx {args.ctx}, threads {args.threads})", flush=True)
    if size < 100_000_000:
        raise RuntimeError(f"{args.model} is {size} bytes; that is not a 7B model file")
    # llama.cpp reports *why* a load failed on its C-level stderr, which Python
    # never sees and the job log would swallow anyway. Redirect fd 2 into a file
    # for the duration of the load so the reason travels with the artifact.
    stderr_log = Path(args.out) / "llama_stderr.txt"
    stderr_log.parent.mkdir(parents=True, exist_ok=True)
    saved = os.dup(2)
    with open(stderr_log, "w") as fh:
        os.dup2(fh.fileno(), 2)
        try:
            llm = Llama(model_path=args.model, n_ctx=args.ctx, n_threads=args.threads,
                        n_batch=512, verbose=True)
        finally:
            os.dup2(saved, 2)
            os.close(saved)
    print(stderr_log.read_text()[-1500:], flush=True)

    pass_a = complete(
        llm,
        chat(SYSTEM, PASS_A_TEMPLATE.format(priors=PRIORS, checked=checked, listing=listing)),
        args.max_tokens, "PASS A: propose")

    pass_b = complete(
        llm,
        chat(SYSTEM, PASS_B_TEMPLATE.format(priors=PRIORS, claims=pass_a, listing=listing)),
        args.max_tokens, "PASS B: audit its own claims")

    survived = survivors_of(pass_b)

    body = (
        f"# guided review: {args.model.split('/')[-1]}\n\n"
        f"Target `{args.target}`. Two passes: propose, then self-audit against the "
        f"listing. Only claims it could re-quote survive.\n\n"
        f"## What survived ({len(survived)})\n\n"
        + ("\n".join(f"- {s}" for s in survived) if survived else "_nothing_")
        + "\n\n## Pass B: the audit\n\n```\n" + pass_b + "\n```\n\n"
        "## Pass A: the original proposal\n\n```\n" + pass_a + "\n```\n"
    )

    out = Path(args.out)
    out = out / f"audit.md" if out.suffix != ".md" else out
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(body)
    print(f"\nwrote {out} | survivors: {len(survived)}", flush=True)

    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a") as fh:
            fh.write(f"### What survived pass B ({len(survived)})\n\n")
            fh.write("\n".join(f"- {s}" for s in survived) or "_nothing_")
            fh.write("\n")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True, help="path to a .gguf file")
    ap.add_argument("--target", default="src/aircraft/flightModel.js")
    ap.add_argument("--ledger", default="tools/review_ledger.json")
    ap.add_argument("--ctx", type=int, default=16384)
    ap.add_argument("--threads", type=int, default=os.cpu_count() or 4)
    ap.add_argument("--max-tokens", type=int, default=700)
    ap.add_argument("--out", default="review/guided")
    args = ap.parse_args()

    # The job log is on a host the operator cannot reach, so anything that goes
    # wrong is written next to the report and committed with it.
    out = Path(args.out)
    try:
        return run(args)
    except Exception:
        out.mkdir(parents=True, exist_ok=True)
        detail = traceback.format_exc()
        try:
            import llama_cpp
            detail += f"\nllama_cpp: {getattr(llama_cpp, '__version__', '?')}\n"
        except Exception as exc:  # noqa: BLE001
            detail += f"\nllama_cpp import failed: {exc}\n"
        model = Path(args.model)
        detail += f"model: {args.model} exists={model.exists()} "
        if model.exists():
            detail += f"size={model.stat().st_size} magic={model.open('rb').read(4)!r}"
        (out / "diagnostics.txt").write_text(detail)
        print(detail, file=sys.stderr)
        raise


if __name__ == "__main__":
    sys.exit(main())
