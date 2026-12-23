import test from 'node:test';
import assert from 'node:assert/strict';
import {checkCI} from '../src/ci-review.mjs';

const path = '.github/workflows/check.yml';
const sha = 'a'.repeat(40);
const tool = 'demo/check@' + sha;
const reusable = 'demo/shared/.github/workflows/review.yml@' + sha;
const workflow = step => 'on: pull_request\npermissions:\n  contents: read\njobs:\n  check:\n    ' + step;
const action = ref => 'runs:\n  using: composite\n  steps:\n    - uses: ' + ref;
const leaf = 'runs:\n  using: node24\n  main: index.js';
const steps = ref => 'runs-on: ubuntu-latest\n    steps:\n      - uses: ' + ref;

test('a manual-only workflow cannot replace a required PR check', () => {
  const before = {[path]:workflow(steps(tool))};
  const after = {[path]:before[path].replace('pull_request','workflow_dispatch')};
  const {findings} = checkCI({before,after,external:{[tool]:leaf},required:[tool]});
  assert.ok(findings.some(f => f.rule === 'ci-trigger-removed' && f.decision === 'block'));
});

test('a pinned reusable workflow can still import a composite with a mutable child', () => {
  const after = {[path]:workflow('uses: ' + reusable)};
  const external = {[reusable]:workflow(steps(tool)).replace('pull_request','workflow_call'),
    [tool]:action('demo/child@v1')};
  const scan = () => checkCI({before:after,after,external}).findings;
  assert.ok(scan().some(f => f.path === tool && f.line === 4 && f.reference === 'demo/child@v1' &&
    f.rule === 'ci-mutable-reference' && f.decision === 'block'));
  external[tool] = leaf;
  assert.ok(scan().length && scan().every(f => f.decision === 'pass'));
  delete external[tool];
  assert.ok(scan().some(f => f.decision === 'incomplete'));
});

test('pin changes include old and new values at the call site for actions and images', () => {
  for (const ref of [tool,'docker://example.invalid/tool@sha256:' + 'a'.repeat(64)]) {
    const next = ref.replace(/a+$/, 'b'.repeat(ref === tool ? 40 : 64));
    const {findings} = checkCI({before:{[path]:workflow(steps(ref))},after:{[path]:workflow(steps(next))},
      external:{[ref]:leaf,[next]:leaf}});
    assert.ok(findings.some(f => f.path === path && f.line === 8 && f.previous === ref &&
      f.reference === next && f.rule === 'ci-pin-changed'));
  }
});

test('a removed check and a new permission remain visible with unsupported YAML', () => {
  const before = {[path]:workflow(steps(tool))};
  const after = {[path]:workflow(steps('demo/new@v1')).replace('contents: read','contents: write') +
    '\n      - run: |\n          echo ignored\n          uses: ' + tool};
  const {findings} = checkCI({before,after,required:[tool],external:{[tool]:leaf}});
  for (const rule of ['ci-required-removed','ci-permission-increase','ci-mutable-reference']) {
    assert.ok(findings.some(f => f.rule === rule && f.decision === 'block'),rule);
  }
  assert.ok(findings.some(f => f.decision === 'incomplete'));
});

test('a job can increase inherited permissions without changing the workflow defaults', () => {
  const local = '.github/actions/tool/action.yml';
  const before = {[path]:workflow(steps('./.github/actions/tool')),[local]:action('demo/child@v1')};
  const after = {...before,[path]:before[path].replace('runs-on:', 'permissions: { contents: write }\n    runs-on:')};
  const {findings} = checkCI({before,after});
  assert.ok(findings.some(f => f.path === local && f.decision === 'block'));
  assert.ok(findings.some(f => f.rule === 'ci-permission-increase' && f.line === 6));
});

test('a placeholder workflow or composite cannot supply evidence for a required check', () => {
  for (const text of ['jobs: {}', 'jobs:', 'runs:\n  using: composite']) {
    const files = {[path]:text};
    assert.ok(checkCI({before:files,after:files,required:[path]}).findings.some(f => f.decision === 'incomplete'));
  }
});
