# Desktop: apps outside the browser

From an explore session: `{"cmd":"os","act":{"op":…}}`. It needs Accessibility. A `root`
shell needs `pnpm autobrowse desktop setup` once.

| op | keys | does |
|---|---|---|
| `windows` | `app?` | the windows, with ids |
| `snapshot` | `window` | a window's controls, with refs (`@s1:e4`) |
| `launch` | `app`, `fresh?`, `args?` | open an app; `fresh` = a new instance with its own pid |
| `click` | `ref` | click a control |
| `type` | `ref?`, `window?`, `text` or `secret`, `human?`, `paceMs?` | no ref = the focused control |
| `key` | `combo`, `window?` | `cmd+shift+4`, `return`, `escape` |
| `place`, `focus` | `window`, bounds | move or front a window |
| `wait` | `window`, `text`, `timeoutS?` | until the text shows; never answers the text |
| `waitFile` | `file`, `timeoutS?` | until a file is on disk |
| `sleep`, `shot`, `shell` | `ms`; none; `command`, `root?` | a pause; a screenshot; a command |

- A window is its id or `{"app","title"}`.
- `secret:"profile.phone"` types a stored value. Secret-like text in `text` is refused.
- `paceMs`: one key every N ms, headless, no focus taken (films).
- `shot` is refused while a browser card field holds a value.
- A spending click waits at the payment gate.
- A terminal refuses background keys. The act then reruns headed, only when the window is
  its pid's only one and has focus. So `launch` it with `fresh:true`; Ghostty gets
  `--window-save-state=never` by itself.
- Chrome's own window: the `window` command, not `os place`.
