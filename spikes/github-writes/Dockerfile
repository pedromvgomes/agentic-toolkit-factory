# syntax=docker/dockerfile:1
FROM node:24-trixie-slim@sha256:af02d57b57719b9657a45199a79264a9437940cd55b3c7b3fc99615654f124a0

RUN apt-get update \
	&& apt-get install -y --no-install-recommends bash ca-certificates curl git jq \
	&& rm -rf /var/lib/apt/lists/* \
	&& curl -fsSL https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_linux_amd64.tar.gz \
		| tar -xz --strip-components=2 -C /usr/local/bin gh_2.108.0_linux_amd64/bin/gh \
	&& curl -fsSL https://github.com/pedromvgomes/agentic-toolkit/releases/download/v0.34.0/agtk_0.34.0_linux_amd64.tar.gz \
		| tar -xz -C /usr/local/bin agtk

# Every HTTPS request is intercepted and re-signed with this CA, which exists only at run time.
RUN ln -sf /etc/cloudflare/certs/cloudflare-containers-ca.crt /etc/ssl/certs/ca-certificates.crt \
	&& useradd --create-home --home-dir /home/agent --shell /bin/bash --user-group agent \
	&& install -d -o agent -g agent /workspace

USER agent
WORKDIR /workspace
ENTRYPOINT ["sleep", "infinity"]
