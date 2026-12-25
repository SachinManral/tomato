# Evaluation hooks

Keep the required endpoint paths and response shapes exactly as stated in the brief. `POST /api/eval/actors` must be disabled unless `EVAL_ENABLED=true`. Do not expose this switch as a public request parameter. Use generated random credentials and return them once to the test harness.
