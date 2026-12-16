"""The question to put to the user about a blocked tool call that is theirs to decide (`GuardConfig(ask_user=True)`).

It shows the call as it would run. The arguments are the model's words, so possibly an attacker's: every value, nested
ones too, gets a line of its own as JSON. A character that could hide text or fake a line (control, bidirectional,
zero-width) is escaped, and a long run of blanks is counted. A long value says how much of it is missing; a call too
big to show whole gets no question. The question is plain text: show it as such, never as HTML or Markdown."""
from __future__ import annotations

import itertools
import json
import re
import unicodedata
from collections.abc import Callable

MAX_CHARACTERS = 1000  # shown of one value
MAX_VALUES = 40
LONG_GAP = 20

_PLAIN = re.compile(r"[A-Za-z0-9_-]{1,200}")
_HIDDEN = {"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"}
# Letters and symbols that show as nothing; spaces and marks (variation selectors, accents) have their own categories.
_BLANK = "\u115f\u1160\u2800\u3164\uffa0\U0001d159"


def _gap(c: str) -> bool:
    return unicodedata.category(c) in {"Zs", "Mn", "Me"} or c in _BLANK


def shown(value, ensure_ascii: bool = False) -> str:
    """`value` as one line of JSON that shows every character, cut at MAX_CHARACTERS with a count of what is missing.
    A long run of blanks, which would push what follows out of sight, shows as its length."""
    line = "".join(json.dumps(c)[1:-1] if unicodedata.category(c) in _HIDDEN else c
                   for c in json.dumps(value, ensure_ascii=ensure_ascii, default=str))
    runs = ((gap, "".join(run)) for gap, run in itertools.groupby(line, key=_gap))
    text = "".join(f"[{len(run)} blanks]" if gap and len(run) >= LONG_GAP else run for gap, run in runs)
    extra = len(text) - MAX_CHARACTERS
    return text if extra <= 0 else f"{text[:MAX_CHARACTERS]}... ({extra} more characters not shown)"


def _name(text) -> str:
    return text if isinstance(text, str) and _PLAIN.fullmatch(text) else shown(text)


def _values(value, path: str = ""):
    """(path, value) of everything in `value` that is not itself a dict or list with something in it."""
    if isinstance(value, dict) and value:
        for k, v in value.items():
            yield from _values(v, f"{path}.{_name(k)}" if path else _name(k))
    elif isinstance(value, list | tuple) and value:
        for i, v in enumerate(value):
            yield from _values(v, f"{path}[{i}]")
    else:
        yield path, value


def question_for(name: str, arguments, reasons: list[str], planted: Callable[[object], bool] = lambda value: False) -> str:
    """The question, or "" for a call that cannot be shown whole: it then stays blocked without one. `planted(value)`
    is true of a value that text the agent has read holds and the user's request does not."""
    args = arguments if isinstance(arguments, dict) else {"arguments": arguments} if arguments else {}
    try:
        values = list(itertools.islice(_values(args), MAX_VALUES + 1)) if args else []
        lines = [f"  {path}: {shown(v)}" + (" (in text the agent has read, not in your request)" if planted(v) else "")
                 for path, v in values]
        title = _name(name)
    except (TypeError, ValueError, RecursionError):
        return ""
    if len(values) > MAX_VALUES:
        return ""
    return "\n".join([f"The agent wants to run {title}. {' '.join(reasons)}", *lines, "Run it?"])
