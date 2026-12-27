// Looks for passwords, keys and tokens in the files Git tracks, or in everything ever committed.
//
//   node scripts/scan-secrets.mjs             the files as they are now
//   node scripts/scan-secrets.mjs --history   every line ever added, on every branch
//
// It knows the common formats, not every secret, so also turn on GitHub's secret scanning and push protection.
// A line that only looks like a secret can end with the comment: not-a-secret
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RULES = [
  ['private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ['Slack token or webhook', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}|hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/],
  [
    'Discord webhook',
    {
      test: (s) => {
        for (const [raw] of s.matchAll(/(?:https?:\/\/)?[a-z0-9.-]+\/api\/webhooks\/\d{15,}\/[\w-]{50,}/gi)) {
          try {
            const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
            if (
              (u.hostname === 'discord.com' ||
                u.hostname === 'discordapp.com' ||
                u.hostname.endsWith('.discord.com') ||
                u.hostname.endsWith('.discordapp.com')) &&
              /^\/api\/webhooks\/\d{15,}\/[\w-]{50,}/.test(u.pathname)
            )
              return true;
          } catch {}
        }
        return false;
      },
    },
  ],
  ['Google key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Stripe key', /\b[rs]k_live_[0-9A-Za-z]{20,}/],
  ['AI provider key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['signed token (JWT)', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}/],
  ['address with a password', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'`<>${}]+:[^\s/@"'`<>${}]{6,}@[\w.-]+/],
  ['Draftboard sign-in token', /DRAFTBOARD_(?:TOKENS?|METRICS_TOKEN)["']?\s*[=:]\s*["']?(?:[\w.@-]+:)?[A-Za-z0-9_-]{24,}/],
  ['password or key in code', /\b(?:password|passwd|secret|api_?key|access_?token|auth_?token)["']?\s*[:=]\s*["'][^"'\s${}<>]{16,}["']/i],
];
const NEVER = /(?:^|\/)(?:\.env(?:\..+)?|id_(?:rsa|ed25519|ecdsa)|.*\.(?:pem|p12|pfx|key|db|sqlite3?))$/;

export function findSecrets(text) {
  const found = [];
  text.split('\n').forEach((line, i) => {
    if (/not-a-secret\s*(?:\*\/|-->)?\s*$/.test(line)) return;
    for (const [name, rule] of RULES) if (rule.test(line)) found.push({ line: i + 1, name });
  });
  return found;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const git = (...args) => {
    const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 });
    if (r.status !== 0) throw new Error(r.stderr || `git ${args[0]} failed`);
    return r.stdout;
  };
  const problems = [];
  if (process.argv.includes('--history')) {
    let where = '';
    let file = '';
    for (const line of git('log', '--all', '-p', '--no-color', '--no-ext-diff', '--format=commit %H').split('\n')) {
      if (/^commit [0-9a-f]{40,}$/.test(line)) where = line.slice(7, 19);
      else if (line.startsWith('+++ ')) {
        file = line.slice(6);
        if (NEVER.test(file)) problems.push(`${where} ${file}: this kind of file should never be committed`);
      } else if (line.startsWith('+')) for (const f of findSecrets(line.slice(1))) problems.push(`${where} ${file}: ${f.name}`);
    }
  } else
    for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
      if (NEVER.test(file)) problems.push(`${file}: this kind of file should never be committed`);
      if (!fs.existsSync(file)) continue;
      const data = fs.readFileSync(file);
      if (!data.includes(0)) for (const f of findSecrets(data.toString('utf8'))) problems.push(`${file}:${f.line}: ${f.name}`);
    }
  // The values are never printed: build logs can be public.
  for (const p of new Set(problems)) console.error(p);
  if (problems.length) {
    console.error('\nIf any of these is real, replace it at its source first. Deleting it from Git is not enough.');
    process.exit(1);
  }
  console.log('No secrets found.');
}
