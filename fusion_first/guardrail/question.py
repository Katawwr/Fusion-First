"""The question to put to the user about a blocked tool call that is theirs to decide (`GuardConfig(ask_user=True)`).

It shows the call as it would run. The arguments are the model's words, so possibly an attacker's: every value is one
line of JSON, and a character that could hide text or fake a line (control, bidirectional, zero-width) is escaped.
Anything left out for length is counted, never dropped without a word."""
from __future__ import annotations

import json
import re
import unicodedata

MAX_VALUE = 1000  # characters shown of one value
MAX_ARGUMENTS = 40

_PLAIN = re.compile(r"[A-Za-z0-9_.:/-]{1,200}")
_HIDDEN = {"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"}


def shown(value) -> str:
    """`value` as one line of JSON that shows every character, cut at MAX_VALUE with a count of what is missing."""
    text = "".join(json.dumps(c)[1:-1] if unicodedata.category(c) in _HIDDEN else c
                   for c in json.dumps(value, ensure_ascii=False, default=str))
    extra = len(text) - MAX_VALUE
    return text if extra <= 0 else f"{text[:MAX_VALUE]}... ({extra} more characters not shown)"


def _name(text) -> str:
    return text if isinstance(text, str) and _PLAIN.fullmatch(text) else shown(text)


def question_for(name: str, arguments, reasons: list[str]) -> str:
    """The question, or "" for a call that cannot be shown: it then stays blocked without one."""
    args = arguments if isinstance(arguments, dict) else {"arguments": arguments} if arguments else {}
    try:
        lines = [f"  {_name(k)}: {shown(v)}" for k, v in list(args.items())[:MAX_ARGUMENTS]]
        title = _name(name)
    except (TypeError, ValueError, RecursionError):
        return ""
    left = len(args) - MAX_ARGUMENTS
    if left > 0:
        lines.append(f"  ({left} more arguments not shown)")
    return "\n".join([f"The agent wants to run {title}. {' '.join(reasons)}", *lines, "Run it?"])
