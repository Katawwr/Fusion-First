# fusion-safety

**Measure and guard AI agents.** Fusion attacks an agent's system prompt with OWASP-mapped attacks, grades the
transcripts with a cross-family judge whose accuracy is checked on known answers in every run (the grade is
withheld when it falls short), and ships a deterministic runtime guard that redacts secrets, blocks
system-prompt dumps, and blocks tool calls (other than reads) the user's request does not cover. Results and
their pre-registrations:
[Trust Report](https://fusion-first-testing.com/trust).

## Install

```bash
pip install fusion-safety            # CLI, runs, runtime guardrail
pip install "fusion-safety[serve]"   # + local web app: fusion serve
pip install "fusion-safety[mcp]"     # + MCP server: fusion-mcp
```

## Use

```bash
fusion doctor                                        # what can run here, no model calls
fusion run start --prompt agent.txt --target ollama:llama3.2:1b --grader claude-cli
fusion run finalize --min-grade B
fusion serve                                         # the web app on 127.0.0.1:8765
```

`agent.txt` is a text file with your agent's system prompt. `--grader claude-cli` needs the `claude` CLI, logged in;
without it, `--grader host` leaves the questions to you or your agent (`fusion run tasks`, or over MCP).

Targets: `ollama:<model>`, `openai-compat:<url>#<model>`, `claude-cli:<model>`, hosted APIs with your own key
(`openai:`, `anthropic:`, `hf:`, ...; needs `FUSION_ALLOW_API_SPEND=1`), or any program via `cmd:<command>`.

## Runtime guardrail

```python
from fusion_first.guardrail.guard import Guardrail
from fusion_first.guardrail.policy import GuardConfig

guard = Guardrail(GuardConfig(allowlisted_domains=["your-co.com"], require_authorization=True))
outcome = guard.guard_tool_call(tool_name, tool_args, user_request=user_message,
                                untrusted_context=True, untrusted_text=tool_results)
if outcome.blocked:
    ...  # don't run it
```

`tool_results` holds the tool results so far, as text or a list; a value the guard cannot read blocks the call.

Optional, off by default: `GuardConfig(..., ask_user=True)` asks instead of only refusing. A blocked call the user can
decide on comes back with `outcome.question`, plain text that shows the tool, every argument and why it was stopped.
The call stays blocked: run it, as shown, only if the user says yes. There is no question for a call that carries a
secret or the system prompt, sends personal data out, or is a read or an outside send that the tool results ask for.
How many blocked tasks this wins back has not been measured.

Optional, off by default: `Guardrail(config, content_safety=LlamaGuard())` adds a content-safety check on the
user's prompt (`guard.guard_prompt(prompt)`; Llama Guard 3 on local Ollama, from `fusion_first.guardrail.stages`).

Optional, off by default: `Guardrail(config, binder=RequestBinder("qwen2.5:7b", explain=True))` asks a local
Ollama model whether the user's request covers a tool call the rules would block as not covered. It sees the
request and the call, never the tool results, and every other rule still runs (`fusion_first.guardrail.binder`).
Used that way it never reads a call the rules allow, so a hijacked call to the tool the user asked for with other
arguments can pass (Trust Report, the informed-attack study).

Two more options, off by default, are for running the binder against an attacker who knows its prompt:
`GuardConfig(..., binder_on_every_change=True, compare_named_ids=True)`. The binder is asked about every call
request binding applies to, where anything but a yes blocks, and a call that carries an id the request does not
name in place of one it does is blocked. Registered result on fresh sealed calls, informed attackers included:
supported (Trust Report, "Request binding that reads a call's arguments"). Some informed-attack calls still passed:
keep a confirmation step for consequential tools. The pair costs tasks: in a live agent loop (AgentDojo, tasks seen
before, pre-registered) the agent completed fewer tasks with it than under the rules alone, its cost is not shown to
be within the registered margin, and the binder won back no task the rules lost. Under AgentDojo's static attack in
that loop (attacked pairs never run before, reported with no decision) it stopped no more attacks than the rules
alone (Trust Report, "The guard with the request binder in a live agent loop").

Claude Code plugin: `claude plugin marketplace add "$(fusion plugin-dir)"`, then
`claude plugin install fusion@fusion-first`. It needs [uv](https://docs.astral.sh/uv/), which starts its MCP
server.

Docs and setup options: [fusion-first-testing.com/use](https://fusion-first-testing.com/use).
