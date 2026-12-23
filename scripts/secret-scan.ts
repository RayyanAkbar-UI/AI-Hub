/**
 * Scans every file Git tracks or would add, plus the web build if it exists.
 * CI also runs gitleaks over the full history. Findings never print the match.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const RULES: readonly (readonly [name: string, pattern: RegExp])[] = [
  ['private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['OpenAI or Anthropic style key', /\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{20,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/],
  ['Stripe key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/],
  ['Midtrans server key', /\b(?:SB-)?Mid-server-[A-Za-z0-9_-]{16,}/],
  ['JSON web token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  [
    'assigned credential',
    /\b[A-Z0-9_]*(?:API_?KEY|SECRET|TOKEN|PASSWORD)\b["']?\s*[:=]\s*["']?(?!process\.|\$)[A-Za-z0-9+/_-]{20,}/,
  ],
];

export interface SecretFinding {
  readonly line: number;
  readonly rule: string;
}

export const scanText = (text: string): SecretFinding[] =>
  text.split('\n').flatMap((content, index) =>
    RULES.filter(([, pattern]) => pattern.test(content)).map(([rule]) => ({
      line: index + 1,
      rule,
    })),
  );

const BINARY = /\.(?:webp|png|jpe?g|gif|ico|woff2?|pdf|zip)$/i;

const listFiles = (directory: string): string[] =>
  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .map((entry) => join(directory, entry))
    .filter((path) => statSync(path).isFile());

if (import.meta.main) {
  const repositoryFiles = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { encoding: 'utf8' },
  )
    .split('\0')
    .filter((path) => path !== '' && existsSync(path));
  const build = 'apps/web-demo/dist';
  const files = [...repositoryFiles, ...(existsSync(build) ? listFiles(build) : [])];
  const forbidden = files.filter((path) =>
    /(?:^|[/\\])\.env(?!\.example$)|\.(?:pem|key|pfx|p12)$/.test(path),
  );
  const scanned = files.filter((path) => !BINARY.test(path));

  let problems = forbidden.length;
  for (const path of forbidden) console.log(`${path}: forbidden file type`);
  for (const path of scanned) {
    for (const { line, rule } of scanText(readFileSync(path, 'utf8'))) {
      problems += 1;
      console.log(`${path}:${line}: possible ${rule}`);
    }
  }
  console.log(`Scanned ${scanned.length} text files. ${problems} problem(s) found.`);
  process.exitCode = problems === 0 ? 0 : 1;
}
