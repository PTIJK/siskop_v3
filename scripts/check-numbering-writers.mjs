import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/backend/package.json', import.meta.url));
const ts = require('typescript');
const approved = new Map([
  ['apps/backend/src/modules/members/service.ts', 1],
  ['apps/backend/src/modules/members/registration.service.ts', 1],
  ['apps/backend/src/modules/migration/excel-apply-routes.ts', 1],
  ['apps/backend/src/modules/migration/importer.ts', 1],
  ['apps/backend/src/modules/migration/kopkar-activate-tmp.ts', 1],
  ['apps/backend/src/modules/migration/kopkar-publish.ts', 1],
  ['apps/backend/prisma/seed.ts', 2],
  ['apps/backend/scripts/preview-tenant-domains.ts', 2]
]);
const write = /^(create|createMany|createManyAndReturn|connectOrCreate|upsert)$/;
const readOnly = new Set(['accountNumber', 'canonicalAccountNumber']);
const files = execFileSync('git', ['ls-files', '-z', 'apps/backend/src', 'apps/backend/scripts', 'apps/backend/prisma/seed.ts'], { encoding: 'utf8' })
  .split('\0').filter(file => /\.[cm]?[jt]sx?$/.test(file));

const errors = [];
for (const file of files) {
  const content = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  let writers = 0;
  function name(node) {
    return node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : '';
  }
  function inspectPayload(node) {
    if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && readOnly.has(name(node.name))) {
      errors.push(`${file}: approved writer must let PostgreSQL assign ${name(node.name)}`);
    }
    ts.forEachChild(node, inspectPayload);
  }
  function inspect(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && ts.isPropertyAccessExpression(node.expression.expression)
        && node.expression.expression.name.text === 'member' && write.test(node.expression.name.text)) {
      writers++;
      for (const argument of node.arguments) inspectPayload(argument);
    }
    if (ts.isPropertyAssignment(node) && /^members?$/.test(name(node.name)) && ts.isObjectLiteralExpression(node.initializer)
        && node.initializer.properties.some(property => write.test(name(property.name)) && ts.isPropertyAssignment(property)
          && (ts.isObjectLiteralExpression(property.initializer) || ts.isArrayLiteralExpression(property.initializer)))) {
      errors.push(`${file}: review nested Member writer`);
    }
    ts.forEachChild(node, inspect);
  }
  inspect(source);
  if (/\b(?:insert\s+into|copy)\s+(?:(?:public|"public")\.)?"Member"(?=[\s(])|\bsession_replication_role\b|\bdisable\s+trigger\b/i.test(content)) {
    errors.push(`${file}: review raw Member writer`);
  }
  if (writers !== (approved.get(file) ?? 0)) errors.push(`${file}: ${writers} Member write site(s), expected ${approved.get(file) ?? 0}`);
}
if (errors.length) throw new Error(errors.join('\n'));
console.log('Reviewed Member writer allowlist matches source.');
