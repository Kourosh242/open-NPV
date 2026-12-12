// SPDX-License-Identifier: AGPL-3.0-only
// Local QR rendering (qrcode-generator, MIT). The data never leaves the page.
import qrcode from 'qrcode-generator';

const SVG_NS = 'http://www.w3.org/2000/svg';
export const QR_MAX_BYTES = 2300;

/** UTF-8 aware matrix; throws RangeError('qr-too-long') when the link cannot fit in any QR version. */
export function qrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > QR_MAX_BYTES) throw new RangeError('qr-too-long');
  qrcode.stringToBytes = (value: string) => Array.from(new TextEncoder().encode(value));
  let lastError: unknown;
  for (const level of ['M', 'L'] as const) {
    try {
      const code = qrcode(0, level);
      code.addData(text, 'Byte');
      code.make();
      const size = code.getModuleCount();
      return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => code.isDark(row, col)));
    } catch (error) { lastError = error; }
  }
  throw lastError instanceof Error ? lastError : new RangeError('qr-too-long');
}

/** Builds an SVG with a fixed white quiet zone and black modules so it scans in dark mode too. */
export function qrSvg(text: string, doc: Document = document): SVGSVGElement {
  const matrix = qrMatrix(text);
  const size = matrix.length, quiet = 4, full = size + quiet * 2;
  let path = '';
  for (let row = 0; row < size; row++) {
    let col = 0;
    while (col < size) {
      if (!matrix[row]![col]) { col++; continue; }
      let end = col;
      while (end < size && matrix[row]![end]) end++;
      path += `M${col + quiet} ${row + quiet}h${end - col}v1h-${end - col}z`;
      col = end;
    }
  }
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${full} ${full}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('width', '280'); svg.setAttribute('height', '280');
  svg.setAttribute('focusable', 'false');
  const background = doc.createElementNS(SVG_NS, 'rect');
  background.setAttribute('width', String(full)); background.setAttribute('height', String(full)); background.setAttribute('fill', '#ffffff');
  const modules = doc.createElementNS(SVG_NS, 'path');
  modules.setAttribute('d', path); modules.setAttribute('fill', '#000000');
  svg.append(background, modules);
  return svg;
}
