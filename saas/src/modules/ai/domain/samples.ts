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
