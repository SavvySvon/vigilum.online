# Vigilum

[Use Vigilum](https://www.vigilum.online/) · [Run locally](#run-locally) · [How measurements work](#reading-the-measurements) · [Contribute](CONTRIBUTING.md)

Vigilum runs CPU, graphics and memory tests in your browser. Start with Quick Check, compare fixed workloads across runs or put several components under load together. You can use the website without an account or installation.

**Before you start**, save your work and check cooling. Run tests only on devices you have permission to use. A stress test can cause overheating, crashes, data loss or hardware damage. Monitor temperatures with a separate tool. Stay nearby and use **Stop** to end a run. Switching tabs can leave the workload running.

## Your first run

1. Open [Vigilum](https://www.vigilum.online/) and choose **Quick Check**.
2. Review the sequence, then select **Start Quick Check**. Keep the tab visible for more consistent timing.
3. Read each result. A completed sequence can include a skipped graphics memory check if the browser used WebGL2.
4. Select **Export JSON** to keep a copy, or open **History** to review saved runs in this browser.

A pass covers only the work checked during that run. Vigilum cannot measure temperatures, prove full utilization or diagnose a hardware fault. Verify unexpected results independently before making repair or purchase decisions.

![Vigilum homepage with the interactive motherboard and links to the CPU, GPU, RAM and Combined tests](docs/home.png)

## Choosing a test

| Page            | When to use it                                                     | What a result tells you                                                               |
| --------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| **Quick Check** | You want a first look at the device                                | Which CPU, GPU, graphics memory and RAM checks passed, failed or could not run        |
| **CPU**         | You want a repeatable render or a sustained load                   | How long a scene took to render, with a score for Standard and Extreme                |
| **GPU**         | You want to render a scene, benchmark compute or check GPU buffers | Rendering rate, verified compute throughput or memory coverage, depending on the test |
| **RAM**         | You want to check a specific amount of memory                      | How much data the browser wrote and read back, and how many passes finished           |
| **Combined**    | You want to put the CPU, graphics and RAM under load together      | How long all three workloads overlapped and what each one verified                    |

The site has no accounts or result uploads. The hosting provider receives ordinary page requests. See the [safety guidance](src/routes/safety/+page.svelte), [website terms](src/routes/terms/+page.svelte) and [warranty and liability notice](NOTICE.md#testing-risk-and-liability).

## Page views

Only production builds served at `https://www.vigilum.online` load [Vercel Web Analytics](https://vercel.com/docs/analytics/quickstart). Local development, preview URLs, `*.vercel.app` and other domains skip the script. The apex domain redirects to the www site.

The [analytics integration](src/lib/analytics.ts) counts the initial page and completed navigations between known pages. It strips query strings and fragments and sends no custom events, benchmark settings, results or History records. See [Privacy](src/routes/privacy/+page.svelte) for what Vercel processes. Blocking the script does not prevent testing.

## Managing History

History shares 50 slots across all tests and lists 10 runs per page, newest first. Compare two Quick Checks or review render FPS for GPU and Combined runs across pages. Numeric changes require comparable settings and methods.

- New runs use IndexedDB. Older runs in local storage remain readable and count toward the same limit. Web Locks order updates across tabs. If storage is unavailable or History is full, you can still download the current result. Clear a category or all history to free space.
- Export all includes every readable run across pages. With a filter selected, the bulk export covers that category. The JSON contains a `runs` array and separate `legacySummaries`. Unsupported entries use storage but are omitted. Review device details before sharing a file.
- If a saved list is unreadable, History keeps other lists available for export. Automatic saving pauses until the count is known. You can remove an unreadable list separately after confirmation.
- Clear all history removes current and older sessions, unreadable entries and coordination markers. It leaves display preferences and downloaded files alone. A run already in progress in another tab cannot restore a cleared session.

## Run locally

Install [Node.js](https://nodejs.org/en/download) 24.19.0 or a later 24.x release and [pnpm](https://pnpm.io/installation) 11.20.0. No credentials or environment file are required. Check your versions in a terminal.

```sh
node --version
pnpm --version
```

To run the production version locally, clone the repository. To contribute, [create a branch from `staging` in your fork](CONTRIBUTING.md#submitting-a-change) instead, then continue with the dependency installation below.

```sh
git clone https://github.com/SavvySvon/vigilum.online.git
cd vigilum.online
```

Alternatively, download the repository ZIP, extract it and open a terminal in the directory containing `package.json`. From the project root, install dependencies and start the server.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the **Local** address printed by Vite, usually `http://localhost:5173/`. Try Quick Check to confirm the site works. Press **Ctrl+C** in the terminal to stop the server.

### Development commands

| Command        | Purpose                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`   | Check TypeScript and Svelte diagnostics                                                                             |
| `pnpm lint`    | Check formatting and ESLint rules without rewriting files                                                           |
| `pnpm format`  | Rewrite files with Prettier. Review the changes before submitting                                                   |
| `pnpm test`    | Run unit tests without launching a browser                                                                          |
| `pnpm build`   | Build the site and deployment output                                                                                |
| `pnpm preview` | Serve the most recent build locally                                                                                 |
| `pnpm verify`  | Run checks, lint, unit tests and a build, then validate packaged routes, metadata, sitemap and source map exclusion |

## Where to find the code

- [Pages](src/routes) handle navigation and test controls. The site uses SvelteKit and TypeScript.
- [Benchmark methods](src/lib/benchmarks/methods.ts) define workload versions and limits. The [CPU](src/lib/benchmarks/cpu) and [RAM](src/lib/benchmarks/ram) tests run in Web Workers. The [graphics tests](src/lib/benchmarks/gpu) use WebGPU and WebGL2.
- [Browser tests](tests/browser) exercise the site and its failure paths. The [export checkers](scripts) let you check saved results without running a workload.

## Browser tests

Run `pnpm build` or `pnpm verify` first. Rebuild after code changes. Browser tests start their own preview server and run real workloads. Save your work and monitor the device.

Run `pnpm verify:browser` to execute the four suites below. The default browser is Microsoft Edge. The full run requires Web Workers, WebGL2, WebGPU and working browser storage. A missing required capability fails the overall check.

| Command                       | Coverage                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| `pnpm test:site:browser`      | Navigation, mobile layouts, the interactive board and History                        |
| `pnpm test:suites:browser`    | Quick Check, graphics fallback, Combined, worker cleanup and exports                 |
| `pnpm test:cpu:browser`       | Worker previews, cancellation, scoring safeguards and failure handling               |
| `pnpm test:workloads:browser` | Graphics, GPU readback, RAM budgets up to 512 MiB and deliberately corrupted results |

To use installed Chrome for these suites, set `BROWSER_CHANNEL` to `chrome` in your terminal session. In PowerShell, use `$env:BROWSER_CHANNEL = "chrome"`. In Bash or Zsh, use `export BROWSER_CHANNEL=chrome`.

For cross-browser checks, install the Playwright browsers and run the compatibility suite after building.

```sh
pnpm exec playwright-core install firefox webkit chromium --no-shell
pnpm test:compatibility
```

This runs Chrome for Testing, Firefox and WebKit on desktop, plus iPhone 15, iPad Mini and Pixel 8 profiles. It checks navigation, touch controls, Quick Check, History, JSON downloads, CPU cancellation, RAM, GPU memory, both WebGL2 scenes and Combined. It requires WebGL2, Web Workers, IndexedDB, local storage and Web Locks. Mobile profiles use the host computer’s hardware. Test Safari and mobile browsers on physical devices before drawing conclusions about their performance.

For longer CPU checks, `pnpm test:cpu:browser --full` compares Standard renders across worker counts, runs Extreme and checks Continuous with the preview on and off.

## Reading the measurements

### CPU

Standard renders 1920 × 1080 at 768 primary samples per pixel. Extreme uses 1,920. Both start the clock at first dispatch after the workers are ready and stop it when the last verified tile arrives. The final canvas paint falls outside this interval. The score is **1,000 divided by render seconds**. Compare scores only within the same mode, method version and settings.

Workload limits control the amount of work requested. Vigilum does not cap reported CPU points or render FPS. The interface rounds values for readability. Individual JSON exports retain the underlying counts, durations and calculated rates.

The renderer checks tile coverage, sample counts, pixel data and five reference pixels. Continuous repeats the render at 192 samples per pixel, checks tile fingerprints against the first pass and awards no points.

### GPU compute

- **Fixed WebGPU** (`gpu-fixed/3`) submits 256 batches of 262,144 values with 4,096 integer rounds per value. The CPU prepares a reference before timing starts. Throughput includes submission, readback and comparison of every output.
- **Timed and Sustained WebGPU** run one batch at a time or keep up to four pending. Sustained adjusts the size to the observed rate and device limits, up to 2,097,152 values per batch. Every submitted batch must pass before a timed run can finish.

### Rendering and FPS

WebGL2 renders bouncing spheres or volumetric liquid. The first frame, periodic samples and final frame must match a frame marker and four CPU reference pixels within the documented tolerances. Render FPS is the difference in completed frame numbers divided by elapsed seconds between matched samples. The browser updates the preview separately, so the GPU can finish more frames than your screen displays.

GPU and Combined results store up to 41 matched frame numbers and timestamps in `measured.checkpoints` on the GPU record. History plots up to 40 recent intervals, merging a short final interval for display. The live FPS and milliseconds per frame describe the latest interval. The run average covers the full timed render. Older results without checkpoints have no graph.

### Memory

- **GPU memory** (`gpu-buffer/3`) keeps the requested buffers allocated together. Each of two passes writes an address-dependent pattern, with the second pattern inverted. A shared 4 MiB readback buffer carries four 1 MiB verification blocks. The CPU compares every word. The budget ranges from 4 MiB to 1 GiB in 4 MiB steps. Two passes compare twice the unique buffer size.
- **RAM** uses 128 MiB chunks. Automatic scheduling uses up to 32 workers and prefers equal shares when it can keep at least half the available worker pool. Each worker checks every word and writes the next pattern. Timed holds start after initialization and finish at a pass boundary once every worker has met the target. Waiting between passes earns no worker time. Repeated comparisons increase traffic without increasing unique coverage.

GPU memory defaults to **Exact**. **Best effort** (`gpu-buffer-best-effort/1`) adds 4 MiB buffers until the target or the first allocation refusal. Both patterns must match on every retained buffer. A smaller verified allocation is **Partial**. Device loss or a mismatch still fails the test. Buffer sizes do not measure physical VRAM use.

In RAM and Combined, **Auto** uses ordinary ArrayBuffers below 16 GiB and resizable ArrayBuffers from 16 GiB when supported. Resizable buffers can accommodate larger requests in some browsers but may reduce comparison throughput. Choose a buffer type manually to repeat a test. Browsers without support use ordinary buffers. Each chunk starts at its maximum size and stays there. The resizable path sets `plan.resizable` to `true` and records the buffer type and maximum byte length in the export. Match buffer types when comparing runs. Quick Check keeps its fixed buffers.

RAM and Combined check requests of 1 GiB or more against available memory entered by the user. Exact blocks requests that would leave less than 20% of that value or 1 GiB free, whichever is larger. Best effort lowers the target to fit that margin in whole 128 MiB chunks. The original request stays in the result. Both modes initialize one chunk at a time. Setup has a separate 120-second deadline. A four-second stall or repeated slow allocations can stop setup and release the workers. Browser scheduling can delay these checks. A protective stop earns no verification credit.

RAM and Combined default to **Exact**. **Best effort** (`ram-best-effort/1`) requests one 128 MiB chunk at a time, rotating through workers. If the browser refuses another chunk, the workers test the initialized buffers. A verified run below the request is **Partial**. Zero buffers means allocation failed. Stop, timeout and verification failures keep their own status. The export retains the requested budget, allocated bytes and unique bytes verified. Neither mode guarantees physical residency or prevents a tab crash.

### Quick Check and Combined

Quick Check runs a small CPU render, eight seconds of GPU work, a 32 MiB GPU memory check and a 128 MiB RAM test with a 15-second target including setup. If WebGPU is unavailable, WebGL2 handles the graphics step and GPU memory is skipped. An unavailable check leaves the sequence incomplete. A verification failure stops it.

Combined (`combined/5`) runs CPU, WebGL2 and RAM together. Balanced and Custom queue up to eight small render tiles per worker. Quick Check queues one. Full CPU uses the Continuous render. The shared interval starts after the first full render, matched graphics frame and complete RAM pass. It ends at the earliest verified endpoint. The RAM endpoint uses the shortest worker time, so the timer can trail wall time. Individual rates include work outside the shared interval. A run set to continue until stopped has no completion target.

## Checking an export

Choose **Export JSON** for an individual result. If you used a bulk export, save one object from the `runs` array as a separate JSON file. From the project root, run the matching command with the path to that file.

| Result                  | Command                            |
| ----------------------- | ---------------------------------- |
| CPU                     | `pnpm verify:cpu result.json`      |
| GPU or RAM              | `pnpm verify:workload result.json` |
| Quick Check or Combined | `pnpm verify:suite result.json`    |

Exit code `0` means the record is internally consistent. A stopped or failed run can still have a consistent record. Code `1` indicates invalid or unreadable input. Code `2` indicates an unsupported method or format. These checks cannot authenticate the source of a file.

### Comparing earlier results

New records include `appVersion`. Match method IDs and settings before comparing rates. Older records keep their original measurements, and supported formats are checked against the original method.

- For GPU and Combined, match the scene version. Bouncing Spheres (`webgl-spheres/6`) and Volumetric Liquid (`webgl-volume/4`) use per-band timings to schedule GPU completion checks.
- GPU memory method `gpu-buffer/3` transfers 4 MiB per readback. Earlier methods used smaller transfers, which can affect throughput.
- Compare worker counts for RAM. For Combined, also match the CPU profile and queue limit. In `combined/5`, Balanced and Custom queue up to eight tiles per worker and Full CPU queues up to 24.

## Repeatability

After building, run `pnpm test:repeatability standard`. Replace `standard` with `extreme`, `continuous` or `fixed` for the other workloads. Keep the page visible and use the same browser, power profile and background workload. The runner uses two fresh browser sessions, each with a warm-up and five measured trials. It prints each measurement to the terminal and includes every measured trial in the calculation. Save the output if you need a record.

With Continuous, the runner copies the first complete preview before the next pass clears it. It reports the copy time separately and checks the image after Stop. The copy stays in elapsed time because workers can continue rendering during it. Regular browser runs skip this extra copy.

The check fails if the relative median absolute deviation exceeds 5% in either session or if the session medians differ by more than 5% of their midpoint. This screens for local variation. It does not establish a universal margin of error.

## Troubleshooting

| Symptom                            | What to check                                                                                                                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WebGPU is unavailable              | Use HTTPS or localhost. Check browser support and hardware acceleration. Try a WebGL2 scene for a rendering test. WebGL2 cannot run the WebGPU benchmark or VRAM check.                       |
| History is empty or a save fails   | Check the browser profile and site address. Localhost and the hosted site have separate histories. Check storage permissions and capacity. Export the current result before leaving the page. |
| Memory allocation fails            | Try a smaller budget. Browser limits can be lower than installed memory, and the system decides where buffers reside.                                                                         |
| Scores vary                        | Match the mode, method ID, settings and power profile. Close unrelated workloads, keep the tab visible and repeat under similar conditions.                                                   |
| Render FPS exceeds display refresh | The test counts finished frames. The preview updates separately and can show fewer frames than the GPU finishes.                                                                              |

## Support Vigilum

All tests are free. If you’d like to help cover hosting and development costs, you can [support Vigilum on Buy Me a Coffee](https://buymeacoffee.com/savvysvon).

## Reporting issues

See [CONTRIBUTING.md](CONTRIBUTING.md) for help reporting benchmark discrepancies and proposing changes. Follow [SECURITY.md](SECURITY.md) for security reports.

## Rights

Vigilum’s source is public for inspection, local testing and contributions. See [rights and permissions](NOTICE.md) for code and branding terms and [bundled notices](static/notices.txt) for third-party licenses.
