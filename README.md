# Spent Once

[![CI](https://github.com/fardanahmed/spent-once/actions/workflows/ci.yml/badge.svg)](https://github.com/fardanahmed/spent-once/actions/workflows/ci.yml)

A leave-request service that never books a day twice, even when the HR system hangs up halfway.

![Two books side by side with a cut line between them. Two days are held because the answer got lost.](docs/unclear.png)

## The problem

Leave balances live in an HR system such as Workday or SAP. Your app has to ask it to book the days. Now and then the HR system books them and the line drops before the answer arrives.

Call that an error, and the employee sends the request again and loses the days twice. Call it approved, and sometimes nothing was booked. Both are guesses.

## What this does instead

- **It says "not clear yet".** The days are held, and the same dates can't be asked for again until there is an answer.
- **It asks again with the same reference.** Every 30 seconds, until the HR system says yes or no. A request that a crash left behind is picked up the same way.
- **Sending again is safe.** The sender chooses the request id, so ten copies are one booking.
- **It never guesses.** Only "booked" or a refusal with a reason counts. An HTML error page, an empty body and a late answer are all "not clear yet".
- **Balances can't drift.** The number of days left is worked out from the last sync and the requests since. It is not stored a second time.

## Try it

**[Open the demo](https://fardanahmed.github.io/spent-once/)**, nothing to install. Pick "Books the days, then hangs up", ask for leave, and watch both books.

It is this service, not a copy: the compiled code from `src/` runs in your browser, with SQLite as WebAssembly. Two things differ from a server. The service and the pretend HR system talk inside the page, so there is no real network between them. And a reload starts over. [demo/](demo) has the few pieces that stand in for Node.

To run it on your own computer you need Node 22 or newer:

```bash
git clone https://github.com/fardanahmed/spent-once.git
cd spent-once
npm install
npm run demo        # http://localhost:3000
```

Here the two talk over real HTTP. The pretend HR system forgets everything when it stops, so the service does too.

## API

| Method | Path | What it does |
|---|---|---|
| `POST` | `/requests` | Ask for leave: `id` (a UUID you make), `employeeId`, `locationId`, `startDate`, `endDate`, `days` (halves allowed) |
| `GET` | `/requests`, `/requests/:id` | The newest 100, or one. Filter with `?employeeId=` |
| `POST` | `/requests/settle` | Ask again now about everything unclear |
| `GET` | `/balances` | Days left for sure and days waiting, for each person and location |
| `POST` | `/sync` | Read all balances from the HR system now. Also runs at the start and at 2 every night |
| `GET` | `/sync` | The last 30 syncs and whether they worked |

A request ends as `APPROVED` or `REJECTED`. Before that it can be `PENDING` or `UNCLEAR`.

## Use a real HR system

Set `HR_URL`, and the pretend one is gone, together with the page that plays with it. The service needs two addresses there:

- `POST /bookings` with `reference`, `employeeId`, `locationId` and `days`. It answers `{"booked": true}`, or status 422 with a `reason`.
- `GET /balances`, a list of `employeeId`, `locationId` and `days`. It has to be complete: who is not on it is removed here. An empty list counts as a fault.

**It must book each `reference` only once.** That is what makes asking again safe. If yours can't, put a small adapter in front that looks the reference up first.

The requests are then kept in `spent-once.sqlite`. `PORT` and `DATABASE_FILE` can be set too.

## Days and time zones

A day is a date on the calendar, like `2027-03-01`, without a time or a zone. It means that day at the employee's location. The service never asks what day it is today, so a server in another zone changes nothing. Past dates are allowed.

Only the nightly sync has a time of day. It runs at 2 in the server's zone, which you can set with `TZ`.

## Tests

```bash
npm test
```

54 tests over real HTTP, with connections that really drop. They include ten copies of one request at the same moment, ten different requests for the same dates, a crash between saving and asking, and a sync that runs while an answer is missing. They run on every change.

`npm run demo:build` builds the browser version into `site/`, and `npm run demo:check` walks through it in Chromium at desktop and phone size, with an accessibility check, and once in the engines of Firefox and Safari. CI does both, publishes the result and then walks through the published page.

## Not in here

- Sign-in. Put the service behind something that knows who is asking.
- A manager's approval. My [Four Eyes](https://github.com/fardanahmed/four-eyes) project is about that half.
- Cancelling leave.
- More than one server at a time. It uses SQLite.

## Where it comes from

It began in May 2026 as a take-home assignment called Time-Off Microservice: [the task](docs/ASSIGNMENT.md) and [the requirements document](docs/TRD.md) I wrote before the code. In December 2026 I rewrote it around the lost answer, which the first version got wrong. [docs/DESIGN.md](docs/DESIGN.md) explains the choices.

## Stack

TypeScript, NestJS 11, TypeORM, SQLite, Jest. The page is plain HTML, CSS and JavaScript. The demo is bundled with esbuild and checked with Playwright and axe.

## License

MIT, see [LICENSE](LICENSE).
