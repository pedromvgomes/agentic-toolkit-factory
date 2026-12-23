import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { checkGraphQL, checkPush, checkRest, operation, parseCommands, type Context, type GraphQLBody, type Verdict } from "./policy";

// "inject" adds the token and enforces nothing: the baseline for cost, and for recording calls.
export type Mode = "enforce" | "inject";
export type Props = { mode: Mode; branch: string };

const caPath = "/etc/cloudflare/certs/cloudflare-containers-ca.crt";
const placeholder = "ghp_placeholder_not_a_real_token";
const env = {
	HOME: "/home/agent",
	PATH: "/usr/local/bin:/usr/bin:/bin",
	GH_TOKEN: placeholder,
	GH_PROMPT_DISABLED: "1",
	SSL_CERT_FILE: caPath,
	GIT_SSL_CAINFO: caPath,
	CURL_CA_BUNDLE: caPath,
	NODE_EXTRA_CA_CERTS: caPath,
};
const maxHead = 64 * 1024;
const maxBody = 1024 * 1024;

export class GitHubWrites extends WorkerEntrypoint<Env, Props> {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const host = url.hostname;
		// The URL comes from the Host header, which the container controls.
		if (url.protocol !== "https:" || (host !== "github.com" && host !== "api.github.com")) return new Response("Blocked\n", { status: 403 });

		const headers = new Headers(request.headers);
		headers.set(
			"authorization",
			host === "github.com" ? `Basic ${btoa(`x-access-token:${this.env.GITHUB_TOKEN}`)}` : `Bearer ${this.env.GITHUB_TOKEN}`,
		);
		const log: Record<string, unknown> = { method: request.method, host, path: url.pathname, mode: this.ctx.props.mode };
		const send = (body: BodyInit | null) => fetch(url, { method: request.method, headers, body, redirect: "manual" });
		const answer = (verdict: Verdict, body: BodyInit | null): Promise<Response> | Response => {
			log.verdict = verdict.allow ? "allow" : verdict.reason;
			console.log(JSON.stringify(log));
			return verdict.allow ? send(body) : Response.json({ message: `Refused: ${verdict.reason}` }, { status: 403 });
		};
		const enforce = this.ctx.props.mode === "enforce";
		const context: Context = { repo: this.env.REPO, branch: this.ctx.props.branch, labelNames: (ids) => this.labelNames(ids) };

		return host === "github.com"
			? this.git(request, url, context, enforce, answer)
			: this.api(request, url, context, enforce, log, answer);
	}

	private async git(request: Request, url: URL, context: Context, enforce: boolean, answer: Answer): Promise<Response> {
		const prefix = `/${context.repo}`.toLowerCase();
		const path = url.pathname.toLowerCase().replace(`${prefix}.git/`, `${prefix}/`);
		const read =
			(request.method === "GET" && path === `${prefix}/info/refs`) ||
			(request.method === "POST" && path === `${prefix}/git-upload-pack`);
		if (!enforce || read) return answer({ allow: true }, request.body);
		if (request.method !== "POST" || path !== `${prefix}/git-receive-pack` || !request.body) {
			return answer({ allow: false, reason: "not a git endpoint of the repository" }, null);
		}
		if (request.headers.has("content-encoding")) return answer({ allow: false, reason: "compressed push" }, null);

		// Only the command list is read; the pack behind it is streamed through.
		const reader = request.body.getReader();
		const chunks: Uint8Array[] = [];
		let head = new Uint8Array(0);
		let commands: ReturnType<typeof parseCommands>;
		while ((commands = parseCommands(head)) === undefined) {
			const { done, value } = await reader.read();
			if (done || head.length > maxHead) break;
			chunks.push(value);
			head = new Uint8Array([...head, ...value]);
		}
		const verdict: Verdict = Array.isArray(commands)
			? checkPush(context, commands)
			: { allow: false, reason: commands ?? "incomplete command list" };
		if (!verdict.allow) {
			// Unread request bytes can leave git waiting, so the body is drained.
			while (!(await reader.read()).done);
			return answer(verdict, null);
		}
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				for (const chunk of chunks) controller.enqueue(chunk);
			},
			async pull(controller) {
				const { done, value } = await reader.read();
				if (done) controller.close();
				else controller.enqueue(value);
			},
		});
		const length = request.headers.get("content-length");
		return answer(verdict, length ? stream.pipeThrough(new FixedLengthStream(Number(length))) : stream);
	}

	private async api(
		request: Request,
		url: URL,
		context: Context,
		enforce: boolean,
		log: Record<string, unknown>,
		answer: Answer,
	): Promise<Response> {
		if (request.method === "GET" || request.method === "HEAD") return answer({ allow: true }, null);

		const text = await request.text();
		if (text.length > maxBody) return answer({ allow: false, reason: "body too large" }, null);
		let body: Record<string, unknown> | undefined;
		try {
			body = text ? JSON.parse(text) : undefined;
		} catch {
			return answer({ allow: !enforce, reason: "body is not JSON" } as Verdict, text);
		}
		const graphql = url.pathname === "/graphql" && request.method === "POST";
		if (graphql) {
			const op = body && operation(body as GraphQLBody);
			log.graphql = op && {
				type: op.operation,
				name: op.name?.value,
				fields: op.selectionSet.selections.map((s) => (s.kind === "Field" ? s.name.value : s.kind)),
				variables: Object.keys((body?.variables as object) ?? {}),
				input: Object.keys((body?.variables as { input?: object })?.input ?? {}),
			};
		} else {
			log.keys = Object.keys(body ?? {});
		}
		// The parsed body is what is forwarded, so GitHub reads what was checked.
		const forwarded = body === undefined ? null : JSON.stringify(body);
		if (!enforce) return answer({ allow: true }, forwarded);
		if (url.search) return answer({ allow: false, reason: "query string on a write" }, null);
		const verdict = graphql
			? await checkGraphQL(context, (body ?? {}) as GraphQLBody)
			: await checkRest(context, request.method, url.pathname, body);
		return answer(verdict, forwarded);
	}

	private async labelNames(ids: string[]): Promise<string[]> {
		const response = await fetch("https://api.github.com/graphql", {
			method: "POST",
			headers: { authorization: `Bearer ${this.env.GITHUB_TOKEN}`, "user-agent": "github-writes-spike" },
			body: JSON.stringify({ query: "query($ids:[ID!]!){nodes(ids:$ids){... on Label{name}}}", variables: { ids } }),
		});
		const result = (await response.json()) as { data?: { nodes: ({ name?: string } | null)[] } };
		// An ID that names no label resolves to "", which is not on the list.
		return ids.map((_, i) => result.data?.nodes[i]?.name ?? "");
	}
}

type Answer = (verdict: Verdict, body: BodyInit | null) => Promise<Response> | Response;

export class Deny extends WorkerEntrypoint<Env> {
	fetch(request: Request): Response {
		console.log(`Blocked ${new URL(request.url).hostname}`);
		return new Response("Blocked\n", { status: 403 });
	}
}

export class Sandbox extends DurableObject<Env> {
	async exec(command: string, props: Props) {
		const container = this.ctx.container!;
		// Intercepts are registered on each call so the mode and branch follow the call,
		// and before start(), which is what creates the CA file.
		for (const host of ["github.com", "api.github.com"]) {
			await container.interceptOutboundHttps(host, this.ctx.exports.GitHubWrites({ props }));
		}
		await container.interceptAllOutboundHttp(this.ctx.exports.Deny);
		await container.interceptOutboundHttps("*", this.ctx.exports.Deny);
		if (!container.running) {
			container.start({ image: container.images.agent, instance: "standard-1", enableInternet: false });
		}
		await container.setInactivityTimeout(10 * 60 * 1000);
		const started = Date.now();
		const process = await container.exec(["/bin/bash", "-c", command], { cwd: "/workspace", env });
		const output = await process.output();
		const decoder = new TextDecoder();
		return {
			exitCode: output.exitCode,
			ms: Date.now() - started,
			stdout: decoder.decode(output.stdout),
			stderr: decoder.decode(output.stderr),
		};
	}

	async stop() {
		if (this.ctx.container!.running) await this.ctx.container!.destroy("Stopped by request");
	}
}
