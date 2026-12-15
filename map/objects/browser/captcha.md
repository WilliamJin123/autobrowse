---
type: object
cluster: browser
universe: live
status: verified
verified: 2026-09-28 @ 70aefc3
entity: src/browser/captcha/index.ts
---

# Captcha

A wall the runner solves before it goes to a person: `findCaptcha` / `solveCaptcha` in `src/browser/captcha/index.ts`.

## Why this shape

Checkboxes are solved by the hands alone; pictures need `Eyes` (a model that sees, cropped in memory only). `attempts` whole solves, then `NeedsHuman` (`RunnerOptions.captcha`, `src/browser/flow.ts:228-233`).

## Shape

- `Captcha { kind: checkbox|grid|text|slider|hold, vendor: recaptcha|hcaptcha|turnstile|human|datadome|generic … }` — `src/browser/captcha/index.ts:28-46`; `Eyes`, `CaptchaOutcome`, `SolveOptions` — `:36-57`. Vendor frames are found by tag or, failing that, by the frame list (`vendorFrame` `:156`: hCaptcha enterprise on Lever, Turnstile shadow root)
- DataDome's slider (a `captcha-delivery.com/captcha` frame) is found as `slider`/`datadome` and never solved: `code: "person"`; flows, renders and explore stop and hand it to a person (12-15: every machine drag failed on SmartRecruiters)
- A generic slider counts as solved only once the captcha stays gone, never on a hidden handle (a Retry state hides it too)
- hCaptcha canvas task (no tiles: drag or click on one picture): `canvasTask` — `src/browser/captcha/index.ts:`; the eyes' move parsed by `parseCanvasMove` — `:346`
- Panel (off by default; it lost to Sonnet alone on the bench): `eyes` may be a list; every model looks at once (`panelOf`, 20 s each), `voteSquares` (majority per square, tie to the lead) or `mostAlike` (text, slider, canvas) picks the answer. Each look (`Look`: every answer, the choice, who agreed) rides on `CaptchaOutcome.looks`
- Record: the runner puts each solve in its flow row (`FlowRunRow.captchas`, `src/runs/flows.ts`); `autobrowse stats success` shows walls (cleared, run ok) and eyes (answered, chosen)
- Wired by `captchaFor` — `src/app/services-browser.ts`: `EYES_PANEL` (`provider:model,…`; `gemini` = Google's OpenAI-compatible door, `GEMINI_API_KEY`), else `EYES_PROVIDER`/`EYES_MODEL`. Why: `designs/2026-11-05-captcha-panel.md`

## Connected to

- **owned-by:** the runner; the explore session (`ExploreOptions.captcha`)
- **joins:** [[human-hands]], the LLM seam (`src/llm/types.ts:41`, images)

## If you change this

- **Hits:** `src/browser/flow.ts`, `src/browser/render.ts`, `src/explore/server.ts`, `src/app/services-browser.ts`, `src/runs/flows.ts`.
- **Does not hit:** sign-ins (a captcha is answered before the wall hook), the engine.

## Surfaces

| Surface | Role |
|---|---|
| runner | calls |

## See

- Source: `src/browser/captcha/index.ts`
