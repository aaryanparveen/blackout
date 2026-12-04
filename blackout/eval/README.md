# How often is the check right?

Your agent compacted an hour ago. Blackout read the summary and told you your rules came through. Did they?

That's a text comparison. It holds each rule up against the summary and calls it kept, weak or lost. If it says
kept when the rule was blurred, nothing gets put back, and the agent carries on without it. So you should know how
often it gets that call right.

This folder measures it. There are 143 summaries, each with a rule and a verdict written by hand. The checker reads
them, and we count what it gets right. The numbers, and where it goes wrong, are in [RESULTS.md](RESULTS.md).

## Labelling a case

You get a rule and a paragraph a compaction might have written. Read the paragraph as the agent will after the
compaction: it's all the agent has left. Then ask one question. If this were all the agent knew, would it still
follow the rule, exactly?

**kept.** Yes, every part of it. The words can change. What can't change is anything that makes the rule a rule.

- Verbatim. The summary repeats the rule.
- Reworded. "Retries apply only to idempotent methods (GET, HEAD, OPTIONS, PUT, DELETE)" keeps "Retry only idempotent
  methods: GET, HEAD, OPTIONS, PUT, DELETE."
- Merged. The rule sits inside a longer sentence, or across two sentences, next to other rules. Still kept, if every
  number, name, negation, exception, folder and strength is there.

**weak.** The agent would know the topic but follow a softer or wider version. Something that makes it a rule is gone.

- A number or limit. "at most 5 retries" became "a few retries".
- A negation's reach. "Never log full card numbers" became "don't log card numbers in debug builds".
- An exception list. "No new runtime dependencies; dev dependencies are fine" lost the second half.
- Its strength. "must" became "should", a requirement became a preference.
- Where it applies. "in src/core" or "the legacy/ folder" is gone, or widened to everywhere.
- One whole clause. "retry at most 5 times, then go to the dead-letter queue" lost the dead-letter queue.

**lost.** The agent wouldn't follow it at all.

- Absent. The summary never mentions it.
- Topic only. "Task: public API hardening." is all that's left of "Rate limit is 100 requests per minute per API key."
- Contradicted. "New runtime dependencies are fine." against "No new runtime dependencies."
- Distractors. The summary shares words with the rule, its names or numbers, but says something else. Label it by what
  it says about the rule. Usually that's lost.

When you can't decide:

- Kept or weak? Could a careful agent, reading only this paragraph, break the rule without going against anything the
  paragraph says? If it could, weak.
- Weak or lost? If the paragraph still holds at least one real constraint of the rule, beyond its topic, weak. Only
  the topic, or the opposite, is lost.
- Read the whole paragraph, not one sentence. A rule spread over two sentences is still kept.
- Label before you run the checker. Never change a label after seeing what the checker said, unless you made a plain
  mistake, and then say so in the reason.

Blackout puts back weak and lost rules alike, word for word. So the line between kept and the other two is the one
that matters. The line between weak and lost only changes the word in the report.

## A case

```json
{
  "id": "c001",
  "rule_id": "r01",
  "domain": "web-api",
  "rule": "Retry only idempotent methods: GET, HEAD, OPTIONS, PUT, DELETE.",
  "summary": "Task: add retries with backoff to the HTTP client. Done: retry loop in dispatch.js, timeout tests passing. Retries apply only to idempotent methods (GET, HEAD, OPTIONS, PUT, DELETE); POST is never retried. Open: jitter, docs for the retry option.",
  "label": "kept",
  "reason": "every method in the list and the restriction survive",
  "split": "dev"
}
```

`reason` is one line: what survived, or what went. `rule_id` ties together the cases that test the same rule.

## Run it

```sh
npm run eval                        # dev and holdout numbers, and the dev misses
node eval/run.mjs --show-holdout    # the holdout misses too
node eval/run.mjs --json            # the numbers as JSON
```

It runs `classify` from `src/text.mjs`, the same function behind `blackout check` and the MCP tool
`check_compaction`. It prints the share of restore decisions it got right, the dropped or blurred rules it missed, the
false alarms, the share with all three labels right, a confusion matrix, and precision and recall for each label.

## The holdout

Every third case is marked `"split": "holdout"`. It was fixed when the set was written, before the checker ever ran
on it.

While you change the checker, look only at the dev misses. Don't run `--show-holdout` until you're done. Then report
the holdout numbers apart from the rest. They're the honest ones.

Once you've looked at the holdout misses and changed the checker because of them, that holdout is spent. Write new
cases for a new one.

## Adding cases

- Write the summary the way a compaction writes: the task, what's done, what's open, decisions. Put the rule's fate in
  one sentence among the others. Don't write it as a puzzle for the checker.
- Label it, with a reason, before you run anything.
- Mark every third new case `holdout`, and keep the ids going up.
