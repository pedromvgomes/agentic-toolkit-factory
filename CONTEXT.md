# agentic-toolkit-factory

The **Factory** that starts agentic-toolkit **Workflow Execution**s from their triggers without a
person starting them; the one that implements a **Backlog item** takes it from `agtk:queued` to an
open pull request.

## Language

The terms below belong to agentic-toolkit and are copied verbatim from its
[`CONTEXT.md`](https://github.com/pedromvgomes/agentic-toolkit/blob/main/CONTEXT.md), which stays
authoritative. Change a definition there and copy it back here; never redefine one in this repo.
A bold term used below but not listed here — **Slice**, **Task**, **Handoff**, **Cloud session**,
**App registration**, **Relay**, **Approval** — has the meaning agentic-toolkit gives it.

**Backlog**:
The set of a repo's open **Backlog item**s, in every state. One per repo; it is read from GitHub
on demand and kept nowhere else.
_Avoid_: queue, docket, board

**Backlog item**:
A GitHub issue in the **Backlog**: the unit the **Factory** moves through its states and the
**Dispatcher** picks up. It carries its state, its **Predecessor**s and its place under a
**Feature**; its body carries the work — goal, **Task**s, verification. Only the body is ever
read as work: comments on it never are.
_Avoid_: ticket, story, card, job

**Stub**:
A **Backlog item** whose body holds a goal and nothing to implement yet. Carries `agtk:stub`,
is detailed by `detail-feature` or `detail-backlog-item`, and is never queued while it is a stub.
An item whose body is detailed but leaves something open carries `agtk:needs-info` instead, and
is refused the same way until it is detailed again.
_Avoid_: placeholder, skeleton

**Feature**:
One behaviour of the product, carried by an issue with the `agtk:feature` kind label and a
sub-issue of an **Initiative**. Its body is detailed for people, not for implementers: what the
behaviour is, how it is told to be done, and a **Mockup** of every screen it touches. Its
**Slice**s' **Backlog item**s are its sub-issues; it is never one itself — never dispatched,
never in a state — and it closes when its last item closes.
_Avoid_: epic, request issue, parent issue

**Queued Feature**:
A **Feature** that carries `agtk:feature-queued`, applied by a person with write access, which
vouches for the bodies of its items as they stood at that moment. Not a state: a Feature still
has none. No code path of agtk applies the label, as none applies `agtk:queued`.
_Avoid_: approved feature, released feature

**Initiative**:
The issue a request is planned under, with the `agtk:initiative` kind label. Its **Feature**s are
its sub-issues, and a request that plans one Feature still has one. Its body holds the request,
the decisions that span Features and the order they land in. Like a Feature it is never
dispatched and never in a state, and it closes when its last Feature closes.
_Avoid_: epic, project, programme

**Mockup**:
The picture of one screen a **Feature** touches. Its editable source is a Penpot file, and the
Feature's body embeds a PNG export of it from the unprotected `mockups` branch, pinned to a commit
SHA, so the body a run is verified against holds the picture itself and not a link whose target
can change.
_Avoid_: wireframe, design, screenshot

**Factory**:
The loop that starts **Workflow Execution**s from their triggers without a person starting them:
unblocking **Backlog item**s whose **Predecessor**s are done, sweeping stalled items back to the
queue, and dispatching. A Workflow Execution does what its **Workflow Definition**'s **Step**s do
and nothing more; the one that implements a Backlog item takes it from queued to an open pull
request and stops there because its own Steps do.
_Avoid_: pipeline, automation, bot

**Dispatcher**:
The part of the **Factory** that chooses which queued **Backlog item**s start, within the caps
it keeps on how many run at once, and starts a **Workflow Execution** for each.
_Avoid_: scheduler, runner, picker

**Factory App**:
The GitHub App the **Factory** acts as. Holds issue permissions and no access to code, and its
key has one holder. Code-capable work in a **Workflow Execution** is done with a token issued for
that Workflow Execution alone, never with the Factory App's. Distinct from the review **App
registration**, and never the **Relay**.
_Avoid_: bot, factory token

**Workflow Definition**:
The declarative description of an automated procedure, authored as YAML in hatua's Workflow
Definition format (hatua's own glossary uses the same term): its triggers, its **Step**s, how
one Step's outputs map to the next Step's inputs, and where it forks, repeats or recovers.
Distinct from a GitHub Actions workflow, which this repository names in full.
_Avoid_: workflow, pipeline, playbook, recipe

**Workflow Execution**:
One run of a **Workflow Definition** at one resolved commit: the trigger that started it, its
inputs, how each **Step** ended, and its outcome. Read, never edited.
_Avoid_: workflow run, job, build, pipeline run

**Step**:
One node of a **Workflow Definition**. An agentic Step runs a model session, a script Step runs
a command, and a control-flow Step — fork, repeat, for_each, try, set_var — is evaluated without
a model. Distinct from a **Task**, which is a unit of a **Backlog item**'s plan.
_Avoid_: task, stage, action, job

**Webhook registration**:
What makes one **Workflow Definition** triggerable from outside. It names a repository and the
Workflow Definition, holds the hard-to-guess URL and the signing secret issued for it, fixes the
ceiling on the token permissions a **Workflow Execution** it starts is given, and says which
inputs may be substituted unwrapped into a prompt.
_Avoid_: webhook, hook, endpoint

**Predecessor**:
The pull request a **Handoff**'s work may not start before, merged into the base branch. A
handoff written while a PR is open has one; a handoff written with no PR open has none, and
its session resumes on the same branch immediately.

It decides *waiting*, not *where*: the worktree is a constant, so a handoff with a predecessor
resumes by branching off the updated base in the same directory. Reading it is automatic and
moving the branch is not — the first spends nothing, and the second changes where somebody is
standing.

Not "gate", which **Approval** already lists as a word to avoid. The two are different enough
that one word for both would be a real loss: a predecessor is a fact about ordering that any
session can read from GitHub, and approval is a control that no model may reach.
_Avoid_: gate, dependency, blocker, prerequisite

**Usage row**:
The stored record of one model request's token use: input, output, cache-creation and cache-read
counts, the model that produced them, and the **Project**, repo, **Claude account**, **Monitoring
environment**, **Session id**, parent **Session id**, skill and agent it belongs to. The
**Project**, repo, **Claude account**, parent **Session id**, skill and agent fields are each null
when they cannot be determined, never an empty string. Identified by the request's `request_id`, so
**Ingest** is an upsert and a re-sent row adds nothing. Holds counts and never a dollar amount; cost
is computed from it at query time against the **Price table**.
_Avoid_: event, record, entry, cost row

**Session id**:
The identity of one session of anything that runs `agtk` or a **Harness**, held in `AGTK_SESSION_ID`
for the processes that session starts. `agtk session init <source> [id]` sets it: for a Claude Code
session it takes the id from the session itself and writes it where the **Harness** reads
environment additions, for a GitHub Actions job it is the run's id. It exists only in the
session's own environment, never in a file of the repository, because several sessions can share
one clone. A session `agtk` starts takes a new **Session id** of its own and records the one it
inherited as its parent.
_Avoid_: run id, correlation id, trace id

**Monitoring environment**:
Where a session ran: `LOCAL`, `GHA`, `CLAUDE_CLOUD` or `AGENTIC_FACTORY`, from
`AGTK_MONITORING_ENVIRONMENT`. A dimension of a **Usage row**, so a cloud session and a local one on
the same repo can be compared.
_Avoid_: host, platform, runtime

**Active skill**:
The skill a session's **Usage row**s are tagged with at a moment: it begins when the skill is
activated, by the Skill tool or a slash command, and ends at the session's next user prompt. The
**Collector** reads it from the session's own telemetry, so no hook marks it. A skill that finishes
earlier in the same prompt is still the **Active skill** until the prompt ends.
_Avoid_: current skill, span

## Terms of this repository

These belong to the Factory and are defined here only.

**Plan limit**:
A cap that the Claude subscription the **Factory** runs on puts on use within a window of time, such
as 5 hours or a week, for all models or for one. Which ones exist is Claude's to say: a plan can have
no 5-hour limit. Each has a share used and a time it resets. Everything that runs on the
subscription counts toward it, not only the Factory's work. It is not a cost: a **Usage row**
says what was used, and never how much of a Plan limit is left.
_Avoid_: quota, rate limit, budget

**Limit reading**:
The **Plan limit**s as they were at one moment, with that moment. A window that has reset since
is no longer known to be open, and is never shown as unused.
_Avoid_: current usage, live usage

**Action**:
One of the predefined kinds of work the **Factory** runs: detail, plan, implement or review.
_Avoid_: job type, task, workflow

**Execution**:
One attempt by the **Factory** at an **Action**: what it works on, what started it, its inputs,
its transcript and its outcome. Retrying makes another Execution. It is kept for a limited time.
Not a **Workflow Execution**, which is a run of a **Workflow Definition**.
_Avoid_: run, job, build

**Stopped item**:
A **Backlog item** left unfinished that waits for a person's decision. It is a state of the item,
not of an **Execution**: it outlasts the Execution's record.
_Avoid_: stopped run, failed execution
