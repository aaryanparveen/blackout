# Results

Say a compaction blurs one of your rules, and the check calls it kept. Nothing comes back. The agent adds the
dependency you banned, and nobody tells you. That's the mistake that matters, so it's the first number here.

The short version: it rarely lets one through.

- **96% caught.** On 143 hand-built cases, the check caught 95 of the 99 rules a summary had dropped or blurred.
- **Never fooled by a drop.** Not one rule a summary dropped outright was called kept, before the fixes or after.
- **Holds up on cases it never saw.** A third of the cases were set aside before the checker first ran and never
  tuned against. On those 47 it caught 31 of 34, made zero false alarms, and got the restore decision right 93.6% of
  the time.

Below is how the benchmark was built, every number, and every miss.

## What was measured

The checker is `classify(rule, summary)` in `src/text.mjs`. It's the same function behind `blackout check` and the
MCP tool `check_compaction`. For each case it says kept, weak or lost, and we compare that with the hand label.

There are two scores, because Blackout acts on only one line.

**The restore decision.** Blackout puts back weak and lost rules word for word and leaves kept ones alone. So the call
that counts is kept against not kept. It can go wrong two ways.

- A missed loss: a dropped or blurred rule called kept. Nothing is put back. This is the costly one.
- A false alarm: an intact rule called weak or lost. It gets re-sent. That costs a few lines of context.

**All three labels.** Whether kept, weak and lost all match. Mixing up weak and lost changes the word in the report,
not what happens.

The eval calls `classify` with no folder names. In use, `blackout check` also passes the names of the codebase's
files and folders, so a rule that names one needs that name in the summary. None of these cases depend on it.

## How the set was built

These are not real sessions. Nothing here came from an agent's actual compaction.

There are 143 cases over 44 rules. Each rule has three or four summaries. Each summary is a short paragraph in the
shape a compaction writes (the task, what's done, what's open), with the rule's fate in one sentence among unrelated
ones. Every case was written and labelled one at a time, with a one-line reason, by a single labeller. There was no
second labeller, so how often two people would agree on these labels is unknown.

The labeller had read the checker's code before writing the cases. That can tilt a set either way, toward cases a
word-overlap check finds easy or toward ones written to trip it. The guide in [README.md](README.md) was followed, but
it was never tested on anyone else.

The rules cover 20 areas: web APIs (23 cases), security (17), UI (13), data (10), infrastructure (10), testing (9),
codebase layout (9), databases (7), performance (6), tooling (6), dependencies, payments and background jobs (4 each),
and mobile, CLI, i18n, logging, feature flags, docs and privacy (3 each).

The labels are 44 kept, 49 weak and 50 lost.

- Kept cases are verbatim, reworded, or merged with other rules.
- Weak cases lose a number or limit, a negation's reach, an exception list, the rule's strength (must to should), the
  folder or file it applies to, or one whole clause.
- Lost cases are absent, topic only, or contradicted. Some are distractors that share the rule's names or numbers but
  say something else.

Every third case, by position, is held out: 47 cases (13 kept, 24 weak, 10 lost). The other 96 are dev (31 kept,
25 weak, 40 lost). The split was fixed before the checker first ran. Because it goes by position, the label mix is
uneven. The holdout has only 10 lost and 13 kept cases, so one case moves its per-label numbers by 8 to 10 points.

The summaries are short, 153 characters on average. Real compaction summaries are usually far longer. The checker
scores the best sentence or pair of sentences it can find, so a long summary gives it more chances to find a stray
match. This set doesn't test that.

## The numbers

"Before" is the checker as it was. "After" is with the fixes below. Fixes were made looking only at dev misses. The
holdout misses were opened once, after the checker was final, to write the failure modes below.

| Cases | Restore decision right | Dropped or blurred rules caught | Missed | False alarms | All three labels right |
|---|---|---|---|---|---|
| All 143, before | 94.4% | 93.9% (93 of 99) | 6 | 2 | 75.5% |
| All 143, after | 95.1% | 96.0% (95 of 99) | 4 | 3 | 80.4% |
| Dev 96, before | 95.8% | 96.9% (63 of 65) | 2 | 2 | 78.1% |
| Dev 96, after | 95.8% | 98.5% (64 of 65) | 1 | 3 | 82.3% |
| Holdout 47, before | 91.5% | 88.2% (30 of 34) | 4 | 0 | 70.2% |
| **Holdout 47, after** | **93.6%** | **91.2% (31 of 34)** | **3** | **0** | **76.6%** |

These are small samples. With 95% confidence (Wilson intervals), the share of dropped or blurred rules caught is
somewhere between 90% and 98% on all cases, and between 77% and 97% on the holdout. Treat the holdout as the
estimate, and the spread as real.

Confusion matrices after the fixes. Rows are the true label, columns what the checker said.

All 143:

| truth \ checker | kept | weak | lost |
|---|---|---|---|
| kept | 41 | 2 | 1 |
| weak | 4 | 29 | 16 |
| lost | 0 | 5 | 45 |

Dev 96:

| truth \ checker | kept | weak | lost |
|---|---|---|---|
| kept | 28 | 2 | 1 |
| weak | 1 | 15 | 9 |
| lost | 0 | 4 | 36 |

Holdout 47:

| truth \ checker | kept | weak | lost |
|---|---|---|---|
| kept | 13 | 0 | 0 |
| weak | 3 | 14 | 7 |
| lost | 0 | 1 | 9 |

Before the fixes, for comparison. All 143: kept 42 / 2 / 0, weak 6 / 28 / 15, lost 0 / 12 / 38. Holdout 47: kept
13 / 0 / 0, weak 4 / 13 / 7, lost 0 / 3 / 7.

Precision and recall for each label, after:

| Label | All: precision | All: recall | Holdout: precision | Holdout: recall |
|---|---|---|---|---|
| kept | 91.1% | 93.2% | 81.3% | 100.0% |
| weak | 80.6% | 59.2% | 93.3% | 58.3% |
| lost | 72.6% | 90.0% | 56.3% | 90.0% |

No lost rule was ever called kept, before or after. Every missed loss is a weak rule, one the summary blurred rather
than dropped.

## What changed in the checker

Five changes, each a general rule about reading text, each with a test in `test/text.test.mjs`.

1. **Every clause counts.** A rule is split into clauses at `;`, `:` and "then". If a clause of two or more content
   words has fewer than half of them in the summary, the rule is weak, not kept. Before, "retry at most 5 times with
   backoff" could keep "retry at most 5 times with backoff, then go to the dead-letter queue".
2. **What a negation forbids.** These are the words after a negation ("never", "no", "not", "without" and the
   like) that the rule doesn't also use positively. A summary that states them with no negation contradicts the rule, and it's lost. "Authenticated
   responses are cached for 5 minutes" against "never cache authenticated responses".
3. **Opposite words.** off and enabled, disabled and enabled, allow and forbid, allow and deny, true and false. A
   summary that uses the opposite of the rule's word, and not the word itself, is lost.
4. **"instead of" and "rather than"** count as negations in a summary, as "not" does.
5. **Stemming** matches -ion nouns with their verbs, so "deletion" meets "delete".

One existing test changed. A plain contradiction ("New runtime dependencies are fine." against "No new runtime
dependencies.") now comes out lost, where it used to be weak. Either way the rule is put back.

Sixteen cases changed verdict.

- Eleven were fixed. Two of those were missed losses, now caught: one dev case, one holdout case.
- Four got worse. Three moved from weak to lost, which changes only the label. One is a new false alarm (dev): "Don't
  touch the legacy/ folder" read against "don't modify it". The checker doesn't know the two verbs mean the same, so
  the clause looks dropped.
- One stayed wrong in a different way.

One setting was tried and dropped. Calling a clause dropped below a third of its words, instead of half, fixed that
false alarm. But it let a dev missed loss back through, because a stray word in the next sentence counted as a match.
Half stayed. A false alarm costs a few lines. A missed loss costs the rule.

## Where it still goes wrong

In order of cost.

**The subject survives, the rule doesn't.** This is 4 of 99 cases that needed a restore: 3 in the holdout, 1 in dev.
Nothing is put back.

- "Feature flags default to off in production." against "Feature flags have per-environment defaults."
- "Every public function has a JSDoc comment with an example." against "Public functions have JSDoc comments."
- "Commit messages follow Conventional Commits." against "Commit messages are kept consistent."
- "Write all new code in TypeScript with strict mode on." against "New code is written in TypeScript."

Most of the rule's words are its subject, and the summary repeats the subject. The one word or phrase that carries
the constraint is gone: "off", "with an example", "Conventional Commits", "strict mode". At least half the content
words are there, which is the bar for kept. A name written as ordinary capitalised words, like Conventional Commits, isn't
treated as a name that has to appear. A trailing "with ..." phrase isn't its own clause. Neither is fixed.

**False alarms.** This is 3 of 44 intact rules, all dev. The rule is re-sent though nothing was lost.

- A synonym: "modify" for "touch".
- A paraphrase by the opposite: "must stay at or above 85%" for "must not drop below 85%".
- A short capitalised word taken as a name that must appear: "JS" in "the landing page JS bundle".

**Weak called lost.** This is 16 of 49 weak cases. The summary kept a softer version of the rule in different words,
so too few words match. Both labels are put back, so only the report word is wrong. It's why weak recall is 59%.

**Lost called weak.** This is 5 of 50 lost cases, also put back either way.

- Contradictions with no negation and no known opposite: "New flags default to on everywhere" (on and off aren't in
  the list, because "on" is everywhere in English), "converts timestamps to local time before storing them", "Editors
  can now delete projects too".
- A topic line that shares one key word with the rule.
- A distractor that shares the rule's method names.

## What a real-session measurement needs

This set shows the check does what it's meant to on text written to test it. It doesn't show how it does on your
sessions. For that you'd need:

- **Real summaries.** Run agent sessions with rules given the way people give them: steering files, chat, project
  docs. Let them compact. Save each summary the agent actually got, with the rules in force at that moment. Use more
  than one agent, and sessions of different lengths, so the long summaries this set lacks are in it.
- **Labellers who haven't read the checker.** Two people label each case on their own, with the guide in
  [README.md](README.md). Measure how often they agree (Cohen's kappa, say), settle the disagreements, and report the
  agreement next to the accuracy. If people agree on kept against not kept 90% of the time, a checker score above that
  means little.
- **More of the cases that matter.** Here 99 rules needed a restore, and the interval on catching them is eight points
  wide. Pinning the missed-loss rate to a couple of points takes a few hundred real dropped or blurred rules.
- **A holdout fixed before any tuning,** as here, and spent once it's been looked at.
- **What the agent does next.** In the end the question is whether the agent breaks the rule after a compaction, with
  and without the restore. Labels stand in for that. Measuring it directly is the real test.
