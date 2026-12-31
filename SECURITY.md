# Security Policy

Alzaki is secure by default: a program receives **no** filesystem, network
or system access unless the host grants a scoped permission.

- Files: only inside folders granted with `--allow-read=<dir>` /
  `--allow-write=<dir>` (or the equivalent API options). Paths escaping the
  granted folder, including through symlinks, are refused.
- Network: only hosts granted with `--allow-net=<host>`.
- System: only exact commands granted with `--allow-command=<name>`, run
  without a shell; shell metacharacters in arguments are refused.
- A source `permissions { ... }` manifest only *declares* needs. It grants
  nothing until the host approves it (`--approve-manifest`) or grants
  equivalent scoped permissions.
- Resource limits bound steps, loop iterations, call depth, output, string
  and array sizes, so hostile or runaway programs stop cleanly.
- Installed packages are verified against `alzaki.lock` SHA-256 integrity
  hashes, and Ed25519 signatures when present (`alzaki verify`).
- Cryptography is never invented here; signing uses Node's audited Ed25519.

## Reporting a vulnerability

Contact Ali Zain Khilji on WhatsApp: https://wa.me/923035559246
Please include the smallest `.alz` program that demonstrates the issue.
