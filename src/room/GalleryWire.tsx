import { useId } from 'react'

const prints = [
  { x: 201, y: 65, angle: 10 }, { x: 404, y: 87, angle: 3.5 },
  { x: 604, y: 87, angle: -4 }, { x: 803, y: 65, angle: -10 },
]

export function GalleryWire({ phone = false }: { phone?: boolean }) {
  const id = useId()
  const paint = (name: string) => `url(#${id}-${name})`
  return <svg className="gallery-wire" aria-hidden="true" viewBox={phone ? "160 22 680 218" : "0 0 1000 210"} preserveAspectRatio="xMidYMin meet">
    <defs>
      <linearGradient id={id + '-edge'} x2=".82" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#f2c492"/><stop offset=".32" stopColor="#584a40"/><stop offset=".7" stopColor="#766252"/><stop offset="1" stopColor="#e7b284"/>
      </linearGradient>
      <linearGradient id={id + '-glass'} x2="1" y2="1">
        <stop stopColor="#e4c4a0" stopOpacity=".24"/><stop offset=".45" stopColor="#ab947e" stopOpacity=".08"/>
        <stop offset=".8" stopColor="#6e6060" stopOpacity=".16"/><stop offset="1" stopColor="#daa26d" stopOpacity=".3"/>
      </linearGradient>
      <radialGradient id={id + '-light'}><stop stopColor="#ffe3b1"/><stop offset=".22" stopColor="#f8bd7b"/><stop offset="1" stopColor="#e8a45f" stopOpacity="0"/></radialGradient>
    </defs>
    <path d="M-3 17 Q500 165 1003 17" fill="none" stroke="#a07a5f" strokeWidth="1.65"/>
    <path d="M-3 16 Q500 164 1003 16" fill="none" stroke="#f9d0a0" strokeWidth=".7"/>
    <g className="gallery-wire-lights">{Array.from({length: 49}, (_, i) => {
      const x = (i * 277 + 21) % 997, t = x / 1000
      const y = 18 + 294*t*(1-t) + ((i * 19) % 36 - 18)
      return <circle key={i} cx={x} cy={y} r={i % 4 === 0 ? 3.3 : 1.5} fill={paint('light')}/>
    })}</g>
    {(phone ? [{ x: 285, y: 78, angle: 10 }, { x: 500, y: 91, angle: 0 }, { x: 715, y: 78, angle: -10 }] : prints).map(({x,y,angle}, i) => <g key={x} transform={`translate(${x} ${y}) rotate(${angle})`}>
      <g className={`gallery-print gallery-print-${i}`}>
        <rect x="-60" y="6" width="120" height="100" rx="3" fill={paint('glass')} stroke={paint('edge')} strokeWidth=".9"/>
        <path d="M-54 12 H54 V88 H-54 Z" fill="#17151b" fillOpacity=".43" stroke="#b9a392" strokeOpacity=".23"/>
        <path d="M-53 13 H-6 L-45 87 H-53 Z" fill="#e6c8a6" opacity=".06"/>
        <rect x="-3.6" y="-12" width="7.2" height="29" rx="1.3" fill="#4a3c34" fillOpacity=".83" stroke={paint('edge')} strokeWidth=".8"/>
        <path d="M-2 -6 H2 M-2 7 H2" stroke="#b59980" opacity=".52"/>
      </g></g>)}
  </svg>
}
