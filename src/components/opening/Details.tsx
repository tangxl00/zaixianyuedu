export function Stamp({x,y,size=18}:{x:number;y:number;size?:number}) {
  return <g transform={`translate(${x} ${y}) scale(${size/20}) rotate(-3)`}>
    <g className="op-stamp">
      <rect width="20" height="20" rx="3" fill="#bf3c24"/>
      <g stroke="#fff4db" fill="none" strokeWidth="1.2" strokeLinejoin="round" strokeLinecap="round">
        <rect x="1.7" y="1.7" width="16.6" height="16.6" rx="1.7"/>
        <path d="M5 5h10v4H5m-1-2h12M10 4v7M4 11h12M5.5 16v-3h9v3zM6 14.5h8"/>
      </g>
    </g>
  </g>
}

export function Spark({x,y,s=1,delay=0}:{x:number;y:number;s?:number;delay?:number}) {
  return <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path className="op-spark" style={{animationDelay:delay+'s'}}
      d="M0-9Q1-1 6 0Q1 1 0 9Q-1 1-6 0Q-1-1 0-9"/>
  </g>
}

export function Wordmark({y,color}:{y:number;color:string}) {
  return <g className="op-word" fill={color} stroke={color} strokeWidth=".7">
    <text y={y} x="195" textAnchor="middle" fontSize="40"><tspan x="168">读</tspan><tspan x="222">书</tspan></text>
  </g>
}
