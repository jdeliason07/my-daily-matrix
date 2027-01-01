# Daily Matrix

A private Covey / Eisenhower planning board for one person: urgent vs. important tasks, daily habits, ranked priorities, roles, quarterly and life-area goals, accomplished items, a bucket list and an ideas scratchpad.

This repository is public and holds only the code. Your board is saved as `store.json` in a **separate private repository**, `my-daily-matrix-data`. The `store.json` here is an empty starting template.

**Never point `GITHUB_REPO` at a public repository.** The app would publish your tasks and goals, and they would stay in its history even after you delete them.

## Why it works this way

Urgent things get done because they shout. Important things rarely shout, so they wait, often until they are urgent too. The board exists to give them time first.

1. **Once a week, plan.** Choose three to five roles and one action for each. The actions go into **Schedule**, not Do now.
2. **Each day, clear Do now**, then spend the time that is left in Schedule.
3. **Watch one number:** the share of finished tasks that came from Schedule, in Wins. The target is 65%.

Do now refills itself: a task with a date moves there when it is due within 2 days. So the goal is not an empty Do now, but fewer things ever reaching it.

The line under the day's numbers always names the next move and leads to it. The other rooms mostly serve planning, and each says at the top when it is useful and why. `nextMove` in `lib/logic.js` holds the rule for the line, and `REASONS` in `public/app.js` the words.

## Put it online

### 1. Create the private data repository

Create a **private** repository named `my-daily-matrix-data`, then add a copy of this repository's `store.json` to its default branch.

### 2. Create a GitHub token

GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens.

- Resource owner: you
- Repository access: only `my-daily-matrix-data`
- Permissions: **Contents: Read and write**, nothing else

The server uses the token to save `store.json`. The browser never receives it. Fine-grained tokens expire, so note the date: saving stops until you replace it.

### 3. Choose a password

At least 12 characters. This is what you type to open the board.

### 4. Deploy

**Vercel.** Import this repository (`my-daily-matrix`), add these under Settings → Environment Variables, then redeploy, because variables only reach new deployments:

```
GITHUB_REPO=jdeliason07/my-daily-matrix-data
GITHUB_TOKEN=github_pat_...
APP_PASSWORD=a long password
```

**Railway, or any Node 20+ host.** Run `node server.js` with the same variables, plus `TRUST_PROXY=1` behind a proxy. On Railway: New Project → Deploy from GitHub repo, add the variables, then Settings → Networking → Generate Domain.

The app commits each save to the data repository as "Update store.json". Those commits do not redeploy the app.

If a setting is missing, the page lists what is still needed.

| Variable | Required | Purpose |
| --- | --- | --- |
| `GITHUB_REPO` | yes | `owner/repo` of the private data repository |
| `GITHUB_TOKEN` | yes | Fine-grained token, data repository only, Contents: Read and write |
| `APP_PASSWORD` | yes, unless GitHub sign-in is configured | 12 or more characters; shorter values count as unset |
| `TRUST_PROXY` | behind a proxy | `1`, so the sign-in limit uses the real client address. Vercel and Railway are detected |
| `SESSION_SECRET` | no | Cookie signing key; derived from the token if unset |
| `GITHUB_BRANCH` | no | Defaults to the repository's default branch |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | no | GitHub sign-in |
| `ALLOWED_GITHUB_LOGINS` | no | Comma-separated; defaults to the repository owner |
| `APP_ORIGIN` | with GitHub sign-in | Public address, e.g. `https://your-app.example.com` |
| `PORT` | no | Defaults to `8080` |
| `STORE_MODE`, `ALLOW_INSECURE_LOCAL`, `LOCAL_STORE_PATH` | local only | See "Run it locally" |

**Optional GitHub sign-in.** Create an OAuth app with the callback `https://YOUR-DOMAIN/auth/github/callback`. It asks only for `read:user`, and only logins in `ALLOWED_GITHUB_LOGINS` are accepted. Saves still use `GITHUB_TOKEN`.

## The look, settings and the demo

The board is a piece of matte hardware: one faceplate, black and white knobs, and a single signal color. Everything fits on one screen and rests folded small until you touch it.

- **The four groups** share one shape. On a phone one is open and the rest wait as slivers, with a dot for each task. Tap a group to open it, tap a task to change it, or hold a task and carry it to another group. Moving up or down changes importance. A real deadline is never moved without asking.
- **The knobs** at the bottom are doors to everything else. They start in order, from today on the left to someday on the right: ideas, habits, priorities, roles, quarter, goals, wins and bucket list. They can be thrown.
- **Plan** starts a planning session. Finishing something sends a line of light into it.
- **The add box** takes a task, an idea or a someday, and outlines the group a task will land in. **The die** picks something to start on. Finishing, moving or removing a task can be undone for a few seconds.
- **Settings** (top right) has six colors, day or night, the tour and signing out. The look is kept in that browser, so each device can have its own. The planning session always shows the hills at night, in your color.

To change or add a color, edit its line at the top of `public/app.css` and the list in `public/theme.js`, then name it in `public/settings.js`. `test/look.test.js` fails if a color can't be read somewhere it is used.

| File | What it does |
|---|---|
| `public/app.css` | All styles: the colors, the layout, then the finish |
| `public/theme.js` | Applies the look before the page is painted |
| `public/settings.js` | The settings panel |
| `public/habits.js` | The schedule editor, the morning check and last week's count |
| `public/alive.js` | Springs, stretching letters and light |
| `public/pile.js` | The physics of the knobs, and of the steel balls in the wins jar |
| `public/scene.js` | The drilled grille behind the board, and the planning session's sunrise |
| `public/glyphs.js` | The line drawings |

If a device asks for reduced motion, nothing moves and everything still works.

The first visit on each device plays a short demo, four slides and then a spotlight tour, from `public/tour.js`. **Show me around** in Settings replays it. The demo only looks at the page; it never changes your data, and the note that you've seen it stays in that browser.

## Habits

A habit is daily until you say otherwise. In the **Habits** room, tap the schedule under its name.

- **How often:** every day, certain days of the week, or some days a week.
- **When you log it:** that day; that day, and asked again the next morning; or only the next morning, for something like bedtime that you can't answer yet.
- **Starting:** the day the rule begins. Earlier days keep the rule they had, so a new target never changes an old result. A weekly goal counts whole weeks and is judged by the target in effect on that week's Saturday.
- **Word for counting:** turns a weekly goal into "1 of 2 runs", and puts the habit in the weekly text you can copy.

**What counts as left today.** Habits due today that have no answer, plus last night's bedtime from the morning on. Tonight's bedtime is never counted, and neither are weekly goals, which show their own count with one tap to log today. Days a habit is not scheduled are left out of its streak.

**Last night.** The first ring on the board opens the morning check. Each answer is kept, missed or not logged, and is saved once, under the evening it belongs to. An evening runs until 4 AM, so midnight belongs to the evening before it. The arrows go back to earlier nights. In the grid, tapping a day of a habit with a morning check goes from kept to missed to not logged.

**Bedtime.** A habit logged only the next morning can also track deadlines (each from its own starting day), a number of nights on time between two dates, and average hours of sleep. Both dates count. Nights without an answer are shown as not logged, never as missed, and nights without hours are left out of the average. After a confirmed miss the board shows tonight's deadline. Two in a row means two confirmed misses on consecutive nights.

`lib/logic.js` holds the schedule rules and the one calculation the header, the finished day, the grid and the weekly count share. `lib/sleep.js` holds the bedtime rules, and `public/habits.js` the screens. Schedules and bedtime settings are part of the board, so they are saved in your private data repository and never in this one.

## Planning sessions

**Plan** opens a choice of week, month, quarter or year.

### A week

There are two lengths, chosen on the first screen. It remembers the last one you used.

Both begin with **How last week went**: each habit's count for the last week that is over, what was missed or not logged, and hours slept. Tap a day to correct it; corrections are saved as you make them. Then write one win and an if-then plan for next week's hardest moment. The line underneath puts it all in a sentence or two that you can edit and copy. The app never sends it anywhere. The same screen opens from the bottom of the Habits room. It comes before the guided part, so no spoken line or timing depends on it.

**10 minutes**, no paper: a look back at last week, three roles (up to five), a quiet moment to picture one action for each, then write them down and save. More roles take a little longer.

**Full session**, about 41 to 49 minutes, with a journal and pen: thirty seconds of movement, a look back at last week, four memories (gratitude, coincidence, earned success, love), listing your roles, then one action for each of the three to five you underline. It ends with a short briefing and five minutes of rest.

- The words and timings of the full session live only in `lib/planning-cues.mjs`. `lib/short-plan.js` makes the short one from its parts. Both use the same screens and save the same kind of week. `lib/session.js` plays them, `lib/week.js` holds the rules, `public/weekly.js` the screens, and `public/sound.js` the music, bell and narrator. `lib/narration.js` lists what the narrator can say.
- **What you write on paper stays on paper.** The app asks only for the underlined roles and the actions you want on your board.
- **Save week** makes one change: any new roles, one important task per role, and the week itself. A planned day is not a due date, so it never makes a task urgent. Linking a task you already have changes nothing about it unless you tick it.
- The win and the if-then plan are kept in `store.json` under `weeklyReviews`, by the Sunday of the week they look back on.
- Weeks are kept in `store.json` under `weeklyPlans`, keyed by their Sunday, with the wording you chose. If the same week was saved on two devices, the app asks which to keep.
- **The narrator is recorded.** Every line of the script is an MP3 in `public/voice/`, listed in `lines.json` with where each sentence starts and ends. Change a line and a test asks for a new recording. Your own words are never recorded or sent anywhere: common role names are spoken, any other role is called by its place on your list, and last week's actions and the briefing are shown for you to read.
- The narrator was designed from a written description with [Qwen3-TTS](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign) (Apache 2.0). It is nobody's real voice. The three meditation tracks were composed for this app, tuned to A = 432 Hz. Pick one under **Sound**.
- Until you save, the session lives in that browser tab. Refreshing offers to resume at the same second. Closing the tab or signing out clears it.

### A month, quarter or year

The order follows Casey Baugh's Sunday Planning worksheet: who am I, priming (gratitude, prayer, three goals already done), what lights me up, biggest opportunities, roles and goals, then an honest look back. The guided part uses the same narrator and meditation music, and your own words stay on screen.

Nothing is saved until **Make it real**. Then the session is kept in `store.json` under `plans`, and the items you leave checked go to the matrix (month), the quarterly goals (quarter) or the yearly goals (year). Until then answers stay in that browser tab.

## How saving works

Each change sends the whole store plus the SHA of the version it was based on. If the file has moved on, the server does a three-way merge: edits to different fields are combined, and edits to the same field get a 409, after which the page reloads the newer copy. Loading never writes. Open pages check for changes every 15 seconds.

## iPhone widget

Three Screens, a Scriptable widget, can show up to three open tasks and three habits from this board. It only reads. Checkmarks made on the phone stay on the phone.

**Pair it.** Settings → **Connect an iPhone** → name the device → **Make a key**. The key is shown once. On the iPhone, paste it under **Read-only connections**. One key per device, up to ten.

**Stop it.** Revoke or Replace in the same place works at once. A key also ends after 90 days, and when `SESSION_SECRET`, `GITHUB_REPO` or the way it was made changes: `APP_PASSWORD` for a key made after signing in with the password, `ALLOWED_GITHUB_LOGINS` for one made after signing in with GitHub. If `SESSION_SECRET` is not set, replacing `GITHUB_TOKEN` ends every key, as it signs everyone out; set `SESSION_SECRET` first if you don't want that. Signing out of the page does not stop a widget. The first time, and after a change of password, sign out and in again before making a key.

`GET /api/widgets/v1/personal` with `Authorization: Bearer ts1_personal_…`:

```json
{
  "v": 1, "feed": "personal", "day": "2026-12-31", "asOf": "2026-12-31T18:00:00.000Z",
  "tasks": [{"id": "task_Xb3…", "title": "Prepare the demo", "done": false}],
  "habits": [{"id": "habit_9Qk…", "title": "Read", "done": true}]
}
```

- Tasks are the open ones, in the board's order: group, then due date, no date last. Titles are cut to 55 characters, habits to 12. Today is the America/Denver day.
- Habits are the ones the board counts today (see **Habits**): those due today and, from 4 AM, last night's bedtime. Weekly goals and days off are left out. Habits still waiting for an answer come first, then kept ones, three in all. A confirmed miss is left out, because `done` can only say yes or no and `false` would look unanswered. When nothing is due, the list is empty.
- An `id` is a hash of the item's own id, so it survives reordering and renaming and says nothing about the item. No other field leaves the store.
- `401` is not a working key; `403` is a key whose way of signing in was turned off. Both clear the phone. `429` (20 reads a minute per key) and `503` (GitHub didn't answer, or anything else failed) leave its last dated copy. A failure is never an empty list.
- Keys are kept as SHA-256 hashes in `widget-keys.json`, next to `store.json` in the private data repository. The app creates it with the first key. The browser never receives it.

The report is in `lib/widget.js`, the keys in `lib/widget-keys.js`, the panel in `public/widget-keys.js`.

## Rules

- Schema `goals-daily-matrix/1`. Dates and "today" use America/Denver. Weeks start on Sunday.
- Urgent means overdue or due within 2 days. A task with no date is never urgent.
- `habitlog` has one entry per date. In `done`, `true` is kept, `false` is a confirmed miss, and a habit that isn't there was not answered. `hours` is the sleep of the night that began on that date.
- The habit grid shows a Sunday to Saturday week. The arrow goes back to earlier weeks, so a missed day can still be filled in.
- The Q2 target is 65% of finished tasks. Finished tasks show only on the day they were finished.
- Life areas are Physical, Spiritual, Financial, Relational and Individual, plus Other on tasks.
- New tasks are not auto-tagged. They start important, in Other, with no role, and the note "Not auto-sorted. Tap ⇅ if it isn't important."
- Missing Individual goals, `quarterlyGoals`, `ideas` and `bucketList` load empty.
- Earlier versions had a mission statement and a vision board. If your `store.json` has `mission` or `visionBoard`, the app leaves them there untouched and doesn't show them.
- The quarterly heading starts at "Goals for Q1 2027" and advances each quarter. Your sections are not cleared.

## Run it locally

```bash
npm test
ALLOW_INSECURE_LOCAL=1 STORE_MODE=local node server.js
```

Then open http://localhost:8080. This mode has no password and writes the `store.json` on your machine, so do not expose it. It is off when `NODE_ENV=production`.

The browser tests need Node 22 and Chrome; set `CHROME_PATH` if Chrome is not at `/usr/bin/google-chrome`.
