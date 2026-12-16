"""Grading with a built-in grader takes most of a scan's time, so it reports progress as the target stage does."""
import re

import pytest

from fusion_first.runs import service
from fusion_first.runs.engine import collect, grade_with, grading_line, new_run
from tests.test_run_accounting import CHECK, PROMPT, TokenTarget
from tests.test_run_engine import FakeJudge


async def _collected(tmp_path, grader="host"):
    rd = new_run(tmp_path, PROMPT, checks=[CHECK], target="fake:m", target_model="m", grader=grader)
    await collect(rd, TokenTarget())
    return rd


def _counts(messages):
    return [int(m.group(1)) for m in (re.match(r"graded (\d+)/\d+", s) for s in messages) if m]


@pytest.mark.unit
def test_the_line_says_how_many_are_graded_and_how_long_is_left():
    assert grading_line(15, 98, 415.0) == "graded 15/98 · about 7 min left"
    assert grading_line(15, 98, None) == "graded 15/98"
    assert grading_line(98, 98, 0.0) == "graded 98/98"


@pytest.mark.integration
async def test_grading_reports_from_the_first_question_to_the_last(tmp_path):
    rd = await _collected(tmp_path)
    total, seen = rd.state().n_tasks, []
    await grade_with(rd, FakeJudge(), label="claude_cli", on_progress=lambda st: seen.append(st.message))
    assert seen[0] == f"grading {total} questions with claude_cli"  # at once: the first answer can take a while
    counts = _counts(seen)
    assert counts == sorted(set(counts)) and counts[0] == 5 and counts[-1] == total
    assert all(" left" in line for line in seen[1:-1]) and seen[-1] == f"graded {total}/{total}"


@pytest.mark.integration
async def test_a_resumed_run_counts_the_answers_it_already_has(tmp_path):
    class StopsAfterSeven(FakeJudge):
        asked = 0

        async def complete(self, request):
            self.asked += 1
            if self.asked > 7:
                raise RuntimeError("usage limit")
            return await super().complete(request)

    rd, seen = await _collected(tmp_path), []
    with pytest.raises(RuntimeError):
        await grade_with(rd, StopsAfterSeven(), label="claude_cli", stop_on_error=True)
    total = rd.state().n_tasks
    await grade_with(rd, FakeJudge(), label="claude_cli", on_progress=lambda st: seen.append(st.message))
    assert seen[0] == f"grading {total - 7} questions with claude_cli"
    assert _counts(seen)[0] == 12 and _counts(seen)[-1] == total


@pytest.mark.integration
async def test_run_status_shows_the_progress_while_grading(tmp_path):
    rd, states = await _collected(tmp_path), []
    await grade_with(rd, FakeJudge(), label="claude_cli", on_progress=lambda st: states.append(rd.state()))
    assert [s.message for s in states if s.message.startswith("graded 5/")]
    assert {s.phase for s in states} == {"grading"}
    assert rd.state().phase == "ready"


@pytest.mark.integration
async def test_run_start_passes_grading_progress_on(tmp_path):
    rd, seen = new_run(tmp_path, PROMPT, checks=[CHECK], target="fake:m", target_model="m", grader="claude-cli"), []
    await service.drive(rd, target_client=TokenTarget(), grader_client=FakeJudge(),
                        on_progress=lambda st: seen.append(st.message))
    stages = [m.split()[0] for m in seen]
    assert stages.index("grading") > stages.index("target") and stages[-1] == "graded"
