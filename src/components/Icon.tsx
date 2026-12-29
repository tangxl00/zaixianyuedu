const paths = {
  chain:'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
  clipboard:'M8 5H5v16h14V5h-3 M9 3h6v4H9z M9 12h6 M9 16h4',
  play:'M7 4.5v15L19 12z',pause:'M8 5v14M16 5v14',
  lock:'M5 10h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1M8 10V6a4 4 0 0 1 8 0v4M12 14v3',
  ticket:'M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6ZM14 6v2m0 3v2m0 3v2',
  eye:'M2 12Q12 -3 22 12Q12 27 2 12M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  hidden:'M3 3l18 18M2 12q1-2 4-5m4-2q7-2 12 7l-3 4M2 12q6 10 14 6M9 10a3 3 0 0 0 5 4',
  shield:'M12 2l9 4v5q-1 8-9 11Q4 19 3 11V6zM8 12l3 3 5-6',
  globe:'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  check:'m4 13 5 5L20 6', right:'m9 4 8 8-8 8', close:'M5 5l14 14M19 5 5 19',
  cloud:'M7 19a5 5 0 1 1-.5-10A7 7 0 0 1 20 11a4 4 0 0 1-1 8Z',
  download:'M12 3v12m-6-6 6 6 6-6M4 16v4h16v-4',
  mail:'M3 5h18v14H3zM3 6l9 7 9-7', chart:'M4 19h16M6 15v-5m6 5V4m6 11v-8',
  search:'M20.5 20.5 16 16 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
  plus:'M12 4v16M4 12h16', more:'M4 12h.6M12 12h.6M20 12h.6',
  shelf:'M3 4v16M8 4v16M13 7v13M16 4l5 15', discover:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 8l-3 5-5 3 3-5Z',
  mine:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 5 0 0 1 16 0v2',
  back:'m15 4.5-7.5 7.5 7.5 7.5', toc:'M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13',
  tts:'M3 16v-4a9 9 0 0 1 18 0v4M3 13h4v7H5a2 2 0 0 1-2-2zM21 13h-4v7h2a2 2 0 0 0 2-2z',
  notes:'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4M14 20h7',
  settings:'M2 19 8 4l6 15m-9-6h6m10 6v-8m0 4a3.5 4 0 1 0-7 0 3.5 4 0 1 0 7 0',
  night:'M21 14A9 9 0 1 1 10 3a8 8 0 0 0 11 11Z',
  day:'M2 17h20M4 20h16M6 14a6 6 0 0 1 12 0M12 2v3M3.5 6l2 2M20.5 6l-2 2M2 13h1m18 0h1',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1 1m14 14 1 1M4 20l1-1M19 5l1-1',
  mark:'M6 3h12v18l-6-4-6 4Z', delete:'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7'
}
export function Icon({name}:{name:keyof typeof paths}) {
  return <svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={name==='more'?3.4:1.8} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}
