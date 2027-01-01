# The server states why a queued Execution waits

A queued Execution carries `queue` in `contracts/rest-api`: its position among the queued Executions of
every repository, and `heldBy`, what keeps it from starting: no free slot, no free lease of a harness, or
a pause of all new starts or of those that use a harness. Where several things hold it, `heldBy` is the
one the Dispatcher has to see cleared first: a pause before a lease, a lease before a slot.

Leaving each client to work this out from the Executions, the slots and the pauses was rejected: the
order of the queue and what may start are the Dispatcher's rules, so every client would keep a copy of
them that can disagree with the Dispatcher and with the other clients.

Consequences: whatever serves the contract computes `queue` from the same state and rules as it
dispatches with. A client only puts the answer into words. A new thing that can hold an Execution is a
new value of `heldBy.kind`.
