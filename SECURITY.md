# Security policy

Maintainer: [Kourosh](https://github.com/Kourosh242).

**Supported:** Open NPV 2.x (latest release). Please report vulnerabilities through the repository's
*private vulnerability reporting* (Security → Report a vulnerability) or contact the owner privately.
Do not attach real configuration files, passwords, UUIDs, server addresses, keys or decrypted output
to a public issue.

## Scope

- Any upload or cross-origin request containing user file data.
- XSS through filenames, remarks, creator messages, JSON, share links or QR content.
- Incorrect AEAD/AAD/HKDF handling, silent partial output, or lossy conversion presented as complete.
- Service worker caching of user data, cross-project cache deletion, or broken offline updates.
- Path traversal in downloads/ZIP or unbounded parsing/CPU/memory use.
- Secrets, private keys or real configs committed to the repository or exposed by CI.

## Non-goals

This tool does not provide anonymity, test proxy reachability, validate server ownership, verify an unknown
creator's identity, crack passphrases, open files that are locked to a specific device or recipient key, or
guarantee that a browser can securely erase every copy of a string. Browser extensions, clipboard managers,
downloaded files, and the operating system are outside its trust boundary.

Only process files you own or are authorized to inspect. Decryption can reveal credentials. Keep extracted
output private.

## Keys, tokens and secrets

**The application has no private keys, no accounts and no backend.** Everything runs in the visitor's browser.
The format constants under `vendor/` and `src/generated/` are public, checksummed tables ported from the
pinned upstream project; they are not credentials of this project.

The only credential CI ever uses is GitHub's short-lived, automatically issued `GITHUB_TOKEN`. There is nothing
to store as a repository secret, and none should be added. The following guardrails keep it that way:

| Guardrail | What it does |
|---|---|
| `.gitignore` | Ignores `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `id_*`, `.env*`, `.npmrc` and real `*.npvt/*.npvs/*.npvo` files (only `tests/fixtures/` is tracked). |
| `npm run scan:secrets` | Dependency-free scanner: private-key blocks, GitHub/AWS/Google/Slack/npm tokens, credentials in URLs, hard-coded secret assignments, forbidden key files. Never prints a matched value. Runs in `npm run check` and in CI, with a built-in self-test. |
| `.githooks/pre-commit` | Runs the scanner on staged files. Enable once per clone with `npm run hooks`. |
| Least-privilege workflows | Workflow default is `contents: read`. Only the deploy job gets `pages: write` and `id-token: write`; only the release job gets `contents: write`. `persist-credentials: false` on every checkout. |
| CodeQL (`security-extended`) | Weekly and on every pull request. |
| Dependabot | Weekly npm and GitHub Actions updates; `npm audit` gates the deploy. |
| Reproducible builds + `SHA256SUMS.txt` | The published site ships an integrity manifest; the build is byte-for-byte reproducible for a given commit. |

### One-time repository settings (maintainer)

1. **Settings → Code security**: enable *Private vulnerability reporting*, *Secret scanning* and *Push protection*,
   and *Dependabot alerts*.
2. **Settings → Branches**: protect `main` — require pull requests and the *Test and deploy* + *CodeQL* checks.
3. Use two-factor authentication or passkeys on the owner account. Never create personal access tokens or SSH
   keys for CI; the built-in token is enough.
4. **Settings → Actions → General → Workflow permissions**: *Read repository contents* (the workflows request
   anything extra per job).

### If a secret is ever committed

Treat it as public the moment it is pushed: **rotate or revoke it first**, then remove it from history
(`git filter-repo`) and force-push. Deleting the file in a new commit does not remove it from history.

### Handling in the browser

Passwords are held in memory only, sent to the worker once, never written to any storage, and the field is
cleared on submit. Input buffers are zeroed after decoding. The QR dialog clears its contents when closed.
Creator messages and all file-derived text are inserted with `textContent`, never as HTML.
