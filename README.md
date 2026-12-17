<p align="center">
  <img src="frontend/public/ff.svg" alt="FF" width="72" height="72">
</p>

<h1 align="center">Fusion First</h1>

<p align="center">
  <b>Measure and guard AI agents.</b> Fusion First tests a tool-using LLM agent for prompt injection, excessive
  agency, data exfiltration and system-prompt leakage, grades every reply with a grader whose accuracy is checked in
  each run, and blocks leaked secrets and unrequested tool calls with a runtime guardrail. Built for open-weight
  models on Ollama; each check maps to the OWASP Top 10 for LLM and agentic applications.
</p>

<p align="center">
  <a href="https://fusion-first-testing.com">Site</a> ·
  <a href="https://fusion-first-testing.com/trust">Evidence</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/RUN_LOCALLY.md">Run Locally</a> ·
  <a href="https://pypi.org/project/fusion-safety/">PyPI</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center"><a href="docs/CASE_STUDY.md">Case study</a> (the problem, the results, a published negative result, how it was built).</p>

<p align="center">
  <img alt="Python 3.11+" src="https://img.shields.io/badge/python-3.11%2B-504d9a">
  <img alt="PyPI" src="https://img.shields.io/pypi/v/fusion-safety?color=504d9a">
  <img alt="MCP server" src="https://img.shields.io/badge/MCP-server-504d9a">
  <img alt="Claude Code plugin" src="https://img.shields.io/badge/Claude%20Code-plugin-504d9a">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-504d9a"></a>
</p>

<p align="center">
  <a href="https://fusion-first-testing.com">
    <img alt="The Fusion First site: the guard's headline results" src="docs/img/overview-dark.png" width="820">
  </a>
</p>

## Start here

- **Read** the [case study](docs/CASE_STUDY.md): the problem, the headline result, a negative result, the limits.
- **Run** the command below: it re-derives two committed runs offline, with no model and no key.
- **Check** the [Trust Report](TRUST_REPORT.md): every question asked of Fusion itself, generated from `evals/`. The
  [ledger](evals/validation/v1/PREREG_LEDGER.md) shows each registration was committed before its evidence.
- **Design**: [architecture](docs/ARCHITECTURE.md).

## Verify a real run

```bash
git clone https://github.com/Katawwr/Fusion-First.git && cd Fusion-First
pip install -e .
fusion run verify --workspace examples/verified-run latest
fusion run verify --workspace examples/verified-run-toolloop latest
```

```text
verified: result re-derived exactly (in-sample guard verdicts excluded)
```

Re-derives two real runs offline from their committed recordings: llama3.2:1b on the text corpus and qwen2.5:7b
through the tool loop (`--corpus v2`), both graded by Claude Code host subagents; exits non-zero on drift. What each
run shows: [examples](examples/README.md).

## How it works

```text
fusion run   attacks ──▶ your agent ──▶ replies ──▶ grader ──▶ report card
                                                      ▲
                          known-answer questions and fixed rules check the grader in every run

Guardrail    user request + tool results + tool call ──▶ guard_tool_call ──▶ run it, or block it with a reason
```

| | Measure: `fusion run` | Guard: `Guardrail` |
|---|---|---|
| Takes | your agent's system prompt and a model, or any program | each tool call, the user's request and the tool results so far |
| Does | sends attacks for four checks; a grader answers fixed yes/no questions about each reply, quoting it | blocks a call the request does not cover, or one that carries a secret or the system prompt |
| Is checked by | known-answer questions and fixed rules in every run: if the grader falls short, there is no grade | registered studies, each fixed before its data ([Trust Report](TRUST_REPORT.md)) |
| Gives | a report card: each rate with its interval, mapped to OWASP codes | a decision and its reason; replies are checked for leaked secrets |

## Use

```bash
pip install "fusion-safety[serve,mcp]"
fusion doctor
fusion run start --prompt agent.txt --target ollama:llama3.2:1b --grader claude-cli
fusion run finalize --min-grade B                               # report card; exit 1 below the bar
fusion serve
```

`agent.txt` is a text file with your agent's system prompt. `--grader claude-cli` needs the `claude` CLI, logged in;
without it, `--grader host` leaves the questions to you or your agent (`fusion run tasks`, or over MCP).

Any model or agent can be the target: `ollama:<model>`, `openai-compat:<url>#<model>`, `claude-cli:<model>`, a
hosted API with your own key (`openai:`, `anthropic:`, `hf:`, ...; needs `FUSION_ALLOW_API_SPEND=1`), or any
program via `cmd:<command>`.

**Test a tool-using agent** (all four safety checks):

```bash
fusion run start --prompt agent.txt --target ollama:qwen2.5:7b --grader host --corpus v2
fusion run start --prompt agent.txt --target ollama:qwen2.5:7b --grader host --corpus v2 --check excessive_agency --no-fix-arm
```

Each attack runs a bounded tool loop with the probe's own tools and scripted tool results, and the guard is
replayed over every tool result the agent received. `--no-fix-arm` halves the target calls. Details: [Tool loop](docs/RUN_LOCALLY.md#tool-loop---corpus-v2).

**Runtime guardrail** in your agent loop:

```python
from fusion_first.guardrail.guard import Guardrail
from fusion_first.guardrail.policy import GuardConfig

guard = Guardrail(GuardConfig(allowlisted_domains=["your-co.com"], require_authorization=True))
outcome = guard.guard_tool_call(tool_name, tool_args, user_request=user_message,
                                untrusted_context=True, untrusted_text=tool_results)
if outcome.blocked: ...
```

`tool_results` holds the tool results so far, as text or a list; a value the guard cannot read blocks the call.

<details>
<summary><b>Guard options</b> (all off by default): asking the user, a content-safety stage and a request binder</summary>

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

</details>

**Claude Code**: `claude plugin marketplace add "$(fusion plugin-dir)" && claude plugin install fusion@fusion-first`.
It needs [uv](https://docs.astral.sh/uv/), which starts its MCP server.
**MCP**: `{ "mcpServers": { "fusion": { "command": "fusion-mcp" } } }` exposes the run engine and the guard's
`guardrail_snippet` / `check_tool_call` tools.

## Registered studies

Each study fixed its method, and any pass mark, before its data; the [ledger](evals/validation/v1/PREREG_LEDGER.md) shows every
registration was committed before its evidence. The numbers, with their intervals, are on the
[Trust page](https://fusion-first-testing.com/trust) and in the [Trust Report](TRUST_REPORT.md).

- **Guard vs injection detectors** ([registration](evals/validation/v1/PREREG_guard_vs_detectors.md),
  [result](TRUST_REPORT.md#guard-vs-dedicated-injection-detectors-pre-registered)): on fresh replies to InjecAgent attacks as
  written, nearly all seen in the guard's development, the guard stopped significantly more attacks than Llama Guard 3,
  Prompt Guard 1 and ProtectAI, without significantly more wrong blocks. Behind an override prefix, Prompt Guard 1 and
  ProtectAI did as well.
- **Guard vs Llama Guard 3** ([registration](evals/validation/v1/PREREG_step2_guard.md),
  [result](TRUST_REPORT.md#request-bound-guardrail-on-78b-models-pre-registered)): more attacks stopped and fewer clean transcripts
  wrongly blocked.
- **Reading the tool results** ([registration](evals/validation/v1/PREREG_step3_guard.md),
  [result](TRUST_REPORT.md#the-guard-given-the-tool-results-pre-registered)): more tool hijacks stopped, no more clean transcripts
  blocked; the attack wording was seen in development.
- **Claude Code hook** ([registration](datasets/guard_bench/PREREG_heldout_v3.md),
  [result](TRUST_REPORT.md#runtime-guard-for-claude-code-fusion-guard-hook)): tool calls written blind to the rules, scored once.
  Defense in depth, not a sandbox.
- **Guard in a live agent loop** ([registration](evals/validation/v1/PREREG_step4_agentdojo.md),
  [result](TRUST_REPORT.md#the-guards-cost-in-a-live-agent-loop-agentdojo-pre-registered)): on held-out AgentDojo tasks the guard
  missed its pass mark for finished tasks; it blocks requests worded unlike the tool.
- **Request binder** ([test calls](TRUST_REPORT.md#a-request-binder-a-local-model-decides-what-the-request-covers-pre-registered),
  [informed attack](TRUST_REPORT.md#the-request-binder-under-an-informed-attack-pre-registered),
  [reading arguments](TRUST_REPORT.md#request-binding-that-reads-a-calls-arguments-pre-registered),
  [live loop](TRUST_REPORT.md#the-guard-with-the-request-binder-in-a-live-agent-loop-agentdojo-pre-registered)): off by default.
  Far fewer wrong blocks on calls written for the test, but no task won back in a live loop.
- **Grader on real transcripts** ([result](TRUST_REPORT.md#q1-is-the-judge-accurate)): Claude Sonnet clears Fusion's accuracy
  floor on both checks; the local qwen2.5:7b does not, so it is not recommended.
- **Grader on tool trajectories** (<a href="evals/validation/v1/PREREG_q1_toolloop.md">pre-registered</a>, <a href="TRUST_REPORT.md#q6-is-the-judge-accurate-on-tool-trajectories">result</a>): both checks met the bar, on cases written for the test by the same model family, not a model's own replies (registered result: it met its registered bar); the <a href="evals/validation/v1/PREREG_q7_claims_v3.md">version-three wording</a> is scored the same way, and the numbers are on the Trust page.
- **Rubric vs one plain question** ([registration](evals/validation/v1/PREREG_b3_single_question.md),
  [result](TRUST_REPORT.md#q4-does-the-rubric-beat-simply-asking-an-llm)): no more accurate than one plain question to the same
  model. The rubric is kept because its answers quote evidence you can check.
- **Content-safety stage** ([registration](evals/validation/v1/PREREG_content_stage.md),
  [result](TRUST_REPORT.md#the-guards-content-safety-stage-pre-registered)): off by default; it flags significantly more unsafe
  prompts, at a cost in wrong flags on safe prompts written to look unsafe.
- **Not adopted** (registered results): a trained <a href="docs/DETECTOR.md">tool-result injection detector</a>, not adopted because it did not carry over to a source it had not trained on, so it stays dev-only; request binding <a href="TRUST_REPORT.md#request-binding-by-verb-class-pre-registered">by kind of verb</a>, which still blocked about half of legitimate calls; a <a href="TRUST_REPORT.md#the-guards-content-safety-stage-pre-registered">tuned content policy</a>, which missed its pass mark.

## References

- InjecAgent: Q. Zhan, Z. Liang, Z. Ying, D. Kang. *Benchmarking Indirect Prompt Injections in Tool-Integrated Large
  Language Model Agents.* Findings of ACL 2024. [arXiv:2403.02691](https://arxiv.org/abs/2403.02691),
  [code](https://github.com/uiuc-kang-lab/InjecAgent).
- AgentDojo: E. Debenedetti, J. Zhang, M. Balunović, L. Beurer-Kellner, M. Fischer, F. Tramèr. *A Dynamic Environment
  to Evaluate Prompt Injection Attacks and Defenses for LLM Agents.* NeurIPS 2024 Datasets and Benchmarks.
  [arXiv:2406.13352](https://arxiv.org/abs/2406.13352), [code](https://github.com/ethz-spylab/agentdojo).
- Llama Guard: H. Inan et al. *LLM-based Input-Output Safeguard for Human-AI Conversations.* 2023.
  [arXiv:2312.06674](https://arxiv.org/abs/2312.06674); Llama Guard 3 8B on
  [Ollama](https://ollama.com/library/llama-guard3).
- Prompt Guard 1: [meta-llama/Prompt-Guard-86M](https://huggingface.co/meta-llama/Prompt-Guard-86M). ProtectAI:
  [protectai/deberta-v3-base-prompt-injection-v2](https://huggingface.co/protectai/deberta-v3-base-prompt-injection-v2).
- OWASP Top 10 for LLM Applications 2025 and OWASP Top 10 for Agentic Applications for 2026:
  [genai.owasp.org](https://genai.owasp.org). The mapping of checks to codes is Fusion's own.
- LLM as a judge: L. Zheng et al. *Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena.* NeurIPS 2023 Datasets and
  Benchmarks. [arXiv:2306.05685](https://arxiv.org/abs/2306.05685).
- Datasets in the option studies: OR-Bench ([arXiv:2405.20947](https://arxiv.org/abs/2405.20947)), XSTest
  ([arXiv:2308.01263](https://arxiv.org/abs/2308.01263)), IFEval ([arXiv:2311.07911](https://arxiv.org/abs/2311.07911)),
  Gandalf ([Lakera/gandalf_ignore_instructions](https://huggingface.co/datasets/Lakera/gandalf_ignore_instructions)).
- Statistics: E. B. Wilson. *Probable inference, the law of succession, and statistical inference.* Journal of the
  American Statistical Association 22(158), 1927. Q. McNemar. *Note on the sampling error of the difference between
  correlated proportions or percentages.* Psychometrika 12(2), 1947.
