// prophunt init [--mcp] [--force] [--dir <project root>] [--platform win32|linux|darwin]
// Installs the prophunt skill into a project: .claude/skills/prophunt/{SKILL.md,BOOTSTRAP.md}.
// With --mcp also adds the prophunt MCP server to the project's .mcp.json (Claude Code project scope).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const root = path.resolve(flag('--dir') ?? '.');
const force = args.includes('--force');
const withMcp = args.includes('--mcp');

const pkgRoot = fileURLToPath(new URL('..', import.meta.url)); // src/ or dist/ sit one level below the package root
const skillDir = path.join(root, '.claude', 'skills', 'prophunt');
const sources: [string, string][] = [[path.join(pkgRoot, 'skill', 'SKILL.md'), 'SKILL.md'], [path.join(pkgRoot, 'BOOTSTRAP.md'), 'BOOTSTRAP.md']];
const rel = (p: string) => path.relative(process.cwd(), p).split(path.sep).join('/') || '.';

if (!existsSync(path.join(root, 'package.json'))) console.warn(`warning: no package.json in ${root}; is this the project root?`);

mkdirSync(skillDir, { recursive: true });
let kept = 0;
for (const [from, name] of sources) {
  const to = path.join(skillDir, name);
  const content = readFileSync(from, 'utf8');
  if (existsSync(to) && readFileSync(to, 'utf8') !== content && !force) {
    console.log(`kept     ${rel(to)} (it differs from this version of prophunt; --force overwrites it)`);
    kept++;
    continue;
  }
  writeFileSync(to, content);
  console.log(`written  ${rel(to)}`);
}

// On Windows npx is npx.cmd, which an MCP client that spawns without a shell cannot start (ENOENT, checked on
// Windows 11 + Node 24). There it goes through cmd /c. --platform overrides the detection (a .mcp.json shared across OSes).
const platform = flag('--platform') ?? process.platform;
const server = platform === 'win32'
  ? { type: 'stdio', command: 'cmd', args: ['/c', 'npx', 'prophunt', 'mcp'] }
  : { type: 'stdio', command: 'npx', args: ['prophunt', 'mcp'] };
if (withMcp) {
  const file = path.join(root, '.mcp.json');
  const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  config.mcpServers ??= {};
  if (config.mcpServers.prophunt && !force) {
    console.log(`kept     ${rel(file)}: it already has a "prophunt" server (--force replaces it)`);
  } else {
    config.mcpServers.prophunt = server;
    writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
    console.log(`written  ${rel(file)}: server "prophunt" (${server.command} ${server.args.join(' ')})`);
  }
} else {
  console.log(`
MCP server (optional): run "prophunt init --mcp" to add it to .mcp.json, or
  claude mcp add --scope project prophunt -- npx prophunt mcp     (on Windows: -- cmd /c npx prophunt mcp)
Other MCP clients: a stdio server, command "npx", args ["prophunt", "mcp"] (on Windows: command "cmd", args ["/c", "npx", "prophunt", "mcp"]).`);
}
if (kept) process.exitCode = 1;
