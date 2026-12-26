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

**The database refuses overlapping leave.** Checking first and inserting after lets two requests through when they arrive together, even as one SQL statement: neither sees a row that the other has not finished saving. An exclusion constraint on the person and the range of days waits for it. A test leaves one request half saved and sends ten more.

**The tables come from migrations.** `npm run migrate` is a step of its own, not something the service does when it starts. With two servers, both would try at once.

**The balance is worked out, not stored.** The first version lowered a stored balance after an approval. Two steps can come apart, and two approvals at once could overwrite each other. Now an approval is one update, and the balance follows from it.

**When in doubt, show fewer days.** If a booking is made while a sync is running, it may be counted twice until the next sync. The other way round would promise days that are gone.

**After a lost answer is settled, balances are read again.** A sync may already have included those days.

**More days can be asked for than are left here.** The number here may be old, so a refusal would be a guess. The HR system decides. Until it answers, the days left stop at 0.

**The least asked request goes first.** Asking stops at the first one without an answer, because the rest would wait for the same timeout. In the old order, one request that never got an answer held up all the others.

**An empty list of balances is a fault.** People who leave disappear from the list, so they are removed here as well. Everybody at once is more likely an error on the other side.

## The alarm

**It rings because somebody waits, not because a call failed.** A single lost answer is settled by the next try, so nobody needs to hear of it. And when the HR system answers some requests and not others, the alarm stays on for those who still wait. All clear means that nobody has waited for over two minutes.

**It can stay on after a long outage.** A request older than an hour is only asked about once an hour, and until then its answer is missing. `POST /requests/settle` asks at once.

**Who waits is read from the database.** A counter in memory starts at 0 after a restart, while people still wait.

**No number is not an all clear.** When the service stops during an outage, its numbers stop as well. The alarms then stay as they were (`KeepLast` in [alarms.yaml](../alarm/alarms.yaml)). [Tried once](https://github.com/fardanahmed/spent-once/actions/runs/51877309345), with the service stopped for eight minutes.

**The tries of one request are separate traces with the same id on them.** They can be an hour apart, and one trace over such a time is hard to read.

## Two copies

**Both ask again about lost answers, and nobody keeps them apart.** So the HR system can be asked twice about one booking, even at the same moment. It books each reference once and always gives it the same answer, so the second one changes nothing. A lock would save a few calls. It would not replace that rule, because a call that was given up here can still arrive there later.

**Ready means that the database answers and has its tables.** Kubernetes sends requests only to a copy whose `/health` says so. It does not restart one because of it: a new copy brings no database back.

**A copy that is told to stop works on for six seconds.** It answers what is still running and what still comes in, and tells every sender to close the connection. A quiet connection is promised to stay open for five seconds, and Node closes it one second after that. Closing it at once would be quicker, but a request that is just on its way would be lost. In the meantime Kubernetes takes the copy off the Service, so nobody new comes.

**What a dead copy said last counts for a minute.** Prometheus would go on showing it for five, and the alarm would ring for people who have their answer. So the rules look back one minute (`last_over_time` in [alarms.yaml](../alarm/alarms.yaml)).

## Looked at and left out

- **A message queue.** The employee is waiting for the answer. Asking directly and repeating only what got lost is less to run.
- **No local balances, ask the HR system every time.** Then nobody can see their days while it is down.
- **Undoing the booking after a lost answer.** The undo can get lost as well.
