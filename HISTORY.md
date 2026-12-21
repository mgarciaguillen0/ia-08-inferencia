# Test history

One row per test. Discarded configurations stay here too, with the reason in one line.

| Date | Configuration | Engine and version | Model and quantization | Context | Prefill tok/s | Generation tok/s | Score | Memory | Verdict | Reason |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-21 | llama.cpp-LFM3-1.7B-Q4_K_M | llama.cpp v1.2.0 | LFM3-1.7B Q4_K_M | 32768 | 283.55 | 38.4 | 10/10 | 2.02 GiB | adopted | Baseline: same score as Q8_0 at 2.6x the prefill speed and 1.4x the generation speed |
| 2026-12-21 | llama.cpp-LFM3-1.7B-Q8_0 | llama.cpp v1.2.0 | LFM3-1.7B Q8_0 | 32768 | 108.93 | 27.66 | 10/10 | 1.66 GiB | discarded | Same score as Q4_K_M but 2.6x slower prefill and 1.4x slower generation; extra precision buys nothing measurable |