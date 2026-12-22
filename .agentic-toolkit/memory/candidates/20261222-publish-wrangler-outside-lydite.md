---
about: "lydite does not scan the wrangler lockfile that runs with the Cloudflare token"
saw: [".lydite/components.yml", "source/image/publish/package.json"]
---
The components in `.lydite/components.yml` are Go projects, so lydite's vulnerability and licence
checks do not read `source/image/publish/package-lock.json`. Its tree, installed by
`.github/workflows/image-publish.yml`, holds licences such as LGPL-3.0-or-later (optional sharp
binaries). A green lydite run says nothing about it.
