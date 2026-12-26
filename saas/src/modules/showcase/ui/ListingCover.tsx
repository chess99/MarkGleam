type Cover = 'weave' | 'hills' | 'orbit'

// The cover is a named edition of the same geometric artwork on the public listing and review desk.
const patterns: Record<Cover, string> = {
  weave: 'bg-[repeating-linear-gradient(38deg,#385155_0_12px,#b6c9b1_12px_20px,#e3c196_20px_25px)]',
  hills: 'bg-[radial-gradient(ellipse_at_15%_160%,#47675c_0_63%,transparent_64%),radial-gradient(ellipse_at_85%_124%,#9eb09a_0_63%,transparent_64%),linear-gradient(#eedbbb,#eedbbb)]',
  orbit: 'bg-[repeating-radial-gradient(circle_at_12%_120%,#3a4667_0_26px,#e3bdb0_27px_30px,#515e82_31px_52px)]',
}

export function ListingCover({cover, label}: {cover?: string; label?: string}) {
  if (cover !== 'weave' && cover !== 'hills' && cover !== 'orbit') return null
  return <div role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
    data-cover={cover} className={'h-28 rounded-control ' + patterns[cover]}/>
}
