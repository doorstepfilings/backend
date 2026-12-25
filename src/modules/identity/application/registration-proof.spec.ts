import { createRegistrationProof, readRegistrationProof } from './registration-proof';
import { AuthAttemptLimiter } from './auth-attempt-limiter';

describe('registration proof and auth throttle',()=>{
  const secret='synthetic-secret';
  const expires=new Date(Date.now()+60_000);
  it('binds proof to verification row, email, expiry and secret',()=>{
    const proof=createRegistrationProof(4,'one@example.invalid',expires,secret);
    expect(readRegistrationProof(proof,'one@example.invalid',secret)).toEqual({id:4,expiresAt:expires});
    expect(readRegistrationProof(proof,'two@example.invalid',secret)).toBeNull();
    expect(readRegistrationProof(proof,'one@example.invalid','other')).toBeNull();
    expect(readRegistrationProof(proof,'one@example.invalid',secret,expires.getTime())).toBeNull();
    expect(readRegistrationProof('4.1234567890.'+'a'.repeat(64),'one@example.invalid',secret)).toBeNull();
  });
  it('throttles identifier attempts and expires the window',()=>{
    const limiter=new AuthAttemptLimiter();
    limiter.check('otp','ONE@example.invalid',2,1000,1);
    limiter.check('otp','one@example.invalid',2,1000,2);
    expect(()=>limiter.check('otp','one@example.invalid',2,1000,3)).toThrow('Too many attempts');
    expect(()=>limiter.check('otp','two@example.invalid',2,1000,3)).not.toThrow();
    expect(()=>limiter.check('otp','one@example.invalid',2,1000,1002)).not.toThrow();
  });
});

