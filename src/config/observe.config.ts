import { createObserveModule, type ObserveOptions } from '@nestjs/observe';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

const SENSITIVE_KEYS = [
  'pan',
  'aadhaar',
  'aadhaarNumber',
  'accountNumber',
  'ifsc',
  'bankAccount',
  'otp',
  'password',
  'token',
  'authorization',
  'cookie',
  'secret',
  'razorpaySignature',
  'x-razorpay-signature',
];

const SENSITIVE_PATTERNS = [
  // Indian PAN (e.g., ABCDE1234F)
  /\b[A-Z]{5}\d{4}[A-Z]\b/g,
  // Indian Aadhaar 12-digit number (with optional spaces)
  /\b\d{4}\s?\d{4}\s?\d{4}\b/g,
];

export function isObserveEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    env.OBSERVE_ENABLED === 'true' &&
    Boolean(env.OBSERVE_APP_KEY?.trim()) &&
    Boolean(env.OBSERVE_APP_SECRET?.trim())
  );
}

export function buildObserveOptions(
  env: NodeJS.ProcessEnv = process.env,
): ObserveOptions {
  const enabled = isObserveEnabled(env);
  return {
    enabled,
    serviceId:
      env.OBSERVE_SERVICE_ID?.trim() ||
      env.APP_NAME?.trim() ||
      'doorstep-backend',
    appKey: env.OBSERVE_APP_KEY?.trim() || undefined,
    appSecret: env.OBSERVE_APP_SECRET?.trim() || undefined,
    redaction: {
      enabled: true,
      useDefaultPatterns: true,
      keys: SENSITIVE_KEYS,
      patterns: SENSITIVE_PATTERNS,
    },
    http: {
      capture: false,
      ignore: ['/api/health', '/health'],
    },
  };
}
