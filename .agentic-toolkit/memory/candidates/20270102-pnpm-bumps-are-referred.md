---
about: "Dependency bumps of source/app/ui are referred by lydite"
saw: [".lydite/exemptions.yml", "source/app/ui/pnpm-lock.yaml"]
---

The `dependency-version-bump` entry of `.lydite/exemptions.yml` lists `source/app/ui/package-lock.json`,
but that package locks with `source/app/ui/pnpm-lock.yaml`. gt derives `package-lock.json` for every
npm directory (`bumpPaths` in pedromvgomes/gt `source/gt/internal/repogov/exemptions.go`). The
`product-code` entry covers `source/app/ui/**` with no version condition.
