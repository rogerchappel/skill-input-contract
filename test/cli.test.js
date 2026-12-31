import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cli = path.resolve('src/cli.js');
const fixture = path.resolve('fixtures/task-brief.md');

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

test('accepts help only by itself and rejects combinations before file access', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage:/);
  assert.equal(help.stderr, '');

  for (const args of [
    ['--help', path.resolve('fixtures/does-not-exist.md')],
    ['--help', '--format', 'json'],
    ['--help', '--output', path.join(os.tmpdir(), 'must-not-be-created.json')]
  ]) {
    const result = run(args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /--help cannot be combined with other arguments/);
    assert.match(result.stderr, /Usage:/);
    assert.doesNotMatch(result.stderr, /does-not-exist/);
  }
});

test('accepts format options before or after the positional input', () => {
  for (const args of [
    ['--format', 'markdown', fixture],
    [fixture, '--format', 'markdown']
  ]) {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^# Publish Launch Notes/m);
  }
});

test('writes JSON output with options before or after the positional input', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-input-contract-'));
  try {
    for (const [index, args] of [
      ['--output', path.join(directory, 'before.json'), fixture, '--format', 'json'],
      [fixture, '--format', 'json', '--output', path.join(directory, 'after.json')]
    ].entries()) {
      const result = run(args);
      assert.equal(result.status, 0, result.stderr);
      const outputPath = args[args.indexOf('--output') + 1];
      const report = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
      assert.equal(report.validation.status, 'pass', `case ${index}`);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('rejects output paths that resolve to the input and preserves the brief', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-input-contract-'));
  const input = path.join(directory, 'brief.md');
  const original = fs.readFileSync(fixture);
  try {
    fs.writeFileSync(input, original);
    for (const output of [input, path.relative(process.cwd(), input)]) {
      const result = run([input, '--output', output]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /output path must not match input path/);
      assert.deepEqual(fs.readFileSync(input), original);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('reports output write failures concisely with a non-validation error status', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-input-contract-'));
  try {
    for (const output of [path.join(directory, 'missing', 'report.json'), directory]) {
      const result = run([fixture, '--output', output]);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /^skill-input-contract: /);
      assert.equal(result.stderr.trim().split('\n').length, 1);
      assert.doesNotMatch(result.stderr, /\bat\s+\S+\s*\(/);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('rejects unsupported formats with a usage error', () => {
  const result = run([fixture, '--format', 'yaml']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unsupported format: yaml/);
  assert.match(result.stderr, /Usage:/);
});

test('rejects missing option values with a usage error', () => {
  for (const flag of ['--format', '--output']) {
    const result = run([fixture, flag]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`missing value for ${flag}`));
    assert.match(result.stderr, /Usage:/);
  }
});

test('rejects duplicate format options before reading the input', () => {
  const missingFixture = path.resolve('fixtures/does-not-exist.md');
  for (const args of [
    ['--format', 'json', '--format', 'markdown', missingFixture],
    [missingFixture, '--format', 'json', '--format', 'markdown']
  ]) {
    const result = run(args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /duplicate option: --format/);
    assert.match(result.stderr, /Usage:/);
    assert.doesNotMatch(result.stderr, /does-not-exist/);
  }
});

test('rejects duplicate output options before reading or writing files', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-input-contract-'));
  try {
    const missingFixture = path.join(directory, 'does-not-exist.md');
    for (const [index, args] of [
      ['--output', path.join(directory, 'first-before.json'), '--output', path.join(directory, 'second-before.json'), missingFixture],
      [missingFixture, '--output', path.join(directory, 'first-after.json'), '--output', path.join(directory, 'second-after.json')]
    ].entries()) {
      const result = run(args);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /duplicate option: --output/);
      assert.match(result.stderr, /Usage:/);
      assert.doesNotMatch(result.stderr, /does-not-exist/);
      assert.equal(fs.existsSync(args[args.indexOf('--output') + 1]), false, `first output in case ${index}`);
      assert.equal(fs.existsSync(args[args.lastIndexOf('--output') + 1]), false, `second output in case ${index}`);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('preserves validation failure exit code', () => {
  const result = run([path.resolve('fixtures/missing-approval.md'), '--format', 'json']);
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).validation.status, 'fail');
});

test('parses a valid CR-only Markdown brief', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-input-contract-'));
  const crOnlyFixture = path.join(directory, 'task-brief.md');
  try {
    const brief = fs.readFileSync(fixture, 'utf8').replaceAll('\n', '\r');
    fs.writeFileSync(crOnlyFixture, brief);
    const result = run([crOnlyFixture, '--format', 'json']);
    const report = JSON.parse(result.stdout);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(report.validation.status, 'pass');
    assert.ok(report.contract.inputs.includes('Repository path'));
    assert.ok(report.contract.verification.some(item => item.includes('links')));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('exits with an approval gap when approval wording is denied', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-input-contract-'));
  const brief = path.join(directory, 'denied-approval.md');
  try {
    fs.writeFileSync(brief, '# Publish report\n\n## Outcome\n\nPublish the report.\n\n## Inputs\n\n- report\n\n## Constraints\n\n- No approval is required\n\n## Verification\n\n- inspect publication\n');
    const result = run([brief, '--format', 'json']);
    const report = JSON.parse(result.stdout);

    assert.equal(result.status, 2);
    assert.deepEqual(report.contract.approvalsRequired, []);
    assert.equal(report.validation.status, 'fail');
    assert.ok(report.validation.findings.some(item => item.code === 'approval_gap'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('ignores fenced examples while retaining unfenced actions', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-input-contract-'));
  const brief = path.join(directory, 'fenced-example.md');
  try {
    fs.writeFileSync(brief, '# Local report\n\n## Outcome\n\nWrite a local report.\n\n## Inputs\n\n- Repository\n\n## Actions\n\n```sh\n- publish the release\n- Notify customers?\n```\n\n- Write the report locally\n\n## Verification\n\n- Inspect the local report\n');
    const result = run([brief, '--format', 'json']);
    const report = JSON.parse(result.stdout);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(report.contract.requestedActions, ['Write the report locally']);
    assert.deepEqual(report.contract.sideEffects, []);
    assert.deepEqual(report.contract.openQuestions, []);
    assert.ok(!report.validation.findings.some(item => item.code === 'approval_gap'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
