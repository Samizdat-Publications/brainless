# START HERE: BRAINLESS (slime mold lab)

This is your handoff package. It is built to run mostly autonomously, with a checkpoint at the end of each milestone.

## 1. Put it in place (PowerShell)

Save the zip to your Downloads folder, then:

```powershell
cd "$env:USERPROFILE\Downloads"
Expand-Archive -Path ".\Brainless_handoff.zip" -DestinationPath "C:\Users\stewa\Documents\Claude\Brainless" -Force
cd "C:\Users\stewa\Documents\Claude\Brainless"
git init
git add .
git commit -m "Handoff package"
```

Then open `C:\Users\stewa\Documents\Claude\Brainless` as the project folder in Claude Code (desktop app).

## 2. Threads, models and effort

Effort is picked when a thread starts, so plan on a few threads:

| Thread | When | Model | Effort |
|---|---|---|---|
| **1. Plan** | First | Opus 5.5 | **xhigh**, in plan mode |
| **2. Build core** | M0 to M3 | Opus 5.5 | **high** |
| **3. Build content** | M4 onward (switch back to high for the behavior half of M5 if thread 3 struggles there) | Opus 5.5 | **medium** |

Subagents are covered in the package (`handoff/STUDIO_PIPELINE.md` section 7): Opus 5.5 medium for features, Sonnet 5.5 for mechanical work, and Fable 5.2 only for named hard problems or after two failed Opus attempts, capped at 3 Fable calls per milestone.

Fable in this project should rarely be needed. The two likely spots are the network "consolidation" solver (maze and Tokyo accuracy) and anticipation tuning.

## 3. Paste this into thread 1 (plan mode, Opus 5.5 xhigh)

```
Read CLAUDE.md, then every file in handoff/ in the order CLAUDE.md lists. You are planning BRAINLESS, a polished, scientifically faithful slime mold lab game for the web.

Produce PLAN.md containing:
1. Your understanding of the game in 10 lines or fewer.
2. The final architecture: the M0 spike question (three.js WebGPURenderer plus raw WGSL compute coexistence, or pure raw WebGPU), with how you will decide it, and the src/core boundary.
3. A task breakdown for every milestone in handoff/MILESTONES.md, with which tasks go to which subagent model per the policy in STUDIO_PIPELINE.md section 7.
4. A risk register: top 8 risks (start with thin-tube shimmer, the consolidation solver, and Tokyo data digitizing), each with a mitigation.
5. Anything in the handoff you disagree with, with a better alternative. You have authority to improve the design if it serves the pillars; record such changes in DECISIONS.md.
6. Questions for Stewart, but only true decisions. Default everything else.

Also create PROGRESS.md, DECISIONS.md, ASSET_LEDGER.md (empty templates).
When the plan is done, stop and show me the summary. I will start a new thread at high effort to build.
```

## 4. Paste this into thread 2 (Opus 5.5 high)

```
Read CLAUDE.md, PLAN.md, PROGRESS.md and the handoff/ docs. Execute M0 through M3 per PLAN.md and handoff/MILESTONES.md.
Run autonomously. Post a CHECKPOINT at the end of each milestone in the format from STUDIO_PIPELINE.md section 8, then continue unless you hit a true blocker. Before reading my Noclip .env for API keys, ask me first.
```

## 5. Paste this into thread 3 (Opus 5.5 medium), after M3 is tagged

```
Read CLAUDE.md, PLAN.md, PROGRESS.md and the handoff/ docs. Continue from the latest checkpoint and execute M4 through M9.
For simulation or shader problems, delegate to an Opus 5.5 high subagent (or Fable per policy) instead of grinding at medium.
Run autonomously with a CHECKPOINT per milestone. Ask me before any public deploy.
```

## 6. What you'll see
- A checkpoint per milestone with screenshots, detector pass rates, spend and any questions.
- Questions are batched. Answer them when you are free, and it keeps going on everything else.
- The first "wow" moment should be the M2 sign-off shots (macro front and the light-box network).
