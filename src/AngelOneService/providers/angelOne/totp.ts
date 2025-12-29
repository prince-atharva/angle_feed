import * as OTPAuth from 'otpauth';

/**
 * Generates TOTP for a given secret
 * @param secret Base32 encoded secret
 * @returns 6-digit TOTP string
 */
export const generateTOTP = (secret: string): string => {
  const totp = new OTPAuth.TOTP({
    issuer: 'AngelOne',
    label: 'SmartAPI',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: secret,
  });

  return totp.generate();
};
