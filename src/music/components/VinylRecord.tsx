import { useId } from 'react'

export function VinylRecord() {
  const id = useId()
  return <svg viewBox="0 0 240 240" className="listen-record" aria-hidden="true">
    <defs>
      <linearGradient id={id + '-cut'} x1="0" y1="1" x2="1" y2="0" gradientUnits="objectBoundingBox">
        <stop stopColor="#141313"/><stop offset=".33" stopColor="#35302d"/><stop offset=".5" stopColor="#09090a"/>
        <stop offset=".67" stopColor="#54524f"/><stop offset=".83" stopColor="#282727"/><stop offset="1" stopColor="#101011"/>
      </linearGradient>
      <linearGradient id={id + '-sheen'} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop stopColor="#fff2df" stopOpacity="0"/><stop offset=".45" stopColor="#e9e2d5" stopOpacity=".26"/>
        <stop offset=".64" stopColor="#b4ad9e" stopOpacity=".06"/><stop offset="1" stopColor="#8f8576" stopOpacity="0"/>
      </linearGradient>
      <radialGradient id={id + '-label'}><stop stopColor="#343e4a"/><stop offset=".84" stopColor="#202d39"/><stop offset="1" stopColor="#111921"/></radialGradient>
    </defs>
    <circle cx="120" cy="120" r="119" fill={'url(#' + id + '-cut)'} stroke="#66615b" strokeWidth=".8"/>
    <path d="M120 120 L191 25 A118 118 0 0 1 237 105 Z M120 120 L31 199 A118 118 0 0 1 3 139 Z" fill={'url(#' + id + '-sheen)'} />
    {Array.from({length: 94}, (_, i) => <circle key={i} cx="120" cy="120" r={42 + i * .8} fill="none"
      stroke={i % 3 ? '#070708' : '#c2bab0'} strokeOpacity={i % 3 ? .56 : .19} strokeWidth={i % 17 === 0 ? 1.35 : .42} />)}
    <g className="listen-record-label">
      <circle cx="120" cy="120" r="36" fill={'url(#' + id + '-label)'} stroke="#69635b" strokeWidth=".6"/>
      <path d="M100 107 Q120 98 140 107 M106 135 Q120 140 134 135" stroke="#b4a292" strokeWidth="1" fill="none"/>
      <text x="120" y="112" textAnchor="middle" fill="#e0d3c1" fontSize="8" fontFamily="Georgia,serif">synq</text>
      <circle cx="120" cy="120" r="2.4" fill="#09090b" stroke="#918273" strokeWidth=".8"/>
    </g>
  </svg>
}
