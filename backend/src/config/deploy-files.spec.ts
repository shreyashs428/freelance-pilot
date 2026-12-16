import { readFileSync } from 'fs';
import { join } from 'path';
import { IMPORT_BODY_LIMIT } from '../app.setup';
import { MAX_UPLOAD_BYTES } from '../knowledge/knowledge.service';

/** Round 15: files outside the API that decide whether a new user can run it (nginx, setup scripts). */
const repo = join(__dirname, '..', '..', '..');
const read = (...parts: string[]) => readFileSync(join(repo, ...parts), 'utf8');

/** "4mb" / "5m" / "512k" → bytes (express and nginx size notation). */
function bytes(size: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*([kmg]?)b?$/i.exec(size.trim());
  if (!m) throw new Error(`Unreadable size ${size}`);
  return Number(m[1]) * 1024 ** ' kmg'.indexOf((m[2] || ' ').toLowerCase());
}

describe('deployment and setup files', () => {
  it('lets nginx (Docker) pass every body the API accepts, so a large import gets the API’s answer, not nginx’s HTML 413', () => {
    const conf = read('frontend', 'docker', 'nginx.conf');
    const limit = /client_max_body_size\s+([^;]+);/.exec(conf)?.[1];
    expect(limit).toBeDefined();
    expect(bytes(limit!)).toBeGreaterThan(bytes(IMPORT_BODY_LIMIT));
    expect(bytes(limit!)).toBeGreaterThan(MAX_UPLOAD_BYTES);
  });

  it('stops setup.ps1 when an install fails instead of printing "Done"', () => {
    const lines = read('scripts', 'setup.ps1').split(/\r?\n/);
    const installs = lines.map((l, i) => [l.trim(), i] as const).filter(([l]) => /^(npm install|\.\\\.venv\\Scripts\\python\.exe -m pip install)/.test(l));
    expect(installs.length).toBe(4);
    for (const [line, i] of installs) expect([line, lines[i + 1]?.trim()]).toEqual([line, expect.stringMatching(/^Assert-Success /)]);
    expect(read('scripts', 'setup.ps1')).toMatch(/function Assert-Success[\s\S]*\$LASTEXITCODE -ne 0/);
  });

  it('starts the dev windows without quoting the repo path into a command (an apostrophe in a folder name broke it)', () => {
    const dev = read('scripts', 'dev.ps1')
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith('#'))
      .join('\n');
    expect(dev).not.toMatch(/cd '\$root/);
    expect(dev).toMatch(/Start-Process powershell -WorkingDirectory/);
    // No dependency on the machine's execution policy (Activate.ps1 / npm.ps1 are scripts).
    expect(dev).not.toMatch(/Activate\.ps1/);
    expect(dev).toMatch(/'-ExecutionPolicy', 'Bypass'/);
  });
});
