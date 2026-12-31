# Alzaki for VS Code

Syntax highlighting, snippets, run/check commands and LSP diagnostics,
hover and completion for the [Alzaki programming language](https://github.com/alizainkhilji/alzaki)
(`.alz` files).

## Install from source

The extension is not on the Marketplace yet. To use it today:

1. Clone the Alzaki repo and install the CLI: `npm link` in the repo root
   (this puts the `alzaki` command on your PATH).
2. Copy this `editors/vscode` folder to `~/.vscode/extensions/alzaki-0.9.0`
   (Windows: `%USERPROFILE%\.vscode\extensions\alzaki-0.9.0`).
3. Restart VS Code and open any `.alz` file.

Highlighting and snippets work without the CLI. Diagnostics, hover,
completion and the **Alzaki: Run Current File** / **Alzaki: Type-Check
Current File** commands use the CLI (`alzaki lsp`, `alzaki run`,
`alzaki check`); set `alzaki.cliPath` if the command lives elsewhere.

## What you get

- Keywords, types, built-ins, strings, numbers and the `permissions`
  manifest highlighted
- Bracket matching, auto-closing pairs and indentation rules
- Snippets: `print`, `fn`, `if`, `for`, `struct`, `matchopt`,
  `permissions`, `readfile`
- Live diagnostics from the real Alzaki type checker
