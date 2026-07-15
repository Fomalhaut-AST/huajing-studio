# Security

## Local secrets

This repository must never contain `config.local.json`, user data, generated images, history, or log files. The tracked `config.local.json.example` contains no API key.

Electron stores runtime configuration and user data under `%APPDATA%\FigureCreate`. The web development mode uses local files that are excluded by `.gitignore`.

## Release artifacts

Portable and installer builds are produced from the same secret-free application bundle. The packaging configuration excludes private configuration, history, generated images, tests, logs, and development dependencies.

Verify release artifacts against `dist\SHA256SUMS.txt` before publishing.

## Reporting

Do not include API keys, private prompts, uploaded files, or generated images in public issue reports.
