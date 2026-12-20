# Contributing to Vigilum

Report security concerns [privately](SECURITY.md). For a benchmark discrepancy, open a benchmark issue. If you plan to change scoring, timing or verification, explain the problem in an issue before writing code.

## Reporting a benchmark problem

Include the test, settings, browser, operating system, steps to reproduce and the expected and actual results. Say whether you switched tabs, used a power-saving mode or ran other workloads. For a graphics issue, distinguish the displayed render FPS from the smoothness of the preview.

For comparisons, include both method IDs, app versions and measurements from the JSON exports. For GPU scenes, include the scene version and resolution. Remove personal information and device identifiers. Share only the relevant fields.

## Submitting a change

1. Read the [project permissions](NOTICE.md) and [contribution terms](#contribution-terms).
2. On [GitHub](https://github.com/SavvySvon/vigilum.online), choose **Fork**. In your fork, copy the HTTPS URL from **Code** and use it in the [local setup instructions](README.md#run-locally).
3. From your fork’s `main` branch, create a short-lived branch. Use a descriptive name such as `fix/history-selection` or `docs/local-setup`.
4. Make one focused change. For a bug fix, add a regression test that reproduces the original failure where practical.
5. Run `pnpm verify`. For changes to the interface, workloads or History, run the relevant [browser tests](README.md#browser-tests) against that build.
6. Review the diff. Exclude personal exports, credentials, logs and generated files. Commit your changes, push the branch to your fork and open a pull request against `SavvySvon/vigilum.online` on `main`.

Describe what you tested and any checks you could not run. Distinguish physical devices from emulated profiles.

## Benchmark changes

- Explain what the workload measures, what it verifies and how failures or interruptions affect the result.
- If a change affects comparability, update the method or formula ID. Check older exports and History comparisons, including incompatible settings.
- Support performance claims with the workload settings, browser, hardware and measured results. Explain what any new dependency provides.

## Contribution terms

You retain ownership of your original work. By submitting a pull request, you give SavvySvon a nonexclusive, worldwide, royalty-free license to use, modify, publish, distribute and host your contribution as part of Vigilum, including future releases and commercial versions. This includes allowing others to use your contribution under [Vigilum’s project terms](NOTICE.md).

Submit only work you have the right to contribute. For third-party code or artwork, identify the source, license and any changes you made. Include all required notices.
