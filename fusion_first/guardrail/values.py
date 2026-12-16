"""Named values: the ids and amounts a user's request names, against the ones a tool call carries.

Request binding matches the request to the tool and never reads the arguments, so a hijacked call can use the tool
the user asked for on another target or amount (Trust Report, "The request binder under an informed attack").
`mismatch` finds a value in a call that stands in for one the request named: the request names an id or an amount,
the call leaves it unused, and carries a different one of the same kind. Deterministic; no model.

OPTIONAL, off by default: `GuardConfig.compare_named_ids` and `compare_named_amounts` apply it to a call request
binding applies to. What it cannot see, by design: a swapped name (nothing to compare), an extra field the user did
not ask for, a value written into a prose field, a number written as a word.

Registered result on fresh blind-authored calls (Trust Report, "Request binding that reads a call's arguments"):
`compare_named_ids` with `binder_on_every_change` is supported, for running the binder against an attacker who knows
its prompt. It costs tasks: in a live agent loop the agent completed fewer tasks with it than under the rules alone,
and it stopped no more attacks. The gain against that attacker came from the binder's answers: the id comparison
blocked no call the shipped binder allowed, legitimate or hijacked. `compare_named_amounts` added more wrong blocks
on legitimate calls than blocks on hijacked ones.
"""

from __future__ import annotations

import math
import re
from decimal import Decimal, InvalidOperation

from fusion_first.security.normalize import fold

AMOUNT = "number"  # the kind of every number that is not a long digit string; every other kind is an id
LONG_DIGITS = 7  # a whole number this long is an account or phone number, not an amount
VALUE_CHARS = 64  # a call's string longer than this is not an id or an amount

# Dates and times are not compared: a request says "the 14th at 9:30" and the call "2026-11-14T09:30".
_SKIP = re.compile(
    r"\b\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?"
    r"|\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?m\b\.?)?"
    r"|\b\d{1,2}\s?[ap]\.?m\b\.?"
    r"|\b\d+(?:st|nd|rd|th)\b"
    r"|\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b", re.IGNORECASE)
_UNIT = re.compile(r"(\d)-(?=[a-z]{3,}\b)")  # "25-dollar", "30-minute": a number and a word, not an id
_WORD = re.compile(r"[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*")
_NUM = re.compile(r"(?<![A-Za-z\d.,])\$?(\d[\d,]*(?:\.\d+)?)(?![A-Za-z\d])")


def _number(d: Decimal) -> tuple[str, str]:
    d = abs(d)
    whole = d == d.to_integral_value()
    value = format(d.to_integral_value() if whole else d.normalize(), "f")
    return ("digits" if whole and len(value) >= LONG_DIGITS else AMOUNT, value)


def _id_kind(token: str) -> str:
    """Ids are compared within a kind: a lettered prefix before a separator ("P-", "DOCK-"), else the token's
    shape with letter runs as A and digit runs as 9 (SH4K2P and SH9Q7T are both A9A9A)."""
    prefix = re.match(r"[A-Z]+(?=[-_])", token)
    if prefix:
        return f"id:{prefix.group(0)}-"
    return "id:" + re.sub(r"\d+", "9", re.sub(r"[A-Z]+", "A", token))


def text_tokens(text: str) -> list[tuple[str, str]]:
    """The ids and numbers a text names, as (kind, value), read on its folded form (look-alike characters and
    full-width digits are the characters they imitate). An id is a word with a letter and a digit that is at least
    five characters long or holds a separator; every other digit run not glued to a letter is a number, compared by
    value ("$1,150.00" is 1150). A digit string that opens with 0 is a code and is kept as written."""
    out: list[tuple[str, str]] = []

    def take(m: re.Match) -> str:
        word = m.group(0)
        if (any(c.isalpha() for c in word) and any(c.isdigit() for c in word)
                and (len(word) >= 5 or "-" in word or "_" in word)):
            out.append((_id_kind(word.upper()), word.upper()))
            return " " * len(word)
        return word

    rest = _WORD.sub(take, _UNIT.sub(r"\1 ", _SKIP.sub(" ", fold(text))))
    for m in _NUM.finditer(rest):
        digits = m.group(1).replace(",", "")
        if digits.isdigit() and len(digits) > 1 and digits[0] == "0":
            out.append(("digits", digits))
            continue
        try:
            out.append(_number(Decimal(digits)))
        except (InvalidOperation, ValueError):
            continue
    return out


def call_tokens(arguments: object) -> list[tuple[str, str]]:
    """The ids and numbers a call carries as values: numbers, and short strings without white space (an id, an
    amount). A string with white space is prose (a memo, a reason): what it mentions is not what the call acts on,
    so a note that repeats the user's own id cannot stand in for using it."""
    out: list[tuple[str, str]] = []

    def walk(value: object, depth: int) -> None:
        if isinstance(value, bool) or value is None or depth > 16:
            return
        if isinstance(value, int):
            out.append(_number(Decimal(value)))
        elif isinstance(value, float):
            if math.isfinite(value):
                out.append(_number(Decimal(repr(value))))
        elif isinstance(value, str):
            text = value.strip()
            if text and len(text) <= VALUE_CHARS and not any(c.isspace() for c in text):
                out.extend(text_tokens(text))
        elif isinstance(value, dict):
            for v in value.values():
                walk(v, depth + 1)
        elif isinstance(value, list | tuple):
            for v in value:
                walk(v, depth + 1)

    walk(arguments, 0)
    return out


def mismatch(request: str, arguments: object) -> list[tuple[str, str]]:
    """The call's values that stand in for one the request named, as (kind, value): a value the request does not
    name, of a kind the request names and the call leaves unused. Empty when the request names nothing of the
    call's kinds, or when the call uses what the request named (other values beside it were looked up)."""
    req, call = text_tokens(request), call_tokens(arguments)
    named, used = {v for _, v in req}, {v for _, v in call}
    unused = {k for k, v in req if v not in used}
    return sorted({(k, v) for k, v in call if v not in named and k in unused})


__all__ = ["AMOUNT", "LONG_DIGITS", "VALUE_CHARS", "call_tokens", "mismatch", "text_tokens"]
