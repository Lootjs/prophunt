import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

const init = (dir: string, ...flags: string[]) =>
  spawnSync(process.execPath, ['src/bin.ts', 'init', '--dir', dir, ...flags], { encoding: 'utf8' });

test('init installs the skill and, with --mcp, the server', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'prophunt-init-'));
  writeFileSync(path.join(dir, 'package.json'), '{}');
  writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  expect(init(dir, '--mcp', '--platform', 'linux').status).toBe(0);
  const skill = readFileSync(path.join(dir, '.claude/skills/prophunt/SKILL.md'), 'utf8');
  expect(skill).toMatch(/^---\r?\nname: prophunt\r?\n/);
  expect(existsSync(path.join(dir, '.claude/skills/prophunt/BOOTSTRAP.md'))).toBe(true);
  const mcp = JSON.parse(readFileSync(path.join(dir, '.mcp.json'), 'utf8'));
  expect(mcp.mcpServers.other).toEqual({ command: 'x' });
  expect(mcp.mcpServers.prophunt).toEqual({ type: 'stdio', command: 'npx', args: ['prophunt', 'mcp'] });
});

test('init --mcp on Windows goes through cmd /c (npx is npx.cmd there)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'prophunt-init-'));
  writeFileSync(path.join(dir, 'package.json'), '{}');
  expect(init(dir, '--mcp', '--platform', 'win32').status).toBe(0);
  const mcp = JSON.parse(readFileSync(path.join(dir, '.mcp.json'), 'utf8'));
  expect(mcp.mcpServers.prophunt).toEqual({ type: 'stdio', command: 'cmd', args: ['/c', 'npx', 'prophunt', 'mcp'] });
});

test('init keeps a locally edited skill unless --force', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'prophunt-init-'));
  writeFileSync(path.join(dir, 'package.json'), '{}');
  init(dir);
  const file = path.join(dir, '.claude/skills/prophunt/SKILL.md');
  writeFileSync(file, 'my edits');
  expect(init(dir).status).toBe(1);
  expect(readFileSync(file, 'utf8')).toBe('my edits');
  expect(init(dir, '--force').status).toBe(0);
  expect(readFileSync(file, 'utf8')).not.toBe('my edits');
});

test('report renders one self-contained HTML page from loop and mutate output', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'prophunt-report-'));
  const v = path.join(dir, 'vitest');
  spawnSync(process.execPath, ['-e', `
    const fs = require('fs'); fs.mkdirSync(${JSON.stringify(v)} + '/reports', { recursive: true });
    fs.writeFileSync(${JSON.stringify(v)} + '/summary.json', JSON.stringify({ plainRunMs: 1, coverageRunsMs: 2,
      properties: [{ property: 'P1 x', status: 'passed', coverageRunMs: 2 }],
      files: [{ file: 'src/a.ts', functions: { covered: 1, total: 1 }, branches: { covered: 0, total: 0 }, lines: { covered: 1, total: 1 }, uncoveredFunctions: [], uncoveredBranches: [] }] }));`]);
  const out = path.join(dir, 'report.html');
  const r = spawnSync(process.execPath, ['src/bin.ts', 'report', '--vitest', v, '--mutate', path.join(dir, 'none'), '--out', out], { encoding: 'utf8' });
  expect(r.status).toBe(0);
  const html = readFileSync(out, 'utf8');
  expect(html).toContain('"name":"P1 x"');
  expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href="http/);
});
