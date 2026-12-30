import { useSyncExternalStore } from 'react'

const subscribe = () => () => {}
const client = () => true
const server = () => false

// 静态首屏不开放需要脚本的控件。接管完成后再读取标签页特有的状态。
export const useHydrated = () => useSyncExternalStore(subscribe, client, server)
