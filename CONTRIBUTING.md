# Contributing

Thanks for helping out. Bug reports, hardware test results and pull requests are all welcome.

## Reporting bugs

Open an [issue](https://github.com/idiazraz/gn630v-alphawrt/issues/new/choose) using the bug template. Say which hardware and version you used, what you expected, and what happened. Logs help a lot.

## Pull requests

1. Fork the repo and branch from `main`.
2. Keep each pull request to one change.
3. Run the checks locally before pushing (see below).
4. Write commit messages in the [Conventional Commits](https://www.conventionalcommits.org/) style, e.g. `fix(ui): handle empty lease list`.
5. Open the pull request and fill in the template.

## Running the checks

```bash
python3 tests/test_syntax.py
python3 tests/test_report.py                   # the downloadable report holds no secrets
node package/alphawrt-ui/ui/check-line.mjs
package/alphawrt-ui/ui/build.sh --check       # after changing Simple UI markup or styles; Linux or macOS
docker run --rm -v "$PWD:/repo:ro" openwrt/rootfs:x86-64 /bin/sh /repo/tools/check-ucode.sh
```

`.github/workflows/packages.yml` lists the tests for each package (TR-069, mesh, hotspot block, half-bridge, fibre monitor, updates) with the commands to run them; the one for the home lab metrics is in `tests.yml`.

## License

By contributing you agree your work is released under this repository's licence (GPL-2.0).
