/** Reads and edits .env text, leaving comments, order and line endings alone. */
export const readValue = (text: string, key: string) =>
  text.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1].trim().replace(/^(["'])(.*)\1$/, '$2') ?? '';

export function writeValue(text: string, key: string, value: string) {
  // Many .env readers and shells expand $NAME, and a line break would start a new setting.
  if (/[$"\r\n]/.test(value)) throw new Error(`${key} cannot contain $, " or line breaks. In a connection string, write $ as %24.`);
  const line = `${key}=${/[#\s']/.test(value) ? `"${value}"` : value}`;
  const existing = new RegExp(`^${key}=.*$`, 'm');
  if (existing.test(text)) return text.replace(existing, () => line);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  return `${text}${text && !text.endsWith('\n') ? newline : ''}${line}${newline}`;
}
