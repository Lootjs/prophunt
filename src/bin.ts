#!/usr/bin/env node
// prophunt <command> [args]: one entry point for the scripts in this package.
const HELP = `prophunt <command> [args]

Commands on top of vitest (properties written with prop() from 'prophunt'):
  quick  <files|dirs...> [--budget-ms N]    coverage and three seeds
  deep   <files|dirs...> --target <file> [--budget-ms N]    all four checks
  loop   <files|dirs...> [-t text] [--runs N] [--seed S] [--out dir]
         coverage per property: what in its targets it never reached
  mutate <target.ts> <files|dirs...> [--runs N] [--only l1,l2] [--seeds 1,2,3] [--operators lt,gt]
         plants one small change at a time in target.ts and checks the properties notice it
  seeds  <files|dirs...> [--seeds 1,2,3] [--runs N] [--x10]
         runs every property on many seeds: finds seed-dependent properties
  narrow <files|dirs...> [--seeds 1,2,3] [--runs N]
         widens each narrow(id, ...) and checks it is really needed

Standalone runner without vitest (properties written with prop() from 'prophunt/standalone'):
  run    <file.prop.ts...> [--runs N] [--seed S] [--grep text] [--no-coverage] [--out dir]

Report:
  report [--vitest dir] [--mutate dir] [--out file]
         one self-contained HTML page over the loop and mutate results (default .prophunt/report.html)

Agents:
  init   [--mcp] [--force] [--dir path] [--platform win32|linux|darwin]
         installs the prophunt skill into .claude/skills/prophunt (and with --mcp the MCP server into .mcp.json)
  mcp    MCP server over stdio: tools prophunt_loop, prophunt_mutate, prophunt_seeds, prophunt_narrow, prophunt_bootstrap

Reports go to .prophunt/ in the current directory.`;

const [cmd, ...rest] = process.argv.slice(2);
const modules: Record<string, () => Promise<unknown>> = {
  run: async () => {
    await import('./register.ts');
    return import('./cli.ts');
  },
  report: () => import('./report.ts'),
  init: () => import('./init.ts'),
  mcp: () => import('./mcp.ts'),
};

if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
  console.log(HELP);
} else if (cmd === '-v' || cmd === '--version') {
  const { createRequire } = await import('node:module');
  console.log(createRequire(import.meta.url)('../package.json').version);
} else if (['loop', 'mutate', 'seeds', 'narrow', 'quick', 'deep'].includes(cmd)) {
  try {
    const { checkCli } = await import('./check-cli.ts');
    const result = await checkCli(cmd, rest);
    console.log('Run', result.runId);
    process.exitCode = result.exitCode;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = e instanceof Error && e.name === 'AbortError' ? 130 : 2;
  }
} else if (!Object.hasOwn(modules, cmd)) {
  console.error(`unknown command: ${cmd}\n\n${HELP}`);
  process.exitCode = 2;
} else {
  process.argv = [process.argv[0], `prophunt ${cmd}`, ...rest];
  await modules[cmd]();
}
