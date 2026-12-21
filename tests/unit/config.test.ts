import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readConfig } from '../../apps/server/src/config';

describe('server configuration', () => {
  it('applies documented defaults and parses every variable', () => {
    expect(readConfig({})).toEqual({ port: 8080, host: '0.0.0.0', databasePath: '/data/app.sqlite', logLevel: 'info', trustProxy: false, releaseCheck: true, testScopes: false });
    expect(readConfig({ PORT: '8787', HOST: '127.0.0.1', WEB_ROOT: '/srv/web', DATABASE_PATH: ':memory:', LOG_LEVEL: 'DEBUG', TRUST_PROXY: 'true', RELEASE_CHECK: 'false', OPENWOD_TEST_SCOPES: '1' })).toEqual({ port: 8787, host: '127.0.0.1', webRoot: '/srv/web', databasePath: ':memory:', logLevel: 'debug', trustProxy: true, releaseCheck: false, testScopes: true });
    expect(readConfig({ TRUST_PROXY: '10.0.0.1, 10.0.0.2' }).trustProxy).toBe('10.0.0.1, 10.0.0.2');
  });

  it('rejects values it cannot use', () => {
    expect(() => readConfig({ PORT: '70000' })).toThrow(/PORT/);
    expect(() => readConfig({ LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
    expect(() => readConfig({ DATABASE_PATH: '  ' })).toThrow(/DATABASE_PATH/);
  });

  it('takes the admin from ADMIN_USERNAME and ADMIN_PASSWORD, both or neither, and names the one at fault (DEP-20)', () => {
    expect(readConfig({ ADMIN_USERNAME: ' Roman ', ADMIN_PASSWORD: 'correct horse' }).admin).toEqual({ username: 'roman', password: 'correct horse' });
    // A stack passes its empty defaults: that is unset, and the server runs open.
    expect(readConfig({ ADMIN_USERNAME: '', ADMIN_PASSWORD: '' }).admin).toBeUndefined();
    expect(readConfig({ ADMIN_USERNAME: '  ' }).admin).toBeUndefined();
    expect(() => readConfig({ ADMIN_USERNAME: 'roman' })).toThrow(/^ADMIN_PASSWORD must be set together/);
    expect(() => readConfig({ ADMIN_PASSWORD: 'correct-horse' })).toThrow(/^ADMIN_USERNAME must be set together/);
    expect(() => readConfig({ ADMIN_USERNAME: 'roman', ADMIN_PASSWORD: 'seven77' })).toThrow(/^ADMIN_PASSWORD must have 8 to 200 characters/);
    expect(() => readConfig({ ADMIN_USERNAME: 'roman b', ADMIN_PASSWORD: 'correct-horse' })).toThrow(/^ADMIN_USERNAME must have 1 to 64 characters/);
    // The password is taken as typed, spaces and all.
    expect(readConfig({ ADMIN_USERNAME: 'roman', ADMIN_PASSWORD: ' eight ch' }).admin?.password).toBe(' eight ch');
  });

  it('takes the TLS key and certificate as a file path or as PEM text, both or neither', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openwod-tls-'));
    try {
      writeFileSync(join(dir, 'cert.pem'), '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n');
      const config = readConfig({ HTTPS_KEY: '-----BEGIN PRIVATE KEY-----\\nxyz\\n-----END PRIVATE KEY-----', HTTPS_CERT: join(dir, 'cert.pem') });
      expect(config.https).toEqual({ key: '-----BEGIN PRIVATE KEY-----\nxyz\n-----END PRIVATE KEY-----', cert: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n' });
      expect(readConfig({ HTTPS_KEY: '', HTTPS_CERT: ' ' }).https).toBeUndefined();
      expect(() => readConfig({ HTTPS_CERT: join(dir, 'cert.pem') })).toThrow(/HTTPS_KEY and HTTPS_CERT/);
      expect(() => readConfig({ HTTPS_KEY: join(dir, 'missing.pem'), HTTPS_CERT: join(dir, 'cert.pem') })).toThrow(/HTTPS_KEY names .*missing\.pem/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
