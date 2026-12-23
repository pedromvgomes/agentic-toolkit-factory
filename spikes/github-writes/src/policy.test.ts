import assert from "node:assert/strict";
import { test } from "node:test";
import { checkGraphQL, checkPush, checkRest, parseCommands } from "./policy.ts";

const ctx = {
	repo: "o/r",
	branch: "session/1",
	labelNames: async (ids: string[]) => ids.map((id) => (id === "q" ? "agtk:queued" : "agtk:stub")),
};
const allowed = async (v: Promise<{ allow: boolean }> | { allow: boolean }) => (await v).allow;
const pkt = (line: string) => (line.length + 4).toString(16).padStart(4, "0") + line;
const oid = "a".repeat(40);
const push = (ref: string, to = oid) =>
	checkPush(ctx, parseCommands(new TextEncoder().encode(`${pkt(`${oid} ${to} ${ref}\0report-status\n`)}0000PACK`)) as never);

test("only the session branch and mockups are pushable, and neither deletable", async () => {
	assert.equal(await allowed(push("refs/heads/session/1")), true);
	assert.equal(await allowed(push("refs/heads/mockups")), true);
	assert.equal(await allowed(push("refs/heads/main")), false);
	assert.equal(await allowed(push("refs/tags/mockups")), false);
	assert.equal(await allowed(push("refs/heads/mockups", "0".repeat(40))), false);
});

test("queue labels are refused on every REST route that applies a label", async () => {
	for (const label of ["agtk:queued", "AGTK:Feature-Queued"]) {
		assert.equal(await allowed(checkRest(ctx, "POST", "/repos/o/r/issues", { title: "t", labels: [label] })), false);
		assert.equal(await allowed(checkRest(ctx, "POST", "/repos/o/r/issues/1/labels", { labels: [label] })), false);
	}
	assert.equal(await allowed(checkRest(ctx, "DELETE", "/repos/o/r/issues/1/labels/agtk%3Astub", undefined)), true);
	assert.equal(await allowed(checkRest(ctx, "PATCH", "/repos/o/r/labels/agtk:stub", { new_name: "agtk:queued" })), false);
	assert.equal(await allowed(checkRest(ctx, "PUT", "/repos/o/r/pulls/1/merge", {})), false);
});

test("a second change beside an allowed one is refused", async () => {
	const query = `mutation($a: AddCommentInput!) { addComment(input: $a) { clientMutationId }
		x: mergePullRequest(input: {pullRequestId: "p"}) { clientMutationId } }`;
	assert.equal(await allowed(checkGraphQL(ctx, { query, variables: { a: { subjectId: "s", body: "b" } } })), false);
});

test("an issue is not added to a project", async () => {
	const query = `mutation($p: [ID!]) { createIssue(input: {repositoryId: "r", title: "t", projectIds: $p}) { clientMutationId } }`;
	assert.equal(await allowed(checkGraphQL(ctx, { query, variables: { p: [] } })), true);
	assert.equal(await allowed(checkGraphQL(ctx, { query, variables: { p: ["x"] } })), false);
});

test("labels given by ID are refused by name, however the value is passed", async () => {
	const query = `mutation($l: [ID!]) { createIssue(input: {repositoryId: "r", title: "t", labelIds: $l}) { clientMutationId } }`;
	assert.equal(await allowed(checkGraphQL(ctx, { query, variables: { l: ["q"] } })), false);
	assert.equal(await allowed(checkGraphQL(ctx, { query, variables: { l: ["s"] } })), true);
});
