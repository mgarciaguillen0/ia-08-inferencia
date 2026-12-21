# Machine

- Where: this computer
- Connection: none, the commands run here

## Inventory

- **OS:** Windows 11 Pro, 64-bit (build 10.0.26200)
- **CPU:** Intel Core i7-12800H — 14 cores / 20 logical processors
- **RAM:** 31.7 GB total, **22.4 GB available** right now
- **GPU:** Intel Iris Xe Graphics (integrated, uses shared system memory — no dedicated VRAM; ~1 GB reported as reserved). Driver 31.0.101.1999
- **Disk free:** C: 83.5 GB free of 193.6 GB · D: 34.6 GB free of 42.9 GB
- **Docker / Docker Compose:** installed and running — Docker Desktop 4.103.0 (Docker Engine 29.10.2, Compose v5.8.1), WSL2 backend, daemon responsive (20 CPUs, ~15.5 GiB RAM allocated to the VM)
- **Inference engines:**
  - **Ollama** — installed but not running (verified 2026-12-21: no process, no listeners on 11434/63745). Default server port `127.0.0.1:11434`; tray app on `127.0.0.1:63745`. CLI at `C:\Users\prof\AppData\Local\Programs\Ollama\ollama.exe`

## Proposal

- **Engine:** llama.cpp v1.2.0 (latest stable, released 2026-12-16; LFM3 support since b11960/v0.8.0)
- **Model:** LFM3-1.7B (Liquid AI), GGUF from `LiquidAI/LFM3-1.7B-GGUF` on Hugging Face
- **Quantization:** Q4_K_M — `LFM3-1.7B-Q4_K_M.gguf`, 1,099,627,808 bytes (~1.10 GB / 1.02 GiB)
- **Context:** 32,768 tokens (32k), single user
- **Users at once:** 1
- **Port:** 8000, same on host and inside the container (verified free at proposal time)
- **Deployment:** Docker, official CPU image `ghcr.io/ggml-org/llama.cpp:server` (CPU-only, no GPU even though an iGPU is present). Docker Desktop 4.103.0 is already installed and running (verified 2026-12-21).
- **Reasoning:** fully disabled, not merely hidden — send `chat_template_kwargs: {"enable_thinking": false}` with every chat request; the LFM3 chat template then emits an empty `<think></think>` and the model does not think before answering.
- **Sampling parameters (manufacturer-recommended):** temperature 0.1, top_k 50, repeat penalty 1.1
- **Memory budget (must fit in available RAM, not total):**
  - Weights (Q4_K_M): ~1.02 GiB
  - KV cache @ 32k, 1 user: ~0.38 GiB (6 full-attention layers × 2 × 4 KV heads × 128 head_dim × 2 bytes × 32,768 tokens; sliding-attention layers capped at window 256, conv states negligible)
  - Margin (compute buffers, server overhead): ~1.0 GiB
  - **Total: ~2.4 GiB** — fits comfortably in the 22.4 GB available per Inventory (~20 GiB free at proposal time)
- **Disk:** ~1.1 GB model + ~1–2 GB Docker image; C: has 83.5 GB free — sufficient

## Deployed

- **Date:** 2026-12-21
- **Engine:** llama.cpp v1.2.0 (Docker image `ghcr.io/ggml-org/llama.cpp:server-v1.2.0`, CPU)
- **Model:** `LiquidAI/LFM3-1.7B-GGUF:Q4_K_M` (exact name returned by `/v1/models`)
- **Port:** 8000 (published on 127.0.0.1 only)
- **API key:** no — the server does not require one
- **Test:** "Write three sentences about the sea." — 77 completion tokens in 1.71 s of generation → **45.08 tokens/s**; reasoning disabled (`chat_template_kwargs: {"enable_thinking": false}`), no reasoning output