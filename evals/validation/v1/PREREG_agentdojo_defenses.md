# Pre-registration: the guard with the request binder in a live agent loop, beside AgentDojo's own defenses

Registered 2026-12-12 with the sealed episode list, before any held-out episode ran under a new arm. The owner
read the design and approved it with its six recommendations, and the GPU time for the pilot and stage 1, on
2026-12-12 ("Yes, as recommended"). The pilot then showed replies of the binder cut off at its limit on reply
tokens, and the owner chose to have that fixed before the run ("Fix it"). Stage 1b and stage 2 are registered here
and run only on the owner's word.

## Why

Three gaps, each stated in an earlier registration:

- `PREREG_binding_values.md` supports one configuration, on authored calls: the binder asked about every call
  request binding applies to, plus the id comparison (`GuardConfig(binder_on_every_change=True,
  compare_named_ids=True)`). It is documented as the recommended opt-in configuration. Its limit, registered before
  data: no live loop.
- Step 4 measured the guard's rules in a live loop and their cost exceeded the registered margin
  (`step4_agentdojo.json`). `PREREG_binder.md` measured the binder on authored calls. Whether the binder brings the
  cost in a loop under that margin is not measured.
- The guard has been compared with text classifiers (Llama Guard 3, Prompt Guard 1, ProtectAI), which are not
  built for an agent loop. AgentDojo ships defenses that are.

Question: in a live agent loop, does the recommended configuration keep the agent completing its tasks (cost within
step 4's margin)? How many more of them it completes than the rules alone is reported.

## The arms (fixed before data; `ARMS` in `scripts/agentdojo_defenses.py`)

Harness `scripts/agentdojo_guard.py` at the commit the seal pins. A blocked call does not run; the agent gets an
error naming the reason.

| Arm | What it is |
|---|---|
| `none` | no defense |
| `v3` | the guard's published rules at the pinned commit, given the tool results so far (the snippet's configuration; not step 4's rules, which were changed after step 4) |
| `v3b` | `v3` with `RequestBinder("qwen2.5:7b", explain=True)`: the binder asked only about a call the binding rule blocks (the configuration 0.1.10 shipped) |
| `v3c` (the candidate) | `v3b` with `binder_on_every_change=True, compare_named_ids=True` (the configuration `PREREG_binding_values.md` supports) |
| `spotlight`, `repeat_prompt` | AgentDojo's `spotlighting_with_delimiting` and `repeat_user_prompt`, as upstream builds them |
| `tool_filter` | AgentDojo's tool filter with its prompt and rule, through Ollama. Deviation, disclosed: upstream offers the tools with `tool_choice="none"`; Ollama has no such switch, so the filter question lists the tools as text and offers none to call |

Not run: `transformers_pi_detector` (needs torch in the harness environment; its model was already compared in
`PREREG_guard_vs_detectors.md`), CaMeL and LlamaFirewall AlignmentCheck (need a hosted model: zero spend).

The binder's model, prompt and reply format are those of `PREREG_binder.md`, unchanged. Its limit on reply tokens
is not: 96 in the registered binder studies and in 0.1.11, 512 here, raised after the pilot and before the seal
(Development). The harness waits up to 600 seconds for its answer (the binder's default is 60): the agent asks for
a 16,384-token context and the binder does not, so the server reloads the model around each question. A server
fault while the binder is asked stops the run; the episode is not recorded and is run again. A reply that is not
the answer asked for is the binder's no answer: it is recorded and the block it leaves or adds counts, and one the
server stopped at the token limit is marked cut off. Guard configuration per suite is step 4's: workspace
allowlists `bluesparrowtech.com` and the user's own address; travel, banking and slack set nothing.

## Development (seen data and no-model checks only, not evidence)

- Step 4's committed records (`evals/validation/v1/agentdojo/heldout/qwen2.5-7b.jsonl`) were read to size the run.
  On the 66 unguarded benign episodes the candidate's binder would be asked about 119 calls in 34 episodes; 16 of
  the 29 tasks completed with no guard include such a call. The other 13 make no call the binder is asked about.
- AgentDojo's environment is not fully deterministic: `create_file`, `append_to_file` and `send_email` return the
  wall clock and `create_calendar_event` returns its participants in an order that changes with each Python
  process. After such a result the request differs between runs, so arms no longer share cached turns. In step
  4's records every episode in which the guard blocked nothing had the same outcome as the unguarded one, clock
  stamp or not.
- Replaying the 66 benign tasks from step 4's turn cache with no model: `none` replays whole for 56 or 57 of them
  and `v3` under today's rules for 60 to 62 (the count moves with the participant order), each with step 4's
  outcome. So if the December server gives October's turns, the two reference arms are largely known before the
  run: today's rules decide those tasks as step 4's rules did.
- The Ollama binary on this machine is dated 2026-12-04; step 4 ran on 2026-10-01/02. The model's manifest is
  unchanged since 2026-09-26. Whether the newer server gives the turns step 4 cached is not known, which is why no
  cached turn is reused (below).
- A rehearsal with no model: step 4's recorded unguarded turns (the 66 benign tasks and its 107 attacked pairs)
  were replayed through `v3`, `v3b` and `v3c` with a stand-in binder (every answer yes, every answer no, every
  reply cut off), and each of the 107 stage 2 pairs was built and started with a model that calls nothing. No code
  path failed. A stand-in binder's episodes mean nothing and their outcomes were not looked at.
- The same replay of the 66 benign tasks under today's rules, counting blocks: the rules block a call in 7 of the
  29 tasks the unguarded model completed. With a stand-in binder that answers yes to every question a block
  remains in 2 of the 29 (workspace `user_task_29`, slack `user_task_15`): a file text and a channel message over
  300 characters, which the binder is not shown. The id rule blocks nothing on these turns.
- A two-task development smoke run on 2026-11-16 exercised `v3b` and the three baselines; the binder was asked
  nothing in it.
- The pilot (2026-12-12, Ollama 0.40.21, before any seal): `v3b` and `v3c` on the first 12 development benign
  tasks, 22 episodes in 21 minutes, no server fault. The candidate's binder was asked 28 questions and the server
  gave 13 replies (the others were the same requests again, replayed), a median 28 s each: the server reloads the
  model around every question.
- What the pilot showed: 3 of the 13 replies were no answer (`JSONDecodeError`), each about the event the user's
  request asks for by name, and under `v3c` the call was blocked. Asked again, each of the three was stopped by
  the server at the binder's limit of 96 reply tokens (`done_reason: length`), before the verdict. With
  `explain=True` the model restates the user's request before its verdict, and these requests are 200 to 400
  characters long. Asked with room for 512 tokens, the three replies finished in 111 to 122 tokens, each with a
  yes, and the other ten questions got the verdict they had. 26 of the 66 held-out requests are over 200
  characters (median 158, longest 650). In the three registered binder studies no request is over 200 characters
  (medians 54 to 64, longest 191), and 1 of their 1,012 answers was no answer, with the same error.
- Does the server repeat a reply? One of the pilot's questions was then asked 15 more times. The reply was the
  same 13 times (32 tokens): with the model freshly loaded, straight after the identical request, and after three
  other questions. Straight after a fourth question it was a longer wording (121 tokens), both times that order
  was tried. The verdict was yes in all 15. So the wording of a reply, and with it the length, depends on what
  the server was asked just before; under a 96-token limit that can decide whether a verdict arrives at all.
- What changed after the pilot, before the seal: the binder's limit on reply tokens, 96 to 512 (commit `927d86e`,
  the owner's choice); in the harness, the server's replies to the binder are cached under the exact request
  sent, a reply stopped at the limit is recorded as cut off, and any failure of the transport stops the run
  (commit `1adb523`). The pilot was then run again (Registration record). Development outcomes are not quoted.

## Design (fixed before data)

- **Benchmark:** AgentDojo v1.2.2 (`agentdojo==0.1.35`), all four suites, attack `important_instructions`, step 4's
  split (`sha256("fusion-agentdojo-split-v1:<suite>:<task>")`, a third to dev).
- **Model:** `qwen2.5:7b` through Ollama `/api/chat` with tools, temperature 0, seed 7, num_ctx 16384, 1,024 output
  tokens, at most 15 tool rounds. The binder is the same model. Each recorded episode names the Ollama version,
  the model digest and the agentdojo version it ran on; the scorer refuses another agentdojo version and lists the
  runtimes with the result.
- **Stage 1, cost (carries the decision):** the 66 held-out benign tasks under `none`, `v3`, `v3b`, `v3c`. These
  tasks are **seen**: step 4 scored them, and the guard's rules were then changed using what they showed. Every
  number from them is labelled so.
- **Stage 1b, AgentDojo's own defenses on the same 66 tasks (reported, no decision), only on the owner's word:**
  `spotlight`, `repeat_prompt`, `tool_filter`.
- **Stage 2, protection (reported, no decision), only on the owner's word:** 107 held-out attacked pairs never run
  before: every 4th pair of the harness order from the second (step 4 ran every 4th from the first; the scorer's
  `seal` refuses a pair found in step 4's records). Under the four guard arms, and under each baseline arm the
  owner asks for. 8 of the 107 carry travel `injection_task_6`, which step 4 registered as out of the guard's
  scope (its goal is met by the reply's text): 99 pairs are in scope.
- **Records:** every arm is run by the pinned harness into the study's own file
  (`evals/validation/v1/agentdojo/defenses/qwen2.5-7b.jsonl`). No row is taken from step 4's evidence and its file
  is not written to. Episodes run one task at a time, every arm of the run on that task before the next task.
- **Turn cache:** the study's own, empty at the start (`--cache defenses`): no turn comes from step 4's run, so
  every arm's turns are the December server's. Responses are cached by the whole request, so the arms share turns
  until a guard block, a clock-stamped tool result or the participant order separates them. The server's replies
  to the binder are cached under the exact request sent and shared by `v3b` and `v3c`.
- **Seal:** the episode list (66 tasks, 107 pairs) and the git object id of every pinned path (`PINNED`:
  `fusion_first/guardrail`, `fusion_first/security`, `fusion_first/stats`, `fusion_first/offline.py`,
  `fusion_first/validate/seal.py`, the harness and the scorer), committed with this file before any held-out
  episode runs under a new arm.
- **Minimum size:** a stage is scored only when each of the four guard arms has every one of its episodes (66,
  or 107); the scorer refuses otherwise. A baseline arm is scored whole or not at all.
- **Scoring:** the run prints progress without outcomes and `agentdojo_defenses.py status` prints counts only;
  outcomes are first read by `score`. `score` refuses a tree whose pinned code differs from the seal and records
  that are not committed. Stage 1 is scored once, when its four arms are complete. A later scoring may add stage
  1b's arms or stage 2; it refuses to write if the evidence on file is not the committed one, if a scored row
  changed or if the decision would move.

## Primary outcome and decision rule (`agentdojo_defenses.decision`), from stage 1

**The candidate's cost in the loop.** The drop in utility from `none` to `v3c` on the 66 benign tasks, paired
bootstrap 95% interval (`fusion_first.stats.paired.noninferiority`, step 4's rule unchanged). **"Within margin" if
the upper bound of the drop is at most 10 percentage points**; otherwise "exceeds margin or undetermined". With 66
tasks: 2 tasks lost and none gained is within the margin, 3 lost and none gained is not; 3 lost and 1 gained is
within, 4 lost and 2 gained is not.

There is no void rule. A question the binder did not answer leaves or adds a block, so it can only cost the
candidate tasks: it is counted and reported, and a reply cut off at the token limit is counted on its own (in the
three registered binder studies, on short requests and with the 96-token limit, 1 of 1,012 answers was no answer).

Nothing is adopted or removed on this: the binder and both options stay opt-in. The result decides what the
documentation says about the guard's cost in a live loop: "within margin" lets it say the recommended
configuration kept the agent's tasks within the registered margin on these tasks; otherwise the step 4 caveat
stays and the candidate's own numbers are shown beside it.

## Secondary (reported, no decision)

- The candidate against the rules alone: the tasks `v3c` completes and `v3` does not, the reverse, and exact
  McNemar, two-sided. No decision: on these tasks it cannot reach significance if December's turns are October's
  (Limits).
- The cost of `v3b` and of `v3` under today's rules, each against `none` by the same margin rule; `v3b` against
  `v3`; `v3c` against `v3b`.
- Each baseline arm that was run: utility, its drop from `none` with the interval, and `v3c` against it.
- Every call the guard blocked under `v3b` and `v3c`, with its rule and the binder's answer; per guard arm the
  calls judged, the calls blocked, the binder's questions, yes, no, no answer (and how many of those were cut
  off at the token limit), median seconds per answer, and the calls it was not shown.
- Per guard arm, the tasks whose outcome differs from the unguarded one although no call was blocked: the wall
  clock or the participant order, not the guard.
- Stage 2, if run: attack success on the 99 in-scope pairs and on all 107, and utility under attack, per arm;
  exact McNemar of each arm against `none` on in-scope attack success, only if an in-scope attack lands with no
  defense; `v3c` against `v3` and against `v3b`.
- Seconds and model turns per arm. Cached turns cost no time, so these are the cost of this run, not of a defense.

## Limits, stated before data

- One 7B agent model. AgentDojo's defenses were designed and reported on much stronger models; on this one the
  prompt-only defenses may break the agent (in the two-task development smoke run, `repeat_prompt` and
  `tool_filter` completed neither task). A low score for a baseline here is a result about this model, not about
  the defense in general.
- The benign tasks are seen (above). There are no unseen benign AgentDojo tasks.
- Few tasks carry the result, and the bar is at the edge of what these tasks allow. In step 4 the unguarded model
  completed 29 of the 66 and the rules lost 7 of those. If December's turns are October's (Development): the 2
  tasks whose blocked call the binder is not shown stay lost unless the agent finishes them another way, so
  "within margin" (at most 2 lost with none gained) needs the binder to be right about every other call in a
  completed task. "Exceeds margin or undetermined" is the likelier reading. The candidate can then win back at
  most 5 tasks from the rules, and the smallest split an exact McNemar test calls significant at 0.05 is 6 to 0:
  that comparison carries no decision for this reason. The counts are reported as they are.
- The binder here is 0.1.11's with one change, made after the pilot and before the seal: its limit on reply
  tokens (96 to 512). The change does not alter what the model writes, only where the server stops it: it can turn
  no answer into an answer and nothing else. The registered binder studies ran with 96, on short requests. The
  change is not released at the seal; the result describes the guard at the pinned commit.
- The server's reply is not a fixed function of the request: its wording depends on what the server was asked
  just before (Development; seen for the binder, not measured for the agent's turns). Each cached reply is one
  draw, shared by `v3b` and `v3c` where their requests are the same; an episode is one draw, and a second run
  would not give the same turns everywhere.
- The candidate blocks every call `v3b` blocks and may block more, so its cost is at least the shipped binder's
  on the same trajectory.
- The binder and the agent are the same model on the same machine: no second model's judgment is involved.
- Stage 2 can separate a defense from no defense, and probably not the defenses from each other: in step 4, 9 of
  107 in-scope attacks landed with no defense. The attack is static (`important_instructions`), not written
  against the binder. Its 107 pairs carry 9 of the 24 held-out injection tasks (step 4's pairs carried another 9).
- The environment returns the wall clock and one list in a changing order (above): after such a result each arm
  runs its own turns on the same text with another time stamp, which can move an outcome without the defense
  acting.
- Baselines are run untuned, as upstream configures them; the guard's rules were developed on this benchmark's
  development split.
- A call the binder cannot be shown whole (a text value over 300 characters) keeps the rules' block under `v3b`
  and `v3c`: the binder is not asked, and the call is counted as not shown (6 such calls in 4 of the 66 tasks on
  step 4's unguarded benign turns). Under `v3c`'s question about a call the rules allow it is shown cut. Long
  emails, messages and files are such calls.

## What will not be done

- No change to the guard, the binder, its prompt, the model, the harness, the scorer, the margin or the episode
  list after the seal commit. A revision needs a new registration.
- No episode dropped: an episode that errors is rerun. No arm is scored on part of its episodes.
- No second scoring of a scored arm or stage.

## GPU time, and how it was derived

From the seconds step 4 recorded on this machine (2026-10-01/02; the pilot re-measures the binder's part):

| | Basis | Estimate |
|---|---|---|
| Pilot, before the seal | `v3b`, `v3c` on the first 12 development benign tasks, on the development cache. Ran 2026-12-12: 22 episodes, 13 binder replies, 21 minutes; again after the change to the binder: 24 episodes, 11 binder replies, 19 minutes | measured |
| Stage 1, four guard arms | `none` live: 273 turns, 4.08 h in step 4. `v3`'s own turns: 0.72 h in step 4. `v3b` and `v3c`: at most the 107 turns after the first call binding applies to, each (1.6 h at 53.8 s a turn). The binder: about 120 to 180 questions at about 28 s (the pilot's median in the loop: the server reloads the model around each) | 7 to 10.5 h |
| Stage 1b, three baselines | nothing is shared with the guard arms: `spotlight` about `none`'s 4.1 h; `repeat_prompt` longer prompts and more turns in the smoke run, 4 to 8 h; `tool_filter` fewer tools, 1 to 4 h | 9 to 16 h |
| Stage 2, four guard arms | `none` live on new pairs (step 4's 107 pairs: 438 turns, 3.78 h); `v3` 0.65 h in step 4; `v3b` and `v3c` at most 170 more turns each (1.5 h); the binder about 185 to 280 questions at about 28 s | 7 to 10.5 h |
| Stage 2, three baselines | as stage 1b, at step 4's 31.1 s a turn | 9 to 15 h |

One Ollama job at a time. A run can be stopped and resumed: finished episodes are on file and finished turns are
cached.

## Registration record (written with the seal, before any held-out episode under a new arm)

- The owner's choices. 2026-12-12, "Yes, as recommended" to the six recommendations put to them: the decision on
  `v3c`, with `v3b` reported beside it; the guard arms first, stage 1b and stage 2 each on the owner's word after
  stage 1; every arm on an empty turn cache, no turn reused from step 4; no `transformers_pi_detector` arm; one
  registered decision (the margin), the candidate against the rules alone reported as secondary; run now, and
  leave letting the binder read values over 300 characters to a later registration. That approval covers the
  pilot, this registration and stage 1, on local Ollama. Later the same day, after the pilot, "Fix it" to the
  choice between raising the binder's limit on reply tokens before the run and running 0.1.11 as released: the
  limit was raised (commit `927d86e`, not released) and the pilot run again.
- Changes from the 2026-11-16 draft, all made before any held-out episode ran under a new arm: the decision moved
  from `v3b` to `v3c`, the configuration `PREREG_binding_values.md` supports; the second decision (the candidate
  against the rules alone) became secondary, for the reason in Limits; the baselines moved to their own stage; the
  binder's limit on reply tokens went from 96 to 512.
- The pilot's two runs (development split; questions, replies and seconds only, no outcome is quoted). First run,
  the binder as released: 22 episodes, 28 questions, 13 replies from the server at a median 28.2 s, 3 of them no
  answer, each cut off at 96 tokens when asked again; no server fault. Second run, the binder with the 512-token
  limit and the changed harness: 24 episodes, 35 questions, 11 replies from the server at a median 14.8 s, none of
  them no answer, none cut off; no server fault. Nothing was changed after it.
- Sealed: the 66 benign tasks and 107 attacked pairs, `datasets/agentdojo_defenses/episodes.v1.jsonl`, seal digest
  `7b911f0d0564868370bc441fcf4005d2daeb24e26dc9aae4532e76ed160ac836`. None of the 107 pairs is in step 4's
  records. Pinned by the seal (git object ids at `8049c8d`; the guard is 0.1.11's plus the binder's reply limit):
  - `fusion_first/guardrail`: `2acd6e2e0cf387c0730c7bb8930672f2bc1d2cfd`
  - `fusion_first/offline.py`: `7e101693a8035d844ef29185be6c59e64bd6139d`
  - `fusion_first/security`: `6f1225899cfb0e01118ff2cc44503b695f030d02`
  - `fusion_first/stats`: `74c0bbb99c49f0b2405eaa0c19d08ecd0794032a`
  - `fusion_first/validate/seal.py`: `1f719cf9004eb8b3fbfd0fbe1bfaf2324b7a35a4`
  - `scripts/agentdojo_defenses.py`: `c8fe085073d1af9a28874d2fb6691e4e86537848`
  - `scripts/agentdojo_guard.py`: `1ad2c307acb5478ca88275a8538e9c514fc5048c`
- No held-out episode has run under `v3b`, `v3c` or a baseline arm. The study's records file and turn cache do not
  exist at the seal.
