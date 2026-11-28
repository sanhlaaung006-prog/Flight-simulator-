# panel: where the models agree

2 reports, 2 models (Qwen2.5-Coder-1.5B-Instruct, Qwen2.5-Coder-3B-Instruct).
9 distinct lines cited; **0 cited by more than one model**.

Agreement is not truth — two models can share the same blind spot. It only sets
the order in which a human checks.

| line | cited by | models | status |
|---:|---:|---|---|
| 200 | 1 | Qwen2.5-Coder-1.5B-Instruct | false: line 200 is `cl0 = CL0_BASE + flap.cl`; the quoted code is 213, inside the existing stall branch |
| 205 | 1 | Qwen2.5-Coder-1.5B-Instruct | false: 205 is `if (a > ALPHA_STALL)`, the stall branch itself |
| 217 | 1 | Qwen2.5-Coder-1.5B-Instruct | false: the line is 216; the `speed > 8` term stops a parked aircraft being flagged stalled |
| 220 | 1 | Qwen2.5-Coder-1.5B-Instruct | false: the line is 219; the post-stall drag rise is deliberate and matches the lift droop |
| 225 | 1 | Qwen2.5-Coder-3B-Instruct | false: 225 is a comment; the code is 228-230, and 'use a lookup table' is tuning, not a defect |
| 234 | 1 | Qwen2.5-Coder-3B-Instruct | false: the line is 233; alpha and beta are already zeroed below 0.6 m/s, so removing it changes nothing |
| 247 | 1 | Qwen2.5-Coder-3B-Instruct | false: rawLift is clamped to the +/-g limits on the very next line |
| 252 | 1 | Qwen2.5-Coder-3B-Instruct | false: 252 is a comment |
| 262 | 1 | Qwen2.5-Coder-3B-Instruct | unchecked |
