// An error a person may read: a code, which the app words through its strings
// as `problem.<code>`, and what fills the words; the English goes along as the
// message. The same shape as `Problem` in `@geokit/viewer`, written again so
// that this package does not bring three.js with it: tell one by its `code`,
// never by its class.

export class Problem extends Error {
  override readonly name = "Problem";

  constructor(
    readonly code: string,
    english: string,
    readonly params: Readonly<Record<string, string | number>> = {},
  ) {
    super(english);
  }
}
