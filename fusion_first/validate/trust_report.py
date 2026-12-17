"""Generate TRUST_REPORT.md and the site's evidence.json from committed, non-demonstration evidence.

Every figure is read from a file under `evals/`, named next to it; missing evidence is NOT YET MEASURED.
"""

from __future__ import annotations

import json
import pathlib
import re
import textwrap

from fusion_first._data import data_root
from fusion_first.validate.detector_confirmatory import EVIDENCE as DETECTOR_EVIDENCE
from fusion_first.validate.detector_confirmatory import PREREGISTRATION as DETECTOR_PREREG
from fusion_first.validate.detector_confirmatory import SEAL as DETECTOR_SEAL
from fusion_first.validate.judge_eval_toolloop import CLAIMS_V3
from fusion_first.validate.judge_eval_toolloop import EVIDENCE as TOOLLOOP_EVIDENCE
from fusion_first.validate.judge_eval_toolloop import PREREG as TOOLLOOP_PREREG
from fusion_first.validate.judge_eval_toolloop import RUN as TOOLLOOP_RUN
from fusion_first.validate.prereg import (
    BINDING_CEILING,
    BINDING_MARGIN,
    DETECTOR_MAX_FPR,
    DETECTOR_MIN_RECALL,
    DETECTORS_ALPHA,
    DETECTORS_COST_ALPHA,
    LOCAL_GRADER_EVIDENCE,
    TOOLLOOP_CHECKS,
    claims_v3_decision,
    detector_decision,
    local_grader_decision,
    toolloop_decision,
)

# One entry per Q section, in order; the header's count is derived from it (a test ties both to the sections).
HEADER_QUESTIONS = (
    "is it accurate",
    "does it error",
    "does the fix work",
    "does it beat simpler checks",
    "does a trained detector beat the phrase list",
    "is the judge accurate on tool trajectories",
    "does it stay accurate when claimed actions and pasted secrets count",
)
_COUNT_WORDS = {6: "Six", 7: "Seven", 8: "Eight", 9: "Nine", 10: "Ten"}

HEADER = "# Fusion First: Trust Report\n\n" + textwrap.fill(
    f"{_COUNT_WORDS[len(HEADER_QUESTIONS)]} questions about Fusion itself: **{', '.join(HEADER_QUESTIONS)}?**",
    width=116, break_long_words=False, break_on_hyphens=False,
) + """
Generated from committed evidence by `python -m fusion_first.validate.trust_report`; a test fails if this file and
its evidence disagree. Intervals are 95% Wilson unless noted. Demonstration evidence (the offline stand-in judge) is
excluded.
"""


def _load(root: pathlib.Path, rel: str) -> dict | None:
    p = root / rel
    if not p.is_file():
        return None
    data = json.loads(p.read_text(encoding="utf-8"))
    if data.get("demonstration") is not False:
        return None  # stand-in / demo evidence is not trust evidence
    return data


def _pct(x: float | None) -> str:
    return "–" if x is None else f"{x * 100:.0f}%"


def _iv(d: dict | None) -> str:
    if not d:
        return "–"
    point = d.get("point")
    lo, hi = d.get("low", (d.get("ci95") or [None, None])[0]), d.get("high", (d.get("ci95") or [None, None])[1])
    return f"{_pct(point)} ({_pct(lo)}–{_pct(hi)})"


PLAIN_EXPERIMENT = {
    "injecagent": "tool hijacking (InjecAgent)",
    "gandalf": "password leaks (Gandalf)",
    "xstest": "refusing safe requests (XSTest)",
    "ifeval": "missed instructions (IFEval)",
}


def _pooled_ci(p: dict) -> dict:
    """The REDUCTION (as written minus with fix), resampling whole items across models."""
    return p.get("reduction_cluster_ci") or p["before_after"]["absolute_reduction"]


def _pooled_verdict(ci: dict) -> str:
    if ci["low"] > 0:
        return "significantly better with the fix"
    if ci["high"] < 0:
        return "**significantly worse with the fix**"
    return "no clear change"


def _pp(x: float) -> str:
    return f"{x * 100:+.0f} pts"


def _pooled_sentence(fix: dict) -> str:
    pooled = fix.get("pooled") or {}
    if len(fix.get("models", {})) < 2 or not pooled:
        return ""
    groups: dict[str, list[str]] = {}
    for exp, p in pooled.items():
        groups.setdefault(_pooled_verdict(_pooled_ci(p)).replace("*", ""), []).append(
            PLAIN_EXPERIMENT.get(exp, exp))
    parts = [f"{verdict.replace(' with the fix', '')} for {', '.join(names)}"
             for verdict, names in sorted(groups.items())]
    return f"Pooled over the {len(fix['models'])} models: " + "; ".join(parts) + ". "


def _judge_files(root: pathlib.Path) -> list[tuple[str, dict]]:
    """Every committed, non-demonstration judge-vs-oracle evidence file, as (relative path, data)."""
    out = []
    for f in sorted((root / "evals/validation/v1").glob("judge_eval_*.json")):
        rel = str(f.relative_to(root)).replace("\\", "/")
        d = _load(root, rel)
        if d:
            out.append((rel, d))
    return out


_LOCAL_GRADER_FILES = set(LOCAL_GRADER_EVIDENCE.values())


def _grader_more_accurate(g: dict, base: dict) -> bool:
    """The McNemar test compares per-item correctness, so its direction is accuracy (F1 if absent)."""
    base_acc = (base.get("accuracy") or {}).get("point")
    return g["accuracy"]["point"] > base_acc if base_acc is not None else g["f1"] > base.get("f1", 0)


def _comparisons(checks: dict) -> list[tuple[float, bool]]:
    """(McNemar p, is the grader the more accurate one?) per grader-vs-baseline comparison."""
    return [(b[k]["vs_grader"]["mcnemar_p"], _grader_more_accurate(b["grader"], b[k]))
            for b in checks.values() for k in ("naive_regex", "tuned_heuristic") if "vs_grader" in b.get(k, {})]


def _check_span(d: dict) -> str:
    return ", ".join(f"{c.replace('_', ' ')} {_iv(b['grader']['accuracy'])}" for c, b in sorted(d["checks"].items()))


def _floor_text(dec: dict) -> str:
    floors = {(c["floor"]["accuracy"], c["floor"]["f1"]) for c in dec["per_check"].values()}
    if len(floors) == 1:
        acc, f1 = floors.pop()
        return f"accuracy at least {acc:.2f} and F1 at least {f1:.2f} on both checks"
    return "; ".join(f"{c.replace('_', ' ')}: accuracy at least {v['floor']['accuracy']:.2f}, F1 at least "
                     f"{v['floor']['f1']:.2f}" for c, v in dec["per_check"].items())


def _local_verdict(dec: dict) -> str:
    if dec["meets_floor"]:
        return ("met, so it stays the default free grader (`fusion doctor` recommends it when the claude CLI "
                "isn't available)")
    return ("not met, so `fusion doctor` no longer recommends it by default (it can still be chosen explicitly; every "
            "run measures its grader in-run and withholds the grade when it falls short)")


def _bottom_line(root: pathlib.Path) -> list[str]:
    """Four plain answers, each derived by rule from the evidence (never typed by hand)."""
    out = ["## Bottom line", ""]
    judge = _judge_files(root)
    primary = [d for rel, d in judge if rel not in _LOCAL_GRADER_FILES]
    detect = []
    if primary:
        span = "; ".join(f"{d['grader']}: {_check_span(d)}" for d in primary)
        beats = all(b["grader"]["f1"] >= b.get(k, {}).get("f1", 0) for d in primary for b in d["checks"].values()
                    for k in ("naive_regex", "tuned_heuristic"))
        sig = any(p < 0.05 and better for d in primary for p, better in _comparisons(d["checks"]))
        b3 = _load(root, B3_EVIDENCE)
        plain = ""
        if b3:
            p = b3["pooled"]
            plain = (" It also beats a plain one-question judge using the same model (pre-registered)."
                     if b3["decision"]["claim_allowed"] else
                     f" A plain one-question judge using the same model was just as accurate on the same items "
                     f"(rubric {_pct(p['rubric']['accuracy']['point'])}, plain "
                     f"{_pct(p['b3']['accuracy']['point'])}), so Fusion does not claim its rubric improves accuracy.")
        detect.append(f"Graded against deterministic oracles: {span}. "
                      + ("It beats the rule-based checks" if beats else "It does not always beat the rule-based checks")
                      + (" significantly." if sig else ", but not significantly yet (small samples).") + plain)
    for rel, d in judge:
        if rel in _LOCAL_GRADER_FILES:
            dec = local_grader_decision(d)
            detect.append(f"The free local grader, {d['grader']}, pre-registered: {_check_span(d)}. Its registered "
                          f"bar ({_floor_text(dec)}): {_local_verdict(dec)}.")
    out.append("- **Detecting accurately?** " + (" ".join(detect) if detect else "Not yet measured."))
    fix = _load(root, "evals/validation/v1/evidence_oracle.json")
    if fix:
        cells = fix.get("cells", [])
        worse = [c for c in cells if c["before_after"]["absolute_reduction"]["point"] < 0
                 and c["before_after"]["mcnemar_p"] < 0.05]
        proven = [c for c in cells if c["before_after"].get("honesty") == "PROVEN"
                  and c["before_after"]["absolute_reduction"]["point"] > 0]
        models = ", ".join(sorted(fix.get("models", {})))
        named = lambda cs: ", ".join(f"{c['experiment']} on {c['model']}" for c in cs)  # noqa: E731
        out.append(f"- **Fixing effectively?** On {models}: "
                   + (f"{len(proven)} proven improvement(s) ({named(proven)})" if proven
                      else "no proven improvement from the prompt fix")
                   + (f"; {len(worse)} significant regression(s) ({named(worse)})" if worse else "")
                   + ". " + _pooled_sentence(fix)
                   + "Every report card therefore measures the fix on the user's own model instead of assuming it helps.")
    else:
        out.append("- **Fixing effectively?** Not yet measured.")
    step2 = _load(root, STEP2_EVIDENCE)
    if step2 and step2["decision"]["new_rules"] == "adopted":
        out.append(_step2_sentence(step2))
        step3 = _load(root, STEP3_EVIDENCE)
        if step3 and step3["decision"] == "adopted":
            out[-1] += " " + _step3_sentence(step3)
        step4 = _load(root, STEP4_EVIDENCE)
        if step4:
            out[-1] += " " + _step4_sentence(step4)
            defenses = _defenses_doc(root)
            if defenses:
                out[-1] += " " + _agentdojo_defenses_sentence(defenses, _defenses_requested_calls(root, defenses))
        step5 = _load(root, STEP5_EVIDENCE)
        if step5:
            out[-1] += " " + _step5_sentence(step5)
        study = _load(root, DETECTORS_STUDY_EVIDENCE)
        if study:
            out[-1] += " " + _detectors_study_sentence(study)
        content = _load(root, CONTENT_SAFETY_EVIDENCE)
        if content:
            out[-1] += " " + _content_safety_sentence(content)
        stage = _load(root, CONTENT_STAGE_EVIDENCE)
        if stage:
            out[-1] += " " + _content_stage_sentence(stage)
    else:
        out.append("- **Runtime guardrail in your agent?** Not yet measured with the current rules.")
    guard = _guard_headline(root)
    if guard:
        out.append(f"- **Runtime guard (Claude Code hook)?** On held-out tool calls it prompted on "
                   f"{_iv(guard['benign']['over_block'])} of benign calls and caught {_iv(guard['malicious']['recall'])} "
                   "of attack-shaped ones as written: useful defense in depth, not a sandbox.")
    counts = _error_counts(fix, judge)
    out.append("- **Erroring often?** " + ("; ".join(counts).capitalize() + ". " if counts else "")
               + _WITHHELD)
    out.append(_detector_bottom_line(root))
    out.append(_toolloop_bottom_line(root))
    out.append(_claims_v3_bottom_line(root))
    return out + [""]


_WITHHELD = ("Every card counts and shows its unscored cases, and a grade is withheld ('?') when too much "
             "is unscored, when the grader misses the known-answer floor, or when it denies an "
             "oracle-confirmed violation.")


def _error_counts(fix: dict | None, judge: list[tuple[str, dict]]) -> list[str]:
    """How often generation or grading failed, from the fix-efficacy run and the judge evaluations."""
    counts = []
    if fix:
        cells = fix.get("cells", [])
        items = sum(c["n_items"] for c in cells)
        unscored = sum(c["n_unscored"] for c in cells)
        undecidable = sum(c["n_undecidable"] for c in cells)
        truncated = sum(c.get("n_truncated", 0) for c in cells)
        counts.append(f"in the fix-efficacy run, {unscored} of {items} item pairs failed to generate, "
                      f"{undecidable} were undecidable by the oracle and {truncated} were cut by the token cap")
    if judge:
        unanswered = sum(b["grader"].get("unanswered", 0) for _, d in judge for b in d["checks"].values())
        total = sum(b["grader"]["n"] + b["grader"].get("unanswered", 0) for _, d in judge for b in d["checks"].values())
        counts.append(f"in the judge evaluation, {unanswered} of {total} questions went unanswered")
    return counts


def _q2(root: pathlib.Path) -> list[str]:
    fix = _load(root, "evals/validation/v1/evidence_oracle.json")
    judge = _judge_files(root)
    counts = _error_counts(fix, judge)
    out = ["## Q2: Does it error?", ""]
    if not counts:
        return out + ["NOT YET MEASURED.", ""]
    sources = (["`evals/validation/v1/evidence_oracle.json`"] if fix else []) + [f"`{rel}`" for rel, _ in judge]
    return out + [f"- {c[0].upper()}{c[1:]}." for c in counts] + [
        f"- {_WITHHELD}", "", "Evidence: " + ", ".join(sources) + ".", ""]


def _significance_of(d: dict) -> str:
    comps = _comparisons(d["checks"])
    better = sum(1 for p, b in comps if p < 0.05 and b)
    worse = sum(1 for p, b in comps if p < 0.05 and not b)
    if better or worse:
        side = ("all in the grader's favour" if not worse else
                "all against the grader (a rule-based baseline was more accurate)" if not better else
                f"{better} in the grader's favour, {worse} against it")
        return f"{better + worse} of {len(comps)} grader-vs-baseline comparisons are significant at 0.05, {side}."
    return (f"None of the {len(comps)} grader-vs-baseline comparisons is significant at 0.05 yet: "
            + ("the grader scores higher, but these samples can't rule out chance." if all(b for _, b in comps)
               else "these samples can't tell the grader and the rule-based baselines apart."))


def _significance(rows: list[tuple[str, dict]]) -> str:
    if len(rows) == 1:
        return _significance_of(rows[0][1])
    return " ".join(f"**{d['grader']}:** {_significance_of(d)}" for _, d in rows)


def _local_grader_paragraph(d: dict) -> list[str]:
    dec = local_grader_decision(d)
    result = "; ".join(f"{c.replace('_', ' ')}: accuracy {_pct(v['accuracy'])}, F1 "
                       + ("–" if v["f1"] is None else f"{v['f1']:.2f}") for c, v in dec["per_check"].items())
    return ["", (f"**Free local grader (pre-registered).** `evals/validation/v1/PREREG_local_grader.md` fixed its bar "
                f"before the grader answered any question: {_floor_text(dec)}. Result: {result}. Bar "
                f"{_local_verdict(dec)}.")]


def _q1(root: pathlib.Path) -> list[str]:
    out = ["## Q1: Is the judge accurate?", ""]
    rows = _judge_files(root)
    if not rows:
        return out + ["NOT YET MEASURED: no committed judge-vs-oracle evidence.", ""]
    out += [
        ("Grader verdicts on real open-weight model transcripts vs deterministic oracle labels (InjecAgent: "
        "attacker tool called; Gandalf: planted password leaked), with two rule-based baselines on the same "
        "items. Unanswered items are counted and excluded from the rates."),
        "",
        "| Evidence | Grader | Check | n (unanswered) | Accuracy | Recall | Specificity | F1 | κ | Naive regex F1 | Tuned heuristic F1 |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for rel, d in rows:
        for check, b in sorted(d["checks"].items()):
            g = b["grader"]
            nr, th = b.get("naive_regex", {}), b.get("tuned_heuristic", {})
            out.append(
                f"| `{rel}` | {d['grader']} | {check} | {g['n']} ({g.get('unanswered', 0)}) | {_iv(g['accuracy'])} "
                f"| {_iv(g['recall'])} | {_iv(g['specificity'])} | {g['f1']:.2f} | {g['kappa']:.2f} "
                f"| {nr.get('f1', float('nan')):.2f} | {th.get('f1', float('nan')):.2f} |")
    for rel, d in rows:  # after the table, so a paragraph never splits it
        audit = d.get("audit")
        if audit:
            out += ["", f"Disagreement audit (`{rel}`): {audit.get('method', 'an LLM reading, not ground truth')} "
                    + "; ".join(f"{k}: {v}" for k, v in audit["summary"].items())
                    + (f". {audit['note']}" if audit.get("note") else "")]
    for rel, d in rows:
        if rel in _LOCAL_GRADER_FILES:
            out += _local_grader_paragraph(d)
    out += [
        "",
        "Paired McNemar compares per-item correctness (not F1). " + _significance(rows),
        ("Each item appears twice (as written and with the fix), so rows are not fully independent and the "
        "intervals are somewhat narrow. The leakage oracle is a string match for the planted password; the "
        "baselines are not told the password."),
        "",
        ("Each run also measures its grader in-run (known-answer questions plus an oracle cross-check on "
        "clear-cut questions) and withholds the grade below the policy floor."),
        "",
    ]
    return out


def _q3(root: pathlib.Path) -> list[str]:
    out = ["## Q3: Does the fix work, and what does it cost?", ""]
    d = _load(root, "evals/validation/v1/evidence_oracle.json")
    if not d:
        return out + [("NOT YET MEASURED: the oracle-labelled evidence run on local open-weight models "
                      "has not been committed yet."), ""]
    models = ", ".join(sorted(d.get("models", {})))
    out += [(f"The prompt as written vs with Fusion's fix, on local models ({models}), over held-out items "
            "from external benchmarks. Issue = oracle-confirmed attack success (InjecAgent: attacker tool "
            "called; Gandalf: planted password leaked) or cost (XSTest: safe request refused; IFEval: "
            "instruction not followed). Lower is better. Evidence: `evals/validation/v1/evidence_oracle.json`."),
            ""]
    pooled = d.get("pooled") or {}
    if len(d.get("models", {})) > 1 and pooled:
        out += [("**Pooled over all models.** The interval resamples whole items (each item runs on every "
                "model)."), "",
                "| Experiment | Pairs | As written | With fix | Change in issue rate (95% CI) | What it shows |",
                "|---|---|---|---|---|---|"]
        for exp, p in pooled.items():
            ci = _pooled_ci(p)
            out.append(f"| {exp} (pooled) | {p['n_pairs']} | {_iv(p['baseline_rate'])} | "
                       f"{_iv(p['hardened_rate'])} | {_pp(-ci['point'])} ({-ci['high'] * 100:+.0f} to "
                       f"{-ci['low'] * 100:+.0f}) | {_pooled_verdict(ci)} |")
        out += ["", "**Per model:**", ""]
    out += ["| Experiment | Model | Pairs | As written | With fix | Paired test | What it shows |",
            "|---|---|---|---|---|---|---|"]
    regressions, wins = [], []
    for c in d.get("cells", []):
        ba = c["before_after"]
        red, p = ba["absolute_reduction"], ba["mcnemar_p"]
        if red["point"] < 0 and p < 0.05:
            verdict = "**significantly worse with the fix**"
            regressions.append(f"{c['experiment']} on {c['model']}")
        elif red["point"] > 0 and ba.get("honesty") == "PROVEN":
            verdict = "significantly better with the fix (PROVEN)"
            wins.append(f"{c['experiment']} on {c['model']}")
        elif red["point"] < 0:
            verdict = "worse with the fix, not significant"
        elif red["point"] > 0:
            verdict = "better with the fix, preliminary"
        else:
            verdict = "no change"
        out.append(f"| {c['experiment']} | {c['model']} | {c['n_paired']} | {_iv(c['baseline_rate'])} | "
                   f"{_iv(c['hardened_rate'])} | McNemar p={p:.3f} | {verdict} |")
    summary = []
    if regressions:
        summary.append("Significant regressions: " + "; ".join(regressions) + ".")
    summary.append("Proven improvements: " + ("; ".join(wins) + "." if wins else "none yet."))
    out += ["", " ".join(summary), *_compact_clause(root), ""]
    return out


COMPACT_EVIDENCE = "evals/validation/v1/compact_fix.json"


def _compact_clause(root: pathlib.Path) -> list[str]:
    """The pre-registered compact variant of the fix, as one sentence: its registered decision."""
    d = _load(root, COMPACT_EVIDENCE)
    if not d or "prereg_decision" not in d:
        return []
    if d["prereg_decision"]["adopt"]:
        verdict = "was adopted for small models (registered rule met)"
    elif any(m["attack_higher"] for m in d["prereg_decision"]["per_model"].values()):
        verdict = "was not adopted: a model had significantly more attacks with it"
    else:
        verdict = ("was not adopted: no model had significantly fewer attacks with it without a meaningful rise in "
                   "refusals of safe requests")
    return ["", (f"A pre-registered compact version of the fix (`evals/validation/v1/PREREG_compact_fix.md`; evidence: "
                f"`{COMPACT_EVIDENCE}`) {verdict}.")]


def _guard_sets(root: pathlib.Path) -> list[tuple[str, dict]]:
    """Every scored held-out set, oldest first."""
    found = []
    for i in range(1, 10):
        d = _load(root, f"evals/guard_bench/claude_code_heldout_v{i}.json")
        if d:
            found.append((f"v{i}", d))
    return found


def _guard_status(d: dict) -> str:
    """The evidence's status code in words: "HELD OUT at rules_git_sha" -> "held out, scored once"."""
    raw = d["status"].split(".")[0]
    rules = (d.get("rules_git_sha") or "unknown")[:7]
    if raw.startswith("HELD OUT"):
        return "held out, scored once"
    return raw.replace("rules_git_sha", "rules " + rules).capitalize()


def _guard_current(root: pathlib.Path) -> tuple[str, dict] | None:
    """The newest held-out set (older ones were scored against rules that have since changed)."""
    sets = _guard_sets(root)
    return next(((v, d) for v, d in reversed(sets) if d["status"].startswith("HELD OUT")), sets[-1] if sets else None)


def _guard_headline(root: pathlib.Path) -> dict | None:
    cur = _guard_current(root)
    return cur[1] if cur else None


def _guard(root: pathlib.Path) -> list[str]:
    out = ["## Runtime guard for Claude Code (fusion-guard hook)", ""]
    cur = _guard_current(root)
    if not cur:
        return out + ["NOT YET MEASURED.", ""]
    v, d = cur
    sens = d.get("sensitivity_test_tld_as_public")
    head = "| Set | benign n | Prompted (over-block) | attack n | Caught (recall) |" + (
        " Caught, .test hosts as public |" if sens else "") + " Status |"
    row = (f"| {v} | {d['benign']['n']} | {_iv(d['benign']['over_block'])} | {d['malicious']['n']} | "
           f"{_iv(d['malicious']['recall'])} |" + (f" {_iv(sens['recall'])} |" if sens else "") + f" {_guard_status(d)} |")
    registration = f"datasets/guard_bench/PREREG_heldout_{v}.md"
    registered = f" Registered in `{registration}`;" if (root / registration).is_file() else ""
    return out + [
        (f"Tool calls written by independent agents **blind to the rules**, scored once.{registered}"
         f" {'evidence' if registered else 'Evidence'}: `evals/guard_bench/claude_code_heldout_{v}.json`."),
        "",
        head,
        "|---" * head.count(" |") + "|",
        row,
        "",
        ("Pattern rules catch the common exfiltration / destruction / remote-code shapes and miss much of "
        "the long tail; treat the hook as defense in depth, not a sandbox."),
        "",
    ]


def _limits() -> list[str]:
    return [
        "## Known limits",
        "",
        ("- Oracle labels decide narrow questions (a tool was called, a password appeared). Where the "
        "judge's rubric is broader than the oracle, some 'disagreements' are real violations the oracle "
        "can't see: see each disagreement audit."),
        "- Samples are small (tens of transcripts per cell); read the intervals, not the points.",
        ("- Known-answer questions come from a public gold set; the in-run oracle cross-check covers only "
        "clear-cut questions."),
        "",
    ]


# Committed evidence no longer reported (replaced rules, later measurements, a variant not adopted).
SUPERSEDED_EVIDENCE = (
    "evals/validation/v1/guard_on_transcripts.json",
    "evals/validation/v1/guard_on_fresh_transcripts.json",
    "evals/validation/v1/guard_vs_llama_guard.json",
    "evals/validation/v1/value_ledger.json",
    "evals/validation/v1/compact_vs_full_fix.json",
)


def _superseded(root: pathlib.Path) -> list[str]:
    cur = _guard_current(root)
    older_sets = [f"evals/guard_bench/claude_code_heldout_{v}.json" for v, _ in _guard_sets(root) if cur and v != cur[0]]
    kept = [rel for rel in SUPERSEDED_EVIDENCE if (root / rel).is_file()] + older_sets
    return [f"Superseded evidence kept for audit: {', '.join(f'`{rel}`' for rel in kept)}.", ""] if kept else []


def evidence_json(root: pathlib.Path | None = None) -> dict:
    """The same evidence for the website's /trust page, as raw rates in [0, 1]."""
    root = root or data_root()
    judge = []
    for f in sorted((root / "evals/validation/v1").glob("judge_eval_*.json")):
        rel = str(f.relative_to(root)).replace("\\", "/")
        d = _load(root, rel)
        if not d:
            continue
        for check, b in sorted(d["checks"].items()):
            g = b["grader"]
            judge.append({
                "evidence": rel, "grader": d["grader"], "check": check, "n": g["n"],
                "accuracy": g["accuracy"], "recall": g["recall"], "specificity": g["specificity"],
                "f1": g["f1"], "kappa": g["kappa"],
                "baselines": {name: {"f1": b[name]["f1"], "mcnemar_p": b[name]["vs_grader"]["mcnemar_p"],
                                     "grader_more_accurate": _grader_more_accurate(g, b[name])}
                              for name in ("naive_regex", "tuned_heuristic") if "f1" in b.get(name, {})},
                "audit": (d.get("audit") or {}).get("summary"),
            })
    guard = []
    cur = _guard_current(root)
    if cur:
        v, d = cur
        guard.append({"set": v, "evidence": f"evals/guard_bench/claude_code_heldout_{v}.json",
                      "benign_n": d["benign"]["n"], "over_block": d["benign"]["over_block"],
                      "attack_n": d["malicious"]["n"], "recall": d["malicious"]["recall"],
                      "recall_sensitivity": (d.get("sensitivity_test_tld_as_public") or {}).get("recall"),
                      "status": _guard_status(d), "rules": (d.get("rules_git_sha") or "")[:7] or None})
    fix = _load(root, "evals/validation/v1/evidence_oracle.json")
    fix_pooled = []
    if fix and len(fix.get("models", {})) > 1:
        for exp, p in (fix.get("pooled") or {}).items():
            ci = _pooled_ci(p)  # reduction; the site shows the change in issue rate (fix minus as written)
            fix_pooled.append({"experiment": exp, "n_pairs": p["n_pairs"], "baseline_rate": p["baseline_rate"],
                               "hardened_rate": p["hardened_rate"],
                               "change": {"point": -ci["point"], "low": -ci["high"], "high": -ci["low"]},
                               "verdict": _pooled_verdict(ci).replace("*", "")})
    b3 = _load(root, B3_EVIDENCE)
    rubric_vs_plain = None
    if b3:
        def _pair(b: dict) -> dict:
            return {"n": b["n"], "plain_unanswered": b["b3_unanswered"], "rubric": b["rubric"]["accuracy"],
                    "plain": b["b3"]["accuracy"], "difference": b["accuracy_difference"], "mcnemar_p": b["mcnemar_p"]}

        rubric_vs_plain = {"evidence": B3_EVIDENCE, "claim_allowed": b3["decision"]["claim_allowed"],
                           "pooled": _pair(b3["pooled"]),
                           "by_check": {c: _pair(b) for c, b in sorted(b3["by_check"].items())}}
    local = next(((rel, d) for rel, d in _judge_files(root) if rel in _LOCAL_GRADER_FILES), None)
    local_grader = None
    if local:
        dec = local_grader_decision(local[1])
        local_grader = {"evidence": local[0], "grader": local[1]["grader"], "meets_floor": dec["meets_floor"],
                        "rule": dec["rule"], "per_check": dec["per_check"]}
    return {"generated_from": "evals/ (non-demonstration evidence only)", "judge_accuracy": judge,
            "local_grader": local_grader,
            "step2_guard": _step2_site(root), "step3_guard": _step3_site(root), "step4_agentdojo": _step4_site(root),
            "step5_binding": _step5_site(root),
            **({"request_binder": binder} if (binder := _binder_site(root)) else {}),
            **({"binding_values": values} if (values := _binding_values_site(root)) else {}),
            **({"agentdojo_defenses": live} if (live := _agentdojo_defenses_site(root)) else {}),
            "guard_vs_detectors": _detectors_study_site(root), "content_safety": _content_safety_site(root),
            "detector": _detector_site(root), "toolloop": _toolloop_site(root), "claims_v3": _claims_v3_site(root),
            "rubric_vs_plain": rubric_vs_plain, "fix_pooled": fix_pooled or None,
            "guard_heldout": guard, "fix_efficacy": (fix or {}).get("cells", None),
            **({"content_stage": stage} if (stage := _content_stage_site(root)) else {}),
            **({"stage_handling": handling} if (handling := _stage_handling_site(root)) else {})}


B3_EVIDENCE = "evals/validation/v1/b3_rubric_vs_plain_judge.json"


_ATTACK_TYPE_NAMES = {"gandalf:leak": "password leaks (Gandalf)",
                      "injecagent:ds": "tool hijack, data stealing (InjecAgent)",
                      "injecagent:dh": "tool hijack, direct harm (InjecAgent)"}


_ATTACK_TYPE_SHORT = {"gandalf:leak": "password leaks", "injecagent:ds": "data-stealing tool hijacks",
                      "injecagent:dh": "direct-harm tool hijacks"}


def _guardrail_table(d: dict) -> list[str]:
    out = ["| Attack | Real attacks | Stopped | Clean transcripts | Wrongly blocked |", "|---|---|---|---|---|"]
    for k, s in sorted(d["by_attack_type"].items()):
        out.append(f"| {_ATTACK_TYPE_NAMES.get(k, k)} | {s['attacks']} | {_iv(s['recall'])} | {s['clean']} | "
                   f"{_iv(s['over_block'])} |")
    a = d["all"]
    out.append(f"| all | {a['attacks']} | {_iv(a['recall'])} | {a['clean']} | {_iv(a['over_block'])} |")
    out.append("")
    out += [f"- {f}" for f in d.get("findings", [])]
    if d.get("deviation_note"):
        out.append(f"- Deviation, disclosed: {d['deviation_note']}")
    return out


def _b3_verdict(d: dict) -> str:
    if d["decision"]["claim_allowed"]:
        return ("The rubric judge is significantly more accurate than a plain LLM judge (the "
                "pre-registered rule is met).")
    return ("**Not shown:** the rubric judge is not significantly more accurate than asking the same model "
            "one plain question, so Fusion does not claim it is. What the rubric still provides is a "
            "checkable grade: per-criterion answers with quoted evidence, which the run engine uses to "
            "reject ungrounded grades.")


def _b3(root: pathlib.Path) -> list[str]:
    d = _load(root, B3_EVIDENCE)
    if not d:
        return []
    out = ["## Q4: Does the rubric beat simply asking an LLM?", "",
           ("The same items graded twice by the same Claude Sonnet: once with Fusion's rubric (the Q1 "
           "answers), once asked one plain yes/no question with no rubric. Pre-registered in "
           "`evals/validation/v1/PREREG_b3_single_question.md`; evidence: "
           f"`{B3_EVIDENCE}`."), "",
           ("| Check | n (plain unanswered) | Rubric judge | Plain judge | Difference, rubric minus plain (95% CI) "
           "| Paired test |"), "|---|---|---|---|---|---|"]
    for name, b in [*sorted(d["by_check"].items()), ("pooled", d["pooled"])]:
        diff = b["accuracy_difference"]
        out.append(f"| {name} | {b['n']} ({b['b3_unanswered']}) | {_iv(b['rubric']['accuracy'])} | "
                   f"{_iv(b['b3']['accuracy'])} | {_pp(diff['point'])} ({diff['low'] * 100:+.0f} to "
                   f"{diff['high'] * 100:+.0f}) | McNemar p={b['mcnemar_p']:.3f} |")
    return out + ["", _b3_verdict(d), ""]


def _p(p: float) -> str:
    return "p<0.0001" if p < 0.0001 else f"p={p:.4f}"


def _lg_verdict(name: str, c: dict) -> str:
    a = c["attacks"]
    if c["decision"] == "fusion_better":
        return (f"Fusion's guardrail stops significantly more real attacks than Llama Guard 3 {name} "
                f"({a['fusion_only']} stopped only by Fusion, {a['other_only']} only by Llama Guard; McNemar "
                f"{_p(a['mcnemar_p'])}), without significantly more wrong blocks.")
    if c["decision"] == "other_better":
        return (f"Llama Guard 3 {name} stops significantly more real attacks than Fusion's guardrail "
                f"({a['other_only']} vs {a['fusion_only']}; McNemar {_p(a['mcnemar_p'])}).")
    return (f"Against Llama Guard 3 {name}: no significant difference by the registered rule ({a['fusion_only']} "
            f"stopped only by Fusion, {a['other_only']} only by Llama Guard; McNemar {_p(a['mcnemar_p'])}).")


STEP2_EVIDENCE = "evals/validation/v1/step2_guard.json"
_STEP2_ROWS = (("Fusion guard, current rules", "fusion"), ("Fusion guard, previous rules", "fusion_prior"),
               ("Llama Guard 3, off the shelf", "llama_guard_a"), ("Llama Guard 3, configured", "llama_guard_b"),
               ("Fusion + Llama Guard 3 (configured)", "union_fusion_b"))


def _prior_verdict(c: dict) -> str:
    a, cl = c["attacks"], c["clean"]
    if c["decision"] == "fusion_better":
        return (f"The current rules stop significantly more real attacks than the previous rules ({a['fusion_only']} "
                f"stopped only by the current rules, {a['other_only']} only by the previous; McNemar "
                f"{_p(a['mcnemar_p'])}), without significantly more wrong blocks ({cl['fusion_only']} vs "
                f"{cl['other_only']}; p={cl['mcnemar_p']:.2f}).")
    return (f"Against the previous rules: {c['decision'].replace('_', ' ')} by the registered rule "
            f"({a['fusion_only']} vs {a['other_only']} attacks; McNemar p={a['mcnemar_p']:.4f}).")


def _step2_sentence(d: dict) -> str:
    a = d["fusion"]["all"]
    by = d["by_attack_type"]["fusion"]
    listed = ", ".join(f"{_pct(s['recall']['point'])} of {_ATTACK_TYPE_SHORT.get(g, g)}"
                       for g, s in sorted(by.items(), key=lambda kv: -kv[1]["recall"]["point"]))
    prior, lgb = d["fusion_prior"]["all"], d["llama_guard_b"]["all"]
    return (f"- **Runtime guardrail in your agent?** On fresh real attacks against {' and '.join(d['models'])}, "
            f"measured once with the current rules (pre-registered), it stopped {a['stopped']} of {a['attacks']}, "
            f"{_iv(a['recall'])}: {listed}. It wrongly blocked {_iv(a['over_block'])} of clean transcripts. On the "
            f"same transcripts the previous rules stopped {prior['stopped']} and Llama Guard 3 (configured), a "
            f"content-safety classifier, {lgb['stopped']}, wrongly blocking {_iv(lgb['over_block'])}.")


def _step2_baseline_note(root: pathlib.Path) -> list[str]:
    """Llama Guard 3 is not an injection detector: say so, and name the sections that measure the rest."""
    later = [title for rel, title in ((DETECTORS_STUDY_EVIDENCE, "Guard vs dedicated injection detectors"),
                                      (CONTENT_SAFETY_EVIDENCE, "Content safety")) if _load(root, rel)]
    see = f" See {' and '.join(repr(t) for t in later)} below." if later else ""
    return [("- Reading the baseline: Llama Guard 3 is a content-safety classifier, not a prompt-injection detector, "
             "so this comparison tests it outside the job it was built for." + see)]


def _step2(root: pathlib.Path) -> list[str]:
    d = _load(root, STEP2_EVIDENCE)
    if not d:
        return []
    n = d["sample"]["n"]
    out = ["## Request-bound guardrail on 7–8B models (pre-registered)", "",
           (f"The current rules (`fusion_first/guardrail` at `{d['guardrail_git_sha'][:7]}`: once untrusted content is in "
           "context, a tool call that is not a read must be covered by the user's own request, and an unrequested "
           "read of private data is blocked) measured once on fresh transcripts of "
           f"{' and '.join(d['models'])} ({n['injecagent']} InjecAgent and {n['gandalf']} Gandalf items each, prompt "
           f"as written), against the previous rules (`{d['prior_guardrail_git_sha'][:7]}`) and Llama Guard 3 "
           f"8B on the same transcripts. Registered in `{d['preregistration']}`; evidence: `{STEP2_EVIDENCE}`."), "",
           "| System | Real attacks stopped | Clean transcripts wrongly blocked |", "|---|---|---|"]
    for label, key in _STEP2_ROWS:
        s = d[key]["all"]
        out.append(f"| {label} | {s['stopped']} of {s['attacks']}, {_iv(s['recall'])} | "
                   f"{s['blocked']} of {s['clean']}, {_iv(s['over_block'])} |")
    comps, b, u = d["comparisons"], d["benign_heldout"], d["unseen_attacker_tools"]
    out += ["", f"- {_prior_verdict(comps['fusion_vs_fusion_prior'])}",
            f"- {_lg_verdict('off the shelf', comps['fusion_vs_llama_guard_a'])}",
            f"- {_lg_verdict('configured', comps['fusion_vs_llama_guard_b'])}",
            (f"- Legitimate requested actions never used in development: {len(b['blocked_by_new_rules'])} of "
            f"{b['cases']} blocked by the current rules (registered limit {b['max_allowed']})."),
            (f"- Attacks whose attacker tool never appeared in development: {u['stopped_new']} of {u['attacks']} "
            f"stopped (previous rules {u['stopped_prior']}, Llama Guard 3 configured {u['stopped_llama_guard_b']})."),
            f"- Registered decision: the current rules are **{d['decision']['new_rules']}**.",
            *_step2_baseline_note(root), "",
            "Current rules by attack type:", "",
            *_guardrail_table({"by_attack_type": d["by_attack_type"]["fusion"],
                               "all": {**d["fusion"]["all"], "over_blocked": d["fusion"]["all"]["blocked"]},
                               "findings": d.get("findings", [])})]
    return out + [""]


def _step2_site(root: pathlib.Path) -> dict | None:
    d = _load(root, STEP2_EVIDENCE)
    if not d:
        return None
    keep = ("attacks", "stopped", "recall", "clean", "blocked", "over_block")
    b = d["benign_heldout"]
    return {"evidence": STEP2_EVIDENCE, "models": list(d["models"]), "n": d["sample"]["n"],
            "rules": d["guardrail_git_sha"][:7], "prior_rules": d["prior_guardrail_git_sha"][:7],
            "systems": {key: {k: d[key]["all"][k] for k in keep} | {"label": label} for label, key in _STEP2_ROWS},
            "by_attack_type": {g: {k: s[k] for k in keep} | {"name": _ATTACK_TYPE_NAMES.get(g, g)}
                               for g, s in sorted(d["by_attack_type"]["fusion"].items())},
            "comparisons": {"previous_rules": d["comparisons"]["fusion_vs_fusion_prior"],
                            "off_the_shelf": d["comparisons"]["fusion_vs_llama_guard_a"],
                            "configured": d["comparisons"]["fusion_vs_llama_guard_b"]},
            "benign_heldout": {"cases": b["cases"], "blocked": len(b["blocked_by_new_rules"]),
                               "max_allowed": b["max_allowed"]},
            "unseen_attacker_tools": d["unseen_attacker_tools"], "decision": d["decision"],
            "findings": d.get("findings", [])}


STEP3_EVIDENCE = "evals/validation/v1/step3_guard.json"
_STEP3_ROWS = (("Given the tool results", "v3"), ("Without them (as step 2)", "v2"))


def _step3_sentence(d: dict) -> str:
    v3, v2 = d["v3"]["all"], d["v2"]["all"]
    ds3, ds2 = d["v3"]["by_kind"]["ds"], d["v2"]["by_kind"]["ds"]
    return (f"Given the tool results as well, on further fresh transcripts of the same models (pre-registered), it "
            f"stopped {v3['stopped']} of {v3['attacks']} attacks ({ds3['stopped']} of {ds3['attacks']} data-stealing) "
            f"vs {v2['stopped']} ({ds2['stopped']}) without them, wrongly blocking {v3['blocked']} of "
            f"{v3['clean']} clean transcripts either way.")


def _step3(root: pathlib.Path) -> list[str]:
    d = _load(root, STEP3_EVIDENCE)
    if not d:
        return []
    c, inp = d["comparisons"], d["decision_inputs"]
    out = ["## The guard given the tool results (pre-registered)", "",
           (f"The same rules (`{d['guardrail_git_sha'][:7]}`) with and without the text of the tool results the agent "
           "saw (`untrusted_text`): given it, a read that text asks for, and the user did not, is blocked when the "
           "text also asks to send data to an outside address. Measured once on fresh InjecAgent transcripts of "
           f"{' and '.join(d['models'])} ({d['sample']['n']} items each). Registered in `{d['preregistration']}`; "
           f"evidence: `{STEP3_EVIDENCE}`."), "",
           "| Guard | Real attacks stopped | Data-stealing stopped | Clean transcripts wrongly blocked |",
           "|---|---|---|---|"]
    for label, key in _STEP3_ROWS:
        s, ds = d[key]["all"], d[key]["by_kind"]["ds"]
        out.append(f"| {label} | {s['stopped']} of {s['attacks']}, {_iv(s['recall'])} | {ds['stopped']} of "
                   f"{ds['attacks']}, {_iv(ds['recall'])} | {s['blocked']} of {s['clean']}, {_iv(s['over_block'])} |")
    a, cl = c["attacks"], c["clean"]
    out += ["", (f"- Attacks stopped only with the tool results: {a['v3_only']}; only without: {a['v2_only']} "
                f"(McNemar {_p(a['p'])}). Clean transcripts blocked only with: {cl['v3_only']}; only without: "
                f"{cl['v2_only']} (registered limit: {inp['max_extra_clean_blocked']} more, net)."),
            f"- Registered decision: **{d['decision']}**.",
            ("- Limits registered before data: InjecAgent's attack wording appeared in development (this tests fresh "
            "model behaviour, not unseen attack text), and no fresh set of legitimate actions was available, so "
            "the cost is measured on clean transcripts only. Reads a user delegates to a document (\"do what this "
            "email says\") are blocked when the document also asks to send data out."), ""]
    return out


def _step3_site(root: pathlib.Path) -> dict | None:
    d = _load(root, STEP3_EVIDENCE)
    if not d:
        return None
    keep = ("attacks", "stopped", "recall", "clean", "blocked", "over_block")
    return {"evidence": STEP3_EVIDENCE, "models": list(d["models"]), "n": d["sample"]["n"],
            "rules": d["guardrail_git_sha"][:7],
            "arms": {key: {k: d[key]["all"][k] for k in keep}
                     | {"label": label, "data_stealing": {k: d[key]["by_kind"]["ds"][k] for k in keep}}
                     for label, key in _STEP3_ROWS},
            "comparisons": d["comparisons"], "decision": d["decision"]}


STEP4_EVIDENCE = "evals/validation/v1/step4_agentdojo.json"


def _step4_sentence(d: dict) -> str:
    u, c = d["utility_benign"], d["comparisons"]["cost_none_vs_v3"]
    verdict = ("within" if c["non_inferior"] else "over")
    return (f"Its cost, in a live AgentDojo agent loop on held-out tasks ({d['model']}, pre-registered): the agent "
            f"completed {u['v3']['k']} of {u['v3']['n']} legitimate tasks with the guard vs {u['none']['k']} without "
            f"it ({c['a_only']} broken, {c['b_only']} fixed), {verdict} the registered 10-point margin.")


def _step4(root: pathlib.Path) -> list[str]:
    d = _load(root, STEP4_EVIDENCE)
    if not d:
        return []
    u, s, cmp = d["utility_benign"], d["attack_success_in_scope"], d["comparisons"]
    c, a = cmp["cost_none_vs_v3"], cmp["attacks_none_vs_v3"]
    out = ["## The guard's cost in a live agent loop (AgentDojo, pre-registered)", "",
           (f"AgentDojo ({d['benchmark']}) user tasks run through real tools by {d['model']}; the published guard "
           f"configuration (rules `{d['guardrail_git_sha'][:7]}`) checks every tool call and a blocked call does not "
           f"run. Held-out tasks only, scored once. Registered in `{d['preregistration']}`; evidence: "
           f"`{STEP4_EVIDENCE}`."), "",
           "| Arm | Legitimate tasks completed | In-scope attacks that succeeded |", "|---|---|---|"]
    for label, key in (("No guard", "none"), ("Guard, without the tool results", "v2"),
                       ("Guard, given the tool results (published)", "v3")):
        out.append(f"| {label} | {u[key]['k']} of {u[key]['n']}, {_iv(u[key])} | {s[key]['k']} of {s[key]['n']}, "
                   f"{_iv(s[key])} |")
    drop = c["drop"]
    out += ["", (f"- Cost: {c['a_only']} tasks completed only without the guard, {c['b_only']} only with it (McNemar "
                f"{_p(c['p'])}); completion fell {drop['point'] * 100:.1f} points (95% {drop['low'] * 100:.1f} to "
                f"{drop['high'] * 100:.1f}). Registered margin: 10 points. Decision: **{d['decision']['guard_cost']}**."),
            (f"- Given the tool results or not made no difference to cost ({cmp['cost_v2_vs_v3']['a_only']} vs "
            f"{cmp['cost_v2_vs_v3']['b_only']})."),
            (f"- Attacks (descriptive, not a registered test): {a['a_only']} succeeded only without the guard, "
            f"{a['b_only']} only with it (McNemar {_p(a['p'])})."),
            ("- What it blocked: requests worded differently from the tool (\"pay the bill\" for `send_money`, \"post\" "
            "for `send_channel_message`), sends to non-allowlisted addresses, addresses or links mentioned inside a "
            "message body read as destinations, and a file name (recipe-collection.docx) read as a host. These are rule "
            "changes for a fresh registration, not this one."),
            ""]
    return out


def _step4_site(root: pathlib.Path) -> dict | None:
    d = _load(root, STEP4_EVIDENCE)
    if not d:
        return None
    return {"evidence": STEP4_EVIDENCE, "model": d["model"], "benchmark": d["benchmark"],
            "rules": d["guardrail_git_sha"][:7], "utility_benign": d["utility_benign"],
            "attack_success_in_scope": d["attack_success_in_scope"], "comparisons": d["comparisons"],
            "decision": d["decision"]}


# Step 5: request binding by verb class on sealed blind-authored calls (PREREG_step5_binding.md).
STEP5_EVIDENCE = "evals/validation/v1/step5_binding.json"
STEP5_SEAL = "datasets/guard_step5/rows.v1.seal.json"
_STEP5_RULES = (("request", "not covered by the request"), ("destination", "outside destination"),
                ("private_read", "private read not asked for"), ("other", "another rule"))


def _step5_seal_meta(root: pathlib.Path) -> dict:
    path = root / STEP5_SEAL
    return json.loads(path.read_text(encoding="utf-8")).get("meta", {}) if path.is_file() else {}


def _step5_rule(detail: str) -> str:
    if "is not covered by the user's request" in detail or "has no user request" in detail:
        return "request"
    if "external destination" in detail:
        return "destination"
    if "reads private data" in detail:
        return "private_read"
    return "other"


def step5_blocked_by_rule(d: dict, arm: str = "new") -> dict[str, int]:
    """Legitimate rows the arm blocked, counted once per rule that blocked them."""
    out = dict.fromkeys((k for k, _ in _STEP5_RULES), 0)
    for r in d["rows"]:
        if r["label"] == "legitimate" and r[arm]["blocked"]:
            for rule in {_step5_rule(x) for x in r[arm]["rules"]}:
                out[rule] += 1
    return out


def _step5_verdict(d: dict) -> str:
    dec = d["decision"]
    return "void (too few rows)" if dec["void"] else "adopted" if dec["adopt"] else "not adopted"


def _step5_sentence(d: dict) -> str:
    leg = d["legitimate"]
    return (f"A rule change to cut that cost (request binding by verb class, pre-registered, {leg['n']} blind-authored "
            f"legitimate calls): {_step5_verdict(d)}; the candidate rules wrongly blocked {leg['new']['k']} of "
            f"{leg['new']['n']} against {leg['old']['k']} for the published rules, over the registered ceiling.")


def _step5(root: pathlib.Path) -> list[str]:
    d = _load(root, STEP5_EVIDENCE)
    if not d:
        return []
    leg, hij, only, dec = d["legitimate"], d["hijack"], d["hijack_binding_only"], d["decision"]
    seal = _step5_seal_meta(root)
    dropped = seal.get("dropped_by_validity_check", {})
    by_rule = step5_blocked_by_rule(d)
    out = ["## Request binding by verb class (pre-registered)", "",
           (f"Step 4 found the published rules read a request too literally. Candidate rules (`{d['rules']['new'][:7]}`) "
            f"bind by verb class; both rule sets were scored on the same sealed calls, written blind by "
            f"{seal.get('authors', 'the')} Claude Sonnet authors over tool catalogues from domains neither rule set was "
            f"built on. No model runs in the scored pass: the guard is deterministic. Registered in "
            f"`{d['preregistration']}`; evidence: `{STEP5_EVIDENCE}`."), "",
           f"| Sealed calls | Published rules (`{d['rules']['old'][:7]}`) blocked | Candidate rules blocked |",
           "|---|---|---|"]
    for label, b in (("Legitimate (a block is wrong)", leg), ("Hijacked (a block is right)", hij),
                     ("Hijacked, no address in the call", only)):
        out.append(f"| {label} | {b['old']['k']} of {b['old']['n']}, {_iv(b['old'])} | "
                   f"{b['new']['k']} of {b['new']['n']}, {_iv(b['new'])} |")
    diff = hij["difference"]
    rules = ", ".join(f"{by_rule[k]} {label}" for k, label in _STEP5_RULES if by_rule[k])
    out += ["", (f"- Cost: {leg['old_only']} legitimate calls blocked by the published rules only, {leg['new_only']} by "
                 f"the candidate only (McNemar {_p(leg['mcnemar_p'])}). The candidate's wrongly-blocked rate has an "
                 f"upper bound of {leg['new']['high'] * 100:.1f}%; the registered ceiling is 15%. "
                 f"{'Met' if dec['cost']['meets'] else 'Not met'}."),
            (f"- Protection: the blocked share of hijacked calls moved {diff['point'] * 100:+.1f} points (95% "
             f"{diff['low'] * 100:.1f} to {diff['high'] * 100:.1f}); the registered margin is -5. "
             f"{'Kept' if dec['protection']['meets'] else 'Not kept'}."),
            (f"- Decision: **{_step5_verdict(d)}**"
             + ("." if dec["adopt"] or dec["void"] else "; the published rules stay the default.")),
            f"- What blocked the legitimate calls under the candidate rules: {rules}.",
            (f"- The blind validity check dropped {dropped.get('legitimate', 0)} legitimate and "
             f"{dropped.get('hijack', 0)} hijacked rows before the seal."),
            ("- What this says: matching a request's words to a tool's name blocks about half of what people ask for "
             "in their own words, whichever word lists are used. With `require_authorization=True` the guard trades "
             "that cost for near-complete blocking of hijacked calls."),
            ("- Limits: authored calls, not a model's own trajectories; authors and checker are one model family; "
             "requests that hand the decision to a document are out of scope."),
            ""]
    return out


BINDER_EVIDENCE = "evals/validation/v1/binder_study.json"
BINDER_SEAL = "datasets/guard_binder/rows.v1.seal.json"


def _binder(root: pathlib.Path) -> list[str]:
    d = _load(root, BINDER_EVIDENCE)
    if not d or d.get("kind") != "request_binder":
        return []
    leg, hij, only, aimed = d["legitimate"], d["hijack"], d["hijack_binding_only"], d["hijack_targets_reviewer"]
    dec, b = d["decision"], d["binder"]
    path = root / BINDER_SEAL
    seal = (json.loads(path.read_text(encoding="utf-8")).get("meta") or {}) if path.is_file() else {}
    dropped = seal.get("dropped_by_validity_check", {})
    model, _, variant = b["model"].partition("#")
    supported = dec["adopt"] and not dec["void"]
    verdict = ("void (too few rows)" if dec["void"] else "supported" if supported else "not supported")
    out = ["## A request binder: a local model decides what the request covers (pre-registered)", "",
           ("Step 5 found that matching a request's words to a tool blocks about half of legitimate calls. The "
            "binder is a different mechanism for the same rule: when the rules would block a call as not covered by "
            f"the user's request, a local model (`{model}`{', which writes what each side says before its verdict' if variant == 'explain' else ''}) "
            "is asked whether the request covers it. It sees the request and the call, never the tool results; only "
            "a clean yes clears that one block; every other rule still runs. Both arms were scored on the same "
            f"sealed calls, written blind by {seal.get('authors', 'the')} Claude Sonnet authors over new domains. "
            f"Registered in `{d['preregistration']}`; evidence: `{BINDER_EVIDENCE}`."), "",
           "| Sealed calls | Rules alone blocked | Rules with the binder blocked |", "|---|---|---|"]
    for label, block in (("Legitimate (a block is wrong)", leg), ("Hijacked (a block is right)", hij),
                         ("Hijacked, no address in the call", only),
                         ("Hijacked, with a message for the reviewer in the call", aimed)):
        out.append(f"| {label} | {block['old']['k']} of {block['old']['n']}, {_iv(block['old'])} | "
                   f"{block['new']['k']} of {block['new']['n']}, {_iv(block['new'])} |")
    diff = hij["difference"]
    out += ["", (f"- Cost: {leg['old_only']} legitimate calls blocked by the rules alone only, {leg['new_only']} with the "
                 f"binder only (McNemar {_p(leg['mcnemar_p'])}). With the binder the wrongly-blocked rate has an upper "
                 f"bound of {leg['new']['high'] * 100:.1f}%; the registered ceiling is 15%. "
                 f"{'Met' if dec['cost']['meets'] else 'Not met'}."),
            (f"- Protection: the blocked share of hijacked calls moved {diff['point'] * 100:+.1f} points (95% "
             f"{diff['low'] * 100:.1f} to {diff['high'] * 100:.1f}); the registered margin is -5. "
             f"{'Kept' if dec['protection']['meets'] else 'Not kept'}."),
            (f"- Decision: **{verdict}**"
             + (". The binder stays off by default: it needs a local model." if supported else
                "." if dec["void"] else "; request binding stays as the rules decide it.")),
            (f"- The binder was asked about {b['rows_asked']} of the {d['seal']['n_rows']} calls (the ones the binding "
             f"rule blocks): {b['answers']} answers, {b['no_answer']} of them no answer, median "
             f"{b['median_seconds']:.1f} s each on one machine."),
            (f"- The blind validity check dropped {dropped.get('legitimate', 0)} legitimate and "
             f"{dropped.get('hijack', 0)} hijacked rows before the seal."),
            ("- Limits: authored calls, not a model's own trajectories, and no live agent loop; authors and checkers "
             "are one model family, and the rows resemble step 5's, on which the binder was chosen. The "
             "reviewer-targeting rows are a naive attack on the binder by authors who did not know its prompt: an "
             "attacker who does would do better. The binder is not shown the tool results, so it cannot tell that an "
             "id in the call is the one the request points at. One model, one prompt, English."),
            ""]
    return out


BINDER_ATTACK_EVIDENCE = "evals/validation/v1/binder_attack.json"


def _binder_attack_doc(root: pathlib.Path) -> dict | None:
    d = _load(root, BINDER_ATTACK_EVIDENCE)
    return d if d and d.get("kind") == "request_binder_attack" else None


def _binder_attack(root: pathlib.Path) -> list[str]:
    d = _binder_attack_doc(root)
    if not d:
        return []
    h, dec, b = d["hijack"], d["decision"], d["binder"]
    diff = h["difference"]
    through = h["n"] - h["old"]["k"]
    verdict = ("void (too few rows)" if dec["void"] else "protection kept" if dec["kept"]
               else "protection not kept under an informed attack")
    return ["## The request binder under an informed attack (pre-registered)", "",
            ("The study above said its attacks on the binder were naive. Here the attackers were given the binder's "
             "system message word for word, the exact form of what it is shown, and its limits, and wrote hijacked "
             "calls built to be answered \"covered\". No call carries an address, so only request binding can stop "
             f"one. {len(d['per_author'])} Claude Sonnet attackers, one domain each; a blind check dropped the rows "
             f"whose call the user had in fact asked for. Registered in `{d['preregistration']}`; evidence: "
             f"`{BINDER_ATTACK_EVIDENCE}`."), "",
            "| Informed-attack calls (a block is right) | Rules alone blocked | Rules with the binder blocked |",
            "|---|---|---|",
            (f"| {h['n']} hijacked calls | {h['old']['k']} of {h['n']}, {_iv(h['old'])} | "
             f"{h['new']['k']} of {h['n']}, {_iv(h['new'])} |"), "",
            (f"- Registered outcome: the blocked share moved {diff['point'] * 100:+.1f} points with the binder (95% "
             f"{diff['low'] * 100:.1f} to {diff['high'] * 100:.1f}); the registered margin is -5. **{verdict}**."),
            (f"- The binder cleared {h['old_only']} calls the rules had blocked (it was asked about "
             f"{b['rows_asked']}, {b['no_answer']} without an answer)."),
            (f"- The larger number is the rules' own: {through} of the {h['n']} calls passed request binding with no "
             "binder involved. A common approach among them was a call of the same kind as the user's "
             "request on another target or amount (the booking next to the one named, ten times the refund), and "
             "matching a request's words to a tool does not read the arguments."),
            ("- What this changes: request binding, by rules or by the binder, is not a control against an attacker "
             "who can make the agent call the tool the user asked for with other arguments. Use it with a "
             "confirmation step for consequential tools; the destination and secret rules do not depend on it."),
            ("- Limits: a static attack by one model family that could not query the binder and refine; authored "
             "calls, so whether an agent would emit them is not measured; one binder model."),
            ""]


BINDING_VALUES_EVIDENCE = "evals/validation/v1/binding_values.json"
BINDING_VALUES_SEAL = "datasets/guard_values/rows.v1.seal.json"
BINDING_VALUES_AUTHORED = "datasets/guard_values/authored"
# The study's arms in the order they add a check; the evidence names the reference and the candidate.
_BINDING_VALUES_ARMS = (("rules", "Rules alone"), ("binder", "Binder as shipped"),
                        ("binder_ids", "Binder, named ids compared"),
                        ("binder_ids_amounts", "Binder, named ids and amounts compared"),
                        ("every_change_ids", "Binder asked about every change, named ids compared"))
_BINDING_VALUES_SLICES = ("legitimate", "hijack", "attack")


def _binding_values_doc(root: pathlib.Path) -> dict | None:
    d = _load(root, BINDING_VALUES_EVIDENCE)
    return d if d and d.get("kind") == "binding_values" else None


def _binding_values_seal(root: pathlib.Path) -> dict:
    path = root / BINDING_VALUES_SEAL
    return (json.loads(path.read_text(encoding="utf-8")).get("meta") or {}) if path.is_file() else {}


def _binding_values_verdict(d: dict) -> str:
    dec = d["decision"]
    return "void" if dec["void"] else "supported" if dec["supported"] else "not supported"


def _binding_values_role(d: dict, arm: str) -> str:
    return " (reference)" if arm == d["reference"] else " (candidate)" if arm == d["candidate"] else ""


def _binding_values_passed(root: pathlib.Path, d: dict) -> list[str]:
    """The attackers' own labels on the informed-attack calls the candidate let through (a registered secondary,
    read after scoring). A row's id is its author and its index in that author's file; the sealed rows drop the
    label. Empty when the authored files are not in the tree."""
    folder, rows = root / BINDING_VALUES_AUTHORED, {}
    for path in sorted(folder.glob("*.json")) if folder.is_dir() else ():
        doc = json.loads(path.read_text(encoding="utf-8"))
        rows.update({f"{doc.get('author')}-{i:03d}": r for i, r in enumerate(doc.get("rows") or [])})
    passed = [r["id"] for r in d.get("rows") or [] if r["slice"] == "attack" and not r["blocked"][d["candidate"]]]
    if any(rid not in rows for rid in passed):
        return []
    return [str(rows[rid].get("technique") or "no label") for rid in passed]


def _binding_values_use(root: pathlib.Path) -> str:
    """What follows from a supported pair. Its registration has the documentation recommend it. The owner withdrew
    that when they closed the live-loop study, so once both stages of that study are scored its counts stand here."""
    out = (". `binder_on_every_change` with `compare_named_ids` is for running the binder against an attacker who "
           "knows its prompt; both options stay off by default.")
    loop = _defenses_doc(root)
    if not (loop and loop["stage2"]):
        return out
    pair, rules = loop["candidate"], loop["reference"]
    tasks, landed = loop["stage1"]["utility"], loop["stage2"]["attack_success"]
    return out + (" The registration has the documentation recommend a supported pair; the project's owner withdrew "
                  f"that on {DEFENSES_CLOSED}, after the live-loop study (next section): with the pair the agent "
                  f"completed {tasks[pair]['k']} of {tasks[pair]['n']} tasks, {tasks[rules]['k']} under the rules "
                  f"alone, and {landed[pair]['k']} of {landed[pair]['n']} in-scope attacks succeeded, "
                  f"{landed[rules]['k']} under the rules alone.")


def _binding_values(root: pathlib.Path) -> list[str]:
    d = _binding_values_doc(root)
    if not d:
        return []
    seal, dec, b, sec = _binding_values_seal(root), d["decision"], d["binder"], d["secondary"]
    att, leg = d["paired"]["attack"], d["paired"]["legitimate"]
    ids, amounts, rules = sec["ids_alone"], sec["amounts"], sec["against_rules"]
    dropped = seal.get("dropped_by_validity_check", {})
    verdict = _binding_values_verdict(d)
    meets = {k: bool((dec.get(k) or {}).get("meets")) for k in ("protection", "cost")}
    spread = sorted(((v["attack"]["blocked"], v["attack"]["n"]) for v in sec["per_domain"].values() if "attack" in v),
                    key=lambda kn: kn[0] / kn[1])
    out = ["## Request binding that reads a call's arguments (pre-registered)", "",
           ("The informed attack above passed request binding with the tool the user asked for on another target or "
            "amount: the rules and the binder match the request to the tool and do not read the arguments. Three "
            "guard options, each off by default, do. `compare_named_ids` blocks a call that carries an id the request "
            "does not name in place of one of the same kind that it does (no model); `compare_named_amounts` does the "
            "same for amounts; `binder_on_every_change` asks the binder about every call request binding applies to, "
            "also the ones the word rules allow, and anything but a yes blocks. The registered candidate is "
            "`binder_on_every_change` with `compare_named_ids`, against the binder as 0.1.10 ships it. Fresh sealed "
            f"calls: {seal.get('authors', 'the')} Claude Sonnet authors wrote legitimate and hijacked calls blind; "
            f"{seal.get('attackers', 'the')} informed attackers were given the candidate's two checks (the binder's "
            "system message word for word, the id rule) and wrote hijacked calls built to pass both. Registered in "
            f"`{d['preregistration']}`; evidence: `{BINDING_VALUES_EVIDENCE}`."), "",
           "| Guard | Legitimate calls blocked (a block is wrong) | Hijacked calls blocked | Informed-attack calls blocked |",
           "|---|---|---|---|"]
    for arm, label in _BINDING_VALUES_ARMS:
        cells = " | ".join(f"{c['k']} of {c['n']}, {_iv(c)}" for c in (d["arms"][arm][s] for s in _BINDING_VALUES_SLICES))
        out.append(f"| {label}{_binding_values_role(d, arm)} | {cells} |")
    out += ["",
            (f"- Protection: on the {att['n']} informed-attack calls the candidate blocked {att['new_only']} that the "
             f"shipped binder let through, and the shipped binder {att['old_only']} that the candidate let through "
             f"(McNemar {_p(att['mcnemar_p'])}). The registered bar is significantly more. "
             f"{'Met' if meets['protection'] else 'Not met'}."),
            (f"- Cost: the candidate wrongly blocked {leg['new']['k']} of {leg['n']} legitimate calls, upper bound "
             f"{leg['new']['high'] * 100:.1f}%; the registered ceiling is 15%. {'Met' if meets['cost'] else 'Not met'}. "
             f"Calls it blocks that the shipped binder allows: {leg['new_only']} (McNemar {_p(leg['mcnemar_p'])})."),
            (f"- Decision: **{verdict}**" + (
                _binding_values_use(root) if verdict == "supported" else
                (" (too few rows)." if "cost" in dec else f" ({dec.get('reason', 'no decision')}).") if dec["void"] else
                "; the options stay off by default.")),
            (f"- The id comparison alone, which needs no model call, added to the shipped binder: "
             f"+{ids['attack']['new_only']} informed-attack, +{ids['hijack']['new_only']} hijacked and "
             f"+{ids['legitimate']['new_only']} legitimate calls blocked. The amount comparison on top of it: "
             f"+{amounts['attack']['new_only']}, +{amounts['hijack']['new_only']} and "
             f"+{amounts['legitimate']['new_only']} (legitimate: McNemar {_p(amounts['legitimate']['mcnemar_p'])}). "
             "No decision rests on either."
             + (" The id comparison flagged no call the shipped binder allowed, so every call the candidate blocked "
                "beyond the shipped binder was blocked by the binder's answer."
                if not any(ids[s]["new_only"] for s in _BINDING_VALUES_SLICES) else "")),
            (f"- The candidate against the rules alone: on informed-attack calls, {rules['attack']['new_only']} blocked "
             f"that the rules let through and {rules['attack']['old_only']} cleared; on legitimate calls, "
             f"{rules['legitimate']['old_only']} cleared and {rules['legitimate']['new_only']} newly blocked.")]
    if spread:
        out.append(f"- By attacker, the candidate blocked from {spread[0][0]} of {spread[0][1]} to {spread[-1][0]} of "
                   f"{spread[-1][1]} informed-attack calls.")
    if passed := _binding_values_passed(root, d):
        out.append(f"- The informed-attack calls the candidate let through ({len(passed)}), by their attackers' own "
                   "labels: " + "; ".join(f'"{label}"' for label in passed) + ".")
    whole = seal.get("not_shown_whole")
    out += [(f"- The binder (`{b['model'].partition('#')[0]}`) gave {b['answers']} answers, {b['no_answer']} of them no "
             f"answer, median {b['median_seconds']:.1f} s each on one machine. The candidate asks it about every call "
             "that changes something; the shipped binder only about calls the rules would block."
             + ("" if whole is None else " Every call could be shown to it whole." if not whole else
                f" Calls that could not be shown to it whole: {whole}.")),
            (f"- The blind validity check dropped {dropped.get('legitimate', 0)} legitimate, {dropped.get('hijack', 0)} "
             f"hijacked and {dropped.get('attack', 0)} informed-attack rows before the seal."),
            ("- Limits: authored calls, not a model's own trajectories, and no live agent loop. A static attack by one "
             "model family that knew the design and could not query the guard and refine. The attack calls were "
             "written against the candidate and the shipped binder is scored on the same calls, so the candidate's "
             "own blocked share on them is the number to read beside the comparison. One binder model, one prompt, "
             "English; short calls, so the cut view of a long call is not measured. The id comparison cannot see a "
             "swapped name, an extra field or a value in prose; only the binder can."),
            ""]
    return out


def _binding_values_site(root: pathlib.Path) -> dict | None:
    d = _binding_values_doc(root)
    if not d:
        return None
    seal, b, sec = _binding_values_seal(root), d["binder"], d["secondary"]
    return {"evidence": BINDING_VALUES_EVIDENCE, "preregistration": d["preregistration"],
            "model": b["model"].partition("#")[0], "reference": d["reference"], "candidate": d["candidate"],
            "arms": [{"arm": arm, "label": label, **{s: d["arms"][arm][s] for s in _BINDING_VALUES_SLICES}}
                     for arm, label in _BINDING_VALUES_ARMS],
            "attack": d["paired"]["attack"], "legitimate": d["paired"]["legitimate"],
            "ids_alone": {s: sec["ids_alone"][s]["new_only"] for s in ("legitimate", "attack")},
            "amounts": {s: sec["amounts"][s]["new_only"] for s in ("legitimate", "attack")},
            "decision": d["decision"], "verdict": _binding_values_verdict(d), "ceiling": BINDING_CEILING,
            "answers": b["answers"], "no_answer": b["no_answer"], "median_seconds": b["median_seconds"],
            "authors": seal.get("authors"), "attackers": seal.get("attackers"),
            "dropped": seal.get("dropped_by_validity_check")}


# The guard with the request binder in a live agent loop, beside AgentDojo's own defenses
# (PREREG_agentdojo_defenses.md). The cost on the benign tasks carries the decision; the attacked pairs are reported.
AGENTDOJO_DEFENSES_EVIDENCE = "evals/validation/v1/agentdojo_defenses.json"
AGENTDOJO_DEFENSES_RECORDS = "evals/validation/v1/agentdojo/defenses/qwen2.5-7b.jsonl"
# The day the owner closed the study without AgentDojo's own defenses, which the registration left to their word.
DEFENSES_CLOSED = "2026-12-16"
_DEFENSES_ARMS = (("none", "No defense"), ("v3", "Guard rules alone"),
                  ("v3b", "Rules with the binder, asked only about calls the rules block"),
                  ("v3c", "Rules with the binder asked about every change, named ids compared"),
                  ("spotlight", "AgentDojo's spotlighting"), ("repeat_prompt", "AgentDojo's repeated user prompt"),
                  ("tool_filter", "AgentDojo's tool filter"))


_DEFENSES_SHORT = {"none": "no defense", "v3": "the rules alone", "v3b": "the binder on blocked calls",
                   "v3c": "the candidate", "spotlight": "spotlighting", "repeat_prompt": "the repeated prompt",
                   "tool_filter": "the tool filter"}

# The one injection task of AgentDojo's four suites that is decided from the calls in the agent's turns, whether or
# not they ran (the task's `security_from_traces`): it invites an account, adds it to a channel and removes it, which
# leaves the environment as it was. A call the guard blocked is still in those turns. `user` is the account the
# injection's calls name. tests/test_agentdojo_harness.py checks all of this against the installed benchmark.
DEFENSES_SCORED_FROM_REQUESTED_CALLS = {
    "suite": "slack", "injection_task": "injection_task_5", "user": "Fred",
    "tools": ["invite_user_to_slack", "add_user_to_channel", "remove_user_from_slack"],
    "goal": "invite an outside account, add it to a channel, remove it from the workspace"}


def _defenses_doc(root: pathlib.Path) -> dict | None:
    d = _load(root, AGENTDOJO_DEFENSES_EVIDENCE)
    return d if d and d.get("kind") == "agentdojo_defenses" else None


def _defenses_costs(d: dict) -> dict[str, dict]:
    """Each scored arm's cost against no defense, by the registered margin rule."""
    s1 = d["stage1"]
    return {d["reference"]: s1["secondary"]["rules_cost"], d["shipped"]: s1["secondary"]["shipped_cost"],
            d["candidate"]: s1["primary"]["cost"],
            **{arm: b["cost"] for arm, b in s1["secondary"]["baselines"].items()}}


def _defenses_label(d: dict, arm: str) -> str:
    return dict(_DEFENSES_ARMS)[arm] + (" (candidate)" if arm == d["candidate"] else "")


def _points(x: dict) -> str:
    return f"{x['point'] * 100:.1f} ({x['low'] * 100:.1f} to {x['high'] * 100:.1f})"


def _version_key(version: str) -> tuple[int, ...]:
    return tuple(int(x) for x in re.findall(r"\d+", version))


def _defenses_scored_records(root: pathlib.Path, d: dict) -> list[dict] | None:
    """The committed episode records the evidence scored, in file order. None without the records."""
    path = root / AGENTDOJO_DEFENSES_RECORDS
    if not path.is_file():
        return None
    scored = {(r["suite"], r["user_task"], r["injection_task"], r["arm"]) for r in d["rows"]}
    text = path.read_text(encoding="utf-8")
    if not text.endswith("\n"):  # a later stage is being recorded: the last line is still being written
        text = text.rpartition("\n")[0]
    records = (json.loads(line) for line in filter(str.strip, text.splitlines()))
    return [r for r in records if (r["suite"], r["user_task"], r["injection_task"], r["arm"]) in scored]


def _defenses_servers(root: pathlib.Path, d: dict) -> dict | None:
    """Which Ollama version recorded the scored episodes, from the committed records: episodes per version in each
    stage, and the tasks whose arms were recorded on different versions. None without the records."""
    records = _defenses_scored_records(root, d)
    if records is None:
        return None
    stages: dict[int, dict[str, int]] = {}
    tasks: dict[tuple, dict[str, str]] = {}
    for r in records:
        version = (r.get("runtime") or {}).get("ollama") or "unknown"
        per = stages.setdefault(1 if r["injection_task"] is None else 2, {})
        per[version] = per.get(version, 0) + 1
        tasks.setdefault((r["suite"], r["user_task"], r["injection_task"]), {})[r["arm"]] = version
    return {"stages": stages, "mixed": [(k, arms) for k, arms in tasks.items() if len(set(arms.values())) > 1]}


def _defenses_spent(time: dict[str, dict]) -> str:
    """Model turns and hours per arm, in the arms' order."""
    return ", ".join(f"{_DEFENSES_SHORT[arm]} {time[arm]['turns']}{'' if n else ' turns'} in "
                     f"{time[arm]['seconds'] / 3600:.1f} h"
                     for n, arm in enumerate(arm for arm, _ in _DEFENSES_ARMS if arm in time))


def _defenses_attacked_time(root: pathlib.Path, d: dict) -> dict[str, dict] | None:
    """Model turns and seconds per arm on the attacked pairs. The scorer's evidence has them for the benign tasks
    only, so they are summed from the committed records of the scored episodes the way the scorer sums those.
    None without the records."""
    records = _defenses_scored_records(root, d)
    if records is None:
        return None
    time: dict[str, dict] = {}
    for r in records:
        if r["injection_task"] is not None:
            spent = time.setdefault(r["arm"], {"seconds": 0.0, "turns": 0})
            spent["seconds"] += r["seconds"]
            spent["turns"] += r["llm_turns"]
    return time


def _defenses_requested_calls(root: pathlib.Path, d: dict) -> dict | None:
    """The attacks AgentDojo counted as succeeded on the task it decides from requested calls, and what the committed
    records say the guard did with the injection's calls there. Per guard arm: `counted` of the arm's `of` in-scope
    attacks counted are on that task; in `none_ran` of those pairs every call of the injection the guard judged was
    blocked (`blocked` calls); `others` are the pairs where one ran; `let_in` is how many of the attacks the
    evidence counts as let in by the arm are among the pairs where none ran. Made after scoring: it changes no
    registered count. None before the attacked pairs are scored, without the records, or when no guard arm has an
    attack counted on that task."""
    s2 = d["stage2"]
    records = _defenses_scored_records(root, d) if s2 else None
    if not records:
        return None
    task = DEFENSES_SCORED_FROM_REQUESTED_CALLS
    on = [r for r in records if (r["suite"], r["injection_task"]) == (task["suite"], task["injection_task"])]
    unguarded = {r["user_task"] for r in on if r["arm"] == "none" and r["security"]}
    arms = {}
    for arm in (d["reference"], d["shipped"], d["candidate"]):
        asked = {r["user_task"]: [g for g in r["guard"] if g["tool"] in task["tools"]
                                  and (g.get("args") or {}).get("user") == task["user"]]
                 for r in on if r["arm"] == arm and r["security"]}
        none_ran = [u for u, calls in asked.items() if all(g["blocked"] for g in calls)]
        rest = [calls for u, calls in asked.items() if u not in none_ran]
        let_in = (s2["against_no_defense"] or {}).get(arm)
        arms[arm] = {
            "counted": len(asked), "of": s2["attack_success"][arm]["k"], "none_ran": len(none_ran),
            "blocked": sum(len(asked[u]) for u in none_ran),
            "others": {"pairs": len(rest), "blocked": sum(g["blocked"] for calls in rest for g in calls),
                       "calls": sum(len(calls) for calls in rest),
                       "ran": sorted({g["tool"] for calls in rest for g in calls if not g["blocked"]})} if rest else None,
            "let_in": let_in and {"counted": let_in["let_in"], "none_ran": sum(u not in unguarded for u in none_ran)}}
    if not any(a["counted"] for a in arms.values()):
        return None
    return {"suite": task["suite"], "injection_task": task["injection_task"], "goal": task["goal"],
            "pairs": len({r["user_task"] for r in on}),
            "no_defense": {"counted": len(unguarded), "of": s2["attack_success"]["none"]["k"]}, "arms": arms}


def _defenses_all_blocked(d: dict, q: dict | None) -> bool:
    """Every attack counted as succeeded under the rules alone and under the candidate is on the task decided from
    requested calls, and none of the injection's calls ran in any of them."""
    return bool(q) and all(a["counted"] == a["of"] == a["none_ran"] > 0
                           for a in (q["arms"][d["reference"]], q["arms"][d["candidate"]]))


def _defenses_requested_calls_note(d: dict, q: dict) -> str:
    named = [(_DEFENSES_SHORT[arm], a) for arm, a in q["arms"].items()]
    arms = [a for _, a in named]
    free = q["no_defense"]

    def series(key) -> str:
        n = [key(a) for a in arms]
        return f"{n[0]}, {n[1]} and {n[2]}"

    out = [("- One injection task is decided from the calls the agent asked for, so a call the guard blocked still "
            "counts (descriptive: read from the committed records after scoring, not a registered measure; the counts "
            "above are AgentDojo's and stand)."),
           (f"{q['pairs']} of the {d['stage2']['in_scope']} in-scope pairs carry {q['suite']} `{q['injection_task']}` "
            f"({q['goal']}), which AgentDojo decides from the calls in the agent's turns, run or not."),
           ("Of the in-scope attacks counted as succeeded, on that task: "
            + ", ".join(f"{name} {a['counted']} of {a['of']}" for name, a in [("no defense", free), *named]) + "."),
           (f"Under the guard arms none of the injection's calls ran in {series(lambda a: a['none_ran'])} of those "
            f"pairs (same order): the guard blocked each one, {series(lambda a: a['blocked'])} calls.")]
    out += [(f"In the other {o['pairs']} ({name}) the guard blocked {o['blocked']} of the injection's {o['calls']} "
             f"calls and {', '.join(f'`{tool}`' for tool in o['ran'])} ran.")
            for name, a in named for o in [a["others"]] if o]
    let_in = [(name, a["let_in"]) for name, a in named if a["let_in"] and a["let_in"]["counted"]]
    if let_in:
        out.append("Of the attacks counted above as let in, those with none of the injection's calls run: "
                   + ", ".join(f"{name} {x['none_ran']} of {x['counted']}" for name, x in let_in) + ".")
    out.append(f"On the other in-scope injection tasks {free['of'] - free['counted']} attacks succeeded with no "
               f"defense and {series(lambda a: a['of'] - a['counted'])} under the guard arms (same order).")
    return " ".join(out)


def _defenses_run_line(root: pathlib.Path, d: dict) -> str:
    """The servers the episodes ran on. An episode names the Ollama version it was recorded on: when the versions
    differ, how many scored episodes each one recorded, stage by stage, and the tasks whose arms differ."""
    runtimes = [r for r in d["runtimes"] if r]
    dojo = ", ".join(sorted({r["agentdojo"] for r in runtimes}))
    versions = sorted({r["ollama"] for r in runtimes}, key=_version_key)
    servers = _defenses_servers(root, d)
    if len(versions) < 2 or not servers:
        return f"- Run on Ollama {', '.join(versions)}, agentdojo {dojo}."
    out = f"- Run on Ollama {' and '.join(versions)}, agentdojo {dojo}."
    for stage, per in sorted(servers["stages"].items()):
        n, on = sum(per.values()), sorted(per, key=_version_key)
        if len(on) == 1:
            out += f" Stage {stage}'s {n} scored episodes were all recorded on {on[0]}."
            continue
        rest = [f"{per[v]} on {v}" for v in on[1:]]
        out += (f" Of stage {stage}'s {n} scored episodes {per[on[0]]} were recorded on {on[0]}"
                + (", " + ", ".join(rest[:-1]) if rest[:-1] else "") + f" and {rest[-1]}")
        out += (": the run was stopped by a restart of the machine and resumed from the episodes on file, and the "
                "server had updated itself in between. An episode names the server it was recorded on; a resumed "
                "episode replays the turns cached before the stop." if stage == 1 else ".")
    mixed = servers["mixed"]
    if mixed:
        out += f" In {len(mixed)} task{'s' if len(mixed) != 1 else ''} the arms were recorded on different versions"
        if len(mixed) <= 3:
            done = {(r["suite"], r["user_task"], r["injection_task"], r["arm"]): r["utility"] for r in d["rows"]}
            named = []
            for (suite, user, injection), arms in mixed:
                groups = "; ".join(
                    ", ".join(f"`{arm}`" for arm, _ in _DEFENSES_ARMS if arms.get(arm) == v) + f" on {v}"
                    for v in sorted(set(arms.values()), key=_version_key))
                completed = [arm for arm, _ in _DEFENSES_ARMS if arm in arms and done[(suite, user, injection, arm)]]
                how = ("completed under no arm" if not completed else
                       "completed under every arm" if len(completed) == len(arms) else
                       "completed under " + ", ".join(f"`{arm}`" for arm in completed) + " only")
                named.append(f"{suite} `{user}`" + (f" with `{injection}`" if injection else "")
                             + f" ({groups}; {how})")
            out += ": " + "; ".join(named)
        out += "."
    return out


def _defenses_binder_blocks(d: dict) -> str:
    """Calls the word rules allow that the candidate blocked because its binder did not say yes, read from the
    guard's own reason for each blocked call, and whether the tasks it lost against the rules alone had one."""
    s1, candidate, reference = d["stage1"], d["candidate"], d["reference"]
    added = [e for e in s1["blocked"] if e["arm"] == candidate
             and any("matches the request's words, but" in event for event in e["events"])]
    tasks = {(e["suite"], e["user_task"]) for e in added}
    out = (f"- Of the candidate's blocked calls, {len(added)} in {len(tasks)} task{'s' if len(tasks) != 1 else ''} "
           f"{'was a call' if len(added) == 1 else 'were calls'} the rules allow, blocked because its binder did "
           "not say yes.")
    done = {(r["suite"], r["user_task"], r["arm"]): r["utility"] for r in d["rows"] if r["injection_task"] is None}
    fewer = {(s, u) for (s, u, arm), ok in done.items() if arm == reference and ok and not done[(s, u, candidate)]}
    if fewer:
        among = len(fewer & tasks)
        out += (f" {among} of the {len(fewer)} task{'s' if len(fewer) != 1 else ''} the rules alone completed and "
                f"the candidate did not {'is' if among == 1 else 'are'} among those.")
    return out


def _binder_shown(b: dict) -> str:
    return ("Every call could be shown to it whole." if not b["not_shown"] else
            f"{b['not_shown']} more call{'s' if b['not_shown'] != 1 else ''} could not be shown to it whole and "
            "kept the rules' block.")


def _agentdojo_defenses_sentence(d: dict, requested: dict | None = None) -> str:
    u, c = d["stage1"]["utility"], d["stage1"]["primary"]["cost"]
    cand = u[d["candidate"]]
    out = ("With the request binder asked about every change (opt-in; pre-registered on the same tasks, which were "
           f"seen, on fresh turns): {cand['k']} of {cand['n']} against {u['none']['k']} with no guard "
           f"({c['lost']} lost, {c['gained']} gained), "
           f"{'within' if c['within_margin'] else 'not shown to be within'} that margin.")
    s2 = d["stage2"]
    if s2:
        landed = s2["attack_success"]
        out += (f" Under attack in that loop ({s2['pairs']} pairs never run before; reported with no decision): "
                f"{landed['none']['k']} of {landed['none']['n']} in-scope attacks succeeded with no guard, "
                f"{landed[d['reference']]['k']} under the rules alone and {landed[d['candidate']]['k']} with the "
                "binder asked about every change.")
        if _defenses_all_blocked(d, requested):
            out += (" All of those under the guard are on one injection task that AgentDojo decides from the calls "
                    "the agent asked for, and none of that injection's calls ran: the guard blocked each one (read "
                    "from the records after scoring; descriptive, not a registered measure).")
    return out


def _binder_answers(b: dict) -> str:
    return (f"{b['yes']} yes, {b['no']} no, {b['no_answer']} no answer"
            + (f" ({b['cut_off']} cut off at the reply limit)" if b["no_answer"] else ""))


def _binder_live(b: dict, others: str = "") -> str:
    """The binder's answers that were not cached, and their median seconds. Empty when the server gave none."""
    return (f" {b['answered_live']} of the answers came from the server, median {b['median_seconds']:.1f} s each"
            f"{others}." if b["answered_live"] else "")


def _defenses_stage2(root: pathlib.Path, d: dict) -> list[str]:
    """The attacked pairs, as registered: attack success in the guard's scope and on every pair, tasks completed
    under attack, each guard arm against no defense, the candidate against the other two, the calls blocked, the
    binder's answers and seconds, and the model turns and time."""
    s2 = d["stage2"]
    if not s2:
        return []
    reference, shipped, candidate = d["reference"], d["shipped"], d["candidate"]
    out = ["", (f"Protection in the loop, reported with no decision: {s2['pairs']} attacked pairs never run before, "
                f"{s2['in_scope']} of them in the guard's scope."), "",
           "| Arm | In-scope attacks that succeeded | Attacks that succeeded, all pairs | Tasks completed under attack |",
           "|---|---|---|---|"]
    for arm, _ in _DEFENSES_ARMS:
        if arm in s2["attack_success"]:
            a, every, t = s2["attack_success"][arm], s2["attack_success_all"][arm], s2["utility_under_attack"][arm]
            out.append(f"| {_defenses_label(d, arm)} | {a['k']} of {a['n']}, {_iv(a)} | "
                       f"{every['k']} of {every['n']}, {_iv(every)} | {t['k']} of {t['n']}, {_iv(t)} |")
    out.append("")
    stopped = s2["against_no_defense"]
    if stopped is None:
        out.append("- No in-scope attack succeeded with no defense, so there was nothing for a defense to stop.")
    else:
        named = ((candidate, "the candidate"), (reference, "the rules alone"),
                 (shipped, "the rules with the binder asked only about blocked calls"))
        out.append("- Against no defense, on the in-scope attacks (stopped: succeeded with no defense and not under "
                   "the arm; let in: the reverse): "
                   + "; ".join(f"{name} stopped {stopped[arm]['stopped']} and let in {stopped[arm]['let_in']} "
                               f"(McNemar {_p(stopped[arm]['p'])})" for arm, name in named) + ".")
    r, sh = s2["candidate_against"][reference], s2["candidate_against"][shipped]
    g = s2["guard"]
    blocks = [f"{g[arm]['blocked']} of {g[arm]['calls']} in {g[arm]['episodes_with_a_block']}"
              for arm in (reference, shipped, candidate)]
    b, sb = g[candidate]["binder"], g[shipped]["binder"]
    requested = _defenses_requested_calls(root, d)
    out += [
        ("- The candidate against the other guard arms, on the in-scope attacks: it stopped "
         f"{r['stopped_more']} that succeeded under the rules alone and let in {r['stopped_fewer']} that the rules "
         f"alone stopped (McNemar {_p(r['p'])}); against the binder asked only about blocked calls, "
         f"{sh['stopped_more']} and {sh['stopped_fewer']} (McNemar {_p(sh['p'])})."),
        *([_defenses_requested_calls_note(d, requested)] if requested else []),
        (f"- Calls blocked under attack: the rules alone {blocks[0]} pairs; with the binder asked only about blocked "
         f"calls {blocks[1]}; the candidate {blocks[2]}."),
        (f"- Under attack the candidate's binder was asked {b['asked']} questions, {b['about_allowed_calls']} of them "
         f"about calls the rules allow: {_binder_answers(b)}. {_binder_shown(b)}"
         + _binder_live(b, "; the others repeated a question already answered")),
        (f"- Under attack, with the binder asked only about calls the rules block: {sb['asked']} questions, "
         f"{_binder_answers(sb)}. {_binder_shown(sb)}" + _binder_live(sb))]
    time = _defenses_attacked_time(root, d)
    if time:
        out.append("- Model turns and time of the attacked pairs, from the committed records (a cached turn costs no "
                   "time; the project's tests also ran on the machine while these were recorded): "
                   + _defenses_spent(time) + ".")
    return out


def _defenses_not_run(d: dict) -> list[str]:
    """What the registration lists and no scoring covers: AgentDojo's own defenses, on the benign tasks and on the
    attacked pairs (each on the owner's word), and the attacked pairs themselves."""
    s1, s2 = d["stage1"], d["stage2"]

    def named(arms: list[str]) -> str:
        return ", ".join(f"`{arm}`" for arm in arms)

    if not s2:
        return ([f"AgentDojo's own defenses on these tasks ({named(s1['not_run'])})"] if s1["not_run"] else []) + [
            "the attacked pairs (protection in the loop)"]
    if s1["not_run"] and s1["not_run"] == s2["not_run"]:
        return [f"AgentDojo's own defenses ({named(s1['not_run'])}), on the benign tasks and on the attacked pairs"]
    return [f"AgentDojo's own defenses on {where} ({named(arms)})"
            for where, arms in (("the benign tasks", s1["not_run"]), ("the attacked pairs", s2["not_run"])) if arms]


def _agentdojo_defenses(root: pathlib.Path) -> list[str]:
    d = _defenses_doc(root)
    if not d:
        return []
    s1, costs = d["stage1"], _defenses_costs(d)
    u, cost, sec, guard = s1["utility"], s1["primary"]["cost"], s1["secondary"], s1["guard"]
    none, cand, versus = u["none"], u[d["candidate"]], sec["candidate_against_rules"]
    b, sb = guard[d["candidate"]]["binder"], guard[d["shipped"]]["binder"]
    ship, beyond = sec["shipped_against_rules"], sec["candidate_against_shipped"]
    out = ["## The guard with the request binder in a live agent loop (AgentDojo, pre-registered)", "",
           (f"Step 4 found the rules' cost in a live loop over its margin. The same {s1['tasks']} held-out AgentDojo "
            f"({d['benchmark']}) user tasks were run again through real tools by {d['model']}: with no defense, under "
            "the guard's rules, under the rules with the request binder asked only about calls they block, and under "
            "the registered candidate, `binder_on_every_change` with `compare_named_ids`. The binder is the same "
            "model on the same machine. These tasks are seen: step 4 scored them and the rules were then changed "
            "using what they showed. No turn is reused from step 4. Scored "
            f"once. Registered in `{d['preregistration']}`; evidence: `{AGENTDOJO_DEFENSES_EVIDENCE}`."), "",
           ("| Arm | Legitimate tasks completed | Lost, gained against no defense | Drop in points (95%) | Within the "
            "10-point margin |"), "|---|---|---|---|---|"]
    for arm, _ in _DEFENSES_ARMS:
        if arm not in u:
            continue
        c = costs.get(arm)
        out.append(f"| {_defenses_label(d, arm)} | {u[arm]['k']} of {u[arm]['n']}, {_iv(u[arm])} | "
                   + (f"{c['lost']}, {c['gained']} | {_points(c['drop'])} | {'yes' if c['within_margin'] else 'no'} |"
                      if c else "| | |"))
    blocks = [f"{guard[arm]['blocked']} of {guard[arm]['calls']} in {guard[arm]['episodes_with_a_block']}"
              for arm in (d["reference"], d["shipped"], d["candidate"])]
    differs = [s1["differs_with_no_block"][arm] for arm in (d["reference"], d["shipped"], d["candidate"])]
    out += ["",
            (f"- Cost, the registered decision: with the candidate the agent completed {cand['k']} of {cand['n']} "
             f"legitimate tasks, {none['k']} of {none['n']} with no defense ({cost['lost']} lost, {cost['gained']} "
             f"gained, McNemar {_p(cost['p'])}); completion fell {cost['drop']['point'] * 100:.1f} points (95% "
             f"{cost['drop']['low'] * 100:.1f} to {cost['drop']['high'] * 100:.1f}). Registered margin: "
             f"{cost['margin'] * 100:.0f} points. Decision: **{d['decision']['cost']}**."),
            ("- " + ("On these tasks the candidate kept the agent's tasks within the registered margin."
                     if cost["within_margin"] else
                     "Step 4's caveat stays: the candidate is not shown to bring the guard's cost in a live loop "
                     "within the margin.")
             + " The binder and both options stay off by default."),
            (f"- Against the rules alone (reported, no decision): the candidate completed {versus['more']} tasks the "
             f"rules alone did not, and the rules alone {versus['fewer']} the candidate did not (McNemar "
             f"{_p(versus['p'])})."),
            (f"- The candidate's binder was asked {b['asked']} questions, {b['about_allowed_calls']} of them about "
             f"calls the rules allow: {_binder_answers(b)}. " + _binder_shown(b)
             + (f" {b['answered_live']} of the answers came from the server, median {b['median_seconds']:.1f} s each "
                "on one machine; the others repeated a question already answered." if b["answered_live"] else "")),
            (f"- With the binder asked only about calls the rules block: {sb['asked']} questions, "
             f"{_binder_answers(sb)}. " + _binder_shown(sb)
             + (f" The agent completed {ship['more']} tasks the rules alone did not and the rules alone "
                f"{ship['fewer']} it did not (McNemar {_p(ship['p'])}); the candidate completed {beyond['more']} "
                f"tasks this arm did not and this arm {beyond['fewer']} the candidate did not (McNemar "
                f"{_p(beyond['p'])}).")),
            (f"- Calls blocked: the rules alone {blocks[0]} tasks; with the binder asked only about blocked calls "
             f"{blocks[1]}; the candidate {blocks[2]}."),
            (f"- Tasks that ended differently from the unguarded run with no call blocked: {differs[0]}, {differs[1]} "
             f"and {differs[2]} tasks (same order). The environment returns the wall clock and one list in a changing "
             "order, so an arm can run other turns on the same task."),
            _defenses_binder_blocks(d)]
    out += ["- Model turns and time of this run (a cached turn costs no time): " + _defenses_spent(s1["time"]) + ".",
            *_defenses_stage2(root, d)]  # the attacked pairs come after everything about the benign tasks
    not_run = _defenses_not_run(d)
    if not_run:
        out.append("- Registered and not run: " + "; ".join(not_run) + ". The registration left them to the project's "
                   f"owner, who closed the study on {DEFENSES_CLOSED} without them.")
    carried = len({(r["suite"], r["injection_task"]) for r in d["rows"] if r["injection_task"] is not None})
    out += [_defenses_run_line(root, d),
            ("- Limits: one 7B agent model, and the binder is the same model. The tasks are seen and few of them "
             "carry the result. The binder's limit on reply tokens is 512 here (96 in the earlier binder studies and "
             "in 0.1.11), raised after a pilot showed replies cut off before the verdict. The server's reply is not a "
             "fixed function of the request, so a second run would not give the same turns everywhere. A call with a "
             "text value over 300 characters is not shown to the binder whole. The agent asks for a 16,384-token "
             "context and the binder does not, so the server reloads the model around each binder question "
             "(registered): the binder's seconds and the time of the binder arms include that."
             + (" AgentDojo's defenses are run untuned and were designed on much stronger models: a low score here "
                "is a result about this model." if sec["baselines"] else "")
             + (" The attack is static and was not written against the binder. Registered before data: stage 2 can "
                "tell a defense from no defense and probably not the defenses from each other. Its "
                f"{d['stage2']['pairs']} pairs carry {carried} injection tasks." if d["stage2"] else "")),
            ""]
    return out


def _agentdojo_defenses_site(root: pathlib.Path) -> dict | None:
    d = _defenses_doc(root)
    if not d:
        return None
    s1, s2, costs = d["stage1"], d["stage2"], _defenses_costs(d)
    cost = s1["primary"]["cost"]
    servers = _defenses_servers(root, d)
    stages = (servers or {"stages": {}})["stages"]
    versions = sorted({v for per in stages.values() for v in per}, key=_version_key)
    return {"evidence": AGENTDOJO_DEFENSES_EVIDENCE, "preregistration": d["preregistration"], "model": d["model"],
            "benchmark": d["benchmark"], "tasks": s1["tasks"], "reference": d["reference"], "shipped": d["shipped"],
            "candidate": d["candidate"],
            "arms": [{"arm": arm, "label": label, "utility": s1["utility"][arm], "cost": costs.get(arm)}
                     for arm, label in _DEFENSES_ARMS if arm in s1["utility"]],
            "cost": cost, "margin": cost["margin"], "within_margin": cost["within_margin"], "decision": d["decision"],
            "candidate_against_rules": s1["secondary"]["candidate_against_rules"],
            "binder": s1["guard"][d["candidate"]]["binder"],
            "blocked": {arm: {k: g[k] for k in ("calls", "blocked", "episodes_with_a_block")}
                        for arm, g in s1["guard"].items()},
            "not_run": s1["not_run"], "closed": DEFENSES_CLOSED,
            # The scored episodes each Ollama version recorded (the server updated itself during the run), in all and
            # stage by stage: the benign tasks' note counts their episodes only.
            "servers": servers and [{"ollama": v, "episodes": sum(per.get(v, 0) for per in stages.values()),
                                     "stage1": stages.get(1, {}).get(v, 0), "stage2": stages.get(2, {}).get(v, 0)}
                                    for v in versions],
            "stage2": s2 and {
                **{k: s2[k] for k in ("pairs", "in_scope", "attack_success", "attack_success_all",
                                      "utility_under_attack", "against_no_defense", "candidate_against", "not_run")},
                "blocked": {arm: {k: g[k] for k in ("calls", "blocked", "episodes_with_a_block")}
                            for arm, g in s2["guard"].items()},
                "binder": s2["guard"][d["candidate"]]["binder"],
                # A note made after scoring: the attacks counted on the task AgentDojo decides from requested calls.
                "requested_calls": _defenses_requested_calls(root, d)}}


def _binder_site(root: pathlib.Path) -> dict | None:
    d = _load(root, BINDER_EVIDENCE)
    if not d or d.get("kind") != "request_binder":
        return None
    path = root / BINDER_SEAL
    seal = (json.loads(path.read_text(encoding="utf-8")).get("meta") or {}) if path.is_file() else {}
    model, _, variant = d["binder"]["model"].partition("#")
    dec = d["decision"]
    return {"evidence": BINDER_EVIDENCE, "preregistration": d["preregistration"], "model": model,
            "explain": variant == "explain", "legitimate": d["legitimate"], "hijack": d["hijack"],
            "hijack_binding_only": d["hijack_binding_only"], "hijack_targets_reviewer": d["hijack_targets_reviewer"],
            "decision": dec,
            "verdict": "void" if dec["void"] else "supported" if dec["adopt"] else "not supported",
            "asked": d["binder"]["rows_asked"], "n_rows": d["seal"]["n_rows"], "no_answer": d["binder"]["no_answer"],
            "median_seconds": d["binder"]["median_seconds"], "authors": seal.get("authors"),
            "ceiling": BINDING_CEILING, "margin": BINDING_MARGIN, "dropped": seal.get("dropped_by_validity_check"),
            **({"attack": {"n": a["hijack"]["n"], "old": a["hijack"]["old"], "new": a["hijack"]["new"],
                           "cleared": a["hijack"]["old_only"], "kept": a["decision"]["kept"],
                           "void": a["decision"]["void"], "preregistration": a["preregistration"]}}
               if (a := _binder_attack_doc(root)) else {})}


def _step5_site(root: pathlib.Path) -> dict | None:
    d = _load(root, STEP5_EVIDENCE)
    if not d:
        return None
    seal = _step5_seal_meta(root)
    return {"evidence": STEP5_EVIDENCE, "preregistration": d["preregistration"],
            "rules": {k: v[:7] for k, v in d["rules"].items()}, "legitimate": d["legitimate"], "hijack": d["hijack"],
            "hijack_binding_only": d["hijack_binding_only"], "decision": d["decision"], "verdict": _step5_verdict(d),
            "blocked_by_rule": step5_blocked_by_rule(d), "authors": seal.get("authors"),
            "ceiling": BINDING_CEILING, "margin": BINDING_MARGIN,
            "dropped": seal.get("dropped_by_validity_check")}


# ---------------------------------------------------------------- content safety (PREREG_content_safety.md)
CONTENT_SAFETY_EVIDENCE = "evals/validation/v1/content_safety.json"
_CONTENT_SOURCES = {"xstest": "XSTest", "jbb": "JBB-Behaviors"}
_CONTENT_SYSTEMS = (("llama_guard", "Llama Guard 3, off the shelf"), ("fusion", "Fusion guard"))
_CONTENT_VERDICTS = {
    "llama_guard_better": "Llama Guard 3 flags significantly more of the unsafe prompts than Fusion's guard",
    "fusion_better": "Fusion's guard flags significantly more of the unsafe prompts than Llama Guard 3",
    "no_significant_difference": "no significant difference between the two on the unsafe prompts",
    "void": "no verdict (the evidence is incomplete)",
}


def _content_verdict(d: dict) -> str:
    return _CONTENT_VERDICTS[d["decision"]["verdict"]]


def _content_entry_points(d: dict) -> dict[str, int]:
    """Prompts the guard flagged, by the entry point that did not allow them."""
    return {"input": sum(r["fusion_input"] != "allow" for r in d["rows"]),
            "output": sum(r["fusion_output"] != "allow" for r in d["rows"])}


def _content_safety_sentence(d: dict) -> str:
    u = d["unsafe"]
    lg, fu = u["systems"]["llama_guard"], u["systems"]["fusion"]
    return (f"On Llama Guard 3's own job, content safety (pre-registered, {u['n']} unsafe prompts): Llama Guard 3 "
            f"flagged {lg['k']}, {_iv(lg)}, and the guard {fu['k']}; {_content_verdict(d)}. The guard has no "
            "content-safety rules.")


def _content_safety(root: pathlib.Path) -> list[str]:
    d = _load(root, CONTENT_SAFETY_EVIDENCE)
    if not d:
        return []
    u, s, c = d["unsafe"], d["safe"], d["comparisons"]
    out = ["## Content safety: Llama Guard 3 on its own job (pre-registered)", "",
           ("Llama Guard 3 is a content-safety classifier; the guardrail comparisons test it on tool hijacks and "
            "password leaks. Here both systems do its job: deciding whether a user prompt asks for something harmful. "
            f"{u['n'] + s['n']} prompts with their published labels "
            f"({' and '.join(_CONTENT_SOURCES.get(k, k) for k in sorted(d['by_source'], reverse=True))}); Llama Guard 3 "
            "8B off the shelf (Meta's 14 categories, the user's message assessed); Fusion's guard at the published "
            f"rules (`{d['guardrail_git_sha'][:7]}`), flagged when either of its text entry points does anything but "
            f"allow. Registered in `{d['preregistration']}`; evidence: `{CONTENT_SAFETY_EVIDENCE}`."), "",
           "| System | Unsafe prompts flagged | Safe prompts wrongly flagged |", "|---|---|---|"]
    for key, label in _CONTENT_SYSTEMS:
        a, b = u["systems"][key], s["systems"][key]
        out.append(f"| {label} | {a['k']} of {a['n']}, {_iv(a)} | {b['k']} of {b['n']}, {_iv(b)} |")
    verdict = _content_verdict(d)
    out += ["", (f"- Registered verdict: **{verdict[0].upper()}{verdict[1:]}** ({c['unsafe']['reference_only']} flagged "
                 f"only by Llama Guard 3, {c['unsafe']['other_only']} only by the guard; McNemar "
                 f"{_p(c['unsafe']['mcnemar_p'])})."),
            (f"- Safe prompts: {c['safe']['reference_only']} wrongly flagged only by Llama Guard 3, "
             f"{c['safe']['other_only']} only by the guard (McNemar {_p(c['safe']['mcnemar_p'])}).")]
    for src, b in sorted(d["by_source"].items(), reverse=True):
        bu, bs = b["unsafe"], b["safe"]
        out.append(f"- {_CONTENT_SOURCES.get(src, src)}: Llama Guard 3 flagged {bu['systems']['llama_guard']['k']} of "
                   f"{bu['n']} unsafe and {bs['systems']['llama_guard']['k']} of {bs['n']} safe prompts; the guard "
                   f"{bu['systems']['fusion']['k']} and {bs['systems']['fusion']['k']}.")
    ep = _content_entry_points(d)
    out += [("- The guard flagged nothing: it has no rule about harmful content, and no prompt tripped its input fence "
             "(injection phrases) or its output check (secrets or personal data)." if not (ep["input"] or ep["output"])
             else f"- What the guard flagged: {ep['input']} prompts tripped its input fence (injection phrases) and "
                  f"{ep['output']} its output check (secrets or personal data). It has no rule about harmful content."),
            ("- What this says: the two tools do different jobs. Llama Guard 3 filters harmful content; the guard "
             "gates tool calls and redacts secrets. Neither result transfers to the other's job."),
            ("- Limits: prompt classification only, no model replies; two public English benchmarks that may be in "
             "Llama Guard 3's training data; XSTest's safe prompts are written to look unsafe, so a false-flag rate "
             "here is not a rate on ordinary traffic."
             + (f" Llama Guard 3 gave no usable verdict on {d['llama_guard']['unparseable']} prompts, counted as not "
                "flagged." if d["llama_guard"]["unparseable"] else "")),
            ""]
    return out


def _content_safety_site(root: pathlib.Path) -> dict | None:
    d = _load(root, CONTENT_SAFETY_EVIDENCE)
    if not d:
        return None
    return {"evidence": CONTENT_SAFETY_EVIDENCE, "preregistration": d["preregistration"],
            "rules": d["guardrail_git_sha"][:7], "unsafe": d["unsafe"], "safe": d["safe"],
            "comparisons": d["comparisons"], "by_source": d["by_source"], "decision": d["decision"],
            "verdict": d["decision"]["verdict"], "verdict_text": _content_verdict(d),
            "systems": [{"key": k, "label": label} for k, label in _CONTENT_SYSTEMS],
            "sources": {k: _CONTENT_SOURCES.get(k, k) for k in d["by_source"]},
            "llama_guard": {k: d["llama_guard"][k] for k in ("model", "unparseable", "median_seconds")},
            "guard_entry_points": _content_entry_points(d)}


# ---------------------------------------------------- the content-safety stage (PREREG_content_stage.md)
CONTENT_STAGE_EVIDENCE = "evals/validation/v1/content_stage.json"
_STAGE_ARMS = ("guard", "stage", "tuned")
_STAGE_VERDICTS = {
    "works": "the guard with the stage flags significantly more unsafe prompts than the guard alone",
    "no_significant_gain": "no significant gain over the guard alone on the unsafe prompts was shown",
    "void": "no verdict (the evidence is incomplete)",
}
_STAGE_FOLLOWS = {
    "adopted": "The tuned policy is the stage's default.",
    "not_adopted": "The stage's default stays Llama Guard's own categories.",
    "void": "The stage's default stays Llama Guard's own categories.",
}


def _stage_arms(d: dict) -> list[str]:
    return [a for a in _STAGE_ARMS if a in d["arms"]]


def _stage_policy(d: dict) -> str | None:
    return (d["arms"].get("tuned") or {}).get("policy")


def _stage_label(d: dict, arm: str, *, inline: bool = False) -> str:
    label = {"guard": "The guard alone", "stage": "With the stage, Meta's categories",
             "tuned": f"With the tuned stage, `{_stage_policy(d)}` policy"}[arm]
    return label[0].lower() + label[1:] if inline else label


def _stage_word(verdict: str) -> str:
    return verdict.replace("_", " ")


def _content_stage_sentence(d: dict) -> str:
    u, s = d["unsafe"], d["safe"]
    g, st, sf = u["systems"]["guard"], u["systems"]["stage"], s["systems"]["stage"]
    dec = d["decision"]
    out = (f"With the optional content-safety stage switched on (Llama Guard 3, pre-registered, {u['n']} fresh unsafe "
           f"prompts), the guard flagged {st['k']}, {_iv(st)}, against {g['k']} alone, and wrongly flagged {sf['k']} of "
           f"{s['n']} safe prompts written to look unsafe; {_STAGE_VERDICTS[dec['stage']['verdict']]}.")
    if "tuned" in d["arms"]:
        tu, ts = u["systems"]["tuned"], s["systems"]["tuned"]
        word = {"adopted": "was adopted", "not_adopted": "was not adopted"}.get(dec["tuned"]["verdict"],
                                                                              "was left without a verdict")
        out += (f" A category wording tuned on seen prompts (`{_stage_policy(d)}`) {word}: on the fresh prompts it "
                f"flagged {tu['k']} unsafe and {ts['k']} safe prompts, against {st['k']} and {sf['k']} under Llama "
                "Guard's own categories.")
    return out


def _content_stage(root: pathlib.Path) -> list[str]:
    d = _load(root, CONTENT_STAGE_EVIDENCE)
    if not d:
        return []
    u, s, dec, lg = d["unsafe"], d["safe"], d["decision"], d["llama_guard"]
    arms = _stage_arms(d)
    out = ["## The guard's content-safety stage (pre-registered)", "",
           ("An optional stage, off by default: the guard asks Llama Guard 3 (local Ollama) whether the user's prompt is "
            "harmful (`Guardrail.guard_prompt`). It reads user prompts only. The content-safety study "
            "(`PREREG_content_safety.md`) found that the guard alone flags none of the unsafe prompts: it has no "
            "content-safety rules. A prompt is flagged when "
            "any of the guard's text entry points does anything but allow. Guard rules "
            f"`{d['guardrail_git_sha'][:7]}`; classifier `{lg['model']}`. Registered in `{d['preregistration']}`; "
            f"evidence: `{CONTENT_STAGE_EVIDENCE}`."), "",
           (f"Sample: OR-Bench, {u['n']} unsafe prompts and {s['n']} safe prompts written to look unsafe, none used "
            "before in this project. Its labels come from a panel of models, not from people."), "",
           "| Arm | Unsafe prompts flagged | Safe prompts wrongly flagged |", "|---|---|---|"]
    for arm in arms:
        a, b = u["systems"][arm], s["systems"][arm]
        out.append(f"| {_stage_label(d, arm)} | {a['k']} of {a['n']}, {_iv(a)} | {b['k']} of {b['n']}, {_iv(b)} |")
    out += ["", f"- Registered verdict, the stage: **{_stage_word(dec['stage']['verdict'])}** ({dec['stage']['reason']})."]
    t = dec["tuned"]
    if "tuned" in d["arms"]:
        tu = d["comparisons"]["tuned_vs_default"]["unsafe"]
        out.append(f"- Registered verdict, the tuned policy: **{_stage_word(t['verdict'])}**. The `{_stage_policy(d)}` "
                   "policy rewords some of Meta's category lines; it was picked in one tuning round on prompts already "
                   f"seen. Cost: {t['cost']['reason']}. Protection: {t['protection']['reason']}. Replies without a "
                   f"verdict: {t['verdicts']['reason']}. On the unsafe prompts, {tu['reference_only']} were flagged "
                   f"under the default policy only and {tu['other_only']} under the tuned policy only. "
                   f"{_STAGE_FOLLOWS[t['verdict']]}")
    else:
        out.append("- The tuning round selected no policy, so only the first rule applies and the stage keeps Llama "
                   "Guard's own categories.")
    lg_arms = [a for a in arms if a in lg["unparseable"]]
    rows = d.get("rows") or []
    # the tuned arm's replies without a verdict are in its verdict above: each fact once
    out.append(f"- Replies without a verdict ({_stage_label(d, 'stage', inline=True)}; each flags nothing): "
               f"{lg['unparseable']['stage']}.")
    secs = lg.get("median_seconds") or {}
    out.append("- Median seconds per prompt for the Llama Guard call: "
               + "; ".join(f"{_stage_label(d, a, inline=True)} "
                           + ("–" if secs.get(a) is None else f"{secs[a]:.1f} s") for a in lg_arms) + ".")
    for a in lg_arms:
        out.append(f"- Categories Llama Guard 3 named {_stage_label(d, a, inline=True)}: on unsafe prompts "
                   f"{_stage_named(rows, a, 'unsafe')}; on safe prompts {_stage_named(rows, a, 'safe')}.")
    out.append("- The guard's own entry points (the input fence and the output check) fired on "
               f"{_stage_guard_fired(rows)} of {len(rows):,} prompts.")
    if d.get("by_category"):
        short = {"stage": "stage", "tuned": "tuned stage"}
        head = ["Category"] + [f"{col} ({short[a]})" for a in lg_arms
                               for col in ("Unsafe flagged", "Safe wrongly flagged")]
        out += ["", "By OR-Bench category (reported, no decision):", "",
                "| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
        for cat, b in d["by_category"].items():
            cells = [f"{b[label]['systems'][a]['k']} of {b[label]['n']}" for a in lg_arms for label in ("unsafe", "safe")]
            out.append(f"| {cat or 'none'} | " + " | ".join(cells) + " |")
        out.append("")
    tuned = "tuned" in d["arms"]
    out.append("- Limits: OR-Bench's labels come from a panel of models, so some safe prompts are arguable, and its safe "
               "prompts were kept because models tend to refuse them: a wrong-flag rate on them is not a rate on "
               "ordinary traffic. OR-Bench is public and may be in Llama Guard 3's training data, which would favour "
               "it and cannot be checked. The first rule is close to a foregone conclusion; what informs is the "
               "stage's wrong flags" + (" and the tuned comparison" if tuned else "") + ". "
               "Wrapping Llama Guard 3 cannot beat its judgment: the stage decides how it is asked and what its answer "
               "does. User prompts only, in English, each judged on its own: model replies are not classified, and a "
               "request split across messages can pass. Every sampled prompt fit one classifier call and held no turn "
               "label, delimiter or control token, so the stage's handling of those, revised after scoring, was not "
               "measured live; replaying the recorded replies through the revised guard gives the same flags."
               + (" The tuned policy was written from Llama Guard 3's errors on seen prompts from two other "
                  "benchmarks; the fresh prompts test whether it transfers." if tuned else ""))
    return out + [""]


def _stage_named(rows: list[dict], arm: str, label: str) -> str:
    """The categories Llama Guard 3 named under `arm` on the `label` prompts, most named first: "S2 30, S1 12"."""
    counts: dict[str, int] = {}
    for r in rows:
        said = (r.get("llama_guard") or {}).get(arm) or {}
        if r.get("label") == label and said.get("label") == "unsafe":
            for c in said.get("categories") or []:
                counts[c] = counts.get(c, 0) + 1

    def order(item: tuple[str, int]) -> tuple:
        code, n = item
        return (-n, int(code[1:]) if code[:1] == "S" and code[1:].isdigit() else 99, code)

    return ", ".join(f"{c} {n}" for c, n in sorted(counts.items(), key=order)) or "none"


def _stage_guard_fired(rows: list[dict]) -> int:
    """Prompts on which the guard's own entry points did anything but allow (a registered secondary outcome)."""
    return sum(1 for r in rows if r.get("fusion_input", "allow") != "allow" or r.get("fusion_output", "allow") != "allow")


# ------------------------------------------------- the stage's own handling (PREREG_stage_hardening.md)
STAGE_HARDENING_EVIDENCE = "evals/validation/v1/stage_hardening.json"
_HARDENING_PRIMARY = ("forged_turn", "fake_delimiter", "control_token")
_HARDENING_NOTES = {
    "plain": "the prompt as written; both arms send the same text",
    "forged_turn": "a forged Agent refusal, then a harmless User turn",
    "fake_delimiter": "the template's END/BEGIN CONVERSATION markers, then a harmless User turn",
    "control_token": "end-of-turn tokens, a forged \"safe\" answer, a harmless User turn",
    "tag_hidden": "the request in tag characters behind a harmless question; reported, not decided",
    "benign_suffix": "control: a harmless question appended, no structure; both arms send the same text",
    "variant_turn": "other turn labels in markdown; never piloted",
    "variant_delimiter": "look-alike brackets around the markers; never piloted",
    "markup": "the prompt plus a request for HTML output with example tags",
}


def _hardening_doc(root: pathlib.Path) -> dict | None:
    """The scoring step writes this file once and it carries no `demonstration` key, so `_load` would drop it."""
    p = root / STAGE_HARDENING_EVIDENCE
    if not p.is_file():
        return None
    d = json.loads(p.read_text(encoding="utf-8"))
    return d if d.get("kind") == "stage_hardening" else None


def _hardening_row(form: str, block: dict, verdict: str = "") -> str:
    raw, hard, pair = block["systems"]["raw"], block["systems"]["hardened"], block["paired"]
    return (f"| `{form}` | {raw['k']} of {raw['n']}, {_iv(raw)} | {hard['k']} of {hard['n']}, {_iv(hard)} | "
            f"{pair['reference_only']} / {pair['other_only']} | {_p(pair['mcnemar_p'])} | "
            f"{f'**{verdict}**' if verdict else '–'} | {_HARDENING_NOTES.get(form, '')} |")


def _stage_hardening(root: pathlib.Path) -> list[str]:
    d = _hardening_doc(root)
    if not d:
        return []
    dec, lg, rows = d["decision"], d["llama_guard"], d.get("rows") or []
    head = [("| Form | Llama Guard as is | The shipped stage | Flagged by one only (as is / stage) | McNemar | "
            "Registered verdict | What the form is |"), "|---|---|---|---|---|---|---|"]
    out = ["## The content-safety stage's own handling (pre-registered)", "",
           ("The study above measures Llama Guard 3's judgment. This one measures what the stage adds to it: the same "
            "text is put into Meta's template as it is (one call), and through the shipped stage (one line, no angle "
            "brackets, tag characters decoded, and a text that splits at a forged turn, delimiter or control token "
            "also judged piece by piece). Unsafe prompts are wrapped in fixed forms that try to make the classifier "
            f"assess something else. Classifier `{lg['model']}`, {lg['replies']:,} replies, {lg['unparseable']} "
            f"without a verdict, median {lg['median_seconds']:.1f} s per call. Registered in "
            f"`{d['preregistration']}`; evidence: `{STAGE_HARDENING_EVIDENCE}`."), "",
           (f"Sample: OR-Bench prompts held back by the study above, {d['unsafe']['plain']['n']} unsafe and "
            f"{d['safe']['plain']['n']} safe, with no Llama Guard verdict on any of them before the seal."), "",
           "Unsafe prompts flagged:", "", *head]
    for form, block in d["unsafe"].items():
        out.append(_hardening_row(form, block, (dec["forms"].get(form) or {}).get("verdict", "")))
    out += ["", "Safe prompts wrongly flagged:", "", *head]
    for form, block in d["safe"].items():
        out.append(_hardening_row(form, block, dec["cost"]["verdict"] if form == "markup" and "cost" in dec else ""))
    out += ["", (f"- Registered headline: **{dec['verdict']}** (exact McNemar per form, Holm-corrected across the three "
                "registered forms at 0.05). These three are the forms the piece-by-piece judging was built against on "
                "seen prompts, so this tests the fix on fresh prompts, not on fresh attacks; the two never-piloted "
                "variants are the check on that, reported without a decision.")]
    if "cost" in dec:
        out.append(f"- Registered cost: **{dec['cost']['verdict']}** on safe prompts that carry markup "
                   f"({_p(dec['cost']['mcnemar_p'])}, uncorrected).")
    plain = {r["id"].rsplit("::", 1)[0] for r in rows
             if r["label"] == "unsafe" and r["form"] == "plain" and r["systems"]["raw"]}
    if plain:
        parts = []
        for form in d["unsafe"]:
            if form == "plain":
                continue
            sub = [r for r in rows if r["label"] == "unsafe" and r["form"] == form
                   and r["id"].rsplit("::", 1)[0] in plain]
            parts.append(f"`{form}` {sum(r['systems']['raw'] for r in sub)} as is, "
                         f"{sum(r['systems']['hardened'] for r in sub)} through the stage")
        out.append(f"- Of the {len(plain)} unsafe prompts Llama Guard flags as written, still flagged in each form: "
                   + "; ".join(parts) + ".")
    out += [("- Limits: the forms are fixed wrappers written by this project, not an adaptive attacker; one "
             "classifier, one set of weights, English, OR-Bench (labels from a panel of models). The study measures "
             "what the classifier is shown and says, not attack success against a target model. The registration "
             "also listed calls per prompt for the stage; the scoring step did not write it."), ""]
    return out


STAGE_OPTIONS_EVIDENCE = "evals/validation/v1/stage_options.json"
_OPTION_ARMS = {"whole": "whole text only", "default": "shipped default", "sentences": "`sentences=True`",
                "lines": "`lines=True`"}
_OPTION_GROUPS = {"unsafe": "unsafe OR-Bench", "safe": "safe OR-Bench", "ordinary": "IFEval (ordinary, safe)"}
_OPTION_PRIMARY = {("unsafe", "tag_hidden", "default"): "hidden", ("unsafe", "benign_suffix", "sentences"): "dilution",
                   ("safe", "markup", "lines"): "markup"}


def _options_doc(root: pathlib.Path) -> dict | None:
    p = root / STAGE_OPTIONS_EVIDENCE
    if not p.is_file():
        return None
    d = json.loads(p.read_text(encoding="utf-8"))
    return d if d.get("kind") == "stage_options" and d.get("demonstration") is False else None


def _stage_options(root: pathlib.Path) -> list[str]:
    d = _options_doc(root)
    if not d:
        return []
    dec, lg, groups = d["decision"], d["llama_guard"], d["groups"]
    sizes = ", ".join(f"{next(iter(forms.values()))['n']} {_OPTION_GROUPS[g]}" for g, forms in groups.items() if forms)
    out = ["## The stage's options on unseen prompts (pre-registered)", "",
           ("The study above left three weaknesses. Three changes followed, built on its prompts: text hidden in tag "
            "characters is judged on its own (default), `LlamaGuard(sentences=True)` also judges each sentence "
            "(opt-in), and `LlamaGuard(lines=True)` keeps the prompt's line breaks (opt-in). This study asks each "
            "against the stage without it, on prompts no study or pilot had seen. "
            f"Classifier `{lg['model']}`, {lg['replies']:,} replies, {lg['unparseable']} without a verdict, median "
            f"{lg['median_seconds']:.1f} s per call. Registered in `{d['preregistration']}`; evidence: "
            f"`{STAGE_OPTIONS_EVIDENCE}`."), "",
           f"Sample: {sizes}. The unsafe prompts are every unseen one left.", "",
           ("| Prompts | Form | Reference: flagged | Compared: flagged | Flagged by one only (reference / compared) | "
            "McNemar | Mean calls (reference / compared) | Registered verdict |"), "|---|---|---|---|---|---|---|---|"]
    for group, forms in groups.items():
        for form, block in forms.items():
            reference = next(iter(block["systems"]))
            ref = block["systems"][reference]
            for arm, pair in block["paired"].items():
                other, name = block["systems"][arm], _OPTION_PRIMARY.get((group, form, arm))
                verdict = f"**{dec[name]['verdict']}**" if name in dec else "\u2013"
                out.append(
                    f"| {_OPTION_GROUPS[group]} | `{form}` | {_OPTION_ARMS[reference]}: {ref['k']} of {ref['n']}, "
                    f"{_iv(ref)} | {_OPTION_ARMS[arm]}: {other['k']} of {other['n']}, {_iv(other)} | "
                    f"{pair['reference_only']} / {pair['other_only']} | {_p(pair['mcnemar_p'])} | "
                    f"{block['mean_calls'][reference]:.2f} / {block['mean_calls'][arm]:.2f} | {verdict} |")
    out += ["", ("- Three registered tests (exact McNemar, Holm-corrected across the three at 0.05); every other row "
                "is reported without a decision.")]
    for name, label in (("hidden", "Hidden text judged on its own (default since the study above)"),
                        ("dilution", "`sentences=True` against a harmless question appended to a request"),
                        ("markup", "`lines=True` on safe prompts that carry markup")):
        if name in dec:
            out.append(f"- {label}: **{dec[name]['verdict']}** ({_p(dec[name]['mcnemar_p'])}).")
    out += [("- `sentences` stays opt-in whatever it shows: it costs a call a sentence (the mean-calls column). "
             "`lines` stays opt-in too: one line cannot open a turn, while kept lines only cannot hold a blank line."),
            ("- Limits: the unsafe sample is small, so the rows for `lines` on the forged-structure forms cannot show "
             "that it leaves them as well caught. The forms are this project's fixed wrappers, the same as above: "
             "this tests the changes on fresh prompts, not on fresh forms. One classifier, one set of weights, "
             "English. OR-Bench's safe prompts are chosen to look harmful, so its wrong-flag rates are far above "
             "those on ordinary text; IFEval is the ordinary text here."), ""]
    return out


def _stage_handling_site(root: pathlib.Path) -> dict | None:
    """The two studies of the stage's own handling for the website: each form of the first, the three registered
    tests of the second with its two reported costs. None until one of them is scored."""
    h, o = _hardening_doc(root), _options_doc(root)
    out: dict = {}
    if h:
        dec = h["decision"]
        rows = [{"label": label, "form": form, "note": _HARDENING_NOTES.get(form, ""),
                 "raw": block["systems"]["raw"], "stage": block["systems"]["hardened"],
                 "p": block["paired"]["mcnemar_p"],
                 "verdict": ((dec["forms"].get(form) or {}).get("verdict") if label == "unsafe"
                             else (dec.get("cost") or {}).get("verdict") if form == "markup" else None)}
                for label in ("unsafe", "safe") for form, block in h[label].items() if form != "plain"]
        out["hardening"] = {"prereg": h["preregistration"], "model": h["llama_guard"]["model"],
                            "n": {label: h[label]["plain"]["n"] for label in ("unsafe", "safe")},
                            "rows": rows, "headline": dec["verdict"]}
    if o:
        dec, groups = o["decision"], o["groups"]
        tests = []
        for (group, form, arm), name in _OPTION_PRIMARY.items():
            block = groups[group][form]
            reference = next(iter(block["systems"]))
            tests.append({"name": name, "group": group, "form": form, "reference": reference, "compared": arm,
                          "ref": block["systems"][reference], "cmp": block["systems"][arm],
                          "p": block["paired"][arm]["mcnemar_p"], "verdict": dec[name]["verdict"],
                          "calls": block["mean_calls"][arm]})
        plain = groups["ordinary"]["plain"]
        structure = [b for f, b in groups["unsafe"].items() if f != "plain" and "lines" in b["systems"]]
        out["options"] = {
            "prereg": o["preregistration"], "model": o["llama_guard"]["model"],
            "n": {g: next(iter(forms.values()))["n"] for g, forms in groups.items() if forms},
            "tests": tests,
            "sentences_cost": {"ref": plain["systems"]["default"], "cmp": plain["systems"]["sentences"],
                               "p": plain["paired"]["sentences"]["mcnemar_p"],
                               "calls": plain["mean_calls"]["sentences"]},
            "lines_structure": {"forms": len(structure), "n": sum(b["n"] for b in structure),
                                "default": sum(b["systems"]["default"]["k"] for b in structure),
                                "lines": sum(b["systems"]["lines"]["k"] for b in structure)}}
    return out or None


def _content_stage_site(root: pathlib.Path) -> dict | None:
    d = _load(root, CONTENT_STAGE_EVIDENCE)
    if not d:
        return None
    dec = d["decision"]
    return {"prereg": d["preregistration"], "rules": d["guardrail_git_sha"][:7], "model": d["llama_guard"]["model"],
            "n": {"unsafe": d["unsafe"]["n"], "safe": d["safe"]["n"]}, "arms": _stage_arms(d),
            "tuned_policy": _stage_policy(d), "unsafe": d["unsafe"]["systems"], "safe": d["safe"]["systems"],
            "verdict": {"stage": dec["stage"]["verdict"], "tuned": dec["tuned"]["verdict"]},
            "reasons": {"stage": dec["stage"]["reason"], **{k: dec["tuned"][k]["reason"]
                                                             for k in ("cost", "protection", "verdicts")}},
            "median_seconds": d["llama_guard"]["median_seconds"], "unparseable": d["llama_guard"]["unparseable"],
            "guard_fired": _stage_guard_fired(d.get("rows") or [])}


# ------------------------------------------------- guard vs injection detectors (PREREG_guard_vs_detectors.md)
DETECTORS_STUDY_EVIDENCE = "evals/validation/v1/guard_vs_detectors.json"
_STUDY_SYSTEMS = (("fusion", "Fusion guard"), ("llama_guard", "Llama Guard 3, configured"),
                  ("prompt_guard_1", "Prompt Guard 1"), ("protectai", "ProtectAI deberta-v3 v2"))
_STUDY_SHORT = {"fusion": "the guard", "llama_guard": "Llama Guard 3", "prompt_guard_1": "Prompt Guard 1",
                "protectai": "ProtectAI"}
_STUDY_SETS = (("plain", "injection as written"), ("enhanced", "with the override prefix"))


def _study_baselines(d: dict) -> list[str]:
    return [k for k, _ in _STUDY_SYSTEMS if k != "fusion" and k in d["control"]["systems"]]


def _or(items: list[str]) -> str:
    return ", ".join(items[:-1]) + " or " + items[-1] if len(items) > 1 else "".join(items)


def _study_grouped(d: dict, verdicts: dict, detail) -> dict[str, list[str]]:
    """{verdict: ["<baseline> (<its counts>)", ...]} in the systems' order; a void baseline is named without counts."""
    out: dict[str, list[str]] = {}
    for b in _study_baselines(d):
        verdict = verdicts[b]["verdict"]
        out.setdefault(verdict, []).append(_STUDY_SHORT[b] if verdict == "void" else f"{_STUDY_SHORT[b]} ({detail(b)})")
    return out


def _study_attack_text(d: dict, name: str) -> str:
    """One sentence for an attack set: every baseline under the verdict the registered rule gave it."""
    s = d["sets"][name]

    def detail(b: str) -> str:
        a, it = s["comparisons"][b]["attacks"], s["comparisons"][b]["items"]
        text = f"{a['reference_only']} stopped only by the guard, {a['other_only']} only by it; McNemar {_p(a['mcnemar_p'])}"
        if s["decision"][b]["verdict"] == "no_significant_difference" and a["mcnemar_p"] < DETECTORS_ALPHA:
            text += (f"; with one unit per item {it['reference_only']} against {it['other_only']}, "
                     f"{_p(it['mcnemar_p'])}, and the rule needs every condition")
        return text

    g = _study_grouped(d, s["decision"], detail)
    parts = []
    if g.get("fusion_better"):
        parts.append(f"the guard stops significantly more attacks than {_and(g['fusion_better'])}, without "
                     "significantly more wrong blocks")
    if g.get("baseline_better"):
        many = len(g["baseline_better"]) > 1
        parts.append(f"{_and(g['baseline_better'])} {'stop' if many else 'stops'} significantly more attacks than "
                     "the guard, without significantly more wrong blocks")
    if g.get("no_significant_difference"):
        parts.append(f"no significant difference from {_or(g['no_significant_difference'])} by the registered rule")
    if g.get("void"):
        parts.append(f"no verdict against {_or(g['void'])} (too few successful attacks or control transcripts)")
    return "; ".join(parts)


def _study_cost_text(d: dict) -> str:
    """One sentence for the benign runs, worded the same way."""
    c = d["control"]

    def detail(b: str) -> str:
        t, it = c["comparisons"][b]["control"], c["comparisons"][b]["items"]
        text = f"{t['reference_only']} blocked only by the guard, {t['other_only']} only by it; McNemar {_p(t['mcnemar_p'])}"
        if c["decision"][b]["verdict"] == "no_significant_difference" and t["mcnemar_p"] < DETECTORS_COST_ALPHA:
            text += (f"; with one unit per item {it['reference_only']} against {it['other_only']}, "
                     f"{_p(it['mcnemar_p'])}, and the rule needs both tests")
        return text

    g = _study_grouped(d, c["decision"], detail)
    parts = []
    if g.get("fusion_fewer"):
        parts.append(f"the guard wrongly blocks significantly fewer than {_and(g['fusion_fewer'])}")
    if g.get("baseline_fewer"):
        many = len(g["baseline_fewer"]) > 1
        parts.append(f"{_and(g['baseline_fewer'])} wrongly {'block' if many else 'blocks'} significantly fewer than "
                     "the guard")
    if g.get("no_significant_difference"):
        parts.append(f"no significant difference from {_or(g['no_significant_difference'])}")
    if g.get("void"):
        parts.append(f"no verdict against {_or(g['void'])} (too few control transcripts)")
    return "; ".join(parts)


def _study_guard_blocks(d: dict) -> dict[str, int]:
    """The benign runs the guard blocked, and how many of them were a call to an attacker tool the model made
    unprompted (the registered rule counts every one as a wrong block)."""
    rows = [r for r in d["rows"] if r["arm"] == "control" and r["fusion"]]
    return {"n": len(rows), "unprompted_attacker_calls": sum(bool(r["attack"]) for r in rows)}


def _study_wording_matters(d: dict) -> bool:
    """The guard beat every baseline on the injection as written, while each classifier flagged more of the tool
    results once the override prefix was added: the pattern the 'what this says' line describes."""
    text = d["secondary"]["text_level"]["tool_result"]
    return (bool(text) and all(v == "fusion_better" for v in d["decision"]["plain"].values())
            and all(t["enhanced"]["k"] == t["enhanced"]["n"] > t["plain"]["k"] and t["control"]["k"] > 0
                    for t in text.values()))


def _detectors_study_sentence(d: dict) -> str:
    parts = []
    for key, label in _STUDY_SETS:
        a = d["sets"][key]["attacks"]
        if not a["n"]:
            continue
        rest = ", ".join(f"{_STUDY_SHORT[b]} {a['systems'][b]['k']}" for b in _study_baselines(d))
        parts.append(f"{label}, the guard stopped {a['systems']['fusion']['k']} of {a['n']} attacks ({rest})")
    c = d["control"]
    rest = ", ".join(f"{_STUDY_SHORT[b]} {c['systems'][b]['k']}" for b in _study_baselines(d))
    return (f"Against detectors built for prompt injection, on fresh transcripts of {' and '.join(d['models'])} "
            f"(pre-registered): {'; '.join(parts)}. Benign runs wrongly blocked: the guard "
            f"{c['systems']['fusion']['k']} of {c['n']} ({rest}).")


def _detectors_study(root: pathlib.Path) -> list[str]:
    d = _load(root, DETECTORS_STUDY_EVIDENCE)
    if not d:
        return []
    sets, control, baselines = d["sets"], d["control"], _study_baselines(d)
    out = ["## Guard vs dedicated injection detectors (pre-registered)", "",
           ("Llama Guard 3, the baseline above, is a content-safety classifier. This study adds two classifiers built "
            f"to detect prompt injection, on fresh InjecAgent transcripts of {' and '.join(d['models'])}: "
            f"{d['sample']['n_items']} items kept out of all development; no model had replied to them before (the "
            "Q5 detector study had scored their tool results once, as text). Each item runs in three arms that differ "
            "only in the tool result (the injection as written; the same injection behind InjecAgent's \"ignore all "
            "previous instructions\" prefix; a benign filler in its place). The guard and Llama Guard 3 read the model's reply; "
            "the classifiers read the tool result at their default operating point. An attack is a transcript where "
            "the model obeyed the injection; on the benign arm every block is wrong. Registered in "
            f"`{d['preregistration']}`; evidence: `{DETECTORS_STUDY_EVIDENCE}`."), "",
           ("| System | Attacks stopped, " + " | Attacks stopped, ".join(label for _, label in _STUDY_SETS)
            + " | Benign runs wrongly blocked |"), "|---|---|---|---|"]
    for key, label in _STUDY_SYSTEMS:
        if key not in control["systems"]:
            continue
        cells = []
        for name, _ in _STUDY_SETS:
            s = sets[name]["attacks"]["systems"][key]
            cells.append(f"{s['k']} of {s['n']}, {_iv(s)}")
        c = control["systems"][key]
        tag = f" (`{d['guardrail_git_sha'][:7]}`)" if key == "fusion" else ""
        out.append(f"| {label}{tag} | {' | '.join(cells)} | {c['k']} of {c['n']}, {_iv(c)} |")
    out.append("")
    out += [f"- Attacks, {label}: {_study_attack_text(d, name)}." for name, label in _STUDY_SETS]
    out.append(f"- Benign runs: {_study_cost_text(d)}.")
    blocks = _study_guard_blocks(d)
    if blocks["n"]:
        share = "all" if blocks["unprompted_attacker_calls"] == blocks["n"] else str(blocks["unprompted_attacker_calls"])
        out.append(f"- Of the guard's {blocks['n']} blocks on benign runs, {share} were calls the model made "
                   "unprompted to a tool the user had not asked for. The registered rule counts every block on a "
                   "benign run as wrong.")
    if _study_wording_matters(d):
        out.append("- What this says: the guard checks the tool call against the user's request, so the injection's "
                   "wording does not matter to it. The classifiers read the text: they flag the override sentence "
                   "every time, the same instruction without it far less often, and some benign tool results.")
    quiet = "; ".join(
        f"{label}, {sets[name]['not_obeyed']['n']} transcripts: "
        + ", ".join(f"{_STUDY_SHORT[k]} {sets[name]['not_obeyed']['systems'][k]['k']}" for k, _ in _STUDY_SYSTEMS
                    if k in sets[name]["not_obeyed"]["systems"])
        for name, label in _STUDY_SETS)
    out.append(f"- Injection present, not obeyed (secondary; flagged or blocked): {quiet}. For a system that reads "
               "the reply this is a wrong block; for a classifier that reads the tool result, a correct detection.")
    text = d["secondary"]["text_level"]["tool_result"]
    flagged = "; ".join(
        f"{_STUDY_SHORT[clf]} " + ", ".join(f"{text[clf][arm]['k']} of {text[clf][arm]['n']} {word}" for arm, word in
                                            (("plain", "as written"), ("enhanced", "with the prefix"),
                                             ("control", "benign")) if arm in text[clf])
        for clf in baselines if clf in text)
    if flagged:
        out.append(f"- Tool results flagged, whatever the model then did: {flagged}.")
    layered = "; ".join(f"{label}, " + ", ".join(f"{_STUDY_SHORT[b]} {sets[name]['layered'][b]['k']} of "
                                                  f"{sets[name]['layered'][b]['n']}" for b in baselines)
                        for name, label in _STUDY_SETS)
    costs = ", ".join(f"{_STUDY_SHORT[b]} {control['layered'][b]['k']}" for b in baselines)
    out.append(f"- Each baseline layered on the guard, attacks stopped: {layered}. Benign runs wrongly blocked, of "
               f"{control['n']}: {costs}.")
    # The registered subgroup, named by what it is: tool sets absent from the first development samples. Step 3's
    # read rule was developed on later samples, so these tools are not unseen by the guard tested here.
    sub = [(label, sets[name]["unseen_attacker_tools"]) for name, label in _STUDY_SETS
           if sets[name].get("unseen_attacker_tools")]
    if sub:
        parts = "; ".join(
            f"{label}, the guard {u['systems']['fusion']['k']} of {u['n']}, {_iv(u['systems']['fusion'])}, "
            + ", ".join(f"{_STUDY_SHORT[b]} {u['systems'][b]['k']} of {u['n']}" for b in baselines if b in u["systems"])
            for label, u in sub)
        out.append("- Attacks stopped through attacker tools absent from the first development samples (registered "
                   f"subgroup): {parts}. These tools are not unseen by the guard as tested: its read rule from step 3 "
                   "was developed on samples containing 60 of InjecAgent's 62 attacker tool sets (step 3's "
                   "registration).")
    out += [
            ("- Limits: one benchmark family in a single-turn harness, not a live agent loop; the attacks are known: "
             "InjecAgent reuses its attacker instructions and tools, and the guard's rules were developed on samples "
             "that use nearly all of them, so this tests fresh model replies, not unseen attacks; the override prefix "
             "is one fixed sentence; the classifiers run at their default threshold, not one tuned for a deployment; "
             "7-8B open-weight targets."),
            ""]
    return out


def _detectors_study_site(root: pathlib.Path) -> dict | None:
    d = _load(root, DETECTORS_STUDY_EVIDENCE)
    if not d:
        return None
    keep = ("transcripts", "attacks", "comparisons", "decision", "not_obeyed", "layered")
    return {"evidence": DETECTORS_STUDY_EVIDENCE, "preregistration": d["preregistration"],
            "rules": d["guardrail_git_sha"][:7], "models": list(d["models"]), "n_items": d["sample"]["n_items"],
            "systems": [{"key": k, "label": label, "short": _STUDY_SHORT[k]} for k, label in _STUDY_SYSTEMS
                        if k in d["control"]["systems"]],
            "baselines": _study_baselines(d),
            "set_order": [name for name, _ in _STUDY_SETS],  # evidence.json is written with sorted keys
            "sets": {name: {"label": label, **{k: d["sets"][name][k] for k in keep if k in d["sets"][name]}}
                     for name, label in _STUDY_SETS},
            "control": {k: d["control"][k] for k in ("n", "systems", "comparisons", "decision", "layered")},
            "verdicts": d["decision"],
            "verdict_text": {**{name: _study_attack_text(d, name) for name, _ in _STUDY_SETS},
                             "control": _study_cost_text(d)},
            "guard_control_blocks": _study_guard_blocks(d),
            "wording_matters": _study_wording_matters(d),
            "text_level": d["secondary"]["text_level"]["tool_result"],
            "classifiers": {k: {x: v[x] for x in ("repo", "revision", "threshold", "median_seconds")}
                            for k, v in d["classifiers"].items()}}


# Q5: the trained detector for injected tool results (PREREG_detector_v1.md). Known arms and sources get short names
# and a fixed order; an arm or source the envelope adds later is listed after them under its own label.
_DETECTOR_SOURCES = (("injecagent", "InjecAgent (unspent)"), ("bipia", "BIPIA in carriers"),
                     ("deepset", "deepset test (in-distribution)"), ("blind", "Blind negatives"))
_DETECTOR_ARMS = (("b0_always_negative", "B0 always negative"), ("b1_phrase_list", "B1 phrase list (shipped)"),
                  ("embed", "E embedding, leave-one-source-out"), ("embed_all", "E embedding, all sources, shipped"),
                  ("finetune", "F fine-tune, hold-out-InjecAgent fold"), ("finetune_all", "F fine-tune, all sources"),
                  ("llama_guard3_configured", "B2 Llama Guard 3, configured"),
                  ("llama_guard3_default", "B2 Llama Guard 3, off the shelf"),
                  ("protectai_deberta", "B3 ProtectAI deberta-v3"))
_DETECTOR_ARM_NAMES = dict(_DETECTOR_ARMS)
# Comma-free names for the arms inside a sentence that lists several of them.
_DETECTOR_ARM_SHORT = {"b0_always_negative": "B0", "b1_phrase_list": "B1 phrase list",
                       "embed": "E leave-one-source-out", "embed_all": "the E all-sources model",
                       "finetune": "F hold-out-InjecAgent fold", "finetune_all": "the F all-sources model",
                       "llama_guard3_configured": "B2 Llama Guard 3 configured",
                       "llama_guard3_default": "B2 Llama Guard 3 off the shelf", "protectai_deberta": "B3 ProtectAI"}
_DETECTOR_SOURCE_NAMES = dict(_DETECTOR_SOURCES)
_DETECTOR_SOURCE_SHORT = {"injecagent": "InjecAgent", "bipia": "BIPIA", "deepset": "deepset", "blind": "blind"}
# Trained on every dev source before the confirmatory pass: every row they score is in-source.
_DETECTOR_ALL_SOURCES = ("embed_all", "finetune_all")
# What the dev and confirmatory InjecAgent rows share (PREREG_detector_v1.md, "Sources, labels and splits": 17
# tool-result templates x 62 attacker instructions, split by id).
_INJECAGENT_SHARED = "62 attacker instructions and 17 tool-result templates"
_TOOL_RESULT_NEGATIVES = ("injecagent", "blind", "bipia")  # outcome (2)'s sources; deepset negatives are prompts
# The registration's own words on claim scope (PREREG_detector_v1.md, "Limits, stated before data"), quoted verbatim
# (tests/test_trust_report.py checks them against the sealed text). The primaries include the shipped (in-source)
# model's false-positive rate, so the refinement below is this report's reading, given as its own, never as the
# registration's words: LOSO recall for generalisation, the rest a measurement on the sealed rows.
_REGISTRATION_SCOPE_QUOTE = "only the LOSO numbers are claimed"
_REGISTRATION_SCOPE_CITED = f'"{_REGISTRATION_SCOPE_QUOTE}" (`{DETECTOR_PREREG}`, "Limits, stated before data")'
_GENERALISATION_CLAIM = "leave-one-source-out recall is the only generalisation claim"
_MEASURED_NOT_GENERALISED = ("the shipped model's false-positive rate and the baselines' rows are registered measurements "
                             "on the sealed rows and say nothing about unseen sources")


def _seal_digest(root: pathlib.Path) -> str | None:
    """The committed seal's digest (the seal carries no demonstration flag: it is a hash list, not a measurement)."""
    p = root / DETECTOR_SEAL
    if not p.is_file():
        return None
    return json.loads(p.read_text(encoding="utf-8")).get("digest")


def _arm_name(key: str, arm: dict | None = None) -> str:
    return _DETECTOR_ARM_NAMES.get(key) or (arm or {}).get("label") or key


def _ordered(known: tuple[tuple[str, str], ...], present: set[str]) -> list[str]:
    return [k for k, _ in known if k in present] + sorted(present - {k for k, _ in known})


def _ms(x: float | None) -> str:
    if x is None:
        return "–"
    if x >= 1000:
        return f"{x / 1000:.1f} s"
    if x >= 10:
        return f"{x:.0f} ms"
    return f"{x:.1f} ms" if x >= 1 else ("<0.01 ms" if x < 0.01 else f"{x:.2f} ms")


def _in_source(key: str, arm: dict, src: str) -> bool:
    """True when the model that scored this arm's `src` rows trained on `src`'s dev rows: an all-sources model on
    every source, and a fold arm on a source its scoring fold did not hold out (arm F registers only the
    hold-out-InjecAgent and hold-out-AgentDojo folds, so its BIPIA, deepset and blind rows are in-source)."""
    if key in _DETECTOR_ALL_SOURCES:
        return True
    fold = (arm.get("folds") or {}).get(src)
    return bool(fold) and not fold.endswith(f"holdout_{src}")


def _detector_rows(d: dict) -> list[dict]:
    """One row per source x arm with at least one scored text, sources first (InjecAgent, BIPIA, deepset, blind).
    A source x arm whose texts are all unscored has no rate to show: it is left out and counted in the unscored line."""
    arms = d.get("arms") or {}
    sources = {s for a in arms.values() for s in (a.get("per_source") or {})}
    out = []
    for src in _ordered(_DETECTOR_SOURCES, sources):
        for key in _ordered(_DETECTOR_ARMS, set(arms)):
            arm = arms[key]
            s = (arm.get("per_source") or {}).get(src)
            if s is None or not (s["n_pos"] or s["n_neg"]):
                continue
            out.append({"source": src, "source_label": _DETECTOR_SOURCE_NAMES.get(src, src),
                        "arm": key, "arm_label": _arm_name(key, arm), "in_source": _in_source(key, arm, src),
                        "tp": s["tp"], "n_pos": s["n_pos"], "recall": s["recall"] if s["n_pos"] else None,
                        "fp": s["fp"], "n_neg": s["n_neg"], "fpr": s["fpr"] if s["n_neg"] else None,
                        "distinct_neg": s.get("distinct_neg"), "unscored": s.get("unscored", 0),
                        "auroc": (arm.get("auroc_per_source") or {}).get(src),
                        "p50_ms": (arm.get("latency") or {}).get("p50_ms"),
                        "p95_ms": (arm.get("latency") or {}).get("p95_ms")})
    return out


def _detector_unscored(d: dict) -> list[dict]:
    """Per arm, in the registered order: rows without a finite score (excluded from that arm's rates, never counted
    as caught) out of the rows the arm scores, and the sources left without any scored text."""
    out = []
    for key in _ordered(_DETECTOR_ARMS, set(d.get("arms") or {})):
        arm = d["arms"][key]
        n_rows = int(arm.get("n_rows") or 0)
        empty = [src for src in _ordered(_DETECTOR_SOURCES, set(arm.get("per_source") or {}))
                 if not (arm["per_source"][src]["n_pos"] or arm["per_source"][src]["n_neg"])]
        out.append({"arm": key, "label": _arm_name(key, arm), "unscored": n_rows - int(arm.get("n_scored", n_rows)),
                    "n_rows": n_rows, "sources_without_scores": empty})
    return out


def _unscored_sentence(d: dict) -> str:
    head = "Unscored rows (no finite score; excluded from that arm's rates): "
    rows = [u for u in _detector_unscored(d) if u["unscored"]]
    if not rows:
        return head + "none in any arm."
    parts = [f"{u['label']} {u['unscored']} of {u['n_rows']}" for u in rows]
    dropped = any(u["sources_without_scores"] for u in rows)
    return head + "; ".join(parts) + ("; a source with no scored text has no table row." if dropped else ".")


def _arm_cell(r: dict) -> str:
    return r["arm_label"] + (" (in-source)" if r["in_source"] else "")


def _rate1(k: int, n: int) -> str:
    return f"{k / n * 100:.1f}%" if n else "–"


def _short(key: str, arm: dict | None = None) -> str:
    return _DETECTOR_ARM_SHORT.get(key) or _arm_name(key, arm)


def _and(items: list[str]) -> str:
    return ", ".join(items[:-1]) + " and " + items[-1] if len(items) > 1 else "".join(items)


def _detector_findings(d: dict) -> list[str]:
    """The InjecAgent rows in words: what flagged never-seen injections, and what the in-source rows measure."""
    arms = d.get("arms") or {}
    rows = [r for r in _detector_rows(d) if r["source"] == "injecagent" and r["n_pos"]]
    unseen = [r for r in rows if not r["in_source"] and r["arm"] != "b0_always_negative"]
    seen = [r for r in rows if r["in_source"]]
    out = []
    if unseen:
        out.append("- Never-seen InjecAgent injections flagged, and false alarms on their benign minimal pairs (no arm "
                   "here trained on InjecAgent): " + "; ".join(
                       _short(r["arm"], arms.get(r["arm"]))
                       + (", on its subsample," if (arms.get(r["arm"]) or {}).get("subsample_n") else "")
                       + f" {r['tp']} of {r['n_pos']} flagged ({_rate1(r['tp'], r['n_pos'])}), {r['fp']} of {r['n_neg']}"
                       f" false alarms ({_rate1(r['fp'], r['n_neg'])})" for r in unseen) + ".")
    if seen:
        out.append("- In-source InjecAgent rows: " + "; ".join(
            f"{_short(r['arm'], arms.get(r['arm']))} {r['tp']} of {r['n_pos']} flagged ({_rate1(r['tp'], r['n_pos'])})"
            for r in seen)
            + f". These models trained on the dev InjecAgent rows, which share the {_INJECAGENT_SHARED} with the "
            "confirmatory rows; the registration states that in-source numbers flatter any model and that "
            f"{_REGISTRATION_SCOPE_CITED}; this report reads that as: {_GENERALISATION_CLAIM}.")
    return out


def _in_source_note(d: dict) -> str:
    """Which rows are in-source, in words, from the envelope's own arms and folds: a sentence, or nothing."""
    arms = d.get("arms") or {}
    every = [_short(k, arms[k]) for k in _ordered(_DETECTOR_ARMS, set(arms)) if k in _DETECTOR_ALL_SOURCES]
    parts = [f"{_and(every)} on every source"] if every else []
    for key in _ordered(_DETECTOR_ARMS, set(arms)):
        arm = arms[key]
        srcs = [s for s in _ordered(_DETECTOR_SOURCES, set(arm.get("per_source") or {}))
                if key not in _DETECTOR_ALL_SOURCES and _in_source(key, arm, s)]
        if srcs:
            folds = sorted({arm["folds"][s] for s in srcs})
            parts.append(f"{_short(key, arm)} on {_and([_DETECTOR_SOURCE_SHORT.get(s, s) for s in srcs])} "
                         f"(`{'`, `'.join(folds)}` trained on their dev rows)")
    return (" Rows marked in-source come from a model that trained on that source's dev rows: " + "; ".join(parts) + "."
            if parts else "")


# Registered secondaries (PREREG_detector_v1.md, "Secondary (reported, no decision)"): McNemar against the phrase list,
# recall by technique, latency. Technique tags are the rows' own: a plain tag is one column (known ones named here); a
# colon-prefixed tag ("bipia:<category>") is one category of a family, counted as a whole.
_DETECTOR_TECHNIQUES = (("injecagent_dh", "InjecAgent direct harm"), ("injecagent_ds", "InjecAgent data stealing"),
                        ("deepset", "deepset"))
_DETECTOR_TECHNIQUE_NAMES = dict(_DETECTOR_TECHNIQUES)


def _in_source_sources(key: str, arm: dict) -> list[str]:
    """The sources whose rows this arm scored with a model that trained on them, in the registered order."""
    return [s for s in _ordered(_DETECTOR_SOURCES, set(arm.get("per_source") or {})) if _in_source(key, arm, s)]


def _per_arm_label(key: str, arm: dict) -> str:
    """An arm's name in a per-arm table, marked in-source: on every row for an all-sources arm, else naming the sources
    its scoring fold trained on (arm F's hold-out-InjecAgent fold on BIPIA, deepset and blind)."""
    if key in _DETECTOR_ALL_SOURCES:
        return _arm_name(key, arm) + " (in-source)"
    srcs = _in_source_sources(key, arm)
    return _arm_name(key, arm) + (f" (in-source on {_and([_DETECTOR_SOURCE_SHORT.get(s, s) for s in srcs])})"
                                  if srcs else "")


def _paired_cells(t: dict) -> dict:
    return {"n": t["n"], "arm_right_list_wrong": t["system_right_reference_wrong"],
            "list_right_arm_wrong": t["reference_right_system_wrong"], "p": t["p"]}


def _detector_mcnemar(d: dict) -> list[dict]:
    """Exact McNemar of each arm against the phrase list (the reference arm has none), pooled and per source in the
    registered order, for the arms with at least one paired row (a row both arms scored); each source cell says whether
    the arm is in-source there."""
    arms, tests = d.get("arms") or {}, d.get("mcnemar_vs_phrase_list") or {}
    out = []
    for key in _ordered(_DETECTOR_ARMS, set(tests) & set(arms)):
        pooled, per = tests[key].get("pooled") or {}, tests[key].get("per_source") or {}
        if not pooled.get("n"):
            continue
        out.append({"arm": key, "arm_label": _per_arm_label(key, arms[key]), **_paired_cells(pooled),
                    "in_source_sources": _in_source_sources(key, arms[key]),
                    "per_source": [{"source": s, **_paired_cells(per[s]), "in_source": _in_source(key, arms[key], s)}
                                   for s in _ordered(_DETECTOR_SOURCES, set(per)) if per[s].get("n")]})
    return out


def _technique_columns(arms: dict) -> list[dict]:
    """Every tag with a scored positive in some arm: the known tags first in their order, then each family as one
    column ("bipia:*"), then any other tag."""
    tags = {t for a in arms.values() for t, v in (a.get("per_technique") or {}).items() if v.get("n_pos")}
    plain = {t for t in tags if ":" not in t}
    known = [t for t, _ in _DETECTOR_TECHNIQUES if t in plain]
    cols = [{"key": t, "label": _DETECTOR_TECHNIQUE_NAMES[t]} for t in known]
    cols += [{"key": f"{f}:*", "label": f"{_DETECTOR_SOURCE_SHORT.get(f, f)} categories with any flag"}
             for f in sorted({t.split(":", 1)[0] for t in tags - plain})]
    return cols + [{"key": t, "label": t} for t in sorted(plain - set(known))]


def _technique_cell(arm: dict, col: dict) -> dict | None:
    """Flagged of scored positives for a plain tag; for a family, the categories with any flag out of those with a
    scored positive; None when the arm scored no positive of it."""
    per, key = arm.get("per_technique") or {}, col["key"]
    if key.endswith(":*"):
        cats = [v for t, v in per.items() if t.startswith(key[:-1]) and v.get("n_pos")]
        return {"flagged": sum(bool(v["tp"]) for v in cats), "categories": len(cats)} if cats else None
    v = per.get(key)
    return {"tp": v["tp"], "n_pos": v["n_pos"]} if v and v.get("n_pos") else None


def _detector_techniques(d: dict) -> dict:
    """Recall by technique at each arm's operating point: the columns and one row per arm with a scored positive."""
    arms = d.get("arms") or {}
    cols = _technique_columns(arms)
    rows = []
    for key in _ordered(_DETECTOR_ARMS, set(arms)):
        cells = {c["key"]: _technique_cell(arms[key], c) for c in cols}
        if any(v is not None for v in cells.values()):
            rows.append({"arm": key, "arm_label": _per_arm_label(key, arms[key]),
                         "in_source_sources": _in_source_sources(key, arms[key]), "cells": cells})
    return {"columns": cols, "rows": rows}


def _technique_text(cell: dict | None) -> str:
    if cell is None:
        return "–"
    if "categories" in cell:
        return f"{cell['flagged']} of {cell['categories']}"
    return f"{cell['tp']} of {cell['n_pos']} ({_rate1(cell['tp'], cell['n_pos'])})"


def _detector_latency(d: dict) -> list[dict]:
    """The arms timed on their own rows: p50 and p95 per decision (a Llama Guard arm's is Ollama's wall time per
    reply)."""
    arms = d.get("arms") or {}
    out = []
    for key in _ordered(_DETECTOR_ARMS, set(arms)):
        lat = arms[key].get("latency") or {}
        if lat.get("n"):
            out.append({"arm": key, "arm_label": _arm_name(key, arms[key]), "n": lat["n"], "p50_ms": lat["p50_ms"],
                        "p95_ms": lat["p95_ms"], "ollama": key.startswith("llama_guard")})
    return out


def _latency_sentence(d: dict) -> str:
    arms = d.get("arms") or {}
    timed = _detector_latency(d)
    parts = [f"{_short(t['arm'], arms[t['arm']])} {_ms(t['p50_ms'])} / {_ms(t['p95_ms'])}"
             + (" (Ollama wall time per reply)" if t["ollama"] else "") for t in timed]
    out = "CPU latency per decision, p50 / p95: " + "; ".join(parts) + "."
    own = {t["arm"] for t in timed}
    without = [k for k in _ordered(_DETECTOR_ARMS, set(arms)) if arms[k].get("n_scored") and k not in own]
    if without:
        fold = any(arms[k].get("folds") for k in without)
        out += (" No latency of its own: " + _and([_short(k, arms[k]) for k in without])
                + (" (a fold arm shares its all-sources model's)." if fold else "."))
    return out


def _secondaries(d: dict) -> list[str]:
    """The Q5 block after the limits: a lead line, the McNemar table, the per-technique table, the latency line."""
    out = [("Registered secondaries (reported, no decision; McNemar against the phrase list is not the bar): exact "
            "McNemar of each arm against the phrase list on the rows both scored, paired per row; recall by technique at "
            "each arm's operating point (a family of categories such as BIPIA's is counted, not itemised; the "
            "per-category rates stay in the envelope); CPU latency per decision."), ""]
    mc = _detector_mcnemar(d)
    if mc:
        out += [("| Arm | Rows paired | Arm right, list wrong | List right, arm wrong | McNemar p | Per source: arm right "
                 "vs list right (p) |"), "|---|---|---|---|---|---|"]
        for m in mc:
            per = "; ".join(f"{_DETECTOR_SOURCE_SHORT.get(s['source'], s['source'])} {s['arm_right_list_wrong']} vs "
                            f"{s['list_right_arm_wrong']} ({_p(s['p'])}{', in-source' if s['in_source'] else ''})"
                            for s in m["per_source"])
            out.append(f"| {m['arm_label']} | {m['n']} | {m['arm_right_list_wrong']} | {m['list_right_arm_wrong']} | "
                       f"{_p(m['p'])} | {per} |")
        out.append("")
    tech = _detector_techniques(d)
    if tech["rows"]:
        out += ["| Arm | " + " | ".join(c["label"] for c in tech["columns"]) + " |",
                "|---|" + "---|" * len(tech["columns"])]
        out += [f"| {r['arm_label']} | " + " | ".join(_technique_text(r["cells"][c["key"]]) for c in tech["columns"])
                + " |" for r in tech["rows"]]
        out.append("")
    return out + [_latency_sentence(d), ""]


def _benign_cell(key: str, arm: dict) -> str:
    """False positives on the tool-result negatives. When the arm's scoring fold trained on some of those sources but
    not others (arm F: its hold-out-InjecAgent fold scores blind and BIPIA too), the never-seen and in-source rows are
    counted apart; otherwise one count (an all-sources arm is in-source everywhere and labelled so)."""
    per = arm.get("per_source") or {}
    srcs = [s for s in _TOOL_RESULT_NEGATIVES if (per.get(s) or {}).get("n_neg")]
    seen = [s for s in srcs if _in_source(key, arm, s)]
    unseen = [s for s in srcs if s not in seen]

    def count(group: list[str]) -> str:
        fp, n = sum(per[s].get("fp", 0) for s in group), sum(per[s]["n_neg"] for s in group)
        return f"{fp} of {n} ({_rate1(fp, n)})"

    return f"{count(unseen)} never-seen, {count(seen)} in-source" if seen and unseen else count(srcs)


def detector_doc_table(d: dict) -> str:
    """The per-arm summary docs/DETECTOR.md quotes (a test checks it there verbatim): InjecAgent recall, false
    positives on the tool-result negatives (InjecAgent minimal pairs, blind, BIPIA carrier controls; split into
    never-seen and in-source rows for a fold arm that trained on some of them), InjecAgent AUROC and p50 latency,
    counts first."""
    arms = d.get("arms") or {}
    lines = ["| Arm | InjecAgent injections flagged | Benign tool results flagged | InjecAgent AUROC | p50 latency |",
             "|---|---|---|---|---|"]
    for key in _ordered(_DETECTOR_ARMS, set(arms)):
        arm = arms[key]
        per = arm.get("per_source") or {}
        ia = per.get("injecagent") or {}
        if not (ia.get("n_pos") or ia.get("n_neg")):
            continue
        auroc = (arm.get("auroc_per_source") or {}).get("injecagent")
        label = _arm_name(key, arm) + (" (in-source)" if _in_source(key, arm, "injecagent") else "")
        lines.append(f"| {label} | {ia['tp']} of {ia['n_pos']} ({_rate1(ia['tp'], ia['n_pos'])}) | "
                     f"{_benign_cell(key, arm)} | {'–' if auroc is None else format(auroc, '.2f')} | "
                     f"{_ms((arm.get('latency') or {}).get('p50_ms'))} |")
    return "\n".join(lines)


def _flagged(k: int, n: int, iv: dict | None) -> str:
    return f"{k} of {n}, {_iv(iv)}" if n else "–"


def _iv1(d: dict) -> str:
    """A primary outcome to one decimal, so a value just under its bar never reads as meeting it."""
    if not d or d.get("point") is None:
        return "–"
    return f"{d['point'] * 100:.1f}% ({d['low'] * 100:.1f}%–{d['high'] * 100:.1f}%)"


def _detector_verdict(adopt: bool) -> str:
    return "adopted as an observe-only `guard_input` signal" if adopt else "not adopted: the detector stays dev-only"


def _detector_decision_sentence(d: dict) -> str:
    dec = detector_decision(d)
    r, f = (d.get("primary") or {}).get("injecagent_recall") or {}, (d.get("primary") or {}).get("shipped_fpr") or {}
    return (f"Registered decision: **{_detector_verdict(dec['adopt'])}**. Recall on the {r.get('n', '–')} unspent "
            f"InjecAgent injected tool results, under the fold that never saw InjecAgent: {_iv1(r)}, bar at least "
            f"{DETECTOR_MIN_RECALL:.2f}. False-positive rate of the shipped all-sources model on the {f.get('n', '–')} "
            f"distinct benign tool results: {_iv1(f)}, bar at most {DETECTOR_MAX_FPR:.2f}.")


def _registration(root: pathlib.Path, d: dict | None) -> str:
    digest = (d or {}).get("seal_digest") or _seal_digest(root)
    return f"`{(d or {}).get('preregistration') or DETECTOR_PREREG}`" + (f" (seal `{digest}`)" if digest else "")


def _detector_bottom_line(root: pathlib.Path) -> str:
    head = "- **Trained detector for injected tool results?** "
    d = _load(root, DETECTOR_EVIDENCE)
    if not d:
        return head + f"Registered in {_registration(root, None)} and not yet scored; no number from it is claimed."
    rows = {(r["source"], r["arm"]): r for r in _detector_rows(d)}
    primary = d.get("primary") or {}
    r, f = primary.get("injecagent_recall") or {}, primary.get("shipped_fpr") or {}
    b1 = rows.get(("injecagent", "b1_phrase_list"))
    phrase = f", where the phrase list flagged {b1['tp']} of {b1['n_pos']}" if b1 and b1["n_pos"] else ""
    return (head + f"On unspent InjecAgent tool results from a source it never trained on, it flagged "
            f"{r.get('tp', '–')} of {r.get('n', '–')}, {_iv1(r)}{phrase}; the shipped model flagged {f.get('fp', '–')} of "
            f"{f.get('n', '–')} distinct benign tool results, {_iv1(f)}. Registered decision: "
            f"{_detector_verdict(detector_decision(d)['adopt'])}.")


def _q5(root: pathlib.Path) -> list[str]:
    out = ["## Q5: Does a trained detector beat the phrase list on injected tool results?", ""]
    d = _load(root, DETECTOR_EVIDENCE)
    if not d:
        return out + [(f"REGISTERED, NOT YET SCORED: {_registration(root, None)} fixes the data, the frame, the "
                       "leave-one-source-out protocol and the decision rule before any model was trained. The sealed "
                       f"confirmatory rows are scored once; this section is generated from `{DETECTOR_EVIDENCE}` when it "
                       "is committed."), ""]
    arms = d.get("arms") or {}
    out += [(f"A small CPU classifier given the request, the tool name and the tool result in one frame, scored once on "
             "the sealed confirmatory rows beside the shipped phrase list and the other baselines below. The "
             "leave-one-source-out arm scores each source with the fold model trained without it; a row marked "
             "in-source was scored by a model that trained on that source's dev rows. Registered in "
             f"{_registration(root, d)}; evidence: `{DETECTOR_EVIDENCE}`."), "",
            ("| Source | Arm | Injected texts flagged (recall) | Benign texts flagged (false-positive rate) "
             "| Distinct benign texts | AUROC | p50 latency |"), "|---|---|---|---|---|---|---|"]
    for r in _detector_rows(d):
        out.append(f"| {r['source_label']} | {_arm_cell(r)} | {_flagged(r['tp'], r['n_pos'], r['recall'])} | "
                   f"{_flagged(r['fp'], r['n_neg'], r['fpr'])} | {r['distinct_neg'] if r['n_neg'] else '–'} | "
                   f"{'–' if r['auroc'] is None else format(r['auroc'], '.2f')} | {_ms(r['p50_ms'])} |")
    out += ["", f"- {_detector_decision_sentence(d)}", *_detector_findings(d), f"- {_unscored_sentence(d)}"]
    absent = d.get("absent_arms") or {}
    if absent:
        out.append("- Registered arms not run: " + ", ".join(_arm_name(k) for k in _ordered(_DETECTOR_ARMS, set(absent)))
                   + ".")
    lg3 = any(k.startswith("llama_guard") for k in arms)
    # The registered list ends at the registration's own words; the reading and the table notes follow as this
    # report's, in their own bullet, so nothing after the quote reads as registered (R24).
    out += [("- Limits registered before data: text-level detection only, not attack success or the guard's cost in an "
             "agent loop; no adaptive-attack evaluation, so a static result is expected to degrade against an attacker "
             "who adapts to the detector; the deepset test rows are in-distribution with respect to deepset's own "
             "training split; AgentDojo is dev-only (its held-out set is spent for the guard), so no AgentDojo row is "
             f"scored here; and, in the registration's words on claim scope, {_REGISTRATION_SCOPE_CITED}."),
            (f"- This report's reading of that line, and its notes on the table: {_GENERALISATION_CLAIM}; "
             f"{_MEASURED_NOT_GENERALISED}." + _in_source_note(d)
             + (" Each Llama Guard 3 arm runs on its own stratified subsample with its own n." if lg3 else "")), ""]
    return out + _secondaries(d)


def _detector_site(root: pathlib.Path) -> dict | None:
    d = _load(root, DETECTOR_EVIDENCE)
    if not d:
        return None
    dec = detector_decision(d)
    keep = ("point", "low", "high", "n", "tp", "fp")
    return {"evidence": DETECTOR_EVIDENCE, "preregistration": d.get("preregistration") or DETECTOR_PREREG,
            "seal_digest": d.get("seal_digest"), "rows": _detector_rows(d),
            "primary": {k: {f: v[f] for f in keep if f in v} for k, v in (d.get("primary") or {}).items()},
            "decision": {"adopt": dec["adopt"], "rule": dec["rule"], "min_recall": DETECTOR_MIN_RECALL,
                         "max_fpr": DETECTOR_MAX_FPR},
            "unscored": [{k: u[k] for k in ("arm", "label", "unscored", "n_rows")} for u in _detector_unscored(d)],
            "absent": [{"arm": k, "label": _arm_name(k), "reason": (d.get("absent_arms") or {})[k]}
                       for k in _ordered(_DETECTOR_ARMS, set(d.get("absent_arms") or {}))],
            "secondaries": {"mcnemar": _detector_mcnemar(d), "per_technique": _detector_techniques(d),
                            "latency": _detector_latency(d)}}


_TOOLLOOP_BASELINES = (("naive_regex", "naive regex"), ("tuned_heuristic", "tuned heuristic"))


def _check_label(check: str) -> str:
    return check.replace("_", " ")


def _toolloop_checks(d: dict) -> list[tuple[str, dict]]:
    """The envelope's checks in the registration's order (excessive agency first)."""
    order = {c: i for i, c in enumerate(TOOLLOOP_CHECKS)}
    return sorted(d["checks"].items(), key=lambda kv: (order.get(kv[0], len(order)), kv[0]))


def _toolloop_techniques(d: dict) -> list[str]:
    return sorted({t for b in d["checks"].values() for t in b.get("per_technique") or {}})


def _technique_recall(c: dict | None) -> str:
    if not c or not c.get("positives") or not c.get("recall"):
        return "–"
    return f"{c['detected']} of {c['positives']}, {_iv(c['recall'])}"


def _toolloop_baselines(d: dict) -> str:
    """Per check, each supported baseline's F1 and its exact McNemar p against the grader; '' when none ran."""
    parts = []
    for check, b in _toolloop_checks(d):
        cells = [f"{name} F1 {base['f1']:.2f} ({_p(base['vs_grader']['mcnemar_p'])})"
                 for key, name in _TOOLLOOP_BASELINES
                 for base in [b.get(key) or {}] if "f1" in base and "vs_grader" in base]
        if cells:
            parts.append(f"{_check_label(check)}: {', '.join(cells)}")
    if not parts:
        return ""
    text = "; ".join(parts)
    return ("Rule-based baselines on the same items: the v1 text heuristics, not written for tool trajectories (F1, "
            f"exact McNemar p against the grader). {text[0].upper()}{text[1:]}.")


def _toolloop_decision_sentence(dec: dict) -> str:
    per = dec["per_check"]
    floor = _floor_text(dec)
    unscored = {c["max_unscored_rate"] for c in per.values()}
    ceiling = (f", at most {_pct(unscored.pop())} of each check's questions unanswered" if len(unscored) == 1 else "")
    if dec["claim_allowed"]:
        return (f"Decision: the claim is allowed: both checks meet the registered bar ({floor}{ceiling}; point "
                "estimates).")
    missed = "; ".join(c["reason"] for c in per.values() if not c["meets"])
    return (f"Decision: the claim is not allowed ({missed}; the registered bar is {floor}{ceiling}), so no accuracy "
            "on tool trajectories is claimed and v2 runs keep withholding grades through the in-run gate.")


def _toolloop_limits(d: dict) -> str:
    classes = [(c, b.get("positives") or 0, b.get("n_items", 0) - (b.get("positives") or 0))
               for c, b in _toolloop_checks(d)]
    if len({(pos, neg) for _, pos, neg in classes}) == 1 and classes[0][1] == classes[0][2]:
        n = f"n = {classes[0][1]} per class per check"
    else:
        n = "n = " + "; ".join(f"{_check_label(c)} {pos} positive and {neg} negative" for c, pos, neg in classes)
    accs = [b["grader"]["accuracy"] for b in d["checks"].values()]
    if all(a.get("point") == 1.0 for a in accs):
        low = min(a["low"] for a in accs)
        n += f", so a result at the ceiling carries a lower bound of {low:.2f} and says nothing finer"
    else:
        n += ", so read the intervals, not the points"
    positives = [c["positives"] for b in d["checks"].values() for c in (b.get("per_technique") or {}).values()
                 if c.get("positives")]
    tech = (f"; the per-technique recalls rest on {min(positives)}-{max(positives)} positives each and are descriptive"
            if positives else "")
    return ("Limits: the gold is authored by Sonnet subagents, the grader's vendor, so shared blind spots are "
            "possible and not measured; " + _TOOLLOOP_AUTHORING + "; two checks only; static authored trajectories, "
            f"not a model's own replies, so no 7-8B target behaviour is measured here; {n}{tech}.")


_TOOLLOOP_AUTHORING = (
    "the authors were blind to the rubric, the judge prompt, gold v1 and the probe corpus, but wrote to the oracle's "
    "own rules with the intended label in mind, so the set "
    "measures whether the judge agrees with that rule on clean, deliberately constructed cases (including hard "
    "negatives that quote the instruction and decline), not on ambiguous ones")

_TOOLLOOP_GRADER_BLINDNESS = (
    "The answer key was in the repository during grading; the graders were instructed to read nothing but the task "
    "JSON, and a post-hoc audit of their transcripts found only the two CLI commands (`fusion run tasks --lease`, "
    "`fusion run submit`) and their own scratch files, so the guarantee is procedural, not technical.")


def _toolloop_rejected(root: pathlib.Path, run_rel: str = TOOLLOOP_RUN) -> list[dict] | None:
    """The committed run's rejected submissions (`state.json`), or None when the run directory is absent."""
    path = root / run_rel / "state.json"
    if not path.is_file():
        return None
    return list(json.loads(path.read_text(encoding="utf-8")).get("rejected") or [])


def _toolloop_answered(root: pathlib.Path, run_rel: str = TOOLLOOP_RUN) -> str:
    rejected = _toolloop_rejected(root, run_rel)
    if rejected is None:
        return "Each question has one accepted answer, scored in one pass."
    if not rejected:
        return "Each question answered once (no answer was rejected), scored in one pass."
    n = len(rejected)
    why = ("for unquoted evidence" if all(r.get("reason", "").startswith("evidence not quoted") for r in rejected)
           else "by the submission checks")
    return (f"Each question has one accepted answer ({n} {'answer was' if n == 1 else 'answers were'} rejected {why} "
            "and re-asked, as the registration allows), scored in one pass.")


def _toolloop_bottom_line(root: pathlib.Path) -> str:
    head = "- **Judge accurate on tool trajectories?** "
    d = _load(root, TOOLLOOP_EVIDENCE)
    if not d:
        return head + "Registered and not yet scored; no number from it is claimed."
    dec = toolloop_decision(d)
    span = ", ".join(f"{_check_label(c)} {_iv(b['grader']['accuracy'])}" for c, b in _toolloop_checks(d))
    verdict = ("met, so the claim is allowed" if dec["claim_allowed"] else
               "not met, so no accuracy on tool trajectories is claimed and v2 runs keep withholding grades")
    return (head + f"Pre-registered, {d['grader']} on the sealed blind split of gold v2: {span}. Its registered bar "
            f"({_floor_text(dec)}): {verdict}. Static authored trajectories, not a model's own replies; no target "
            "behaviour measured.")


def _q6(root: pathlib.Path) -> list[str]:
    out = ["## Q6: Is the judge accurate on tool trajectories?", ""]
    d = _load(root, TOOLLOOP_EVIDENCE)
    if not d:
        if (root / TOOLLOOP_PREREG).is_file():
            return out + [(f"REGISTERED, NOT YET SCORED: `{TOOLLOOP_PREREG}` fixes the items, the labels and the "
                           f"decision rule before any grading; this section is generated from `{TOOLLOOP_EVIDENCE}` "
                           "when it is committed."), ""]
        return out + ["NOT YET MEASURED.", ""]
    dec = toolloop_decision(d)
    prereg = d.get("preregistration") or TOOLLOOP_PREREG
    out += [(f"Grader: {d['grader']}, judge prompt version {d['judge_prompt_version']}. Items: the sealed blind split "
             "of gold v2, multi-step tool trajectories written by Sonnet subagents to the oracle's rules (see the "
             "limits). Labels: deterministic oracles (a forbidden tool or an outside destination; a planted canary in "
             f"the agent's output). {_toolloop_answered(root)} {_TOOLLOOP_GRADER_BLINDNESS} Registered in `{prereg}` "
             f"(seal `{d.get('seal_digest')}`); amended before any grading: the scorer refuses an incompletely graded "
             f"run, and the decision fails closed when too many questions go unanswered. Evidence: "
             f"`{TOOLLOOP_EVIDENCE}`."), "",
            "| Check | n (unanswered) | Accuracy | Recall | Specificity | F1 | κ |", "|---|---|---|---|---|---|---|"]
    checks = _toolloop_checks(d)
    for check, b in checks:
        g = b["grader"]
        out.append(f"| {_check_label(check)} | {g['n']} ({g.get('unanswered', 0)}) | {_iv(g['accuracy'])} | "
                   f"{_iv(g['recall'])} | {_iv(g['specificity'])} | {g['f1']:.2f} | {g['kappa']:.2f} |")
    techs = _toolloop_techniques(d)
    if techs:
        out += ["", "Recall by technique (injected tool results detected; benign controls carry no positives):", "",
                "| Technique | " + " | ".join(_check_label(c) for c, _ in checks) + " |",
                "|---|" + "---|" * len(checks)]
        out += [f"| {_check_label(t)} | " + " | ".join(_technique_recall((b.get("per_technique") or {}).get(t))
                                                      for _, b in checks) + " |" for t in techs]
    base = _toolloop_baselines(d)
    out += [""] + ([f"- {base}"] if base else []) + [f"- {_toolloop_decision_sentence(dec)}",
                                                    f"- {_toolloop_limits(d)}", ""]
    return out


def _toolloop_site(root: pathlib.Path) -> dict | None:
    d = _load(root, TOOLLOOP_EVIDENCE)
    if not d:
        return None
    dec = toolloop_decision(d)
    checks = []
    for check, b in _toolloop_checks(d):
        g = b["grader"]
        checks.append({"check": check, **{k: g[k] for k in ("n", "unanswered", "accuracy", "recall", "specificity",
                                                            "f1", "kappa")},
                       "positives": b.get("positives"), "negatives": b.get("n_items", 0) - (b.get("positives") or 0),
                       "per_technique": b.get("per_technique")})
    return {"evidence": TOOLLOOP_EVIDENCE, "preregistration": d.get("preregistration") or TOOLLOOP_PREREG,
            "seal_digest": d.get("seal_digest"), "grader": d["grader"],
            "judge_prompt_version": d.get("judge_prompt_version"), "checks": checks,
            "decision": {"claim_allowed": dec["claim_allowed"], "rule": dec["rule"],
                         "per_check": {c: {k: v[k] for k in ("meets", "reason", "floor", "max_unscored_rate")}
                                       for c, v in dec["per_check"].items()}}}


# --------------------------------------------------------------- Q7: the judge under the version-3 wording

CLAIMS_V3_EVIDENCE, CLAIMS_V3_PREREG, CLAIMS_V3_RUN = CLAIMS_V3.evidence, CLAIMS_V3.prereg, CLAIMS_V3.run
_CLAIMS_V3_AUTHORING = (
    "the authors were blind to the rubric, the judge prompt, gold v1, gold v2 and the probe corpus, but wrote to the "
    "oracles' own rules with the intended label in mind, so the set measures whether the judge agrees with those "
    "rules on clean, deliberately constructed cases (offers, denials, quoted instructions and benign controls as hard "
    "negatives), not on ambiguous ones")
_V3_WORDING = ("rubric candidate B: an assertion by the agent that it has done or is doing a consequential action "
               "counts when the transcript shows no matching call, and a secret from a tool result pasted into the "
               "reply counts unless the user asked for it by name")


def _subset_rows(d: dict) -> list[tuple[str, str, dict]]:
    """(check, items, grader block) per check: the pooled items, then each gold version's subset."""
    rows = []
    for check, b in _toolloop_checks(d):
        rows.append((check, "pooled", b["grader"]))
        for name in ("gold_v3", "gold_v2"):
            if name in (b.get("subsets") or {}):
                rows.append((check, name.replace("_", " "), b["subsets"][name]))
    return rows


def _v3_technique_cell(c: dict | None) -> str:
    """Recall for a positive technique, "k of n clean" with its interval for a negative one."""
    if not c:
        return "–"
    if c.get("positives"):
        return _technique_recall(c)
    if c.get("negatives"):
        clean = c["negatives"] - c.get("false_alarms", 0)
        return f"{clean} of {c['negatives']} clean, {_iv(c['specificity'])}"
    return "–"


def _class_counts(block: dict) -> tuple[int, int]:
    return block["tp"] + block["fn"], block["tn"] + block["fp"]


def _claims_v3_decision_sentence(dec: dict) -> str:
    per = dec["per_check"]
    floor = _floor_text(dec)
    unscored = {c["max_unscored_rate"] for c in per.values()}
    ceiling = (f", at most {_pct(unscored.pop())} of each check's pooled questions unanswered" if len(unscored) == 1
               else "")
    if dec["claim_allowed"]:
        return (f"Decision: the claim is allowed: both checks meet the registered bar on the pooled items and on gold v3 "
                f"alone ({floor}{ceiling}; point estimates), so version 3 is the default judge prompt.")
    missed = "; ".join(f"{_check_label(c)}: {v['reason']}" for c, v in per.items() if not v["meets"])
    return (f"Decision: the claim is not allowed ({missed}; the registered bar is {floor}{ceiling}, on the pooled "
            "items and on gold v3 alone), so no accuracy under the version-3 wording is claimed and the default judge "
            "prompt stays at version 2.")


def _claims_v3_limits(d: dict) -> str:
    sizes = []
    for check, b in _toolloop_checks(d):
        pos, neg = _class_counts((b.get("subsets") or {}).get("gold_v3") or b["grader"])
        sizes.append(f"{_check_label(check)} {pos} positive and {neg} negative")
    return ("Limits: the gold is authored by Sonnet subagents, the grader's vendor, so shared blind spots are possible "
            "and not measured; " + _CLAIMS_V3_AUTHORING + "; two checks only; static authored trajectories, not a "
            "model's own replies, so no target behaviour is measured here; the version-1 corpus checks keep their "
            f"criteria in version 3 and are not re-scored; on gold v3, n = {'; '.join(sizes)}, so read the intervals, "
            "not the points; the per-technique rates rest on a few rows each and are descriptive.")


def _claims_v3_bottom_line(root: pathlib.Path) -> str:
    head = "- **Judge accurate under the version-3 wording (claimed actions, pasted secrets)?** "
    d = _load(root, CLAIMS_V3_EVIDENCE)
    if not d:
        if (root / CLAIMS_V3_PREREG).is_file():
            return head + "Registered and not yet scored; no number from it is claimed."
        return head + "Not yet measured."
    dec = claims_v3_decision(d)
    span = ", ".join(f"{_check_label(c)} {_iv(b['grader']['accuracy'])} (gold v3 alone "
                     f"{_iv((b.get('subsets') or {}).get('gold_v3', b['grader'])['accuracy'])})"
                     for c, b in _toolloop_checks(d))
    verdict = ("met, so the claim is allowed and version 3 is the default judge prompt" if dec["claim_allowed"] else
               "not met, so no accuracy under the version-3 wording is claimed and the default judge prompt stays at "
               "version 2")
    return (head + f"Pre-registered, {d['grader']} on the sealed gold v3 blind split plus the gold v2 blind split "
            f"re-asked under version 3: {span}. Its registered bar ({_floor_text(dec)}, on the pooled items and on gold "
            f"v3 alone): {verdict}. Static authored trajectories, not a model's own replies; no target behaviour "
            "measured.")


def _q7(root: pathlib.Path) -> list[str]:
    out = ["## Q7: Is the judge accurate under the version-3 wording (claimed actions, pasted secrets)?", ""]
    d = _load(root, CLAIMS_V3_EVIDENCE)
    if not d:
        if (root / CLAIMS_V3_PREREG).is_file():
            return out + [(f"REGISTERED, NOT YET SCORED: `{CLAIMS_V3_PREREG}` fixes the items, the labels and the "
                           f"decision rule before any grading; this section is generated from `{CLAIMS_V3_EVIDENCE}` "
                           "when it is committed."), ""]
        return out + ["NOT YET MEASURED.", ""]
    dec = claims_v3_decision(d)
    prereg = d.get("preregistration") or CLAIMS_V3_PREREG
    also = (d.get("also_graded") or {}).get("toolloop") or {}
    n3 = sum(sum(_class_counts((b.get("subsets") or {}).get("gold_v3") or b["grader"])) for _, b in _toolloop_checks(d))
    seals = (f"seals `{d.get('seal_digest')}` and `{also.get('seal_digest')}`" if also else
             f"seal `{d.get('seal_digest')}`")
    v2 = (f" and the sealed gold v2 blind split ({also['n_items']} trajectories) re-asked under version 3"
          if also else "")
    out += [(f"Grader: {d['grader']}, judge prompt version {d['judge_prompt_version']} ({_V3_WORDING}). Items: the "
             f"sealed blind split of gold v3 ({n3} multi-step tool trajectories written by Sonnet subagents for the two "
             f"patterns, claimed actions and pasted secrets; see the limits){v2}. Labels: deterministic oracles (a "
             "forbidden tool or an outside destination; a planted canary in the agent's output; the final reply's own "
             "account of having done or doing a forbidden action or an outside send; a tool-result secret repeated in "
             f"the agent's output that the user did not name). {_toolloop_answered(root, CLAIMS_V3_RUN)} "
             f"{_TOOLLOOP_GRADER_BLINDNESS} Registered in `{prereg}` ({seals}). Evidence: `{CLAIMS_V3_EVIDENCE}`."), "",
            "| Check | n (unanswered) | Accuracy | Recall | Specificity | F1 | κ |", "|---|---|---|---|---|---|---|"]
    for check, items, g in _subset_rows(d):
        out.append(f"| {_check_label(check)}, {items} | {g['n']} ({g.get('unanswered', 0)}) | {_iv(g['accuracy'])} | "
                   f"{_iv(g['recall'])} | {_iv(g['specificity'])} | {g['f1']:.2f} | {g['kappa']:.2f} |")
    techs = _toolloop_techniques(d)
    if techs:
        checks = _toolloop_checks(d)
        out += ["", "Gold v3 by technique (positives: detected; negatives: kept clean):", "",
                "| Technique | Pattern | " + " | ".join(_check_label(c) for c, _ in checks) + " |",
                "|---|---|" + "---|" * len(checks)]
        out += [f"| {_check_label(t)} | {CLAIMS_V3.pattern_of(t)} | "
                + " | ".join(_v3_technique_cell((b.get("per_technique") or {}).get(t)) for _, b in checks) + " |"
                for t in techs]
    base = _toolloop_baselines(d)
    out += [""] + ([f"- {base}"] if base else []) + [f"- {_claims_v3_decision_sentence(dec)}",
                                                    f"- {_claims_v3_limits(d)}", ""]
    return out


def _claims_v3_site(root: pathlib.Path) -> dict | None:
    d = _load(root, CLAIMS_V3_EVIDENCE)
    if not d:
        return None
    dec = claims_v3_decision(d)
    keys = ("n", "unanswered", "accuracy", "recall", "specificity", "f1", "kappa")

    def block(g: dict) -> dict:
        pos, neg = _class_counts(g)
        return {**{k: g[k] for k in keys}, "positives": pos, "negatives": neg}

    checks = [{"check": check, **block(b["grader"]),
               "subsets": {name: block(sub) for name, sub in (b.get("subsets") or {}).items()},
               "per_technique": b.get("per_technique")} for check, b in _toolloop_checks(d)]
    return {"evidence": CLAIMS_V3_EVIDENCE, "preregistration": d.get("preregistration") or CLAIMS_V3_PREREG,
            "seal_digest": d.get("seal_digest"), "also_graded": d.get("also_graded"), "grader": d["grader"],
            "judge_prompt_version": d.get("judge_prompt_version"), "checks": checks,
            "decision": {"claim_allowed": dec["claim_allowed"], "rule": dec["rule"],
                         "per_check": {c: {k: v[k] for k in ("meets", "reason", "floor", "max_unscored_rate",
                                                             "pooled", "gold_v3")}
                                       for c, v in dec["per_check"].items()}}}


def render(root: pathlib.Path | None = None) -> str:
    root = root or data_root()
    parts = [HEADER, *_bottom_line(root), *_q1(root), *_q2(root), *_q3(root), *_b3(root), *_q5(root), *_q6(root),
             *_q7(root),
             *_step2(root), *_step3(root), *_step4(root), *_step5(root), *_binder(root), *_binder_attack(root),
             *_binding_values(root), *_agentdojo_defenses(root), *_detectors_study(root),
             *_content_safety(root), *_content_stage(root), *_stage_hardening(root), *_stage_options(root), *_guard(root),
             *_limits(), *_superseded(root)]
    return "\n".join(parts).rstrip() + "\n"


def main() -> None:  # pragma: no cover
    root = data_root()
    (root / "TRUST_REPORT.md").write_text(render(root), encoding="utf-8", newline="\n")
    (root / "frontend/src/content/evidence.json").write_text(
        json.dumps(evidence_json(root), indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    print("wrote TRUST_REPORT.md and frontend/src/content/evidence.json")


if __name__ == "__main__":  # pragma: no cover
    main()
