import type { Sandbox, Mode } from "./sandbox";

export { Deny, GitHubWrites, Sandbox } from "./sandbox";

declare global {
	interface Env {
		SANDBOX: DurableObjectNamespace<Sandbox>;
		RUNNER_TOKEN: string;
		GITHUB_TOKEN: string;
		REPO: string;
	}

	namespace Cloudflare {
		interface GlobalProps {
			mainModule: typeof import("./index");
			durableNamespaces: "Sandbox";
		}
	}
}

// POST /sandboxes/<name>/exec {"command": "...", "mode": "enforce"|"inject", "branch": "..."}
// POST /sandboxes/<name>/stop
export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const encoder = new TextEncoder();
		const [a, b] = await Promise.all(
			[request.headers.get("authorization") ?? "", `Bearer ${env.RUNNER_TOKEN}`].map((v) =>
				crypto.subtle.digest("SHA-256", encoder.encode(v)),
			),
		);
		if (!env.RUNNER_TOKEN || !crypto.subtle.timingSafeEqual(a, b)) return new Response("Unauthorized", { status: 401 });

		const match = /^\/sandboxes\/([a-z0-9-]{1,63})\/(exec|stop)$/.exec(new URL(request.url).pathname);
		if (!match || request.method !== "POST") return new Response("Not found", { status: 404 });
		const sandbox = env.SANDBOX.getByName(match[1]);
		if (match[2] === "stop") {
			await sandbox.stop();
			return Response.json({ running: false });
		}
		const body = (await request.json()) as { command: string; mode?: Mode; branch?: string };
		return Response.json(
			await sandbox.exec(body.command, { mode: body.mode === "inject" ? "inject" : "enforce", branch: body.branch ?? "session/spike" }),
		);
	},
} satisfies ExportedHandler<Env>;
