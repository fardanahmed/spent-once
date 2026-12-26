# Spent Once

[![CI](https://github.com/fardanahmed/spent-once/actions/workflows/ci.yml/badge.svg)](https://github.com/fardanahmed/spent-once/actions/workflows/ci.yml)

A leave-request service that never books a day twice, even when the HR system stops answering halfway.

<img src="docs/loop.gif" width="360" alt="A leave request as a ticket torn in two. Amir sends it four times without an answer, and the HR system still has one booking. When it answers, the two halves join and the request is approved.">

## The problem

Leave balances live in an HR system such as Workday or SAP. Your app has to ask it to book the days. Now and then the HR system books them, and the answer never arrives.

Call that an error, and the employee sends the request again and loses the days twice. Call it approved, and sometimes nothing was booked. Both are guesses.

## What this does instead

<picture>
  <source media="(max-width: 600px)" srcset="docs/how-it-works-tall.png">
  <img src="docs/how-it-works.png" alt="A drawing with three lines: Amir, Spent Once and the HR system. Amir asks for leave on 28 and 29 December. Spent Once saves the request in its database first, then asks the HR system to book 2 days as request 5C85. The HR system books them, but the answer gets lost. Spent Once tells Amir &quot;Not clear yet&quot; and holds the 2 days. A second request for 29 December stops at Spent Once: the database, PostgreSQL, refuses it, because there is already leave on these dates. Spent Once asks again every 30 seconds with the same request 5C85. The HR system answers &quot;Booked&quot;, still 1 booking, and Amir gets &quot;Approved&quot;, with 10 of 12 days left.">
</picture>

- **It says "not clear yet".** The days are held, and the same dates can't be asked for again until there is an answer.
- **It asks again with the same reference.** Every 30 seconds for the first hour. A request that a crash left behind is picked up the same way.
- **After an hour it calls for a person.** The request then says `needsPerson`. The days stay held, and only the HR system's answer can book them or give them back. Somebody looks the reference up there. Meanwhile the service asks once an hour, so a long outage clears up by itself.
- **Sending again is safe.** The sender chooses the request id, so ten copies are one booking.
- **It never guesses.** Only "booked" or a refusal with a reason counts. An HTML error page, an empty body and a late answer are all "not clear yet".
- **Nobody has leave twice on one day.** PostgreSQL itself refuses it, so it also holds when two requests arrive at the same moment.
- **Balances can't drift.** The number of days left is worked out from the last sync and the requests since. It is not stored a second time.

## Try it

**[Open the demo](https://fardanahmed.github.io/spent-once/)**, nothing to install. The ticket shows what happened: the HR system booked, the answer got lost, and Amir sent his request four times. Start the demo and let the HR system answer. Under "Change what the HR system does" it can also be down or answer too late.

It is this service, not a copy: the compiled code from `src/` runs in your browser, on PostgreSQL as WebAssembly ([PGlite](https://pglite.dev)). That is about 8 MB, and it is only loaded when you press the button. Two things differ from a server. The service and the pretend HR system talk inside the page, so there is no real network between them. And a reload starts over. [demo/](demo) has the few pieces that stand in for Node.

To run it on your own computer, with Docker:

```bash
git clone https://github.com/fardanahmed/spent-once.git
cd spent-once
docker compose up        # http://localhost:3000
```

Here the two talk over real HTTP. The pretend HR system forgets everything when it stops, and so does this database.

Without Docker you need Node 22.19 or newer and an empty PostgreSQL database. Set `DATABASE_URL`, then `npm install` and `npm run demo`.

## When the HR system goes quiet, somebody hears it

```bash
docker compose --env-file alarm/on.env up --build
docker compose --env-file alarm/on.env down            # stops it again
```

<img src="docs/alarm.png" alt="The dashboard during the outage. One person is waiting, and since when. The alarm &quot;No clear answer from the HR system&quot; is on. Below: one request without an answer, the calls to the HR system by answer, and the warnings from the log.">

That starts the same service with a [dashboard](http://localhost:3001/d/spent-once) and two alarms. The first time, it downloads about 1 GB. Open http://localhost:3000 and press "Start the demo": the HR system books the days and stops answering. After about two minutes this line appears in the window where you typed the command:

> ALARM: No clear answer from the HR system. 1 person waits for an answer, the first for 2m 4s. Next step: call whoever runs the HR system. Nobody has to send a request again.

One lost answer is no alarm, because the service asks again within 30 seconds. The second alarm, "A person has to look", comes after an hour. To see it now, press "Let an hour pass" under "Change what the HR system does". Then press "Let the HR system answer", and both alarms go away.

In a real outage nobody has to press anything. The service keeps asking, and the alarm goes with the last answer. After more than an hour that can take up to another hour, because old requests are asked about once an hour.

Open a warning on the dashboard and click its trace. It shows that try: the call to the HR system and what the database did. Every try carries the request's id. In Grafana, under Explore and Tempo, `{ span.leave_request.id = "the id" }` lists them all.

**Alarm tested in CI by switching the HR system off**, on every change ([alarm/check.mjs](alarm/check.mjs)). In three runs on 26 December 2026 the alarm came two and a quarter minutes after the HR system went off, and the all clear 22 to 33 seconds after it was back.

**What this is not:** monitoring for a real service. Grafana and what it needs come in [one image made for trying things out](https://github.com/grafana/docker-otel-lgtm), and it forgets everything when it goes. No alarm tells you when Spent Once itself is down. For your own setup, set `OTEL_EXPORTER_OTLP_ENDPOINT` to your OpenTelemetry collector and take the rules from [alarm/alarms.yaml](alarm/alarms.yaml). Without that setting nothing is measured and nothing is sent.

## When the service itself dies halfway

In its tests Spent Once runs on Kubernetes, in two copies ([k8s/](k8s)). 40 people ask for 560 days, one day at a time, and every few seconds a copy is killed without a warning, like in a power cut. Then both copies are replaced by new ones, while everybody goes on asking. At the end the test compares the days that Spent Once has saved with those that the HR system has booked, person by person ([check.mjs](k8s/try-it/check.mjs)). CI does this on every change, on three clusters at the same time.

| [One run, 26 December 2026](https://github.com/fardanahmed/spent-once/actions/runs/51898972019) | Cluster 1 | Cluster 2 | Cluster 3 |
|---|---|---|---|
| Copies killed | 10 | 11 | 10 |
| Times a sender lost the line and sent again | 78 | 74 | 56 |
| Bookings the HR system was asked about more than once | 49 | 31 | 37 |
| Lines lost while both copies were replaced | 0 | 0 | 0 |
| Last answer after the last request | 41 s | 37 s | 30 s |
| **People whose days differ between Spent Once and the HR system** | **0** | **0** | **0** |

Both copies ask again about lost answers, so the HR system hears of some bookings more than once, now and then while it still works on the first call. That is fine as long as it books each reference once. In [an earlier run](https://github.com/fardanahmed/spent-once/actions/runs/51889621939) a fourth cluster had an HR system without that rule, and there the test failed, as it should: for at least 20 of the 40 people the HR system had booked other days than Spent Once had saved.

**What this is not:** a setup to copy as it is, or a test of how much load it carries. The cluster is [one machine in Docker](https://kind.sigs.k8s.io), and the database and the pretend HR system are never killed. The commands are in [ci.yml](.github/workflows/ci.yml), under `kubernetes`. For your own cluster, put your image into [app.yaml](k8s/app.yaml) and [tables.yaml](k8s/tables.yaml), and `DATABASE_URL` and `HR_URL` into a secret called `spent-once`. They open no way in from outside the cluster, because the service has no sign-in.

## API

| Method | Path | What it does |
|---|---|---|
| `POST` | `/requests` | Ask for leave: `id` (a UUID you make), `employeeId`, `locationId`, `startDate`, `endDate`, `days` (halves allowed) |
| `GET` | `/requests`, `/requests/:id` | The newest 100, or one. Filter with `?employeeId=` |
| `POST` | `/requests/settle` | Ask again now about everything unclear |
| `GET` | `/requests/needs-person` | Those without an answer for over an hour, the oldest first |
| `GET` | `/balances` | Days left for sure and days waiting, for each person and location |
| `POST` | `/sync` | Read all balances from the HR system now. Also runs at the start and at 2 every night |
| `GET` | `/sync` | The last 30 syncs and whether they worked |
| `GET` | `/health` | 200 when the database answers and has its tables, otherwise 503 |

A request ends as `APPROVED` or `REJECTED`. Before that it can be `PENDING` or `UNCLEAR`, and after an hour `needsPerson` is true as well. Nobody can decide by hand here, because the service has no sign-in.

## Use a real HR system

Set `HR_URL`, and the pretend one is gone, together with the page that plays with it. The service needs two addresses there:

- `POST /bookings` with `reference`, `employeeId`, `locationId` and `days`. It answers `{"booked": true}`, or status 422 with a `reason`.
- `GET /balances`, a list of `employeeId`, `locationId` and `days`. It has to be complete, with every person once per location: who is not on it is removed here. An empty list counts as a fault.

**It must book each `reference` only once, and answer it the same way every time.** That is what makes asking again safe. A no that turns into a yes when the same reference comes again would book days that nobody here knows about. If yours can't do that, put a small adapter in front that looks the reference up first.

`DATABASE_URL` says where PostgreSQL is. `npm run build` and `npm run migrate` prepare the tables, now and after every update, and `npm start` starts the service. `PORT` can be set too.

## Days and time zones

A day is a date on the calendar, like `2027-03-01`, without a time or a zone. It means that day at the employee's location. The service never asks what day it is today, so a server in another zone changes nothing, except in the hours around New Year. It only asks which year it is: it takes new leave from last year to five years ahead, as the form does, because 1900 or 2072 is a slip.

Only the nightly sync has a time of day. It runs at 2 in the server's zone, which you can set with `TZ`.

## Tests

```bash
npm test
```

68 tests over real HTTP, with connections that really drop. They include ten copies of one request at the same moment, a crash between saving and asking, and a sync that runs while an answer is missing.

They need no database: without one they use the PostgreSQL of the demo. That one has a single connection, so two tests are skipped: ten requests arrive while other leave on the same dates is half saved. To run them too, set `TEST_DATABASE_URL` to a PostgreSQL database that may be emptied. CI runs both ways on every change.

`npm run demo:build` builds the browser version into `site/`, and `npm run demo:check` walks through it in Chromium at desktop and phone size, with an accessibility check, and once in the engines of Firefox and Safari. CI does both, publishes the result and then walks through the published page.

## Not in here

- Sign-in. Put the service behind something that knows who is asking.
- A manager's approval. My [Four Eyes](https://github.com/fardanahmed/four-eyes) project is about that half.
- Cancelling leave.

## Where it comes from

It began in May 2026 as a small exercise called Time-Off Microservice. In December 2026 I rewrote it around the lost answer, which the first version got wrong. [docs/DESIGN.md](docs/DESIGN.md) explains the choices.

## Stack

TypeScript, NestJS 11, TypeORM, PostgreSQL, Jest. OpenTelemetry and Grafana for the alarm. The page is plain HTML, CSS and JavaScript. The demo is bundled with esbuild and checked with Playwright and axe.

## License

MIT, see [LICENSE](LICENSE). The font is Barlow, under the [SIL Open Font License](public/fonts/OFL.txt).
