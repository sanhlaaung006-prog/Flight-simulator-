# panel: where the models agree

1 reports, 1 models (flightModel.js).
5 distinct lines cited; **0 cited by more than one model**.

Agreement is not truth — two models can share the same blind spot. It only sets
the order in which a human checks.

| line | cited by | models | status |
|---:|---:|---|---|
| 234 | 1 | flightModel.js | false: the line is 233; alpha and beta are already zeroed below 0.6 m/s, so removing it changes nothing |
| 247 | 1 | flightModel.js | false: rawLift is clamped to the +/-g limits on the very next line |
| 379 | 1 | flightModel.js | unchecked |
| 380 | 1 | flightModel.js | unchecked |
| 395 | 1 | flightModel.js | unchecked |
