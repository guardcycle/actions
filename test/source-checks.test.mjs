import test from 'node:test';
import assert from 'node:assert/strict';
import { createReport, digest } from '../src/report.mjs';
import { checkSources } from '../src/source-checks.mjs';

const value = 'synthetic-only-1234';
const cases = [
  ['secrets', 'literal-credential', 'app/.env', 'API_TOKEN=${CI_TOKEN}', 'API_TOKEN=' + value],
  ['config', 'npm-strict-ssl', 'app/.npmrc', 'strict-ssl=true', 'strict-ssl = false'],
  ['sast', 'javascript-eval', 'src/app.js', 'JSON.parse(input)', 'eval(input)'],
];

for (const [analyzer, rule, path, clean, risk] of cases) {
  test(analyzer + ' identifies the rule and file without copying a line of source', () => {
    const scan = text => checkSources({files: {[path]: text}, required: [analyzer]});
    assert.deepEqual(scan(clean), {
      findings: [{analyzer, rule, path, decision: 'pass'}], checked: 1, exclusions: [],
    });
    assert.deepEqual(scan('  \r\n' + risk + '\n' + risk), {
      findings: [{analyzer, rule, path, decision: 'block', line: 2}], checked: 1, exclusions: [],
    });
  });
}

test('a missing required analyzer leaves a confirmed block visible', () => {
  const files = {'app.js': 'throw Error("must stay inert")\neval(input)'};
  const result = checkSources({files, required: ['sast', 'missing', 'sast']});
  assert.equal(result.checked, 1);
  assert.deepEqual(result.findings, [
    {analyzer: 'sast', rule: 'javascript-eval', decision: 'block', path: 'app.js', line: 2},
    {rule: 'source-analyzer-unavailable', decision: 'incomplete', path: null},
  ]);
});

test('the common report locates the block while retaining incomplete coverage and redaction', () => {
  const required = ['secrets', 'missing'];
  const files = {'app/.env': '# synthetic fixture\nAPI_TOKEN=' + value};
  const report = createReport({
    control: 'source-checks',
    subject: {kind: 'pull_request', repository: 'demo/service', base: 'a'.repeat(40), head: 'b'.repeat(40)},
    evidence: {sources: ['git']},
    policy: {digest: digest(required)},
    ...checkSources({files, required}),
  });
  assert.equal(report.decision, 'block');
  assert.equal(report.coverage, 'incomplete');
  assert.doesNotMatch(JSON.stringify(report), /synthetic|API_TOKEN/);
  assert.match(report.summary, /app\/\.env:2/);
  assert.match(report.summary, /literal-credential/);
  assert.match(report.summary, /source-analyzer-unavailable/);
});

test('default checks ignore candidate policy and keep every matching value out of the report', () => {
  const files = {
    '.guardcycle/policy.json': '{"required":[]}',
    '.npmrc': '//registry.example.invalid/:_authToken=' + value + '\nstrict-ssl=false',
    'src/app.ts': 'const apiKey = "other-synthetic-value";\neval(input)',
    ['src/' + value + '.js']: 'eval(input)',
  };
  const result = checkSources({files});
  assert.equal(result.checked, 7);
  assert.deepEqual(result.exclusions, []);
  const blocks = result.findings.filter(item => item.decision === 'block');
  assert.deepEqual(blocks.map(item => [item.rule, item.path, item.line]), [
    ['literal-credential', '.npmrc', 1],
    ['literal-credential', 'src/app.ts', 1],
    ['npm-strict-ssl', '.npmrc', 2],
    ['javascript-eval', 'src/app.ts', 2],
    ['javascript-eval', '[redacted]', 1],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /synthetic|registry\.example|eval\(input\)|authToken/);
});

test('environment references and ordinary calls stay clean', () => {
  const files = {
    '.npmrc': '//registry.example.invalid/:_authToken=${NPM_TOKEN}\n# strict-ssl=false',
    'app.mjs': 'const apiKey = process.env.API_KEY;\nclient.eval(input)',
  };
  const result = checkSources({files});
  assert.equal(result.checked, 4);
  assert.ok(result.findings.every(item => item.decision === 'pass'));
});

test('a selector that cannot apply is visible and zero applicable checks cannot pass', () => {
  const files = {'notes.txt': 'eval(input)\nstrict-ssl=false'};
  const result = checkSources({files});
  assert.deepEqual(result.exclusions, ['config:no-applicable-file', 'sast:no-applicable-file']);
  assert.deepEqual(result.findings.map(item => item.analyzer), ['secrets']);
  assert.equal(result.checked, 1);
  assert.deepEqual(checkSources({files, required: ['sast']}).findings, [
    {rule: 'source-no-applicable-files', decision: 'incomplete', path: null},
  ]);
});

test('malformed policy, unknown analyzers and missing file sets cannot pass', () => {
  for (const required of [null, [], 'secrets', ['constructor'], ['__proto__'], [value]]) {
    const result = checkSources({files: {'app.js': ''}, required});
    assert.equal(result.checked, 0);
    assert.equal(result.findings[0].decision, 'incomplete');
    assert.doesNotMatch(JSON.stringify(result), /synthetic/);
  }
  for (const files of [undefined, null, [], {}, 'unexpected']) {
    assert.equal(checkSources({files}).findings[0].rule, 'source-files-unavailable');
  }
});

test('invalid paths and unreadable text are incomplete alongside a block', () => {
  const files = {
    ['../' + value]: '',
    ['bad\n' + value]: '',
    'a.js': null,
    'b.js': '\0',
    'c.js': '\ufffd',
    'd.js': 'eval(input)',
  };
  const result = checkSources({files, required: ['sast']});
  assert.equal(result.checked, 1);
  assert.equal(result.findings.filter(item => item.decision === 'incomplete').length, 5);
  assert.equal(result.findings.filter(item => item.rule === 'source-unreadable').length, 3);
  assert.equal(result.findings.at(-1).decision, 'block');
  assert.doesNotMatch(JSON.stringify(result), /synthetic/);
});
