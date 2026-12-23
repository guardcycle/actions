---
name: guardcycle-rule
description: Use for a change to lock parsing, release age, origin binding, registry policy or action output. Skip for consumer examples and performance measurements.
---

# Reproduce the smallest observable difference

Write one failing case with a synthetic lock, trusted base evidence and an explicit expectation. Run the corresponding file from [the test map](../../../AGENTS.md). Keep transports mocked and package hosts under `.invalid` for synthetic artifacts.

| If changing | Required pair |
| --- | --- |
| Age | At 72 h minus 1 ms expect `block`, at 72 h expect `pass`. Inject time only into the library test. A 2 h release has 252000 seconds left. |
| Identity | A matching artifact and a changed URL, checksum or source reference. Hold the version fixed. |
| Coverage | One confirmed infringement alongside missing evidence must produce `block` with `coverage=incomplete`. |
| Registry | Compare an exact base authorization with one proposed only in the head. Capture all requests. Unlisted, unchanged and locally covered entries cause zero lookups. |
| Process | Use temporary Git commits. Change the working tree independently. Compare human and bot outcomes, outputs, summary and exit code. |

Keep PR inputs inert. For a CLI or action change, verify `pass/0`, `block/1` and `incomplete/2` against the documented interface. Name the affected component and rule in the assertion. Finish with `node --test` and report the input that used to fail.
