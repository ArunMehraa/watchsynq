// Geometry for the two open-front apartment miniatures. Y is up; +Z faces the audience.
type Vec = [number, number, number]
const vertices: number[] = []
let origin: Vec = [0, 0, 0]

function pigment(hex: string): Vec {
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec
}

function vertex(p: Vec, n: Vec, color: Vec, uv: number[] = [-1, -1]) {
  vertices.push(p[0] + origin[0], p[1] + origin[1], p[2] + origin[2], ...n, ...color, ...uv)
}

function box(x: number, y: number, z: number, w: number, h: number, d: number, hex: string, radius = .025, screen = false) {
  const half: Vec = [w / 2, h / 2, d / 2]
  const color = pigment(hex)
  const r = Math.min(radius, ...half) * .98
  // Subdivide only at the bevels so broad faces stay inexpensive.
  for (const axis of [0, 1, 2]) for (const sign of [-1, 1]) {
    const a = (axis + 1) % 3, b = (axis + 2) % 3
    const cuts = (length: number) => [-length, -length + r, length - r, length]
    const u = cuts(half[a]!), v = cuts(half[b]!)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      for (const [di, dj] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]] as const) {
        const p: Vec = [0,0,0]
        p[axis] = sign * half[axis]!
        p[a] = u[i + di]!
        p[b] = v[j + dj]!
        const core = p.map((s, k) => Math.max(-half[k]! + r, Math.min(half[k]! - r, s))) as Vec
        const delta = p.map((s, k) => s - core[k]!) as Vec
        const length = Math.hypot(...delta)
        const n = delta.map(s => s / length) as Vec
        const pos: Vec = [x + core[0] + n[0]*r, y + core[1] + n[1]*r, z + core[2] + n[2]*r]
        vertex(pos, n, color, screen && axis === 2 && sign === 1 ? [p[0]/w + .5, .5 - p[1]/h] : undefined)
      }
    }
  }
}

function oval(x: number, y: number, z: number, w: number, h: number, d: number, hex: string, lean = 0) {
  const color = pigment(hex)
  for (let j = 0; j < 10; j++) for (let i = 0; i < 16; i++) {
    for (const [di,dj] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]] as const) {
      const lon = (i+di)*Math.PI/8, lat = (j+dj)*Math.PI/10 - Math.PI/2
      const nx = Math.cos(lon)*Math.cos(lat), ny = Math.sin(lat), nz = Math.sin(lon)*Math.cos(lat)
      vertex([x + nx*w + ny*lean, y + ny*h, z + nz*d], [nx/w, ny/h - nx*lean/(w*h), nz/d], color)
    }
  }
}

function apartment(cool: boolean) {
  origin = cool ? [2.75,.54,-.75] : [-2.7,0,.4]
  const wall = cool ? '577795' : 'd28c67', wood = cool ? '715e56' : '956147'
  const seat = cool ? '426674' : '96624f', fabric = cool ? '89a5aa' : 'd39b70'
  box(0,-.18,0,4.95,.36,3.95,'303039',.08)
  box(0,.015,0,4.84,.09,3.84,wood)
  for (let i=0; i<10; i++) box(i*.48-2.17,.067,0,.47,.013,3.8,i%3===0 ? wood : cool ? '7a685f' : 'a16d50',.004)
  box(0,1.55,-1.91,4.96,3.15,.13,wall)
  box(-2.41,1.55,0,.13,3.15,3.9,wall)
  box(0,.15,-1.81,4.8,.15,.06,wood)
  // Window recessed in the side wall, with warm pinpricks in the city beyond.
  box(-2.327,1.9,.05,.06,1.7,2.44,'2d3948')
  box(-2.284,1.9,.05,.03,1.55,2.27,'344f71')
  for(let i=0;i<9;i++) {
    const height=.26+((i*7)%9)*.091, z=-.94+i*.244
    box(-2.26,1.14+height/2,z,.025,height,.22,'24374f')
    for(let j=0;j<Math.floor(height/.16);j++) if((i+j)%3) box(-2.24,1.2+j*.15,z,.013,.038,.048,'f8c991',.004)
  }
  box(-2.22,1.9,.06,.07,1.6,.055,'30333e')
  box(-2.21,1.09,.05,.24,.09,2.5,'b6a594')
  // Screen, walnut console and its fine vertical slats.
  box(.22,1.94,-1.77,2.51,1.48,.13,'262635',.055)
  box(.22,1.94,-1.685,2.38,1.34,.025,'1b6270',.01,true)
  box(.23,.45,-1.48,3,.48,.59,wood,.045)
  for(let i=0;i<29;i++) box(-1.15+i*.098,.45,-1.175,.041,.39,.035,'493f42',.009)
  for(const x of [-1.04,1.49]) box(x,.16,-1.4,.11,.21,.12,'322e35')
  // Woven rug, sofa frame and individual seat cushions.
  box(.12,.09,.43,3.45,.04,2.37,cool?'a6a392':'c2a483',.02)
  for (let i=0;i<7;i++) box(-1.45+i*.049,.113,.43,.018,.006,2.27,wood,.002)
  box(.6,.36,1.1,2.46,.39,.98,seat,.13)
  for (const x of [-.5,1.7]) box(x,.64,1.08,.23,.46,1,seat,.1)
  for (const x of [.12,1.1]) box(x,.58,1.03,.95,.18,.76,fabric,.07)
  box(.6,.81,1.5,2.3,.62,.22,seat,.1)
  // Viewer faces the television, visible in three-quarter rear profile.
  const skin = cool?'a77357':'bb825f', hair=cool?'302e35':'49332e'
  oval(.45,.92,1.03,.31,.42,.24,cool?'b76945':'e4c6a0',-.04)
  oval(.42,1.44,.99,.207,.26,.215,skin)
  oval(.42,1.53,1.03,.223,.21,.22,hair)
  if(!cool) oval(.42,1.39,1.22,.145,.14,.13,hair)
  for(const x of [.3,.61]) {
    oval(x,.59,.73,.148,.13,.31,'323c4b')
    oval(x,.38,.5,.105,.22,.12,'343e4e')
  }
  // A low coffee table, stacked books, a cup and a standing lamp.
  box(.2,.45,-.27,1.47,.095,.69,cool?'b9a68d':'d4ad83',.046)
  for(const x of [-.36,.76]) box(x,.27,-.26,.07,.32,.41,wood)
  box(.42,.53,-.25,.39,.055,.26,'3b5861')
  box(.45,.58,-.24,.33,.048,.24,'cf9767')
  oval(-.25,.58,-.23,.091,.092,.091,'d7c7aa')
  oval(1.94,.12,-1.25,.24,.07,.24,'4a4140')
  box(1.94,1.03,-1.25,.055,1.8,.055,'a58456')
  oval(1.94,1.99,-1.25,.34,.27,.34,cool?'ffce8e':'ffe4ac')
  // Broad-leaved plant fills the opposite corner.
  oval(-1.77,.34,-1.14,.23,.29,.23,'b67557')
  for(let i=0;i<8;i++) {
    const a=i*2.4, height=.76+(i%3)*.16
    oval(-1.77+Math.cos(a)*.17,height,-1.14+Math.sin(a)*.18,.105,.32,.13,i%2?'567256':'78926c',Math.cos(a)*.14)
  }
}

export function makeApartments() {
  vertices.length = 0
  apartment(false)
  apartment(true)
  const result = new Float32Array(vertices)
  vertices.length = 0
  return result
}
