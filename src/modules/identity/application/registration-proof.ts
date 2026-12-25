import { createHmac, timingSafeEqual } from 'node:crypto';

// Purpose-separated proof is not a JWT and cannot authenticate API requests.
export function createRegistrationProof(
  id: number,
  email: string,
  expiresAt: Date,
  secret: string,
) {
  const expires = expiresAt.getTime();
  const data = String(id) + '.' + String(expires);
  const mac = createHmac('sha256', secret)
    .update('registration-email-proof:v1\n' + email + '\n' + data)
    .digest('hex');
  return data + '.' + mac;
}
export function readRegistrationProof(
  proof: unknown,
  email: string,
  secret: string,
  now = Date.now(),
) {
  if (
    typeof proof !== 'string' ||
    !/^\d{1,16}\.\d{10,15}\.[a-f0-9]{64}$/.test(proof)
  )
    return null;
  const [idText, expiresText, supplied] = proof.split('.');
  const id = Number(idText),
    expires = Number(expiresText);
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    !Number.isSafeInteger(expires) ||
    expires <= now
  )
    return null;
  const expected = createRegistrationProof(
    id,
    email,
    new Date(expires),
    secret,
  ).split('.')[2];
  if (
    !timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'))
  )
    return null;
  return { id, expiresAt: new Date(expires) };
}
