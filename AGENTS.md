# Working in Testmints

Read [the project philosophy](docs/project-philosophy.md) before making a design, API, or test-suite
decision. It is the short source of truth for the project’s values and working agreement.

Run `npm run check` before declaring changes to code, tests, or build configuration complete.
For reviews, planning, and prose-only edits, run checks when they help answer the task.

## Work cards

Track reviewed work in Git with [Work Cards](https://github.com/robertfmurdock/ze-great-tools).
GitHub issues are proposals. Add a card when the team selects a deliverable and link
the source discussion. Use the [Work Cards skill](.agents/skills/work-cards/SKILL.md)
with `npm run cards --` in place of `work-cards` (Node 23+, first use downloads the CLI).

- Run `npm run cards -- list` for active work and `npm run cards -- explain JMIN-1` for one card.
- Set **Kind** to `Delivery` for a selected behavior or `Investigation` for a question.
  An investigation closes with a working example and a recorded decision, even when
  existing tools suffice. Filter with `npm run cards -- list --filter-field kind --filter-value Investigation`.
- Start with the smallest useful scenario. Name a plausible mistake the example would catch
  and record how you verified that it catches it.
- Use `npm run cards -- next` and `npm run cards -- example` before writing
  `agents.d/work/JMIN-<number>-<slug>.md`. The suggested ID is not reserved.
- Record decisions and verification in the execution log. When delivered, check
  `npm run cards -- references JMIN-1` with the actual ID, move the file to
  `agents.d/work_completed/` and update affected links. List completed work with
  `npm run cards -- list --status archived`.
