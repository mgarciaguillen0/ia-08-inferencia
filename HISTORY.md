# Test history

One row per test. Discarded configurations stay here too, with the reason in one line.

| Date | Configuration | Engine and version | Model and quantization | Context | Prefill tok/s | Generation tok/s | Score | Memory | Verdict | Reason |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-21 | llama.cpp-LFM3-1.7B-Q4_K_M | llama.cpp v1.2.0 | LFM3-1.7B Q4_K_M | 32768 | 283.55 | 38.4 | 10/10 | 2.02 GiB | keep | Baseline: first measured configuration |