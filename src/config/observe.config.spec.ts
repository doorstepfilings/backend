import { Test } from '@nestjs/testing';
import {
  ObserveModule,
  buildObserveOptions,
  isObserveEnabled,
} from './observe.config';

describe('observe.config', () => {
  it('stays disabled by default when OBSERVE_ENABLED or credentials are missing', () => {
    expect(isObserveEnabled({})).toBe(false);
    expect(
      isObserveEnabled({ OBSERVE_ENABLED: 'false', OBSERVE_APP_KEY: 'k', OBSERVE_APP_SECRET: 's' }),
    ).toBe(false);
    expect(
      isObserveEnabled({ OBSERVE_ENABLED: 'true', OBSERVE_APP_KEY: 'k' }),
    ).toBe(false);
    expect(buildObserveOptions({}).enabled).toBe(false);
  });

  it('enables only when OBSERVE_ENABLED is true and both credentials are present', () => {
    const env = {
      OBSERVE_ENABLED: 'true',
      OBSERVE_APP_KEY: 'app_key_test',
      OBSERVE_APP_SECRET: 'app_secret_test',
    };
    expect(isObserveEnabled(env)).toBe(true);
    const options = buildObserveOptions(env);
    expect(options.enabled).toBe(true);
    expect(options.appKey).toBe('app_key_test');
    expect(options.appSecret).toBe('app_secret_test');
  });

  it('disables HTTP body/header capture and configures tax/auth redaction rules', () => {
    const options = buildObserveOptions({});
    expect(options.http?.capture).toBe(false);
    expect(options.redaction?.enabled).toBe(true);
    expect(options.redaction?.useDefaultPatterns).toBe(true);
    expect(options.redaction?.keys).toEqual(
      expect.arrayContaining(['pan', 'aadhaar', 'password', 'token']),
    );
    expect(options.redaction?.patterns?.length).toBeGreaterThanOrEqual(2);
  });

  it('initializes and shuts down cleanly when disabled', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ObserveModule.forRoot(buildObserveOptions({}))],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.enableShutdownHooks();
    await app.init();
    await app.close();
  });
});
