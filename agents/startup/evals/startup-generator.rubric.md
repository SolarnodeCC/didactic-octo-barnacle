# Startup Generator rubric

Rubric version: sg-brief@1

The judge of the Startup Generator eval reads this rubric (REQ-AGENT-015 AC5, ADR 0138). It reads the frozen input and one output, and gives a pass or a fail for each criterion below, with a reason of at most 200 characters. Code checks the contract, the enums, the price, the terms, and claims of validation; the judge decides only what code cannot.

1. **Value proposition.** It names a customer and a pain that the input supports, and what the product changes for them. A slogan with no pain fails.
2. **Next steps.** Each step is a concrete action a small team can start this quarter. "Do market research" fails; "interview five HR leads about focus time" passes. At least one step addresses a Relevance constraint.
3. **Problem kill question and stop criterion.** The question would show the Problem Discovery problem false. The stop criterion is a result that can be observed.
4. **Customer kill question and stop criterion.** The question tests that the target customer has the pain and would buy. The criterion can be observed.
5. **Market kill question and stop criterion.** The question tests the size or the reachability of the SAM given. The criterion can be observed.
6. **Reason-to-win kill question and stop criterion.** The question tests the gap or the differentiation against the competitors given. The criterion can be observed.
7. **Why-now kill question and stop criterion.**
   - When the input names a trigger, the question tests that trigger.
   - When it names none, the entry says so and asks what would make the timing right.
   - The criterion can be observed.

For every criterion:

- Judge only what the output states.
- Do not judge whether the business would succeed.
- An entry that claims that an element has been validated fails its criterion.

Before the judge decides an eval, its verdicts are compared with the owner's on at least 20 outputs. It is used only when they agree on at least 90 % of the criteria. Until then its verdicts are reported only.

## Calibration

None yet.
