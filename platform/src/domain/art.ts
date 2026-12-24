// 画布与离线生成器共用同一份版画。所有坐标按 1200 高度排版。
export const styles = ['alpine', 'jazz', 'bloom', 'orbit', 'tide'] as const
export const ratios = ['3:4', '1:1', '4:3', '16:9'] as const
const escape = (value: string) =>
  value
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[<>&"']/g, (char) => '&#' + char.charCodeAt(0) + ';')
const numbers = (n: number, draw: (i: number) => string) => Array.from({ length: n }, (_, i) => draw(i)).join('')
const serif = 'Georgia,Songti SC,SimSun,serif'
const sans = 'Arial,Microsoft Yahei,sans-serif'

export function image(prompt: string, style: string): string {
  const [theme, x, y] = style.split(':')
  const w = ratios.some((v) => v === x + ':' + y) ? Math.round((1200 * +x) / +y) : 900
  const title = Array.from(prompt.trim().split(/[\r\n]/)[0] || 'Untitled').slice(0, 24)
  let seed = 129
  for (const char of prompt) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619)
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const fx = (v: number) => Math.round(v)
  const text = (label: string, tx: number, ty: number, size: number, color: string, attr = '', font = sans) =>
    `<text x="${tx}" y="${ty}" font-family="${font}" font-size="${size}" fill="${color}" ${attr}>${escape(label)}</text>`
  const circle = (cx: number, cy: number, r: number, fill: string) =>
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`
  const titleWidth = title.reduce((n, v) => n + (v.charCodeAt(0) > 255 ? 1.03 : 0.66), 0)
  const headline = (tx: number, ty: number, size: number, color: string, max: number, font = sans) =>
    text(title.join(''), tx, ty, Math.min(size, max / titleWidth), color, 'font-weight="900"', font)
  const paper = '#f5eed9',
    ink = '#101d25'
  let bg = paper,
    art = ''
  if (theme === 'jazz') {
    bg = '#183ddb'
    art =
      circle(w * 0.57, 560, 455, '#111321') +
      numbers(
        40,
        (i) =>
          `<circle cx="${w * 0.57}" cy="560" r="${140 + i * 7.8}" fill="none" stroke="${i % 4 ? '#343348' : '#677095'}" stroke-width="2"/>`,
      ) +
      circle(w * 0.57, 560, 137, '#ff5824') +
      circle(w * 0.57, 560, 14, ink) +
      numbers(
        6,
        (i) =>
          `<path d="M-50 ${620 + i * 36} C${w / 2} ${850 + i * 36} ${w / 2} ${140 + i * 36} ${w + 20} ${400 + i * 36}" stroke="${paper}" fill="none" stroke-width="11"/>`,
      ) +
      text('STEREO    /    33⅓ RPM', 48, 70, 25, paper, 'font-weight="700"') +
      text('LIVE SESSION', w - 44, 70, 25, paper, 'text-anchor="end"') +
      headline(40, 1105, 210, paper, w - 70) +
      text('VOL. 02    —    SOUND ARCHIVES', 48, 1160, 20, paper, 'letter-spacing="4"')
  } else if (theme === 'bloom') {
    bg = '#ffd8df'
    art =
      numbers(3, (i) => {
        const cx = w * [0.15, 0.7, 0.25][i],
          cy = [370, 770, 1100][i],
          r = [300, 420, 210][i]
        return (
          numbers(
            12,
            (k) =>
              `<ellipse cx="${cx}" cy="${cy - r * 0.57}" rx="${r * 0.19}" ry="${r * 0.52}" fill="${['#dc301f', '#f93c1a', '#ff8617'][i]}" transform="rotate(${k * 30 + 10},${cx},${cy})"/>`,
          ) + circle(cx, cy, r * 0.205, '#412315')
        )
      }) +
      headline(35, 182, 193, ink, w - 60, serif) +
      text('FLORAL STUDIES', w - 40, 239, 24, ink, 'text-anchor="end" letter-spacing="6"')
  } else if (theme === 'orbit') {
    bg = '#1d1922'
    art =
      numbers(
        30,
        (i) =>
          `<ellipse cx="${w / 2}" cy="580" rx="${w * 0.47}" ry="187" stroke="${i < 15 ? '#beff61' : '#eee4ff'}" stroke-width="7" fill="none" transform="rotate(${i * 5 + fx(rand() * 2)},${w / 2},580)"/>`,
      ) +
      text('FIG  04     /     ORBITAL MOVEMENT', 48, 71, 23, paper, 'letter-spacing="4"') +
      headline(38, 1130, 153, '#beff61', w - 60)
  } else if (theme === 'tide') {
    bg = '#fe923c'
    art =
      circle(w * 0.5, 500, 336, '#fff5be') +
      numbers(28, (i) => {
        const f = fx(rand() * 185)
        return `<path fill="${['#087f96', '#0e5da6', '#103879', '#081f5d'][Math.floor(i / 7)]}" stroke="#ffe5ad" stroke-width="3" d="M-10 ${590 + i * 27} q${w / 4} ${-f} ${w / 2} 10 t${w / 2 + 20} 5 V1300 H-10Z"/>`
      }) +
      headline(42, 185, 180, ink, w - 60, serif) +
      text('A SUMMER BY THE SEA', 45, 1145, 27, paper, 'letter-spacing="8"')
  } else {
    bg = '#f3ead4'
    const sunX = w * 0.703,
      sunY = 449,
      radius = Math.min(w * 0.269, 330)
    art =
      circle(sunX, sunY, radius, '#f54420') +
      numbers(
        14,
        (i) =>
          `<path d="M${sunX - radius} ${sunY + 98 + i * 11}h${radius * 2}" stroke="${bg}" opacity=".5" stroke-width="${1 + i * 0.3}"/>`,
      )
    // 以不同频率的折线叠出山脊，山侧刻痕沿坡面聚散。
    const ridge = (profile: number[], color: string, grain: string, rough: number) => {
      const surface = Array.from({ length: w + 1 }, (_, i) => {
        const p = (i * (profile.length - 1)) / w,
          j = Math.floor(p)
        return profile[j] + ((profile[j + 1] ?? profile[j]) - profile[j]) * (p - j)
      })
      for (let step = 100; step >= 2; step = Math.floor(step / 2)) {
        let a = 0,
          b = 0
        for (let i = 0; i <= w; i++) {
          if (i % step === 0) {
            a = b
            b = (rand() - 0.5) * Math.pow(step, 0.68) * rough
          }
          surface[i] += a + ((b - a) * (i % step)) / step
        }
      }
      const profilePath = numbers(w + 1, (i) => (i % 3 === 0 ? `${i} ${fx(surface[i])} ` : ''))
      const hatch = numbers(93, () => {
        const k = fx(rand() * (w - 20)),
          len = rand() * 117 + 18
        return numbers(8, (t) => {
          const u = k + t * 2,
            y0 = surface[u] + rand() * 24 + 12
          return `M${u} ${fx(y0)}l${fx(-len * (0.5 + rand() * 0.5))} ${fx(len * (0.5 + rand()))}`
        })
      })
      return `<path fill="${color}" d="M0 1200 L${profilePath}L${w} 1200Z"/><path d="${hatch}" stroke="${grain}" stroke-width="1.4" fill="none" opacity=".25"/>`
    }
    art +=
      ridge([710, 669, 692, 615, 593, 552, 478, 533, 480, 515, 444], '#dba777', paper, 2.1) +
      ridge([675, 631, 646, 625, 689, 665, 590, 542, 630, 585, 545], '#778f90', paper, 2.4) +
      ridge([535, 605, 670, 719, 765, 733, 742, 661, 612, 624, 566], '#346578', '#d9dfc2', 2.3) +
      ridge([720, 744, 783, 810, 870, 829, 782, 717, 690, 640, 590], '#164469', '#6998a0', 2.5) +
      ridge([635, 718, 777, 833, 908, 945, 922, 849, 830, 769, 735], '#102e47', '#4e8392', 1.9) +
      ridge([818, 892, 954, 978, 981, 944, 889, 847, 796, 750, 712], '#111f2a', '#365362', 1.8)
    art += numbers(7, (i) => {
      const bx = w * 0.407 + i * 27,
        by = 393 - rand() * 96 - i * 11
      return `<path d="M-20 -7 Q -4 -5 0 1 Q 10 -9 21 -11 Q 8 -5 0 7 Q-6 -2 -20 -7" fill="${ink}" transform="translate(${bx} ${by}) rotate(${rand() * 35 - 16}) scale(${0.4 + rand() * 0.65})"/>`
    })
    const vertical = title.length <= 5 && titleWidth > title.length * 0.8
    art += vertical
      ? numbers(title.length, (i) => text(title[i], 75, 163 + i * 114, 106, ink, 'font-weight="800"', serif))
      : headline(51, 164, 134, ink, w - 88, serif)
    if (vertical) {
      art +=
        `<rect x="208" y="86" width="34" height="55" rx="3" fill="#c63b21"/>` +
        text('山', 213, 109, 23, paper, '', serif) +
        text('印', 213, 132, 23, paper, '', serif) +
        text('THE MOUNTAIN SERIES', 0, 0, 16, ink, 'letter-spacing="4" transform="translate(217 167) rotate(90)"')
    }
    art +=
      text('ALPINE', 52, 1104, 72, paper, 'letter-spacing="7" font-weight="700"') +
      text('FIELD NOTES    /    NO. 01', 55, 1147, 18, paper, 'letter-spacing="4"') +
      `<path d="M${w - 141} 1120 l29 -52 28 52z M${w - 106} 1120l25-39 24 39z" fill="none" stroke="${paper}" stroke-width="4"/>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="1200" viewBox="0 0 ${w} 1200"><defs><filter id="grain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".48" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter></defs><rect width="100%" height="100%" fill="${bg}"/>${art}<rect width="100%" height="100%" filter="url(#grain)" opacity=".38" style="mix-blend-mode:overlay"/></svg>`
}

// @module ai
export const posterSamples = [
  [
    '山野之间\n夕阳落在层峦深处，一群飞鸟掠过山脊。复古旅行海报，细腻的纸张颗粒。',
    'Alpine\nA red sunset over mountain ridges. A flock of birds, vintage travel print on textured paper.',
  ],
  [
    '蓝调之夜\n爵士乐节现场，钴蓝色、黑胶唱片与弯曲的五线谱。',
    'Blue Nights\nA jazz festival in cobalt blue, with a vinyl record and a flowing staff.',
  ],
  ['春日来信\n粉色背景下的几枝鲜花，明快的拼贴风格。', 'In Bloom\nCut-paper flowers on pale pink.'],
  ['引力场\n荧光黄的细线轨道，深黑色背景，几何秩序。', 'Gravity\nNeon orbits in deep space.'],
  ['橘子海\n海边日落，橘色的天空，抽象的波浪。', 'Sunset\nAbstract waves on the orange coast.'],
]
export const posterSamplePath = (index: number, language: number) => '/previews/poster-' + (language ? 'en' : 'zh') + '-' + index + '.svg'
// @end
