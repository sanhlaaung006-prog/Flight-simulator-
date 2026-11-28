#!/usr/bin/env python3
"""Run a small open-weights coding model over this repo's source, on a CI runner.

The build sandbox has no GPU and no route to a model hub, so the model runs where
there is a machine that can hold one. This script is deliberately dependency-light:
transformers + torch on CPU is enough for a 0.5B-1.5B model to produce a readable
review in a couple of minutes.

Every prompt embeds the source with absolute line numbers in the left margin, so
each claim comes back as `file:line` and can be checked against the file instead of
being taken on trust.

Usage:
    python tools/model_review.py --task audit --out review/
    python tools/model_review.py --task tests --model Qwen/Qwen2.5-Coder-1.5B-Instruct
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

SYSTEM = (
    "You are a senior engineer reviewing JavaScript and flight-dynamics code. "
    "You are precise, you cite line numbers, and you never invent code that is not there."
)

TASKS = {
    "audit": {
        "file": "src/aircraft/flightModel.js",
        "prompt": """You are reviewing the flight model of a browser flight simulator.
The listing below has absolute line numbers in the left margin, before the pipe.

Find defects in the physics, the maths, or the JavaScript. For each one report:

1. `flightModel.js:<line>` using the margin numbers
2. the offending line(s), quoted exactly
3. what is wrong and what it does to the aircraft
4. the smallest correct fix

Only report something you can point at a specific line for. No style opinions.
Say explicitly if a category (forces, integration, ground handling, stall) is clean.
""",
    },
    "docstrings": {
        "file": "src/core/noise.js",
        "prompt": """Write JSDoc comment blocks for every exported function in the file below.
The listing has line numbers in the left margin.

Output ONLY the JSDoc blocks, each immediately above its function, in file order,
separated by a blank line. Include @param with types and ranges, and @returns.
No prose before or after, no re-printing of the function bodies.
""",
    },
    "tests": {
        "file": "src/aircraft/flightModel.js",
        "prompt": """Below is the flight model of a browser simulator, with line numbers in the margin.

Write `node:test` cases for it, importing like this:

    import { FlightModel } from '../src/aircraft/flightModel.js';

Cover at minimum: stall speed at sea level with and without flaps, maximum level
speed, brake stopping distance on the runway, and that a pull beyond the g limit is
capped. For each test state the numeric expectation you derived from the constants,
and show the constants you used. Use only the public API the file exposes.
""",
    },
}


def numbered(path: Path) -> str:
    """Source with real line numbers in the margin, so citations are checkable."""
    lines = path.read_text().splitlines()
    return "\n".join(f"{i:4d}| {line}" for i, line in enumerate(lines, start=1))


def build_prompt(task: str, root: Path, question: str | None) -> tuple[str, str]:
    if task == "question":
        target = root / "src/aircraft/flightModel.js"
        assert question, "--question is required with --task question"
        return f"{question}\n\nListing of {target.name}:\n\n{numbered(target)}", target.name
    spec = TASKS[task]
    target = root / spec["file"]
    return f"{spec['prompt']}\nListing:\n\n{numbered(target)}", target.name


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", choices=[*TASKS, "question"], default="audit")
    ap.add_argument("--model", default="Qwen/Qwen2.5-Coder-1.5B-Instruct")
    ap.add_argument("--question", default=None)
    ap.add_argument("--max-new-tokens", type=int, default=768)
    ap.add_argument("--dtype", choices=["float32", "bfloat16"], default="float32",
                    help="float32 for sub-2B models; bfloat16 for 3B+ to fit CI RAM")
    ap.add_argument("--out", default="review")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()

    root = Path(args.root).resolve()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    print(f"torch {torch.__version__} | threads {torch.get_num_threads()}", flush=True)

    tokenizer = AutoTokenizer.from_pretrained(args.model)
    dtype = {"float32": torch.float32, "bfloat16": torch.bfloat16}[args.dtype]
    model = AutoModelForCausalLM.from_pretrained(args.model, torch_dtype=dtype)
    model.eval()
    print(f"loaded {args.model}", flush=True)

    prompt, source_name = build_prompt(args.task, root, args.question)
    messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}]
    text = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    inputs = tokenizer(text, return_tensors="pt")
    n_in = inputs["input_ids"].shape[1]
    print(f"prompt: {n_in} tokens, source {source_name}", flush=True)

    with torch.no_grad():
        generated = model.generate(
            **inputs,
            max_new_tokens=args.max_new_tokens,
            do_sample=False,
            pad_token_id=tokenizer.eos_token_id,
        )
    answer = tokenizer.decode(generated[0][n_in:], skip_special_tokens=True).strip()

    print("\n----- model output -----\n", flush=True)
    print(answer, flush=True)
    print("\n----- end -----", flush=True)

    # Built by concatenation, not textwrap.dedent: dedent cannot strip the template's
    # margin once the model's unindented answer is interpolated, which left every
    # header line indented and turned the whole report into a code block.
    runner = os.environ.get("RUNNER_NAME", "a CI runner")
    body = (
        f"# model review: {args.task}\n\n"
        f"`{args.model}` on {runner}, CPU, no GPU.\n\n"
        f"Source: `{source_name}` — {n_in} prompt tokens, {args.max_new_tokens} output cap.\n\n"
        f"---\n\n"
        f"{answer}\n"
    )
    report = out / f"{args.task}.md"
    report.write_text(body)
    print(f"wrote {report}", flush=True)

    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a") as fh:
            fh.write(body)
    return 0


if __name__ == "__main__":
    sys.exit(main())
