---
about: "Codex needs codex-code-mode-host beside its executable, at the same version"
saw: ["source/image/bom.go", "source/image/Dockerfile", "source/image/smoke.sh"]
---
Codex 0.179.0 lists most of its models as `code_mode_only`, and those run tools through a separate
release asset, `codex-code-mode-host`, found beside the `codex` executable. The image installs both
(`source/image/Dockerfile`), `source/image/bom.go` refuses differing versions, and
`source/image/smoke.sh` checks the placement. No model turn has confirmed the pairing works.
