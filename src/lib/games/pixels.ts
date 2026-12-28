/** A picture out of text, as a CSS image: a letter is a pixel in the colour `inks` has for it, a dot is nothing. */
export function sprite(rows: readonly string[], inks: Record<string, string>): string {
  const rects = rows.flatMap((row, y) =>
    [...row.matchAll(/([^.])\1*/g)].map(
      (run) =>
        `<rect x="${run.index}" y="${y}" width="${run[0].length}" height="1" fill="${inks[run[1]]}"/>`,
    ),
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges">${rects.join('')}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
