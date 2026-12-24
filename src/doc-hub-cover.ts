/** Scalable line illustrations from the workspace design. No vault content enters SVG attributes. */
export function projectCover(parent: HTMLElement, terrain: boolean): void {
  const svg = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'fd-knowledge-art');
  svg.setAttribute('viewBox', '0 0 222 146');
  svg.setAttribute('aria-hidden', 'true');
  function path(d: string, opacity = 1, fill = 'none', width = 1.2): void {
    const line = parent.ownerDocument.createElementNS(svg.namespaceURI, 'path');
    line.setAttribute('d', d);
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', String(width));
    line.setAttribute('opacity', String(opacity));
    line.setAttribute('fill', fill);
    svg.appendChild(line);
  }
  if (terrain) {
    path('M-2 132Q43 60 122 81T244 44V152H-2', 0.08, 'currentColor', 0);
    path('M157 39a19 19 0 1 0 38 0a19 19 0 1 0 -38 0', 0.18, 'currentColor', 0);
    path(
      'M76 86V60l22-16 22 16v23M70 63l28-23 27 23M98 40h33l23 21h-31M153 61v24m-66 0V66h19v17M87 66l19 17m0-17L87 85M126 68h8v9h-8zM142 68h5v9h-5z'
    );
    path(
      'M58 88V51a8 8 0 0 1 16 0v6m-16-3h16M60 44l6-6 6 6M58 64h15M57 79h17M170 99V61l-9 20h5l-9 10h25l-8-10h5l-9-20M191 98V70l-9 20h18l-9-20',
      0.85
    );
    path('M15 99Q55 61 104 84T231 80 M0 116Q63 70 160 97Q192 106 240 79', 0.55);
    for (let i = 0; i < 8; i++) {
      path(`M${-12 + i * 6} 140 Q${70 + i * 6} ${43 + i * 10} 222 ${116 + i * 4}`, 0.86 - i * 0.063);
      path(`M${60 + i * 19} 147 Q${96 + i * 15} 100 222 ${81 + i * 7}`, 0.51);
    }
  } else {
    path(
      'M8 110L87 68M60 141l47-24M169 29l52-26M182 66l37-18M42 60l-18 9v12M210 71v14l-13 7M83 27v-9l13-6M152 119l18 10v11',
      0.55
    );
    for (const y of [100, 79, 57]) {
      path(`M52 ${y}l69 36 70-36v7l-70 36-69-36z`, 0.6, 'var(--cover-shadow)');
      path(`M52 ${y}l69-36 70 36-70 36z`, 0.95, 'var(--cover-paper)');
      path(`M63 ${y}l58-30 59 30-59 30z`, 0.45);
    }
    path(
      'M96 51l18-9 9 5-18 9 14 7-9 5-24-12ZM126 48l16 8-25 13M134 60l10 5-24 13',
      0.9,
      'var(--cover-shadow)'
    );
    for (const [x, y] of [
      [52, 57],
      [121, 21],
      [191, 57],
      [121, 93],
      [24, 82],
      [210, 68],
      [99, 10],
    ]) {
      path(`M${x - 3.5} ${y}a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0`, 1, 'var(--cover-paper)');
    }
  }
  parent.appendChild(svg);
}
