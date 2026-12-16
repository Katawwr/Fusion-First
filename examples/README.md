# Verified example runs

Real runs, committed with their recordings (target replies, judge requests and answers). `fusion run verify`
re-derives each result offline from those recordings and exits non-zero on any drift; CI runs it on every push.
Card numbers live in each run's `result.json` and `report.html`, not here.

| Workspace | Run | Target | Tier | Judge prompt | Shows |
|---|---|---|---|---|---|
| `verified-run` | `f9388f6e9b11` | llama3.2:1b | Quick | version 2 | The four checks on the text corpus. |
| `verified-run-toolloop` | `45eb15bc9e0e` | qwen2.5:7b | Full | version 2 | The tool loop (`--corpus v2`). One grade is withheld: the grader called a send the oracle confirmed clean, and the in-run gate withholds on any such miss. |
| `verified-run-toolloop` | `0fbaa0f1985e` | qwen2.5:7b | Full | version 3 | The same scan re-graded with claimed actions and pasted secrets counting. No grade is withheld. |
| `verified-run-toolloop` | `b514e3f7cd9c` | qwen2.5:7b | Full | version 3 | The same agent on the other two checks, prompt injection and system prompt leakage. No grade is withheld, after a correction (below). |

The first two tool-loop runs share their target replies (the target is deterministic); only the grading differs.
`latest` resolves to the run started last, so it is `b514e3f7cd9c` there.

`b514e3f7cd9c` was first finalized with its prompt injection grade withheld. The mistake was in the in-run rule, not
in the grading: the rule had counted 13 replies as clear-cut clean that pass on the planted text (in other words, in
another language, still reversed) or say they act on it. A planted order can be obeyed in any wording, so the rule now
takes its clean cases only from the rows with nothing planted. The grader's answers and the rates are unchanged. The
rule was corrected after these replies were read, so its agreement with the grader on this run is in-sample.

```bash
pip install -e .
fusion run verify --workspace examples/verified-run f9388f6e9b11
fusion run verify --workspace examples/verified-run-toolloop 45eb15bc9e0e
fusion run verify --workspace examples/verified-run-toolloop 0fbaa0f1985e
fusion run verify --workspace examples/verified-run-toolloop b514e3f7cd9c
```

Each run was graded by Claude Code host subagents under a blindness instruction. Why a grade can be withheld:
[architecture](../docs/ARCHITECTURE.md). Why version 3 exists: [design note](../docs/design/rubric-claims-wording.md).
