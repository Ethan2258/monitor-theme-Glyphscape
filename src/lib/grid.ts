/**
 * How many of `n` cards to put in a row that has room for `most`: one fewer
 * where that spares the last row a single card on its own, as nine did in fours.
 * Only for a few rows: in a long list a column fewer is rows more for everyone,
 * to tidy an end few scroll to.
 */
export const across = (n: number, most: number) =>
  n > most && n <= most * 3 && n % most === 1 && n % (most - 1) !== 1 ? most - 1 : most
