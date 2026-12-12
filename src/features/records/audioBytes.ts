// Older desktop WebViews only expose atob. Uint8Array.from on a string
// creates an intermediate iterable with one entry per byte.
export function audioBytes(data: string) {
  const bytes = Uint8Array as typeof Uint8Array & {
    fromBase64?: (data: string) => Uint8Array<ArrayBuffer>;
  };
  if (bytes.fromBase64) return bytes.fromBase64(data);
  const raw = atob(data);
  const result = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) result[i] = raw.charCodeAt(i);
  return result;
}
