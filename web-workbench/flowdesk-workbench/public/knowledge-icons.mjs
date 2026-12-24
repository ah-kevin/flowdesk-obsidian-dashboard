const paths = {
  home: 'M3 10L12 3l9 7v10H15v-7H9v7H3Z',
  file: 'M14 2v6h6M14 2H5v20h15V8L14 2ZM8 12h8M8 16h6',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10',
  folder: 'M2 6V4h8l3 3h9v13H2ZM2 10h20',
  layers: 'M3 7l9-5 9 5-9 5ZM3 12l9 5 9-5M3 17l9 5 9-5',
  book: 'M12 6C8 3 5 3 2 4v15c4-1 7-1 10 2 3-3 6-3 10-2V4c-3-1-6-1-10 2v15',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l6 6',
  link: 'M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',
  cross: 'M6 6l12 12M6 18 18 6',
  menu: 'M3 6h18M3 12h18M3 18h18',
  panel: 'M3 3h18v18H3ZM9 3v18',
  right: 'M9 5l7 7-7 7',
  left: 'M15 5l-7 7 7 7',
  arrow: 'M4 12h16M14 6l6 6-6 6',
  diag: 'M5 19 19 5M6 5h13v13',
  graph:
    'M8 10l7-5M8 14l7 5M18 8v8M8 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0ZM21 5a3 3 0 1 0-6 0 3 3 0 0 0 6 0ZM21 19a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  pulse: 'M2 12h5l4-9 4 18 3-9h4',
  mark: 'M6 3h12v18l-6-4-6 4Z',
  back: 'M20 12H4M10 6l-6 6 6 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6v6l4 2',
  moon: 'M20.6 14A9 9 0 0 1 10 3.4 9 9 0 1 0 20.6 14Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM2 12h2M20 12h2M12 2v2M12 20v2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6M12 7h.1',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  fit: 'M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6',
  grid: 'M3 4h18v16H3ZM3 9h18M3 14h18M9 9v11',
  branch: 'M6 3v13M9 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM18 8c0 9-9 4-11 8',
  shield: 'M12 2 3 6v6q0 6 9 10 9-4 9-10V6ZM8 12l3 3 5-6',
  check: 'M5 12l5 5 9-10',
  users: 'M14 8a4 4 0 1 0-8 0 4 4 0 1 0 8 0ZM2 21v-2q0-5 8-5t8 5v2M17 4q6 4 0 8M19 15q4 0 3 6',
  leaf: 'M4 17Q-1 4 21 3q-1 21-15 16M2 22l13-13',
  flag: 'M5 22V4q4-3 8 0t7 0v11q-3 3-7 0t-8 0',
  history: 'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l4 3',
  rotate: 'M3 10A9 9 0 0 1 19 6l2 3V3M21 9h-6M21 14a9 9 0 0 1-16 4l-2-3v6M3 15h6',
};
function ic(k, w = 17) {
  return (
    '<svg aria-hidden="true" width="' +
    w +
    '" height="' +
    w +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    paths[k] +
    '"/></svg>'
  );
}
const logo =
  '<svg width="25" height="27" viewBox="0 0 32 34" aria-hidden="true"><path fill="#7657dc" d="M3 9 17 1 30 8 16 17 3 14Z"/><path fill="#4c37a3" d="M3 9 16 17 16 33 3 26Z"/><path fill="#9371ec" d="M16 17 30 8v8l-14 9Z"/><path fill="#bba1ff" d="M16 27 27 20v6l-11 7Z"/><path fill="#6345c3" d="M3 9 11 14 3 26Z"/></svg>';

Object.assign(paths, {
  pin: 'M15 3l6 6-3 1-4 5-1 4-8-8 4-1 5-4zM3 21l6-6',
  unfold: 'M6 9l6 6 6-6',
  open: 'M14 3h7v7M21 3l-11 11M18 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5',
  rightPanel: 'M3 3h18v18H3ZM15 3v18',
  copy: 'M8 8h12v13H8zM15 5V3H3v12h2',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2',
  archive: 'M3 3h18v5H3zM5 8v13h14V8M10 12h4',
  menu: 'M3 6h18M3 12h18M3 18h18',
  loc: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M2 12h4M18 12h4M12 2v4M12 18v4M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  note: 'M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8M8 12h4',
  folderOpen: 'M3 9V5h7l2 2h8v3H6L3 20H19l3-10H6',
  check2: 'M20 12a8 8 0 1 1-5-7M9 11l3 3 9-10',
  chain: 'M9 4H4v5M4 4l7 7M15 20h5v-5M20 20l-7-7',
  eye: 'M2 12Q12-4 22 12Q12 28 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  down: 'M12 3v18m-6-6 6 6 6-6',
  stack: 'M5 4h2v16H5zM10 4h2v16h-2zM15 5l3-1 4 15-3 1Z',
  star: 'M12 2l3 6.4 7 .9-5.1 5 .9 7L12 18l-6 3.3 1.1-7L2 9.3l7-1Z',
  inbox: 'M3 14l4-10h10l4 10v6H3ZM3 14h5l1 2h6l1-2h5',
  move: 'M4 10V4h6M14 4h6v6M20 14v6h-6M4 14v6h6',
  tag: 'M3 3h9l10 10-9 9L3 12ZM9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  cloud: 'M6 18a4 4 0 0 1-1-8 7 7 0 0 1 14 0 4 4 0 0 1 0 8zM9 13l2 2 5-5',
});

function cover(p) {
  const field = `<path d="M-2 132Q43 60 122 81T244 44V152H-2" fill="currentColor" opacity=".08" stroke="none"/>
 <circle cx="176" cy="39" r="19" fill="currentColor" fill-opacity=".19" stroke="none"/>
 <path d="M15 99Q55 61 104 84T231 80 M0 116Q63 70 160 97Q192 106 240 79" opacity=".55"/>
 <g stroke-width="1.4" stroke-linejoin="round"><path d="M76 86V60l22-16 22 16v23M70 63l28-23 27 23M98 40h33l23 21h-31M153 61v24m-66 0V66h19v17M87 66l19 17m0-17L87 85M126 68h8v9h-8zM142 68h5v9h-5z"/><path d="M58 88V51a8 8 0 0 1 16 0v6m-16-3h16M60 44l6-6 6 6M58 64h15M57 79h17" opacity=".8"/><path d="M170 99V61l-9 20h5l-9 10h25l-8-10h5l-9-20M191 98V70l-9 20h19l-10-20"/></g>
 ${Array.from({ length: 8 }, (_, i) => `<path stroke-width="1.2" opacity="${0.86 - i * 0.063}" d="M${-12 + i * 6} 140 Q${70 + i * 6} ${43 + i * 10} 222 ${116 + i * 4}"/>`).join('')}
 ${Array.from({ length: 8 }, (_, i) => `<path opacity=".51" d="M${60 + i * 19} 147 Q${96 + i * 15} 100 222 ${81 + i * 7}"/>`).join('')}`;
  const layers = `<g stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M8 110L87 68M60 141l47-24M169 29l52-26M182 66l37-18" opacity=".3" stroke-dasharray="3 5"/>
 ${[44, 23, 1].map((y, i) => `<g transform="translate(10 ${y})"><path d="m42 56 69-36 70 36-70 36z" fill="var(--sheet)" fill-opacity=".88"/><path d="m42 56 69 36 70-36v7l-70 36-69-36z" fill="currentColor" fill-opacity="${0.12 + i * 0.1}"/><path d="m53 56 58-30 59 30-59 30z" opacity=".45"/></g>`).join('')}
 <path d="M96 51l18-9 9 5-18 9 14 7-9 5-24-12ZM126 48l16 8-25 13M134 60l10 5-24 13" fill="currentColor" fill-opacity=".28"/>
 <g fill="var(--sheet)"><circle cx="52" cy="56" r="4"/><circle cx="121" cy="21" r="4"/><circle cx="191" cy="56" r="4"/><circle cx="121" cy="93" r="4"/></g>
 <g opacity=".76"><path d="M42 60l-18 9v12M210 71v14l-13 7M83 27v-9l13-6M152 119l18 10v11"/><circle cx="24" cy="82" r="3"/><circle cx="210" cy="68" r="3"/><circle cx="99" cy="10" r="3"/></g></g>`;
  return `<svg class="art" aria-hidden="true" viewBox="0 0 222 146" stroke="currentColor" fill="none">${p === 'field' ? field : layers}</svg>`;
}

export { logo, ic, cover };
