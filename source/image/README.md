# The container image

The `linux/amd64` image every Execution's container runs (`docs/adr/0009-*`, `docs/adr/0010-*`).
`bom.json` pins what goes into it, `Dockerfile` builds it and
`.github/workflows/image-publish.yml` publishes it to Cloudflare's managed registry.

## Set up publishing

A merge to `main` that changes `source/factory/`, `Dockerfile*`, `bom.json`, a `.go` file of
`source/image/`, `go.mod`, `smoke.sh` or `publish/` publishes the image. Before the first such
merge, in the repository's settings on GitHub:

1. Create the environment `cloudflare`. If a workflow run has created it, edit that one.
2. Limit its deployment branches to `main`. This is what keeps the token from a run of any other
   branch.
3. Add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to the environment, not to
   the repository.

Give the token **Containers write**. Cloudflare does not document which permission
`wrangler containers push` needs, and no publish has confirmed that this one is enough.

## Published images

The job summary of an `image-publish` run names the digest, as
`registry.cloudflare.com/agtk-factory@sha256:...`. The reference has no account id, which
`wrangler` fills in.

Every publish adds an image, and they accumulate against Cloudflare's 50 GB limit until someone
deletes them.

## Build and check

```bash
source/image/smoke.sh
```

It builds the image and checks what a container of it holds. It needs Go and Docker. On a host
that is not `x86_64` the image runs under emulation, and `go test -race` inside it is skipped.

## Move a pin

Edit `bom.json`, then run `smoke.sh`.

- A tool: change `version` and `sha256`, the checksum of the file at `url` with `{version}` filled
  in. `codex` and `codex-code-mode-host` move together, to the same version.
- The base image: change `digest`.
- The sandbox shim: change `version` and `digest`. The version equals that of the
  `@cloudflare/sandbox` package the Worker depends on.
- An `apk` package: change its version. Wolfi removes old package versions after some months, and
  the build fails on a removed one.
