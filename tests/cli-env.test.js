import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI_PATH = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const FETCH_STUB_PATH = fileURLToPath(new URL('./fixtures/print-first-request.cjs', import.meta.url));

function runCli(args, env) {
  const result = spawnSync(process.execPath, ['--require', FETCH_STUB_PATH, CLI_PATH, ...args], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });
  const requestLine = result.stdout.split('\n').find(line => line.startsWith('REQUEST '));
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    request: requestLine && JSON.parse(requestLine.slice('REQUEST '.length)),
  };
}

function assertStoppedWith(result, message) {
  assert.equal(result.status, 1);
  assert.equal(result.request, undefined);
  assert.match(result.output, message);
}

test('sends the token and the custom headers from the environment', () => {
  const { request } = runCli([], {
    DISCORD_AUTH_TOKEN: 'env-token',
    DISCORD_CUSTOM_HEADERS: '{"Cookie":"a=b; c=d","X-Super-Properties":"env-props"}',
  });

  assert.deepEqual(request.headers, {
    Cookie: 'a=b; c=d',
    'X-Super-Properties': 'env-props',
    Authorization: 'env-token',
  });
});

test('searches for the author from the environment', () => {
  const { request } = runCli(['--guild-id', '1', '--channel-id', '2'], {
    DISCORD_AUTH_TOKEN: 'env-token',
    DISCORD_AUTHOR_ID: '42',
  });

  assert.equal(new URL(request.url).searchParams.get('author_id'), '42');
});

test('prefers flags over the environment', () => {
  const { request } = runCli(
    ['--guild-id', '1', '--channel-id', '2', '--token', 'flag-token', '--author-id', '7', '--custom-headers', '{"Cookie":"flag"}'],
    { DISCORD_AUTH_TOKEN: 'env-token', DISCORD_AUTHOR_ID: '42', DISCORD_CUSTOM_HEADERS: 'ignored, so not parsed' },
  );

  assert.deepEqual(request.headers, { Cookie: 'flag', Authorization: 'flag-token' });
  assert.equal(new URL(request.url).searchParams.get('author_id'), '7');
});

test('treats an empty token or headers variable as unset', () => {
  const withoutToken = runCli([], { DISCORD_AUTH_TOKEN: '' });
  const withoutHeaders = runCli([], { DISCORD_AUTH_TOKEN: 'env-token', DISCORD_CUSTOM_HEADERS: '' });

  assert.equal(withoutToken.status, 1);
  assert.match(withoutToken.output, /--token or DISCORD_AUTH_TOKEN is required/);
  assert.deepEqual(withoutHeaders.request.headers, { Authorization: 'env-token' });
});

for (const [problem, value] of [
  ['invalid JSON', 'SECRET-COOKIE'],
  ['truncated JSON', '{"Cookie":"SECRET-COOKIE"'],
  ['an array', '["SECRET-COOKIE"]'],
  ['null', 'null'],
  ['a value that is not a string', '{"Cookie":{"nested":"SECRET-COOKIE"}}'],
]) {
  test(`rejects custom headers with ${problem} without printing them`, () => {
    const fromEnv = runCli([], { DISCORD_AUTH_TOKEN: 'env-token', DISCORD_CUSTOM_HEADERS: value });
    const fromFlag = runCli(['--token', 'flag-token', '--custom-headers', value], {});

    for (const [result, source] of [[fromEnv, 'DISCORD_CUSTOM_HEADERS'], [fromFlag, '--custom-headers']]) {
      assert.equal(result.status, 1);
      assert.equal(result.request, undefined);
      assert.match(result.output, new RegExp(`${source} must be a JSON object`));
      assert.doesNotMatch(result.output, /SECRET/);
    }
  });
}

for (const token of ['SECRET\ntoken', 'SECRET\u0001token']) {
  test(`rejects the token ${JSON.stringify(token)} without printing it`, () => {
    const result = runCli([], { DISCORD_AUTH_TOKEN: token });

    assertStoppedWith(result, /the token has characters that are not valid in an HTTP header/);
    assert.doesNotMatch(result.output, /SECRET/);
  });
}

test('rejects invalid header names and values without printing the value', () => {
  for (const headers of ['{"Cookie":"SECRET\\ncookie"}', '{"bad name":"SECRET"}']) {
    const result = runCli([], { DISCORD_AUTH_TOKEN: 'env-token', DISCORD_CUSTOM_HEADERS: headers });

    assertStoppedWith(result, /DISCORD_CUSTOM_HEADERS has a header that is not valid in HTTP/);
    assert.doesNotMatch(result.output, /SECRET/);
  }
});

test('ignores an authorization header of any case in the custom headers', () => {
  const { request } = runCli([], {
    DISCORD_AUTH_TOKEN: 'env-token',
    DISCORD_CUSTOM_HEADERS: '{"authorization":"other","AUTHORIZATION":"other","Cookie":"a=b"}',
  });

  assert.deepEqual(request.headers, { Cookie: 'a=b', Authorization: 'env-token' });
});

test('does not replace a flag that has no value with the environment', () => {
  const env = { DISCORD_AUTH_TOKEN: 'env-token', DISCORD_AUTHOR_ID: '42', DISCORD_CUSTOM_HEADERS: '{}' };

  for (const flag of ['--token', '--author-id', '--custom-headers']) {
    for (const args of [[flag], [flag, '']]) {
      assertStoppedWith(runCli(args, env), new RegExp(`${flag} needs a value`));
    }
  }
});

test('stops on an author id that would not limit the search to one author', () => {
  for (const authorId of ['', ' ', '"42"', 'ayu']) {
    const result = runCli([], { DISCORD_AUTH_TOKEN: 'env-token', DISCORD_AUTHOR_ID: authorId });

    assertStoppedWith(result, /DISCORD_AUTHOR_ID must be a numeric user ID/);
  }
});

test('warns when no author id limits the search', () => {
  const args = ['--guild-id', '1', '--channel-id', '2'];

  assert.match(runCli(args, { DISCORD_AUTH_TOKEN: 'env-token' }).output, /messages from every author/);
  assert.doesNotMatch(
    runCli(args, { DISCORD_AUTH_TOKEN: 'env-token', DISCORD_AUTHOR_ID: '42' }).output,
    /messages from every author/,
  );
});

test('does not print the value of an unknown option', () => {
  const result = runCli(['--token=SECRET'], {});

  assertStoppedWith(result, /Unknown option: --token\n/);
  assert.doesNotMatch(result.output, /SECRET/);
});

test('stops when an option is missing its value instead of running without that filter', () => {
  const env = { DISCORD_AUTH_TOKEN: 'env-token', DISCORD_AUTHOR_ID: '42' };

  for (const args of [['--min-age'], ['--min-age', '--token', 'SECRET'], ['--token', '--help'], ['--guild-id', '--verbose'], ['--has-file', '-t'], ['--channel-id', ''], ['--max-id', ' ']]) {
    const result = runCli(args, env);

    assertStoppedWith(result, new RegExp(`${args[0]} needs a value`));
    assert.doesNotMatch(result.output, /SECRET/);
  }
});

test('limits the search to messages older than --min-age', () => {
  const { request } = runCli(['--guild-id', '1', '--min-age', '90'], { DISCORD_AUTH_TOKEN: 'env-token' });

  const maxId = BigInt(new URL(request.url).searchParams.get('max_id'));
  const cutoff = Number(maxId >> 22n) + 1420070400000;
  const ageInDays = (Date.now() - cutoff) / 86400000;
  assert.ok(Math.abs(ageInDays - 90) < 0.1, `cutoff is ${ageInDays} days ago`);
});

test('stops on an age that is not a whole number of days', () => {
  for (const flag of ['--min-age', '--max-age']) {
    for (const age of ['', 'abc', '-1', '30d']) {
      const result = runCli([flag, age], { DISCORD_AUTH_TOKEN: 'env-token' });

      assertStoppedWith(result, new RegExp(`${flag} must be a whole number of days`));
    }
  }
});

test('stops on stray arguments and attached values without printing them', () => {
  const env = { DISCORD_AUTH_TOKEN: 'env-token' };

  for (const [arg, message] of [['SECRET', /Unexpected argument/], ['-tSECRET', /Unknown option: -t\n/]]) {
    const result = runCli([arg], env);

    assertStoppedWith(result, message);
    assert.doesNotMatch(result.output, /SECRET/);
  }
});
