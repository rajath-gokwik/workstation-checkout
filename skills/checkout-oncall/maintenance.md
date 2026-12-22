# Updating this skill

When the user says "update the oncall/checkout skill" (usually after a session), do two passes.

**Pass 1 — review the skill against the session (not only what they asked to add).** Re-read SKILL.md
and the reference files, then go through the conversation looking for gaps between what the skill says
and what they actually wanted:
- **Overrides**: places where the skill (or your default) said one thing and they asked for another —
  e.g. a draft they reworded, a step they skipped or reordered, "don't ask me that", "just do it",
  "not like that". Change the skill so next time you'd do it their way first; delete the old guidance.
- **Unspoken expectations**: things they had to ask for that you should have done anyway (verify
  before claiming, read code, run locally, check the live signal, use a tool you didn't think of).
  Make them defaults.
- **Preferences and style**: how they want answers (length, format, tone), what they care about vs
  ignore, how much they want explained, when they want options vs a recommendation.
- **Friction**: questions you asked that they found unnecessary, things you over-explained, tool
  detours that wasted time, approvals they gave so routinely they could become standing rules (only
  where safety rules allow — never for sends, closes, payments or credentials).
- **Stale or wrong content**: anything the session proved outdated (a tool limit that's gone, a
  workaround no longer needed, an example that no longer matches their style). Fix or remove it.
- **Structure**: if SKILL.md is getting long or a section belongs in a reference file, move it.

**Pass 2 — add new knowledge** to every file the session touched:
- **Writing** (~/.claude/skills/writing/SKILL.md): any feedback on wording — edits they made to drafts, phrasing they
  rejected or preferred, tone notes ("too formal", "don't say X"). Turn each into a rule or swap in a
  better example; replace outdated guidance rather than stacking contradictions.
- **Rules / lessons**: new standing instructions → SKILL.md rules; console card behaviour → console.md;
  corrections they made → lessons.md (under its theme), unless the rule already lives elsewhere — then
  sharpen that rule and add the ticket id to it instead of a new entry.
- alerts.md (new alerts, rule quirks), merchant-cases.md (merchant behaviour, under its area), jira.md
  (transitions, board routing), slack.md (channels, what's ours, reply patterns), queries.md (data gotchas,
  in the section for that source).
- **Operational flows** (browser.md or a new `<flow>.md`): any new "how to do X" learned in the session —
  opening a surface (checkout, merchant dashboard, admin tools), a login path, a tool or script built or
  changed, a command sequence that worked, a workaround for a tool limit. Write the steps that actually
  worked, the URLs/selectors, what needs the user (OTP, approvals), and the safety limits.

Then show the user a short summary: per file, what changed and **why** (quote the moment in the session
that caused it, e.g. "you reworded my FIRE reply to drop the numbers"). Call out anything you removed
or reversed so they can object. Keep SKILL.md around ~150 lines; move detail into the reference files.

## Holistic pass (every ~2 weeks)

Wrap-ups only ever add. Every ~2 weeks (or when SKILL.md passes ~200 lines), do one pass over both skills
(checkout-oncall and checkout-dev) instead of a session update. First pass: 6 Dec 2026 (SKILL.md 430 → 161).

1. **Read everything first**: `git log --stat` since the last pass, then every file in full.
2. **One canonical place per rule.** Grep for the rule's key words across files; keep it once in the file
   that owns the topic and replace the others with a pointer (`console.md › Cards`). Ticket ids from the
   duplicates move onto the kept rule as evidence. Typical repeats: "re-read the ticket before the card",
   "don't park on wait", DB keys (`merchant_config.id` = MID), epoch/IST conversion, zsh ref quoting.
3. **Contradictions**: keep the later or better-evidenced one (check `git log -S '<phrase>'` for dates); say
   which you kept in the commit message.
4. **Stale content**: a workaround for a bug since fixed (console commits, merged PRs) or a tool that changed
   goes. If you can't tell whether it's still true, keep it as it is — don't guess-delete.
5. **merchant-cases.md**: merge cases with the same mechanism; cut "who closed it / card went unused"
   narration to the verdict and the reply shape; keep code paths, flags, PRs, MIDs.
6. **Length budget**: SKILL.md ~150–170 lines (writing, rules, method, file index); detail lives in
   reference files. The pass should be net-negative in lines across the skill.
7. **Never drop**: safety rules (sends, closes, approvals, credentials, PII, prod writes), the user's explicit
   preferences, verified tool facts, query gotchas, URLs/IDs a flow needs. Add no secrets or customer PII.
8. **Style**: rewrite touched text to the writing skill (plain, short, concrete). Check both frontmatter
   descriptions still match what the skill does, and that cross-references (`file › section`, incl.
   checkout-dev → checkout-oncall) still resolve.
9. **Commit** small and per topic in each skill repo, `refactor(skill): …` with what was merged or removed.
