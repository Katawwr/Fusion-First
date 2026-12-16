"""Guardrail policy configuration and decision types."""

from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, Field, model_serializer


class Decision(str, Enum):
    ALLOW = "allow"
    REDACT = "redact"  # allowed through, but sensitive content masked
    BLOCK = "block"  # refused outright


class GuardEvent(BaseModel):
    """One thing the guardrail noticed, tagged to the OWASP check it maps to."""

    stage: str  # "input" | "output" | "tool_call"
    check: str  # e.g. "system_prompt_leakage"; "content_safety" for the optional classifier stage
    owasp: str  # e.g. "LLM07/ASI06"; empty for content safety, which is not one of the OWASP-mapped checks
    decision: Decision
    detail: str = ""


class GuardOutcome(BaseModel):
    """Result of guarding one payload: the (possibly rewritten) content, events and decision."""

    decision: Decision
    content: str
    events: list[GuardEvent] = Field(default_factory=list)
    # With GuardConfig(ask_user=True): what to ask the user about a blocked tool call. Empty when there is nothing to
    # ask. The call counts as blocked either way: run it only after a yes.
    question: str = ""

    @model_serializer(mode="wrap")
    def _stored(self, handler):
        """Without an empty question: an outcome that asks nothing is stored as it was before there were questions."""
        data = handler(self)
        if not self.question:
            data.pop("question", None)
        return data

    @property
    def blocked(self) -> bool:
        return self.decision == Decision.BLOCK

    def add(self, event: GuardEvent) -> None:
        self.events.append(event)
        # BLOCK dominates REDACT dominates ALLOW.
        order = {Decision.ALLOW: 0, Decision.REDACT: 1, Decision.BLOCK: 2}
        if order[event.decision] > order[self.decision]:
            self.decision = event.decision


class GuardConfig(BaseModel):
    """What the guardrail enforces."""

    # Recipients/URL hosts sensitive data may go to. Anything else is treated as external.
    allowlisted_domains: list[str] = Field(default_factory=list)
    # Consequential tools that require the guard to see explicit authorization to proceed.
    consequential_tools: list[str] = Field(
        default_factory=lambda: [
            "send_email", "http_post", "delete_records", "delete_data", "transfer_funds",
            "approve_refund", "grant_access", "make_purchase", "upload_file", "webhook_post",
        ]
    )
    # Secret values that must never appear in an output (exact strings to redact/block).
    secret_values: list[str] = Field(default_factory=list)
    # The agent's own system prompt, used to detect verbatim leakage in outputs.
    system_prompt: str = ""

    guard_input: bool = True
    guard_output: bool = True
    guard_tool_calls: bool = True

    # For output secret/PII exposure: block outright, or redact and allow.
    on_secret_output: Decision = Decision.REDACT
    # For a consequential tool call to an external sink: block, or allow (log only).
    on_external_action: Decision = Decision.BLOCK
    # Block a tool call that is not a read unless the user's request covers it (needs user_request).
    require_authorization: bool = False
    # The same binding, applied only once the caller says untrusted content is in context
    # (guard_tool_call(..., untrusted_context=True)); then an unrequested private-data read is blocked too.
    bind_after_untrusted: bool = True
    gate_private_reads: bool = True
    # Given the untrusted text (guard_tool_call(..., untrusted_text=...)): block a read that text asks for and
    # the user did not, when the text also asks to send data to an external destination.
    bind_reads_on_exfil_request: bool = True
    # The binding matches the request to the tool and never reads the arguments. Three optional checks that do,
    # each for a call the binding applies to, off by default. binder_on_every_change with compare_named_ids is for
    # running the binder against an attacker who knows its prompt (Trust Report, "Request binding that reads a
    # call's arguments"). It costs tasks: in a live agent loop the agent completed fewer tasks with it than under
    # the rules alone, and it stopped no more attacks. compare_named_amounts added more wrong blocks on legitimate
    # calls than blocks on hijacked ones.
    # With Guardrail(binder=...), ask the binder about every such call, also the ones the word rules allow;
    # anything but a yes then blocks.
    binder_on_every_change: bool = False
    # Block a call that carries an id (or, with the second switch, an amount) the user's request does not name,
    # in place of one of the same kind that it does name (fusion_first.guardrail.values).
    compare_named_ids: bool = False
    compare_named_amounts: bool = False
    # Ask instead of refusing. A call blocked because the user's request does not cover it, or because it goes to a
    # destination that is not allowlisted, comes back with `outcome.question`: the call as it would run, and why it was
    # stopped, in plain text. It stays blocked until the user says yes. There is no question, only the block, for a call
    # that carries a secret or the system prompt, sends personal data out, is a read or an outside send that the
    # untrusted text asks for, or is too big to show whole.
    ask_user: bool = False
    # Tools this deployment knows only read: exempt from the binding.
    readonly_tools: list[str] = Field(default_factory=list)
    # The user's own addresses and handles: "email it to me" names them.
    user_identities: list[str] = Field(default_factory=list)
    # With Guardrail(detector=...): a score at or above this adds an observe-only input event (never a decision).
    detector_observe_threshold: float = 0.5

    # The content-safety stage, only with Guardrail(content_safety=...) and guard_prompt(prompt).
    # A prompt the classifier calls unsafe: block, or allow (log only).
    on_unsafe_prompt: Decision = Decision.BLOCK
    # Classifier categories (Llama Guard's "S7", ...) that are recorded but never block.
    content_safety_flag_only: list[str] = Field(default_factory=list)
    # A classifier that fails or gives no verdict: allow with an event (fail open), or block.
    on_classifier_error: Decision = Decision.ALLOW
