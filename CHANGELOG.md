# Changelog

## Unreleased

### Initial features

- Quick Check runs short CPU, graphics and memory checks in sequence. When WebGPU is unavailable, it tries WebGL2 and skips GPU memory verification.
- CPU offers scored Standard and Extreme renders, a continuous workload and a live worker preview.
- GPU includes fixed and timed WebGPU workloads, sustained compute, GPU buffer verification and two WebGL2 scenes with render FPS graphs.
- RAM checks memory patterns over a single pass or repeated passes. Combined measures the verified overlap of CPU, WebGL2 and RAM workloads.
- Local History stores up to 50 runs across tests. It supports Quick Check and FPS comparisons, JSON exports and recovery of readable results from partially damaged history.
