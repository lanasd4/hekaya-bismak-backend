// Generates ../docs/erd.svg from prisma/schema.prisma, so the diagram always matches the code.
// Usage: npm i --no-save @hpcc-js/wasm-graphviz && node scripts/generate-erd.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Graphviz } from '@hpcc-js/wasm-graphviz';

const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const models = [...schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)].map(([, name, body]) => {
  const lines = body.split('\n').map((l) => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
  return {
    name,
    table: body.match(/@@map\("([^"]+)"\)/)?.[1] ?? name,
    fields: lines.filter((l) => !l.startsWith('@@')).map((l) => {
      const [field, type, ...rest] = l.split(/\s+/);
      return { field, type, base: type.replace(/[?\[\]]/g, ''), attrs: rest.join(' ') };
    }),
    compositeId: body.match(/@@id\(\[([^\]]+)\]/)?.[1].split(',').map((s) => s.trim()) ?? [],
  };
});
const byName = new Map(models.map((m) => [m.name, m]));
const column = (m, f) => m.fields.find((x) => x.field === f)?.attrs.match(/@map\("([^"]+)"\)/)?.[1] ?? f;

const edges = [];
const nodes = models.map((m) => {
  const fks = new Set();
  for (const f of m.fields) {
    const rel = byName.has(f.base) && f.attrs.match(/@relation\(.*?fields:\s*\[([^\]]+)\]/);
    if (!rel) continue;
    const cols = rel[1].split(',').map((s) => s.trim());
    cols.forEach((c) => fks.add(c));
    const one = cols.length === 1 && /@unique|@id/.test(m.fields.find((x) => x.field === cols[0]).attrs);
    const optional = f.type.endsWith('?');
    edges.push(`"${f.base}" -> "${m.name}" [dir=both arrowtail=${optional ? 'teeodot' : 'teetee'} arrowhead=${one ? 'teeodot' : 'crowodot'} tooltip="${m.table}.${cols.map((c) => column(m, c))} -> ${byName.get(f.base).table}"];`);
  }
  const rows = m.fields.filter((f) => !byName.has(f.base)).map((f) => {
    const keys = [
      (/@id\b/.test(f.attrs) || m.compositeId.includes(f.field)) && 'PK',
      fks.has(f.field) && 'FK',
      /@unique/.test(f.attrs) && 'UQ',
    ].filter(Boolean).join(',');
    return `<TR><TD ALIGN="LEFT">${column(m, f.field)}</TD><TD ALIGN="LEFT"><FONT COLOR="#666666">${f.type}</FONT></TD><TD><FONT COLOR="#3a2fd1">${keys || ' '}</FONT></TD></TR>`;
  });
  return `"${m.name}" [label=<<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="3" COLOR="#3a2fd1"><TR><TD COLSPAN="3" BGCOLOR="#3a2fd1"><FONT COLOR="white"><B>${m.table}</B></FONT></TD></TR>${rows.join('')}</TABLE>>];`;
});

const dot = `digraph erd { rankdir=LR; nodesep=0.35; ranksep=1.1; bgcolor="white";
node [shape=plain fontname="Helvetica" fontsize=11]; edge [color="#888888"];
${nodes.join('\n')}
${edges.join('\n')} }`;

const svg = (await Graphviz.load()).dot(dot);
mkdirSync(new URL('../../docs/', import.meta.url), { recursive: true });
writeFileSync(new URL('../../docs/erd.svg', import.meta.url), svg);
console.log(`${models.length} tables, ${edges.length} relations`);
