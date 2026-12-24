# Design notes

## One request, step by step

```mermaid
stateDiagram-v2
    [*] --> PENDING: saved here first
    PENDING --> APPROVED: booked
    PENDING --> REJECTED: refused, with a reason
    PENDING --> UNCLEAR: no answer, or a strange one
    UNCLEAR --> UNCLEAR: asked again, still nothing
    UNCLEAR --> APPROVED: booked
    UNCLEAR --> REJECTED: refused, with a reason
```

The request is saved before the HR system hears about it. If the service stops in between, the row is still there, and it is asked about again after a minute.

## Choices

**A lost answer has its own status.** The first version had `SYSTEM_ERROR`, which was treated as "not booked". Nobody could know that.

**The id comes from the sender.** If the server made it, a second press of the button would look like a second request.

**The overlap check and the insert are one SQL statement.** Checking first and inserting after lets two requests through when they arrive together. A test sends ten.

**The balance is worked out, not stored.** The first version lowered a stored balance after an approval. Two steps can come apart, and two approvals at once could overwrite each other. Now an approval is one update, and the balance follows from it.

**When in doubt, show fewer days.** If a booking is made while a sync is running, it may be counted twice until the next sync. The other way round would promise days that are gone.

**After a lost answer is settled, balances are read again.** A sync may already have included those days.

## Looked at and left out

- **A message queue.** The employee is waiting for the answer. Asking directly and repeating only what got lost is less to run.
- **No local balances, ask the HR system every time.** Then nobody can see their days while it is down.
- **Undoing the booking after a lost answer.** The undo can get lost as well.
