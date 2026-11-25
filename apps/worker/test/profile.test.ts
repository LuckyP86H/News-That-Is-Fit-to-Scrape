// Connection-profile resolution (plan Sections 2.3 #3 and 5, Step 7 prep).
//
// Every production Temporal call site in this repo — the worker (apps/worker/src/main.ts),
// the console (apps/console/lib/temporal.ts), start-edition and
// schedule:upsert — connects through `loadClientConnectConfig()` from
// @temporalio/envconfig, which reads the profile named by TEMPORAL_PROFILE
// from Temporal's own config file (outside this repo). The one exception is
// the Step 4 kill-test harness scripts in apps/worker/scripts/, which connect
// directly to their local test server by design. Step 7's move to
// Temporal Cloud is therefore a profile change, not a code change — but until
// now nothing pinned that. These tests feed the loader an in-memory TOML
// document (no file, no network, no account) and pin both profile shapes:
//
// - `local`: the dev server on localhost:7233, no API key, no TLS — exactly
//   what Steps 5–6 have been running on, so local behaviour is unchanged.
// - `cloud`: the Step 7 shape — the namespace endpoint and namespace ID in
//   their `newsroom.<account-id>` forms, an API key, and TLS on. The account
//   segment and the key below are fixtures, not credentials: the real values
//   exist only after the owner signs up (plan Step 7), and the real key goes
//   into the profile file or the TEMPORAL_API_KEY environment variable,
//   never into this repo.
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { describe, expect, test } from 'vitest';

const CONFIG_TOML = `
[profile.local]
address = "localhost:7233"
namespace = "default"

[profile.cloud]
address = "newsroom.test-account.tmprl.cloud:7233"
namespace = "newsroom.test-account"
api_key = "test-only-key-not-a-credential"
`;

function load(profile: string, env: Record<string, string> = {}) {
  return loadClientConnectConfig({
    profile,
    configSource: { data: CONFIG_TOML },
    overrideEnvVars: env,
  });
}

describe('connection profiles (Step 7 prep)', () => {
  test('local profile: dev-server address, no API key, no TLS', () => {
    const config = load('local');
    expect(config.connectionOptions.address).toBe('localhost:7233');
    expect(config.namespace).toBe('default');
    expect(config.connectionOptions.apiKey).toBeUndefined();
    expect(config.connectionOptions.tls).toBeUndefined();
  });

  test('cloud profile: namespace endpoint and ID, API key, TLS on', () => {
    const config = load('cloud');
    expect(config.connectionOptions.address).toBe('newsroom.test-account.tmprl.cloud:7233');
    expect(config.namespace).toBe('newsroom.test-account');
    expect(config.connectionOptions.apiKey).toBe('test-only-key-not-a-credential');
    // An API key turns TLS on by itself in the SDK (toClientOptions), so the
    // cloud profile needs no separate TLS setting to connect securely.
    expect(config.connectionOptions.tls).toBe(true);
  });

  test('TEMPORAL_PROFILE selects the profile when none is named in code', () => {
    // This is the exact call the worker, console and scripts make: no
    // arguments, the environment decides.
    const fromEnv = (profile: string) =>
      loadClientConnectConfig({
        configSource: { data: CONFIG_TOML },
        overrideEnvVars: { TEMPORAL_PROFILE: profile },
      });
    expect(fromEnv('local').connectionOptions.address).toBe('localhost:7233');
    expect(fromEnv('cloud').connectionOptions.address).toBe('newsroom.test-account.tmprl.cloud:7233');
  });

  test('environment variables override the profile file, key included', () => {
    // The signup-day alternative to storing the key in the profile file:
    // TEMPORAL_API_KEY (and TEMPORAL_ADDRESS / TEMPORAL_NAMESPACE) win over
    // whatever the file says.
    const config = load('cloud', {
      TEMPORAL_ADDRESS: 'newsroom.other-account.tmprl.cloud:7233',
      TEMPORAL_NAMESPACE: 'newsroom.other-account',
      TEMPORAL_API_KEY: 'env-supplied-test-key',
    });
    expect(config.connectionOptions.address).toBe('newsroom.other-account.tmprl.cloud:7233');
    expect(config.namespace).toBe('newsroom.other-account');
    expect(config.connectionOptions.apiKey).toBe('env-supplied-test-key');
  });

  test('an explicitly requested profile that does not exist is an error', () => {
    expect(() => load('staging')).toThrow(/Profile 'staging' not found/);
  });
});
