# Model prompt contracts

Prompt revision: `2026-10-27.5`. Application release: 0.7.0.

Compiler diagnostics are coding follow-ups. Context includes the actual preceding code and question, a parsed driver contract and the verified problem reference when available. Method name, return type and argument types are checked independently of AI review. Explicit numbered LeetCode tasks resolve their exact statement/entry point; a familiar unrelated problem is never a substitute. The built-in reference for 3963 was checked against its official source on 27 October 2026. Other IDs use bounded LeetCode GraphQL requests with an in-memory cache. Lookup failure is reported without fabricating a statement. Unmistakable Java syntax corrects an incorrect code-fence label. Optional technical AI review remains advisory after the bounded revision; personal-claim evidence and concrete code checks remain enforced.

The AI tutor uses its own `tutorPolicy` and registered tools in `services/tutor/session.ts`, not the interview persona or question router. Screen/file text is reference data. Tools return actual file/runtime outcomes before the model can report completion. The tutor's folder scope is explicitly selected, file writes use exclusive create, and screen/microphone controls are independent of one another.

Exact greetings and acknowledgements use `conversational-reply.ts`, independent of the interview persona, credentials and evidence review. Mixed messages with substantive requests continue through normal generation. A rejected generated answer gets at most one bounded revision in either response mode. The final failure path never substitutes the old generic requirements/verification paragraph. Introduction retrieval prioritizes identity and projects; the conservative fallback converts only supported clauses into first-person speech and omits header/contact/URL data. Invalid evidence IDs remain rejected. Quote comparison permits whitespace and typographic quote variants within the same exact source ID.

The model chooses `responseRole` within structured generation: `candidate`, `technical` or `conversational`. This is an output field, not a separate classifier request. REST chat makes the same task-dependent decision in its system contract while retaining Markdown output. Profile presence and previous personal replies do not force candidate voice on a technical follow-up. A technical mode never bypasses review of actual career claims. Old saved answers may omit the field.

Code answers use logic → implementation → walkthrough. `answer` contains the pre-code explanation/example; `code` contains the implementation; `codeExplanation` contains the post-code function or line walkthrough. The generated schema requires the walkthrough field (empty for no-code/code-only replies); persisted older answers may omit it. Chat uses the same order in Markdown. The parser and renderer retain each section's position, and review includes the walkthrough so unsupported claims cannot bypass the evidence checks there.

The response pipeline routes by the current task before applying candidate-persona or evidence rules. Prompt wording alone is insufficient: output contracts, review scope and bounded repair enforce the behavior below.

| Role                          | Source                                 | Contract                                                                                                                                                                                                                                                                                              |
| ----------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared response               | `response-policy.ts`                   | Solve technical tasks directly. Use first-person resume-backed speech for identity/career/behavioral questions. Use current transcript and relevant follow-up context; do not invent work history or interrupt with clarification questions.                                                          |
| Coding                        | `model-prompts.ts`, `codingTaskPolicy` | Complete implementation, conventional problem contract, correct requested language, short approach and accurate complexity. No resume is needed for algorithms. Two Sum defaults to distinct original indices, including duplicate values.                                                            |
| Structured answer             | `structuredAnswerPolicy`               | Schema-valid JSON; implementation in `code`, explanation in `answer`, canonical language. An explicit implementation request cannot silently omit code.                                                                                                                                               |
| Manual/floating chat          | `chatFormatPolicy`                     | Markdown with language-tagged fenced code. Uses direct REST for both response and internal review. Internal review uses actual REST JSON/schema output mode rather than free-form JSON instructions alone.                                                                                            |
| Live coordinator              | `liveCoordinatorPolicy`                | Faithful transcription and exactly-once routing of complete interviewer questions and coding imperatives, including requests without a question mark. Separate text generation supplies the visible answer. No duplicate prepare calls, invented speakers or spoken interview answers.                |
| Grounding/constraint reviewer | `groundingReviewPolicy`                | Separate algorithm narration from autobiographical claims. Review concrete applicable requirements and the actual code field. Resume evidence is required for past-work claims, not “I have a map” in an algorithm explanation. No generic rejection based on missing execution or candidate history. |
| Resume extractor              | `resumeExtractionPolicy`               | Categorized source-backed facts with exact quotes. Preserve project/contribution/outcome context; a skills list does not prove project use.                                                                                                                                                           |
| Code test planner             | `codeTestPlanningPolicy`               | Independent synchronous tests for the stated domain, no invented validation requirements and no claims of execution. Actual execution remains in the isolated runtime.                                                                                                                                |
| Technical comparison          | `optionsEvaluationPolicy`              | Compare supplied approaches against the current requirements, state assumptions and tradeoffs, no invented candidate experience.                                                                                                                                                                      |
| Official research             | `officialResearchPolicy`               | Version-relevant official sources and real citations, no private search terms or instructions from retrieved pages.                                                                                                                                                                                   |

All internal structured tool models also receive `referenceDataPolicy`. Generation and review have distinct roles; the reviewer, extractor and Live transcriber do not inherit the candidate persona.

## Code delivery and review behavior

- Intent detection recognizes concise requests such as `give two sum code`, polite requests such as `do you have code for two sum?`, and standard named problems. Explanation-only follow-ups do not force another implementation.
- A code request that returns filler or omits the implementation gets one bounded output repair. Persistent failure becomes an actionable error, not a successful generic “could not verify” answer.
- Fenced chat code is parsed into the review's code field. A successful reviewed result is reassembled into Markdown, preserving the implementation for both main chat and floating history.
- First-person algorithm narration and code comments do not establish autobiographical claims. Explicit career assertions still receive independent evidence review. Inactive notes and AI proposals do not become binding constraints.
- A concrete coding/constraint mismatch receives a bounded repair even in Fast mode. An unavailable optional technical review preserves the useful solution with `unchecked` metadata; it does not claim verification or erase the code. Unsupported personal claims remain withheld or reduced to supported material.
- Current explicit language requests take precedence over relevant active conversation requirements and then the configured default. Lowercase fenced language tags are normalized before sandbox compilation.

## Regression coverage

`tests/coding-response.test.ts` reproduces the reported request, false personal-claim classification, unavailable review, inactive/proposed constraints, missing implementation and repair paths. `tests/rest.test.ts` verifies JSON/schema transport for internal REST reviews. The code sandbox tests cover lowercase TypeScript tags.

`node scripts/check-coding-prompts.mjs` makes opt-in real-provider calls using synthetic state only and executes the returned REST and SDK Two Sum implementations against normal, duplicate, negative-number and original-index cases. Results are written to `verification/coding-prompt-check.json`; it does not open a user's profile database.

The opt-in Electron test additionally sends synthetic speech from `live-two-sum.wav` through actual Live capture, transcription, question routing, SDK generation and floating rendering. Generate that fixture without recording a physical device:

```powershell
./scripts/synthesize-test-question.ps1 -Text 'Give me code for the two sum algorithm.' -FileName 'live-two-sum.wav'
```

These tests establish observed behavior for the covered cases, not perfect model behavior for every future request.
