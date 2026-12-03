/**
 * Browser-safe cryptographically secure 256-bit URL-safe token generator.
 * Stored strictly in React memory (never persisted to localStorage or sessionStorage).
 */
export function generateBrowserUserToken(): string {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function maskUserToken(token: string): string {
  if (token.length < 16) return token;
  return `${token.slice(0, 8)}••••••••••••${token.slice(-6)}`;
}

export function generateRandomSixDigitCode(): string {
  const arr = new Uint32Array(1);
  window.crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}
