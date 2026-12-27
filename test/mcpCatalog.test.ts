import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { DASHBOARD_API_ACTIONS } from '../src/domain/dashboard/apiActions';
// @ts-expect-error The catalogue is plain JavaScript shared with the dependency-free MCP client.
import { actions, commonFields, describeAction, fields, settings, unknownFields } from '../tools/mcp-catalog.mjs';

const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
const types = parse('src/domain/dashboard/types.ts');
const names = (entry: { payload: string[] }) => entry.payload.map(field => field.replace('!', ''));

/** Payload fields each case of the action handler reads, following helpers that receive the whole payload. */
function handlerFields(): Map<string, Set<string>> {
  const source = parse('src/presentation/dashboard/actionHandlers.ts');
  const functions = new Map<string, ts.FunctionDeclaration>();
  source.forEachChild(node => { if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node); });
  const collect = (node: ts.Node, found = new Set<string>(), seen = new Set<string>()): Set<string> => {
    const visit = (child: ts.Node): void => {
      if (ts.isPropertyAccessExpression(child) && child.expression.getText(source) === 'payload') found.add(child.name.text);
      if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && child.arguments.some(argument => /^payload(?: \?\? \{\})?$/.test(argument.getText(source)))) {
        const helper = functions.get(child.expression.text);
        if (helper && !seen.has(child.expression.text)) { seen.add(child.expression.text); collect(helper, found, seen); }
      }
      child.forEachChild(visit);
    };
    visit(node);
    return found;
  };
  const result = new Map<string, Set<string>>();
  const visit = (node: ts.Node): void => {
    if (ts.isSwitchStatement(node) && node.expression.getText(source) === 'action') {
      let pending: string[] = [];
      for (const clause of node.caseBlock.clauses) if (ts.isCaseClause(clause)) {
        pending.push((clause.expression as ts.StringLiteral).text);
        if (!clause.statements.length) continue;
        const found = collect(clause);
        for (const name of pending) result.set(name, new Set([...result.get(name) ?? [], ...found]));
        pending = [];
      }
    }
    node.forEachChild(visit);
  };
  visit(functions.get('runDashboardAction')!);
  return result;
}

it('describes every action the API permits and no others', () => {
  expect(Object.keys(actions).sort()).toEqual([...DASHBOARD_API_ACTIONS, 'sessionArtifact'].sort());
});
it('offers every payload field an action reads', () => {
  const read = handlerFields();
  expect(read.size).toBeGreaterThan(120);
  // Actions that share one case block; each reads only its own part.
  const shared: Record<string, string[]> = { generateApiToken: ['tokenId', 'expectedApiToken'], getMasterUsername: ['masterUsername', 'newMasterUsername'] };
  const missing = Object.entries(actions).flatMap(([name, entry]) => [...read.get(name) ?? []]
    .filter(field => ![...names(entry as never), ...commonFields, 'automatic', ...shared[name] ?? []].includes(field)).map(field => `${name}.${field}`));
  expect(missing).toEqual([]);
});
it('uses only real payload fields and explains each one', () => {
  const payload = types.statements.find((node): node is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(node) && node.name.text === 'DashboardActionPayload')!;
  const real = new Set(payload.members.map(member => (member.name as ts.Identifier).text));
  const used = new Set(Object.values(actions).flatMap(entry => names(entry as never)));
  expect([...used].filter(field => !real.has(field) || !fields[field])).toEqual([]);
});
it('lists every setting the dashboard accepts', () => {
  const alias = types.statements.find((node): node is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(node) && node.name.text === 'DashboardSettingKey')!;
  const keys = (alias.type as ts.UnionTypeNode).types.map(type => ((type as ts.LiteralTypeNode).literal as ts.StringLiteral).text);
  expect(Object.keys(settings).sort()).toEqual(keys.sort());
});
it('explains one action and names fields it would ignore', () => {
  expect(describeAction('steerCodexCliSessionTurn')).toMatchObject({ group: 'sessions', payload: { expectedTurnId: expect.stringMatching(/^Required\. /), model: expect.not.stringMatching(/^Required/) } });
  expect(unknownFields('startCodexCliSession', { text: 'Hi', sandbox: 'read-only', targetDeviceId: 'pc' })).toEqual(['sandbox']);
  expect(unknownFields('addedByANewerHost', { anything: 1 })).toEqual([]);
});
