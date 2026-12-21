/** A new service worker waits until the outbox is empty and someone taps Update (brief 10). */
import { createStore } from './store'

export interface UpdateState {
  waiting: boolean
  apply: (() => void) | null
}

export const updateStore = createStore<UpdateState>({ waiting: false, apply: null })
