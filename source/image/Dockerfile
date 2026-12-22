# The image every Execution's container runs, linux/amd64 only. The build context is source/, and
# every build argument comes from bom.json: `go run . buildargs` in source/image. smoke.sh builds
# and checks it.
ARG BASE_IMAGE
ARG SHIM_IMAGE

FROM ${SHIM_IMAGE} AS shim

# Everything downloaded is verified by ADD and unpacked here, so no archive reaches a layer of the
# final image.
FROM ${BASE_IMAGE} AS tools

ARG AGTK_URL AGTK_SHA256
ARG CLAUDE_CODE_URL CLAUDE_CODE_SHA256
ARG CODEX_URL CODEX_SHA256
ARG CODEX_CODE_MODE_HOST_URL CODEX_CODE_MODE_HOST_SHA256
ARG GH_URL GH_SHA256
ARG GO_URL GO_SHA256
ARG GOLANGCI_LINT_URL GOLANGCI_LINT_SHA256
ARG GT_URL GT_SHA256
ARG LYDITE_URL LYDITE_SHA256
ARG NODE_URL NODE_SHA256

ADD --checksum=sha256:${AGTK_SHA256} ${AGTK_URL} /dl/agtk.tar.gz
ADD --checksum=sha256:${CLAUDE_CODE_SHA256} ${CLAUDE_CODE_URL} /dl/claude
ADD --checksum=sha256:${CODEX_SHA256} ${CODEX_URL} /dl/codex.tar.gz
ADD --checksum=sha256:${CODEX_CODE_MODE_HOST_SHA256} ${CODEX_CODE_MODE_HOST_URL} /dl/codex-code-mode-host.tar.gz
ADD --checksum=sha256:${GH_SHA256} ${GH_URL} /dl/gh.tar.gz
ADD --checksum=sha256:${GO_SHA256} ${GO_URL} /dl/go.tar.gz
ADD --checksum=sha256:${GOLANGCI_LINT_SHA256} ${GOLANGCI_LINT_URL} /dl/golangci-lint.tar.gz
ADD --checksum=sha256:${GT_SHA256} ${GT_URL} /dl/gt.tar.gz
ADD --checksum=sha256:${LYDITE_SHA256} ${LYDITE_URL} /dl/lydite
ADD --checksum=sha256:${NODE_SHA256} ${NODE_URL} /dl/node.tar.xz

# A process exec'd in a sandbox gets only the environment it is passed, so GOTOOLCHAIN is set in
# Go's own go.env: the pinned toolchain never downloads another.
RUN set -eu; \
	mkdir -p /out/bin; \
	tar -xzf /dl/agtk.tar.gz -C /out/bin agtk; \
	tar -xzf /dl/gt.tar.gz -C /out/bin gt; \
	tar -xzf /dl/codex.tar.gz -C /out/bin; \
	mv /out/bin/codex-x86_64-unknown-linux-musl /out/bin/codex; \
	tar -xzf /dl/codex-code-mode-host.tar.gz -C /out/bin; \
	mv /out/bin/codex-code-mode-host-x86_64-unknown-linux-musl /out/bin/codex-code-mode-host; \
	tar -xzf /dl/gh.tar.gz -C /tmp; \
	mv /tmp/gh_*/bin/gh /out/bin/gh; \
	tar -xzf /dl/golangci-lint.tar.gz -C /tmp; \
	mv /tmp/golangci-lint-*/golangci-lint /out/bin/golangci-lint; \
	cp /dl/claude /dl/lydite /out/bin/; \
	tar -xzf /dl/go.tar.gz -C /out; \
	sed -i 's/^GOTOOLCHAIN=.*/GOTOOLCHAIN=local/' /out/go/go.env; \
	grep -qx GOTOOLCHAIN=local /out/go/go.env; \
	ln -s ../go/bin/go ../go/bin/gofmt /out/bin/; \
	chmod 755 /out/bin/*; \
	tar -xJf /dl/node.tar.xz -C /tmp; \
	mv /tmp/node-v*/bin/* /out/bin/; \
	mv /tmp/node-v*/lib /tmp/node-v*/include /out/

FROM tools AS factory

COPY factory /src
WORKDIR /src
RUN CGO_ENABLED=0 /out/go/bin/go build -trimpath -ldflags='-s -w' -o /agtk-factory .

FROM ${BASE_IMAGE}

ARG APK_PACKAGES
RUN apk add --no-cache ${APK_PACKAGES}

COPY --from=tools /out /usr/local
COPY --from=factory /agtk-factory /usr/local/bin/agtk-factory
COPY --from=shim /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY image/bom.json /etc/agtk-factory/bom.json

RUN adduser -D -h /home/agent -s /bin/bash agent \
	&& install -d -o agent -g agent /workspace

# Settings are user config files because an exec'd process does not inherit ENV. Each tool stays at
# the version the bill of materials pins.
USER agent
RUN set -eu; \
	cd /home/agent; \
	mkdir -p .config/agentic-toolkit .config/gt .claude .codex; \
	printf 'auto_update:\n  enabled: false\n' | tee .config/agentic-toolkit/config.yaml >.config/gt/config.yaml; \
	printf '{\n  "env": {\n    "DISABLE_AUTOUPDATER": "1"\n  }\n}\n' >.claude/settings.json; \
	printf 'check_for_update_on_startup = false\n' >.codex/config.toml

WORKDIR /workspace
CMD ["sleep", "infinity"]
