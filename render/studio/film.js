/* How big a recording is so far, and whether it still fits where it is going.
   The recorder hands its film over in pieces, so between two pieces the size is worked out from the pace so far. */
self.Film = (() => {
  const MB = 1024 * 1024, LIMIT = 50 * MB;
  /** Bytes so far: what has arrived, and the same pace since. Null until there is enough to go by. */
  const guess = ({ bytes, from, last }, now) => bytes < 20000 || last <= from ? null : bytes + bytes / (last - from) * Math.max(0, now - last);
  const mb = b => b < 10 * MB ? Math.max(.1, b / MB).toFixed(1).replace(/\.0$/, '') : String(Math.round(b / MB));
  /** "14 of 50 MB", with a word when it is nearly full and when it is too big. */
  const words = b => b === null ? { text: '', state: 'fine' } : b > LIMIT ? { text: `${mb(b)} MB, over the 50 MB limit`, state: 'over' } : { text: `${mb(b)} of 50 MB`, state: b > LIMIT * .85 ? 'near' : 'fine' };
  return { LIMIT, guess, mb, words };
})();
