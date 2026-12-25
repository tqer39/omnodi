import path from 'node:path';

/** 入力の誤りで取り込めないことを、手元のパスを含まない文で伝える。 */
export class TerraformInputError extends Error {}
/** 手元のパスは利用者名などを含み得るため、出典として残さない。URL などの名前は残す。 */
export function withoutLocalPath(value: string | undefined): string | undefined {
  return value !== undefined &&
    // win32 の判定は / で始まるパスも絶対パスとみなす。
    (path.win32.isAbsolute(value) || /^(?:~|file:)/i.test(value))
    ? undefined
    : value;
}
