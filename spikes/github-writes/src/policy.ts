// The list of GitHub writes a session may make. Everything not named here is refused.
import { Kind, parse, valueFromASTUntyped, type OperationDefinitionNode } from "graphql";

export type Verdict = { allow: true } | { allow: false; reason: string };

export type Context = {
	repo: string; // owner/name
	branch: string; // the session's own branch
	// Resolves GraphQL label node IDs to label names.
	labelNames: (ids: string[]) => Promise<string[]>;
};

const allow: Verdict = { allow: true };
const refuse = (reason: string): Verdict => ({ allow: false, reason });

// Labels a session may put on or take off an item.
const labels = new Set(
	["stub", "needs-info", "backlog-item", "feature", "initiative", "blocked"].map((l) => `agtk:${l}`),
);

function checkLabels(names: unknown): Verdict {
	if (!Array.isArray(names)) return refuse("labels is not a list");
	for (const name of names) {
		if (typeof name !== "string" || !labels.has(name.toLowerCase())) {
			return refuse(`label ${JSON.stringify(name)} is not allowed`);
		}
	}
	return allow;
}

function onlyKeys(value: unknown, keys: string[]): Verdict {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse("body is not an object");
	const extra = Object.keys(value).filter((k) => !keys.includes(k));
	return extra.length ? refuse(`fields not allowed: ${extra.join(", ")}`) : allow;
}

export async function checkRest(
	ctx: Context,
	method: string,
	pathname: string,
	body: Record<string, unknown> | undefined,
): Promise<Verdict> {
	const prefix = `/repos/${ctx.repo}/`.toLowerCase();
	if (!pathname.toLowerCase().startsWith(prefix)) return refuse("write outside the repository");
	const path = pathname.slice(prefix.length);
	let match: RegExpExecArray | null;

	if (method === "DELETE") {
		match = /^issues\/\d+\/labels\/([^/]+)$/.exec(path);
		return match ? checkLabels([decodeURIComponent(match[1])]) : refuse("DELETE not allowed");
	}

	const rules: [string, RegExp, string[]][] = [
		["POST", /^issues$/, ["title", "body", "labels"]],
		["PATCH", /^issues\/\d+$/, ["title", "body"]],
		["POST", /^issues\/\d+\/comments$/, ["body"]],
		["POST", /^issues\/\d+\/labels$/, ["labels"]],
		["POST", /^issues\/\d+\/sub_issues$/, ["sub_issue_id"]],
		["POST", /^issues\/\d+\/dependencies\/blocked_by$/, ["issue_id"]],
		["POST", /^labels$/, ["name", "color", "description"]],
		["PATCH", /^labels\/[^/]+$/, ["new_name", "color", "description"]],
		["POST", /^pulls$/, ["title", "body", "head", "base", "draft", "maintainer_can_modify"]],
	];
	const rule = rules.find(([m, pattern]) => m === method && pattern.test(path));
	if (!rule) return refuse(`${method} ${path} is not on the list`);
	const keys = onlyKeys(body, rule[2]);
	if (!keys.allow) return keys;

	// Renaming a label to a queue label would queue every item that carries it.
	if (body?.new_name !== undefined) {
		const current = decodeURIComponent(path.slice("labels/".length));
		if (String(body.new_name).toLowerCase() !== current.toLowerCase()) return refuse("renaming a label");
	}
	return body?.labels !== undefined ? checkLabels(body.labels) : allow;
}

const mutations: Record<string, string[]> = {
	createIssue: ["repositoryId", "title", "body", "labelIds", "projectIds"],
	updateIssue: ["id", "title", "body"],
	addComment: ["subjectId", "body"],
	addLabelsToLabelable: ["labelableId", "labelIds"],
	removeLabelsFromLabelable: ["labelableId", "labelIds"],
	createPullRequest: ["repositoryId", "baseRefName", "headRefName", "title", "body", "draft", "maintainerCanModify"],
};

export type GraphQLBody = { query?: unknown; variables?: unknown; operationName?: unknown };

export function operation(body: GraphQLBody): OperationDefinitionNode | undefined {
	if (typeof body.query !== "string") return undefined;
	let definitions;
	try {
		definitions = parse(body.query).definitions;
	} catch {
		return undefined;
	}
	const operations = definitions.filter((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION);
	if (body.operationName) return operations.find((o) => o.name?.value === body.operationName);
	return operations.length === 1 ? operations[0] : undefined;
}

export async function checkGraphQL(ctx: Context, body: GraphQLBody): Promise<Verdict> {
	const op = operation(body);
	if (!op) return refuse("unreadable GraphQL document");
	if (op.operation === "query") return allow;
	if (op.operation !== "mutation") return refuse(`${op.operation} is not allowed`);

	const variables = (body.variables ?? {}) as Record<string, unknown>;
	// Every root field is checked, so an allowed change cannot carry a second one.
	for (const field of op.selectionSet.selections) {
		if (field.kind !== Kind.FIELD) return refuse("fragment at the root of a mutation");
		const name = field.name.value;
		if (!Object.hasOwn(mutations, name)) return refuse(`mutation ${name} is not on the list`);
		const args = field.arguments ?? [];
		if (args.length !== 1 || args[0].name.value !== "input") return refuse(`${name} takes one input argument`);
		const input = valueFromASTUntyped(args[0].value, variables) as Record<string, unknown>;
		const keys = onlyKeys(input, mutations[name]);
		if (!keys.allow) return refuse(`${name}: ${keys.reason}`);
		// gh sends projectIds with every labelled issue; a value would add the item to a project.
		const projects = input.projectIds;
		if (projects != null && !(Array.isArray(projects) && projects.length === 0)) return refuse(`${name}: projects`);
		if (input.labelIds !== undefined && input.labelIds !== null) {
			const ids = input.labelIds;
			if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return refuse("labelIds is not a list of IDs");
			const verdict = checkLabels(await ctx.labelNames(ids));
			if (!verdict.allow) return verdict;
		}
	}
	return allow;
}

const zeroOid = /^0+$/;
const command = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) (\S+)$/;

// Reads the command list at the head of a git-receive-pack request. Returns
// undefined while the list is incomplete.
export function parseCommands(bytes: Uint8Array): { new: string; ref: string }[] | string | undefined {
	const decoder = new TextDecoder();
	const commands: { new: string; ref: string }[] = [];
	let at = 0;
	while (at + 4 <= bytes.length) {
		const length = decoder.decode(bytes.subarray(at, at + 4));
		if (!/^[0-9a-f]{4}$/.test(length)) return "not a pkt-line";
		const n = Number.parseInt(length, 16);
		if (n === 0) return commands;
		if (n < 4) return "unexpected pkt-line";
		if (at + n > bytes.length) return undefined;
		const line = decoder.decode(bytes.subarray(at + 4, at + n)).split("\0")[0].replace(/\n$/, "");
		at += n;
		if (/^shallow [0-9a-f]+$/.test(line)) continue;
		const match = command.exec(line);
		if (!match) return `command not understood: ${line.slice(0, 40)}`;
		commands.push({ new: match[2], ref: match[3] });
	}
	return undefined;
}

// An empty list is the probe git sends before a large push, and changes nothing.
export function checkPush(ctx: Context, commands: { new: string; ref: string }[]): Verdict {
	const refs = [`refs/heads/${ctx.branch}`, "refs/heads/mockups"];
	for (const c of commands) {
		if (!refs.includes(c.ref)) return refuse(`push to ${c.ref} is not allowed`);
		if (zeroOid.test(c.new)) return refuse(`deleting ${c.ref} is not allowed`);
	}
	return allow;
}
