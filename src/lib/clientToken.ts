/**
 * Cryptographically secure client-side token generation for the workbench.
 * Tokens are kept strictly in React memory (never persisted to localStorage).
 */

export function generateUserToken(): string {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function maskUserToken(token: string): string {
  if (token.length < 14) return '••••••••';
  return `${token.slice(0, 8)}••••••••••••${token.slice(-6)}`;
}

export function generateRandomSixDigitCode(): string {
  const arr = new Uint32Array(1);
  window.crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}
