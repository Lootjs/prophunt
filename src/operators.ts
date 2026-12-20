import { digest } from './runs.ts';

export type Edit = { start: number; end: number; replacement: string };
export type Operator = { id: string; name: string; edits: (line: string) => Iterable<Edit> };

function replace(id: string, re: RegExp, replacement: string, name: string): Operator {
  return {
    id,
    name,
    *edits(line) {
      for (const m of line.matchAll(re)) yield { start: m.index, end: m.index + m[0].length, replacement };
    },
  };
}

export const defaults: Operator[] = [
  replace('lte', / <= /g, ' < ', '<= -> <'),
  replace('lt', / < /g, ' <= ', '< -> <='),
  replace('gte', / >= /g, ' > ', '>= -> >'),
  replace('gt', / > /g, ' >= ', '> -> >='),
  replace('eq', / === /g, ' !== ', '=== -> !=='),
  replace('neq', / !== /g, ' === ', '!== -> ==='),
  replace('and', / && /g, ' || ', '&& -> ||'),
  replace('or', / \|\| /g, ' && ', '|| -> &&'),
  replace('true', /\btrue\b/g, 'false', 'true -> false'),
  replace('false', /\bfalse\b/g, 'true', 'false -> true'),
  replace('decrement', / -= 1\b/g, ' -= 2', '-= 1 -> -= 2'),
  replace('max', /Math\.max\(/g, 'Math.min(', 'max -> min'),
  replace('floor', /Math\.floor\(/g, 'Math.ceil(', 'floor -> ceil'),
  replace('mod', / % /g, ' / ', '% -> /'),
  replace('negation', /\(!(?!=)/g, '(', 'drop !'),
  replace('nullish', /\?\? /g, '|| ', '?? -> ||'),
  {
    id: 'delete',
    name: 'delete statement',
    *edits(line) {
      const t = line.trim();
      const member =
        /^(?:(?:public|private|protected|readonly|static|declare)\s+)*[\w"'-]+\??\s*:/.test(t) && !t.includes(' = ');
      if (t.endsWith(';') && !member && !/^(const|let|var|return|type|export|import)\b/.test(t) && !/[{}]/.test(t)) {
        const start = line.indexOf(t);
        yield { start, end: start + t.length, replacement: '/* ' + t.replace(/\*\//g, '') + ' */' };
      }
    },
  },
];

export function* generate(source: string, operators = defaults, only?: number[]) {
  let offset = 0;
  for (const [i, text] of source.split('\n').entries()) {
    const original = text.trim();
    const base = offset;
    offset += text.length + 1;
    if (
      !original ||
      /^(\/\/|\*|\/\*|import|export interface|export type)/.test(original) ||
      (only && !only.includes(i + 1))
    )
      continue;
    for (const { id, name, edits } of operators)
      for (const { start, end, replacement } of edits(text)) {
        if (start < 0 || end <= start || end > text.length) throw new Error('Invalid edit from ' + id);
        const code = text.slice(0, start) + replacement + text.slice(end);
        const fingerprint = digest(
          JSON.stringify([
            id,
            original,
            code.trim(),
            start - text.indexOf(original),
            text.slice(start, end),
            replacement,
          ]),
        );
        yield {
          operatorId: id,
          op: name,
          line: i + 1,
          start: base + start,
          end: base + end,
          replacement,
          original,
          code,
          fingerprint,
        };
      }
  }
}
