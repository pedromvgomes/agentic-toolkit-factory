module github.com/pedromvgomes/agentic-toolkit-factory/source/server

go 1.27.5

require (
	github.com/coreos/go-oidc/v3 v3.22.0
	github.com/pedromvgomes/agentic-toolkit-factory/contracts/notifications-api v0.0.0
	github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api v0.0.0
	github.com/pedromvgomes/agentic-toolkit-factory/contracts/sessions-api v0.0.0
	go.vipengele.org/cli/core v0.10.0
	go.vipengele.org/cli/spec v0.4.5
	go.vipengele.org/commons v0.8.0
	go.vipengele.org/config v0.2.4
	go.vipengele.org/github v0.2.0
	go.vipengele.org/httpserver v0.4.1
	go.vipengele.org/httpserver/openapi v0.2.0
)

require (
	github.com/getkin/kin-openapi v0.154.0 // indirect
	github.com/go-jose/go-jose/v4 v4.1.8 // indirect
	github.com/go-openapi/jsonpointer v0.22.5 // indirect
	github.com/go-openapi/swag/jsonname v0.25.5 // indirect
	github.com/gorilla/mux v1.8.0 // indirect
	github.com/inconshreveable/mousetrap v1.1.0 // indirect
	github.com/santhosh-tekuri/jsonschema/v6 v6.0.3 // indirect
	github.com/spf13/cobra v1.10.2 // indirect
	github.com/spf13/pflag v1.1.0 // indirect
	go.vipengele.org/cli/state v0.1.4 // indirect
	go.vipengele.org/host v0.2.0 // indirect
	go.vipengele.org/httpclient v0.5.0 // indirect
	go.vipengele.org/resilience v0.3.4 // indirect
	go.yaml.in/yaml/v3 v3.0.6 // indirect
	go.yaml.in/yaml/v4 v4.0.0 // indirect
	golang.org/x/mod v0.44.0 // indirect
	golang.org/x/oauth2 v0.36.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
	golang.org/x/term v0.49.0 // indirect
	golang.org/x/text v0.41.0 // indirect
)

replace github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api => ../../contracts/rest-api

replace github.com/pedromvgomes/agentic-toolkit-factory/contracts/notifications-api => ../../contracts/notifications-api

replace github.com/pedromvgomes/agentic-toolkit-factory/contracts/sessions-api => ../../contracts/sessions-api
