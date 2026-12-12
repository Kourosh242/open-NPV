// SPDX-License-Identifier: AGPL-3.0-only
// Points git at the versioned hooks in .githooks (pre-commit secret scan).
import { execFileSync } from 'node:child_process';
try {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
  console.log('Git hooks enabled: commits are scanned for keys, tokens and real config files.');
} catch {
  console.error('Not a git checkout; nothing to enable.'); process.exitCode = 1;
}
