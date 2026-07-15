# GitHub upload checklist

1. Commit the source tree, including `config.local.json.example` but never `config.local.json`.
2. Confirm `data` contains only `data/generated/.gitkeep`.
3. Run `pnpm install`, `pnpm test`, and `pnpm run smoke:electron` when verifying source changes.
4. Create a GitHub Release for version `1.1.0`.
5. Upload `dist/FigureCreate-1.1.0-portable.exe`, `dist/FigureCreate-1.1.0-Setup.exe`, and `dist/SHA256SUMS.txt` as Release assets.
6. Do not force-add `dist` to the Git repository; `.gitignore` keeps large binaries out of source history.
7. Note that the current Windows builds are not Authenticode-signed and may show a SmartScreen warning.
