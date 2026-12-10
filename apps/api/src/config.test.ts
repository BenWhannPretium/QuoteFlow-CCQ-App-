import { describe, expect, it } from 'vitest';

import { appEnvironment, ConfigError, loadConfig, sfWriteAvailability } from './config';

const base = {
  DATABASE_URL: 'postgres://ccq:ccq@localhost:5432/ccq',
  APP_BASE_URL: 'http://localhost:5173',
};

describe('loadConfig', () => {
  it('accepts a minimal dev config and applies defaults', () => {
    const c = loadConfig({ ...base, AUTH_MODE: 'dev' });
    expect(c.NODE_ENV).toBe('development');
    expect(c.PORT).toBe(3000);
    expect(c.GIT_SHA).toBe('dev');
  });

  it('treats blank values as unset', () => {
    const c = loadConfig({ ...base, AUTH_MODE: 'dev', ENTRA_TENANT_ID: '', PORT: ' ' });
    expect(c.ENTRA_TENANT_ID).toBeUndefined();
    expect(c.PORT).toBe(3000);
  });

  it('refuses AUTH_MODE=dev with NODE_ENV=production', () => {
    expect(() => loadConfig({ ...base, AUTH_MODE: 'dev', NODE_ENV: 'production' })).toThrow(
      /AUTH_MODE=dev is forbidden when NODE_ENV=production/,
    );
  });

  it('FB-47: runs the stalled reminders once a day unless STALLED_REMINDER_EVERY_CHECK, refused in production', () => {
    expect(loadConfig({ ...base, AUTH_MODE: 'dev' }).STALLED_REMINDER_EVERY_CHECK).toBe(false);
    expect(
      loadConfig({ ...base, AUTH_MODE: 'dev', STALLED_REMINDER_EVERY_CHECK: 'true' })
        .STALLED_REMINDER_EVERY_CHECK,
    ).toBe(true);
    expect(() =>
      loadConfig({
        ...base,
        AUTH_MODE: 'entra',
        NODE_ENV: 'production',
        ENTRA_TENANT_ID: 't',
        ENTRA_API_AUDIENCE: 'api://quoteflow',
        ENTRA_SPA_CLIENT_ID: 's',
        STALLED_REMINDER_EVERY_CHECK: 'true',
      }),
    ).toThrow(/STALLED_REMINDER_EVERY_CHECK=true is forbidden when NODE_ENV=production/);
  });

  it('requires Entra settings when AUTH_MODE=entra', () => {
    try {
      loadConfig({ ...base, AUTH_MODE: 'entra' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).issues.join('\n')).toMatch(/ENTRA_TENANT_ID/);
      expect((err as ConfigError).issues.join('\n')).toMatch(/ENTRA_API_AUDIENCE/);
      expect((err as ConfigError).issues.join('\n')).toMatch(/ENTRA_SPA_CLIENT_ID/);
    }
  });

  it('accepts production with Entra', () => {
    const c = loadConfig({
      ...base,
      NODE_ENV: 'production',
      AUTH_MODE: 'entra',
      ENTRA_TENANT_ID: '00000000-0000-0000-0000-000000000000',
      ENTRA_API_AUDIENCE: 'api://quoteflow',
      ENTRA_SPA_CLIENT_ID: '11111111-1111-1111-1111-111111111111',
      FILESTORE_MODE: 'sharepoint',
      SP_SITE_ID: 'contoso.sharepoint.com,site-guid,web-guid',
      SP_DRIVE_ID: 'b!drive',
      MAIL_MODE: 'graph',
    });
    expect(c.AUTH_MODE).toBe('entra');
    expect(c.ENTRA_API_SCOPE).toBe('access_as_user');
    expect(c.ENTRA_ROLE_PREFIX).toBe('CCQ.');
    // MCP-01: no AI assistant's client is accepted unless an environment lists one.
    expect(c.ENTRA_MCP_CLIENT_IDS).toEqual([]);
  });

  it('reads ENTRA_MCP_CLIENT_IDS as a comma-separated list, empty by default (MCP-01)', () => {
    const entra = {
      ...base,
      AUTH_MODE: 'entra',
      ENTRA_TENANT_ID: '00000000-0000-0000-0000-000000000000',
      ENTRA_API_AUDIENCE: 'api://quoteflow',
      ENTRA_SPA_CLIENT_ID: '11111111-1111-1111-1111-111111111111',
    };
    expect(loadConfig({ ...entra, ENTRA_MCP_CLIENT_IDS: '' }).ENTRA_MCP_CLIENT_IDS).toEqual([]);
    expect(loadConfig({ ...entra, ENTRA_MCP_CLIENT_IDS: ' , ' }).ENTRA_MCP_CLIENT_IDS).toEqual([]);
    expect(
      loadConfig({ ...entra, ENTRA_MCP_CLIENT_IDS: ' aaa-1 ,bbb-2,' }).ENTRA_MCP_CLIENT_IDS,
    ).toEqual(['aaa-1', 'bbb-2']);
    // The web app's id is never read as an assistant's.
    expect(() =>
      loadConfig({
        ...entra,
        ENTRA_MCP_CLIENT_IDS: 'aaa-1,11111111-1111-1111-1111-111111111111',
      }),
    ).toThrow(/ENTRA_MCP_CLIENT_IDS must not list the web app/);
  });

  it('takes the test role prefix and rejects a malformed one', () => {
    expect(
      loadConfig({ ...base, AUTH_MODE: 'dev', ENTRA_ROLE_PREFIX: 'CCQ.Test.' }).ENTRA_ROLE_PREFIX,
    ).toBe('CCQ.Test.');
    for (const bad of ['CCQ', 'CCQ.Test', '.CCQ.', 'CCQ..', 'CCQ Test.']) {
      expect(() => loadConfig({ ...base, AUTH_MODE: 'dev', ENTRA_ROLE_PREFIX: bad })).toThrow(
        /ENTRA_ROLE_PREFIX/,
      );
    }
  });

  it('reads the environment, failing safe to "unset" in production', () => {
    expect(appEnvironment(loadConfig({ ...base, AUTH_MODE: 'dev' }))).toBe('local');
    expect(appEnvironment(loadConfig({ ...base, AUTH_MODE: 'dev', APP_ENVIRONMENT: 'test' }))).toBe(
      'test',
    );
    const prodNoEnv = loadConfig({
      ...base,
      NODE_ENV: 'production',
      AUTH_MODE: 'entra',
      ENTRA_TENANT_ID: 't',
      ENTRA_API_AUDIENCE: 'api://quoteflow',
      ENTRA_SPA_CLIENT_ID: 's',
      FILESTORE_MODE: 'blob',
      BLOB_ACCOUNT_URL: 'https://x.blob.core.windows.net',
      BLOB_CONTAINER: 'c',
      MAIL_MODE: 'graph',
    });
    expect(appEnvironment(prodNoEnv)).toBe('unset');
    expect(() => loadConfig({ ...base, AUTH_MODE: 'dev', APP_ENVIRONMENT: 'staging' })).toThrow(
      /APP_ENVIRONMENT/,
    );
  });

  describe('APP_ENVIRONMENT=prod', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      APP_ENVIRONMENT: 'prod',
      AUTH_MODE: 'entra',
      ENTRA_TENANT_ID: '00000000-0000-0000-0000-000000000000',
      ENTRA_API_AUDIENCE: 'api://quoteflow',
      ENTRA_SPA_CLIENT_ID: '11111111-1111-1111-1111-111111111111',
      FILESTORE_MODE: 'blob',
      BLOB_ACCOUNT_URL: 'https://x.blob.core.windows.net',
      BLOB_CONTAINER: 'c',
      MAIL_MODE: 'graph',
      SF_MODE: 'live',
      SF_AUTH_FLOW: 'client_credentials',
      SF_LOGIN_URL: 'https://example.my.salesforce.com',
      SF_CLIENT_ID: 'client',
      SF_CLIENT_SECRET: 'placeholder',
    };

    it('accepts a complete production configuration', () => {
      const c = loadConfig(prod);
      expect(appEnvironment(c)).toBe('prod');
      expect(c.NODE_ENV).toBe('production');
      expect(c.SF_MODE).toBe('live');
    });

    it('refuses to start outside production mode, where every safeguard is off', () => {
      for (const NODE_ENV of ['development', 'test']) {
        expect(() => loadConfig({ ...prod, NODE_ENV })).toThrow(
          /NODE_ENV=\w+ is forbidden when APP_ENVIRONMENT=prod/,
        );
      }
      // Unset reads as development.
      const { NODE_ENV: _unset, ...withoutNodeEnv } = prod;
      expect(() => loadConfig(withoutNodeEnv)).toThrow(
        /NODE_ENV=development is forbidden when APP_ENVIRONMENT=prod/,
      );
    });

    it('refuses the synthetic Salesforce fixture', () => {
      expect(() => loadConfig({ ...prod, SF_MODE: 'fake' })).toThrow(
        /SF_MODE=fake is forbidden when APP_ENVIRONMENT=prod/,
      );
      const { SF_MODE: _unset, ...withoutSfMode } = prod;
      expect(() => loadConfig(withoutSfMode)).toThrow(
        /SF_MODE=fake is forbidden when APP_ENVIRONMENT=prod/,
      );
    });

    it('still allows the fake reader on test in production mode (it only warns)', () => {
      const c = loadConfig({ ...prod, APP_ENVIRONMENT: 'test', SF_MODE: 'fake' });
      expect(c.SF_MODE).toBe('fake');
    });
  });

  it('keeps the mail guard settings out of prod, and validates the allowlist', () => {
    for (const extra of [
      { MAIL_ALLOWLIST: 'ben@pretiumpkg.com' },
      { MAIL_REDIRECT_TO: 'ccq-test@pretiumpkg.com' },
    ]) {
      expect(() =>
        loadConfig({ ...base, AUTH_MODE: 'entra', APP_ENVIRONMENT: 'prod', ...extra }),
      ).toThrow(/forbidden when APP_ENVIRONMENT=prod/);
    }
    expect(() => loadConfig({ ...base, AUTH_MODE: 'dev', APP_ENVIRONMENT: 'prod' })).toThrow(
      /AUTH_MODE=dev is forbidden when APP_ENVIRONMENT=prod/,
    );
    expect(() =>
      loadConfig({ ...base, AUTH_MODE: 'dev', MAIL_ALLOWLIST: 'ben@pretiumpkg.com, not-an-email' }),
    ).toThrow(/MAIL_ALLOWLIST/);
  });

  it('rejects a non-postgres DATABASE_URL and a missing AUTH_MODE', () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: 'mysql://x@y/z' })).toThrow(ConfigError);
  });
});

describe('Salesforce config', () => {
  const base = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgres://ccq:ccq@localhost:5432/ccq',
    AUTH_MODE: 'dev',
    APP_BASE_URL: 'http://localhost:5173',
  };

  it('defaults to the fake reader, the UAT login URL and a 15-minute sync', () => {
    const config = loadConfig(base);
    expect(config.SF_MODE).toBe('fake');
    expect(config.SF_LOGIN_URL).toBe('https://test.salesforce.com');
    expect(config.SF_SYNC_INTERVAL_MINUTES).toBe(15);
  });

  it('SF_MODE=live requires the connected app, user and key', () => {
    expect(() => loadConfig({ ...base, SF_MODE: 'live' })).toThrow(
      /SF_CLIENT_ID is required when SF_MODE=live[\s\S]*SF_USERNAME[\s\S]*SF_PRIVATE_KEY/,
    );
    expect(
      loadConfig({
        ...base,
        SF_MODE: 'live',
        SF_CLIENT_ID: 'key',
        SF_USERNAME: 'integration@pretiumpkg.com.uat',
        SF_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\n...',
      }).SF_MODE,
    ).toBe('live');
  });

  it('SF_AUTH_FLOW=client_credentials requires the secret and a My Domain login URL', () => {
    const cc = {
      ...base,
      SF_MODE: 'live',
      SF_AUTH_FLOW: 'client_credentials',
      SF_CLIENT_ID: 'key',
    };
    expect(() =>
      loadConfig({ ...cc, SF_LOGIN_URL: 'https://pretiumpkg.my.salesforce.com' }),
    ).toThrow(/SF_CLIENT_SECRET is required/);
    expect(() =>
      loadConfig({
        ...cc,
        SF_CLIENT_SECRET: 'secret',
        SF_LOGIN_URL: 'https://login.salesforce.com',
      }),
    ).toThrow(/My Domain/);
    const config = loadConfig({
      ...cc,
      SF_CLIENT_SECRET: 'secret',
      SF_LOGIN_URL: 'https://pretiumpkg.my.salesforce.com',
    });
    // No username or private key needed: the session runs as the app's Run As user.
    expect(config.SF_AUTH_FLOW).toBe('client_credentials');
    expect(config.SF_USERNAME).toBeUndefined();
  });

  it('the login URL must be https', () => {
    expect(() => loadConfig({ ...base, SF_LOGIN_URL: 'http://test.salesforce.com' })).toThrow(
      /SF_LOGIN_URL/,
    );
  });
});

describe('Attachment store config (B-16)', () => {
  const dev = { ...base, NODE_ENV: 'development', AUTH_MODE: 'dev' };
  const prod = {
    ...base,
    NODE_ENV: 'production',
    AUTH_MODE: 'entra',
    ENTRA_TENANT_ID: 't',
    ENTRA_API_AUDIENCE: 'api://quoteflow',
    ENTRA_SPA_CLIENT_ID: 's',
    MAIL_MODE: 'graph',
  };

  it('defaults to the local store under .data/files', () => {
    const c = loadConfig(dev);
    expect(c.FILESTORE_MODE).toBe('local');
    expect(c.FILESTORE_LOCAL_DIR).toBe('.data/files');
  });

  it('refuses the local store in production', () => {
    expect(() => loadConfig(prod)).toThrow(/FILESTORE_MODE=local is forbidden/);
  });

  it('sharepoint needs the site and the drive; blob needs the account and container', () => {
    expect(() => loadConfig({ ...dev, FILESTORE_MODE: 'sharepoint' })).toThrow(
      /SP_SITE_ID is required[\s\S]*SP_DRIVE_ID is required/,
    );
    expect(() => loadConfig({ ...dev, FILESTORE_MODE: 'blob' })).toThrow(
      /BLOB_ACCOUNT_URL is required[\s\S]*BLOB_CONTAINER is required/,
    );
    expect(() =>
      loadConfig({
        ...dev,
        FILESTORE_MODE: 'blob',
        BLOB_ACCOUNT_URL: 'http://insecure.example',
        BLOB_CONTAINER: 'ccq',
      }),
    ).toThrow(/BLOB_ACCOUNT_URL/);
    expect(
      loadConfig({
        ...prod,
        FILESTORE_MODE: 'blob',
        BLOB_ACCOUNT_URL: 'https://ccqfiles.blob.core.windows.net',
        BLOB_CONTAINER: 'attachments',
      }).FILESTORE_MODE,
    ).toBe('blob');
  });

  it('a Graph client secret is for local test-site use only, with its tenant and client id', () => {
    const sp = { FILESTORE_MODE: 'sharepoint', SP_SITE_ID: 's', SP_DRIVE_ID: 'd' };
    expect(() => loadConfig({ ...dev, ...sp, GRAPH_CLIENT_SECRET: 'x' })).toThrow(
      /GRAPH_TENANT_ID is required[\s\S]*GRAPH_CLIENT_ID is required/,
    );
    expect(
      loadConfig({
        ...dev,
        ...sp,
        GRAPH_CLIENT_SECRET: 'x',
        GRAPH_TENANT_ID: 't',
        GRAPH_CLIENT_ID: 'c',
      }).GRAPH_CLIENT_SECRET,
    ).toBe('x');
    expect(() =>
      loadConfig({
        ...prod,
        ...sp,
        GRAPH_CLIENT_SECRET: 'x',
        GRAPH_TENANT_ID: 't',
        GRAPH_CLIENT_ID: 'c',
      }),
    ).toThrow(/test site only/);
  });
});

describe('Notification email config (B-18)', () => {
  const dev = { ...base, NODE_ENV: 'development', AUTH_MODE: 'dev' };
  const prod = {
    ...base,
    NODE_ENV: 'production',
    AUTH_MODE: 'entra',
    ENTRA_TENANT_ID: 't',
    ENTRA_API_AUDIENCE: 'api://quoteflow',
    ENTRA_SPA_CLIENT_ID: 's',
    FILESTORE_MODE: 'blob',
    BLOB_ACCOUNT_URL: 'https://ccq.blob.core.windows.net',
    BLOB_CONTAINER: 'ccq',
  };

  it('defaults to the fake transport, the shared mailbox and a one-minute dispatcher', () => {
    const c = loadConfig(dev);
    expect(c.MAIL_MODE).toBe('fake');
    expect(c.MAIL_FROM).toBe('ccq-noreply@pretiumpkg.com');
    expect(c.SMTP_HOST).toBe('localhost');
    expect(c.SMTP_PORT).toBe(1025);
    expect(c.NOTIFICATION_DISPATCH_INTERVAL_SECONDS).toBe(60);
  });

  it('takes the mailbox IT names and mailpit settings from the environment', () => {
    const c = loadConfig({
      ...dev,
      MAIL_MODE: 'smtp',
      MAIL_FROM: 'quoteflow@pretiumpkg.com',
      SMTP_PORT: '2525',
      NOTIFICATION_DISPATCH_INTERVAL_SECONDS: '0',
    });
    expect(c.MAIL_MODE).toBe('smtp');
    expect(c.MAIL_FROM).toBe('quoteflow@pretiumpkg.com');
    expect(c.SMTP_PORT).toBe(2525);
    expect(c.NOTIFICATION_DISPATCH_INTERVAL_SECONDS).toBe(0);
  });

  it('refuses a bad mailbox address and an unknown mode', () => {
    expect(() => loadConfig({ ...dev, MAIL_FROM: 'not-an-address' })).toThrow(/MAIL_FROM/);
    expect(() => loadConfig({ ...dev, MAIL_MODE: 'sendgrid' })).toThrow(/MAIL_MODE/);
  });

  it('allows only graph in production', () => {
    expect(() => loadConfig(prod)).toThrow(/MAIL_MODE=fake is forbidden when NODE_ENV=production/);
    expect(() => loadConfig({ ...prod, MAIL_MODE: 'smtp' })).toThrow(/MAIL_MODE=smtp is forbidden/);
    expect(loadConfig({ ...prod, MAIL_MODE: 'graph' }).MAIL_MODE).toBe('graph');
  });
});

describe('Salesforce write-back config (FB-29)', () => {
  // Placeholders only: no real org URL or credential.
  const sandbox = 'https://example--uat.sandbox.my.salesforce.com';
  const production = 'https://example.my.salesforce.com';
  const testSite = {
    ...base,
    AUTH_MODE: 'dev',
    APP_ENVIRONMENT: 'test',
    SF_MODE: 'live',
    SF_AUTH_FLOW: 'client_credentials',
    SF_LOGIN_URL: production,
    SF_CLIENT_ID: 'read-client',
    SF_CLIENT_SECRET: 'placeholder',
  };
  const write = {
    SF_WRITE_MODE: 'live',
    SF_WRITE_CLIENT_ID: 'write-client',
    SF_WRITE_CLIENT_SECRET: 'placeholder',
  };

  it('is off by default, with no writer and the reason live is unavailable', () => {
    const c = loadConfig({ ...base, AUTH_MODE: 'dev' });
    expect(c.SF_WRITE_MODE).toBe('off');
    expect(sfWriteAvailability(c)).toEqual({
      writerMode: 'off',
      liveBlockedReason: expect.stringMatching(/no Salesforce write connection/) as string,
    });
  });

  it('refuses live from the test site against a production org (the test site reads production)', () => {
    expect(() => loadConfig({ ...testSite, ...write, SF_WRITE_LOGIN_URL: production })).toThrow(
      /only write to a Salesforce sandbox/,
    );
  });

  it('refuses test.salesforce.com, which would otherwise look like a sandbox, and has no default URL', () => {
    expect(() =>
      loadConfig({ ...testSite, ...write, SF_WRITE_LOGIN_URL: 'https://test.salesforce.com' }),
    ).toThrow(/test\.salesforce\.com cannot be used/);
    expect(() => loadConfig({ ...testSite, ...write })).toThrow(/SF_WRITE_LOGIN_URL is required/);
  });

  it('allows live outside prod only against a sandbox, with its own credentials', () => {
    const c = loadConfig({ ...testSite, ...write, SF_WRITE_LOGIN_URL: sandbox });
    expect(c.SF_WRITE_MODE).toBe('live');
    expect(sfWriteAvailability(c).liveBlockedReason).toBeNull();
    expect(() =>
      loadConfig({
        ...testSite,
        ...write,
        SF_WRITE_LOGIN_URL: sandbox,
        SF_WRITE_CLIENT_SECRET: '',
      }),
    ).toThrow(/SF_WRITE_CLIENT_SECRET is required/);
    expect(() =>
      loadConfig({
        ...testSite,
        ...write,
        SF_WRITE_LOGIN_URL: sandbox,
        SF_WRITE_CLIENT_ID: 'read-client',
      }),
    ).toThrow(/never the read-only one/);
  });

  it('refuses live while SF_MODE=fake, and fake in prod', () => {
    expect(() =>
      loadConfig({ ...base, AUTH_MODE: 'dev', ...write, SF_WRITE_LOGIN_URL: sandbox }),
    ).toThrow(/SF_WRITE_MODE=live is refused while SF_MODE=fake/);
    const prod = {
      ...base,
      NODE_ENV: 'production',
      APP_ENVIRONMENT: 'prod',
      AUTH_MODE: 'entra',
      ENTRA_TENANT_ID: '00000000-0000-0000-0000-000000000000',
      ENTRA_API_AUDIENCE: 'api://quoteflow',
      ENTRA_SPA_CLIENT_ID: '11111111-1111-1111-1111-111111111111',
      FILESTORE_MODE: 'blob',
      BLOB_ACCOUNT_URL: 'https://x.blob.core.windows.net',
      BLOB_CONTAINER: 'c',
      MAIL_MODE: 'graph',
      SF_MODE: 'live',
      SF_AUTH_FLOW: 'client_credentials',
      SF_LOGIN_URL: production,
      SF_CLIENT_ID: 'read-client',
      SF_CLIENT_SECRET: 'placeholder',
    };
    expect(() => loadConfig({ ...prod, SF_WRITE_MODE: 'fake' })).toThrow(
      /SF_WRITE_MODE=fake is forbidden when APP_ENVIRONMENT=prod/,
    );
    // Production may write to the production org.
    expect(loadConfig({ ...prod, ...write, SF_WRITE_LOGIN_URL: production }).SF_WRITE_MODE).toBe(
      'live',
    );
    expect(loadConfig({ ...base, AUTH_MODE: 'dev', SF_WRITE_MODE: 'fake' }).SF_WRITE_MODE).toBe(
      'fake',
    );
  });
});
