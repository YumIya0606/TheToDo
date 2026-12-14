# Ideas — where the 1-hour star technique can go

The technique the app is built around is already good: **one hour in Focus Mode
fills the circle and earns a star.** It is simple, it is physical, and it does not
punish you for the shape of the day. Everything below keeps that intact and builds
on it rather than replacing it.

The reason these are worth doing is that this app already has something almost no
study app has: **it knows what your teachers actually said.** The engine extracts
"tute 12, questions 22, 27 and 30, before Thursday" from a Sinhala message. That is
a syllabus instruction, dated, per subject, with question numbers. Almost nothing
below would be possible without it.

---

## 1. Bank the star, not the hour — a recall gate

**The idea.** When the hour completes, the circle does not just drain into a star.
One question appears first, drawn from *your own notes* for that subject (or from
the glossary in idea 9). Answer it — or say "I don't know" — and the star is banked.

**Why it works.** Re-reading for an hour feels productive and is the weakest form
of study we know of. Retrieval practice — being made to *produce* the answer — is
one of the two most reliable effects in the whole literature. This adds ten seconds
to an hour and changes what the hour was.

**Where it plugs in.** `focusStore.tick()` already detects the hour boundary and
fires the drain animation. The gate goes there. The question source is
`noteStore` (filtered by the session's subject) plus a fixed queue.

**Effort.** Small. **Effect.** Largest single change in this list.

---

## 2. A question-level mastery map, from the teacher's own instructions

**The idea.** "Tute 12 — Q22, Q27, Q30" becomes a small grid of three buttons. After
the session you tap the ones you got wrong. Over a term the app can say the thing no
teacher has time to say: *"This is the fourth Q30-type question you have missed.
They are all projectile relative velocity."*

**Why it works.** Marking a paper gives you a score. Marking a paper *by topic*
gives you a plan. The engine already parses the question numbers; this is the
cheapest possible use of data the app is throwing away.

**Where it plugs in.** `boosterPlan` in the schedule export already carries
`tute`, `episode`, `questions[]`. The Booster grid already tracks per-episode
completion. A `questionLog` store closes the loop.

**Effort.** Medium. **Effect.** Very high for the A/L papers, which are the thing
that decides the grade.

---

## 3. The hour becomes four blocks

**The idea.** Keep the hour as the unit and the star as the reward. Inside the hour,
the app cues 25 / 5 / 25 / 5 — and the two 25s are *different subjects* when the
week allows it.

**Why it works.** Interleaving and spacing beat long single-subject blocks, and
after 25 minutes attention is already gone. Unchanged: still one hour, still one
star. Changed: the hour is worth more.

**Where it plugs in.** `plannerStore.allocateSubjects()` already decides which
subject gets how much of the day. Add a `blocks` mode next to `single`.

**Effort.** Small–medium. **Effect.** High, and it is invisible if the student does
not want it.

---

## 4. The exam clock — the same circle, reversed

**The idea.** From a fortnight before a paper, the circle can show **time left until
the paper** instead of hours studied. Same water, same stars, opposite countdown.

**Why it works.** "I have 34 hours of study left before Physics Paper 2" is a
sentence that changes a Sunday. The dates are already in the app, from the channel
that announced the paper.

**Where it plugs in.** `reconcileClassWork()` already turns papers into dated
tasks. A toggle on the focus screen reads the nearest `paper` task.

**Effort.** Small. **Effect.** High, and it costs almost nothing to build.

---

## 5. Sips — the end of all-or-nothing

**The idea.** A 10 or 15-minute session fills a thin ring around the main circle
instead of the circle itself. Six sips = one star.

**Why it works.** An hour is impossible on a class day, and a system where the
impossible thing is the only thing that counts teaches you to not start. Sips give
the technique a low gear. The hour stays the headline; the sip is the foothold.

**Where it plugs in.** `focusStore` already stores seconds, not sessions. The star
maths is `Math.floor(seconds / 3600)` — it already composes with partial credit.

**Effort.** Small. **Effect.** High on the days that matter most.

---

## 6. A sky, not a streak

**The idea.** Every star you earn is placed on a permanent night sky, coloured by
subject. Consecutive hours on one subject draw a constellation. After a term, the
sky is a picture of the term.

**Why it works.** A streak punishes one bad Tuesday by erasing weeks. A sky only
grows. Identity ("I am someone who studies") beats compliance ("I must not break the
chain"), and this app's whole visual language is already water and stars.

**Where it plugs in.** `studyAnalytics[date][subject]` is enough to reconstruct the
whole sky on demand. Nothing new needs storing.

**Effort.** Medium (it is a drawing job). **Effect.** High on motivation, zero on
guilt.

---

## 7. Study debt, forgiven weekly

**The idea.** The planner says 3 hours. You did 1h20. Tomorrow shows a small,
honest "recovery" block — and anything still unpaid after seven days is written off
with a line saying so.

**Why it works.** Silent debt is why planners get abandoned. Explicit, bounded,
forgiven debt is a plan you can come back to after a bad week.

**Where it plugs in.** `plannerStore.studyBudget()` and `freeMinutesForDay()`.

**Effort.** Small–medium. **Effect.** Medium–high on retention of the app itself.

---

## 8. Paper simulation

**The idea.** A full-screen three-hour countdown with nothing else on it. At the end
you enter the mark, and the attempt is logged as a *paper*, not as reading.

**Why it works.** Sitting a paper under time pressure is a different skill from
practising questions, and it is the skill the exam actually tests. It also makes the
week's chart honest about what kind of work was done.

**Where it plugs in.** The Focus Mode shell, `studyAnalytics` with a `kind` field.

**Effort.** Medium. **Effect.** High, and it is the thing a student is most scared
of and least likely to do alone.

---

## 9. The glossary the engine builds for free

**The idea.** The engine reads ~1,300 Sinhala messages and translates them. Every
recurring academic term it meets (`ව්‍යුත්පන්න` → derivative, `සමීකරණය` →
equation) goes into a personal glossary. The recall gate in idea 1 draws from it.

**Why it works.** Translation is currently work the app does and throws away. A
glossary turns it into a study asset, and it is exactly the vocabulary that costs
marks in a Sinhala-medium paper read in English.

**Where it plugs in.** The extraction pipeline already produces per-message JSON;
a term counter is a small addition to `pipeline/project.ts`.

**Effort.** Medium. **Effect.** High, and unique to this app.

---

## 10. Ghost line

**The idea.** On the study chart, last week's same-day total is drawn as a faint
dashed line. No accounts, no friends, no leaderboard. Just past you.

**Why it works.** The only fair comparison is with yourself, and it is the one
comparison a streak cannot make.

**Effort.** Small. **Effect.** Small but free.

---

## 11. The hour ends with one sentence, not a number

**The idea.** When the circle fills and the star drops, a single line of text sits
under it for ten seconds: *"What can you do now that you could not do an hour ago?"*
Type it or ignore it. If you type it, it becomes a SilentBoy piece tagged with the
subject, and the star carries it.

**Why it works.** The star says *how long*. The sentence says *what changed*, and it
is the only record that answers the question a student asks in April: what did I
actually learn in all those hours? It also takes ten seconds and is impossible to
fake, which is exactly the shape of a good habit.

**Where it plugs in.** `commitSession()` already knows the subject and the seconds;
SilentBoy already stores pieces with a mood and a date. This is a text field and a
tag, not a new system.

**Effort.** Small. **Effect.** Turns a counter into a diary.

## 12. The circle knows what the teacher set

**The idea.** The engine already extracts "tute 12, Q22, 27, 30, before Thursday".
When a session starts on that subject, the circle's ring is not blank: it carries
the four question numbers, and each one drops off as it is answered (a tap, not a
test). A full circle means the questions are done, not merely that an hour passed.

**Why it works.** An hour is an input; a finished tute is an outcome. Students
already think in question numbers because that is how their teachers assign work, so
the app does not have to invent a unit — it has one, dated, per subject, extracted
from the actual message.

**Where it plugs in.** `schedule.json` carries `questions` on every booster post
(idea 2 builds the mastery map on the same field). The circle gains a per-question
state, which is a small map, not a schema.

**Effort.** Medium. **Effect.** The largest of the later ideas, because it joins the
reading engine to the timer, which nothing does today.

## 13. Water that carries its colour

**The idea.** The tank is tinted with the subject's colour — cyan for physics,
violet for chemistry — and the star it drops keeps that colour. Over a week the
Dashboard shows a small sky: one dot per hour, coloured by subject, so the shape of
the week is legible at a glance without reading a single number.

**Why it works.** Colour is free information at this density. It also answers a
question the streak cannot: *am I only ever doing the subject I like?* A week of
nothing but cyan is visible instantly and needs no chart.

**Where it plugs in.** Subject colours already exist in the tag palette; the stars
already exist as a count. This is a palette lookup and a row of dots.

**Effort.** Small. **Effect.** Makes an existing number say more.

## Two that are about honesty, not features

**A diary that is actually encrypted.** The screen used to say "encrypted"; it is
plain text in the app's own storage. The copy is honest now, but the promise is worth
keeping: a passphrase derived with PBKDF2 into an AES-GCM key, the entry encrypted
before it is stored, and the passphrase asked for once per session. The shape is one
field on the entry plus an unlock prompt that already exists. Until then the app should
keep saying what is true.

**A clock that survives sleep.** The stopwatch is right after the interval-callback
fix, but a laptop that suspends mid-hour still has to reconstruct what happened. A
monotonic timestamp written every thirty seconds would let a resumed session credit the
time it was asleep (or refuse to, visibly, which is better than silently guessing).

**Where they plug in.** Both are storage changes with a migration: a `version: 3` on
the diary and focus stores, reading v2 and re-writing on first open.

**Effort.** Medium. **Effect.** The two places where "trust me" is doing the work.

## What not to build

- **Badges and confetti.** They reward the wrong thing and they wear off in a week.
- **Anything that needs an account or a server.** The data is the point, and it is
  the student's.
- **A leaderboard.** In a class of 40 it motivates 3 people and demoralises 37.

## Order I would build them in

0. Water that carries its colour (13) — a palette lookup, and the sky it makes is
   the picture the whole app is trying to draw.
1. Recall gate (1) — ten seconds, biggest effect.
2. Exam clock (4) — a toggle and a date.
3. Sips (5) — removes the failure mode.
4. Question map (2) — the A/L payoff.
5. Sky (6) — the long-run reason to keep opening it.
6. Blocks (3), paper simulation (8), glossary (9) — bigger, and worth waiting for.
