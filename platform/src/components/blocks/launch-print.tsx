import { clsx } from 'clsx'

export function LaunchPrint({directory}: {directory: boolean}) {
  return <div aria-hidden="true" className={clsx('relative isolate min-h-[290px] overflow-hidden text-[#fff1d7] max-[690px]:min-h-[146px]', directory ? 'bg-[#30335c]' : 'bg-[#203a39]')}>
    {['-left-[14%] border-[#ed9f77]', 'left-[17%] border-[#e6d6a1]', 'left-[48%] border-[#87b3a6]'].map(ring =>
      <i key={ring} className={clsx('absolute -bottom-[42%] aspect-square w-[90%] border-[24px]', directory ? '-rotate-[22deg] rounded-[4%]' : 'rounded-full', ring)}/>)}
    <b className="absolute top-5 left-5 font-mono text-xs font-semibold tracking-widest">{directory ? 'INDEX' : 'EDITION'} / 01</b>
  </div>
}
