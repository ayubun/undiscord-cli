import { validateHeaderName, validateHeaderValue } from 'node:http';

const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

function parseCustomHeaders(json, source) {
  let headers;
  try {
    headers = JSON.parse(json);
  } catch {
    // The parser's own message quotes the input, which can hold cookies.
    headers = undefined;
  }
  if (!isPlainObject(headers) || !Object.values(headers).every(value => typeof value === 'string')) {
    throw new Error(`${source} must be a JSON object with string values`);
  }

  try {
    for (const [name, value] of Object.entries(headers)) {
      validateHeaderName(name);
      validateHeaderValue(name, value);
    }
  } catch {
    throw new Error(`${source} has a header that is not valid in HTTP`);
  }

  // fetch joins header names that differ only in case, so this would corrupt the token.
  return Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'authorization'));
}

function pickSource(flagValue, flag, envValue, variable) {
  if (flagValue === undefined) return { value: envValue, source: variable };
  if (!flagValue.trim()) throw new Error(`${flag} needs a value`);
  return { value: flagValue, source: flag };
}

/** Flags win over environment variables. */
export function resolveCredentials(flags, env) {
  const token = pickSource(flags.authToken, '--token', env.DISCORD_AUTH_TOKEN, 'DISCORD_AUTH_TOKEN');
  const author = pickSource(flags.authorId, '--author-id', env.DISCORD_AUTHOR_ID, 'DISCORD_AUTHOR_ID');
  const headers = pickSource(flags.customHeaders, '--custom-headers', env.DISCORD_CUSTOM_HEADERS, 'DISCORD_CUSTOM_HEADERS');

  if (!token.value?.trim()) {
    throw new Error('--token or DISCORD_AUTH_TOKEN is required (see --help)');
  }
  try {
    validateHeaderValue('Authorization', token.value);
  } catch {
    throw new Error('the token has characters that are not valid in an HTTP header');
  }

  // An empty ID would remove the author filter and match messages from other people.
  if (author.value !== undefined && !/^\d+$/.test(author.value)) {
    throw new Error(`${author.source} must be a numeric user ID`);
  }

  return {
    authToken: token.value,
    authorId: author.value,
    customHeaders: headers.value ? parseCustomHeaders(headers.value, headers.source) : undefined,
  };
}
