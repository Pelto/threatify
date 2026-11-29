/**
 * Removes characters that corrupt XML or line-oriented Markdown: C0/C1 control characters (except \n and \t),
 * lone \r (CRLF is normalised to \n first), and the Unicode line/paragraph separators U+2028 and U+2029.
 */
export function stripControl(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, '')
}
