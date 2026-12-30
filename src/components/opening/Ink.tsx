import { Stamp } from './Details'

// Repeatable ridgelines, with smaller variations at each successive scale.
function ridge(points:number[], seed:number) {
  let line = 'M-72 577'
  for (let x=-72;x<=462;x+=1.5) {
    const at = (x+72)/534*(points.length-1)
    const i = Math.floor(at)
    const h = points[i]+((points[i+1]??points[i])-points[i])*(at-i)
    const t = x+seed
    const grain = 3.1*Math.sin(t*.24)+1.7*Math.cos(t*.67)+Math.sin(t*2.1)+1.3*Math.sin(t*87)
    line += 'L'+x+' '+(h+grain).toFixed(1)
  }
  return line+'V577Z'
}
function createMountains() {
  return [
    ridge([445,388,392,374,387,365,414,419,395,389,419,410,433,428,399,391,370,382,378,359,387,407,404,409],33),
    ridge([370,373,398,395,422,398,393,402,437,450,424,409,436,448,458,419,432,390,366,397,385,418,455],17),
    ridge([385,417,394,415,449,426,455,459,468,491,505,520,494,482,470,453,436,443,410,415,391,424],72)
  ]
}
let mountain: string[] | undefined
const pine = 'M0 0L-.7-16l-5 2 4-5-6 1L-1-23l-4 1 5-9 5 9-4-1 6 5-6-1 5 5-5-2L.6 0z'
const boat = <g fill="#2f403a">
  <path d="M-33-5Q-10-1 35-5L27-1Q8 2-26-1Z M-20-5Q-18-17 2-12L6-5Z"/>
  <path d="M-15-5Q-13-11-10-11L-9-5M-5-5L-6-11L0-11L2-5" fill="#b7af92"/>
  <path d="M15-5l2-6-2-5 2-4 3 1-1 5 4 5-2 4M12-19l6-4 5 4Z"/>
  <path d="M17-15L37 1M18-14l6 2" fill="none" stroke="#2f403a" strokeWidth="1"/>
</g>

export default function Ink() {
  mountain ??= createMountains()
  return <>
    <defs>
      {['#a5b9ad','#6e958c','#355e59'].map((color,i)=>
        <linearGradient id={'op-mt'+i} key={i} x2="0%" y2="100%">
          <stop stopColor={color}/><stop offset=".85" stopColor="#eff0e2" stopOpacity=".84"/>
          <stop offset="1" stopColor="#f4f3e8" stopOpacity="0"/>
        </linearGradient>)}
      <linearGradient id="op-sun" x2="0" y2="1">
        <stop stopColor="#e4532f"/><stop offset="1" stopColor="#fc9260"/>
      </linearGradient>
      <linearGradient id="op-bank" x2="0" y2="1">
        <stop stopColor="#173e3a"/><stop offset=".65" stopColor="#39645d"/>
        <stop offset="1" stopColor="#759086"/>
      </linearGradient>
      <radialGradient id="op-haze"><stop stopColor="#fff9df"/><stop offset="1" stopColor="#ffedbf" stopOpacity="0"/></radialGradient>
    </defs>
    <ellipse cx="195" cy="396" rx="210" ry="164" fill="url(#op-haze)"/>
    <circle className="ink-sun" cx="195" cy="383" r="40" fill="url(#op-sun)"/>
    {mountain.map((d,i)=><path key={i} className={'ink-ridge ink-r'+i} d={d} fill={'url(#op-mt'+i+')'}/>)}
    <g className="ink-shore" fill="url(#op-bank)">
      <path d="M-68 419Q-18 429 14 461T85 501Q105 511 151 517Q54 525-68 521Z"/>
      <path d="M459 390Q426 419 407 433T361 463Q350 480 312 487T251 509Q355 513 459 511Z"/>
      <g fill="#244842">
        {[[-9,452,1.5],[4,456,1],[18,469,1.4],[25,476,.8],[37,486,.7],[42,490,1],[55,494,.6],[64,500,.4],[77,505,.5],[84,505,.4],
          [302,491,.4],[310,489,.6],[320,489,.9],[329,483,.6],[336,480,1],[342,479,.6],[350,474,.9],[356,471,1.4],[373,463,1.1],[382,452,1.6],[400,446,1.2]].map(([x,y,s])=>
          <path key={x} d={pine} transform={`translate(${x} ${y}) scale(${s} ${s*1.45})`}/>)}
      </g>
      <path fill="#57766e" opacity=".3" d="M-60 524H117L41 527L78 530L7 532L24 534H-60M450 514H271L323 516L296 518L394 521L351 523H450"/>
    </g>
    <g className="ink-birds" fill="#273d36">
      {[[71,327,.72],[91,315,1],[119,328,.48],[262,290,.7],[280,276,.5],[297,280,.37]].map(([x,y,s])=>
        <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
          <path className="ink-wings" style={{animationDelay:-(x%4)*.2+'s'}} d="M-14-5Q-6-5 0 0Q5-8 13-9Q5-6 1 3Q-6-3-14-5Z"/>
        </g>)}
    </g>
    <g transform="translate(198 565)">
      <g className="ink-boat">
        {boat}
        <g transform="translate(0 4) scale(1 -.5)" opacity=".15">{boat}</g>
        <path d="M-62 1H-14M-43 6H-24M-10 6H6M28 3H48M-27 10H16M9 13H26" stroke="#869c8e" strokeWidth=".8"/>
      </g>
    </g>
    <g fill="#1d3530" stroke="#1d3530" strokeWidth="1" textAnchor="middle" fontSize="49" fontFamily="ZYKai, KaiTi, serif">
      <text x="195" y="219" className="op-word">读</text>
      <text x="195" y="277" className="op-word" style={{animationDelay:'.18s'}}>书</text>
    </g>
    <Stamp x={150} y={263} size={16}/>
  </>
}
