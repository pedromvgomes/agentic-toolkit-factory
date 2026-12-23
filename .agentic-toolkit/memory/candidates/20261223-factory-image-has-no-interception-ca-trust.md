---
about: "the Factory image does not wire up the interception CA that the sandbox spike's image needs"
saw:
  - source/image/Dockerfile
  - spikes/cloudflare-sandbox/Dockerfile
  - spikes/cloudflare-sandbox/src/sandbox.ts
---

`spikes/cloudflare-sandbox/Dockerfile` links `/etc/ssl/certs/ca-certificates.crt` to
`/etc/cloudflare/certs/cloudflare-containers-ca.crt` (present only once an HTTPS intercept is
registered) and its entrypoint exits without it. `src/sandbox.ts` also passes `trustEnv`
(`NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `GIT_SSL_CAINFO`, `CURL_CA_BUNDLE`,
`CODEX_CA_CERTIFICATE`) on the agent exec. `source/image/Dockerfile` has neither the link nor an
entrypoint check (`CMD ["sleep","infinity"]`), so an intercepted HTTPS request from that image
fails TLS unless whoever starts it supplies the trust. Read from the two Dockerfiles; not run.
