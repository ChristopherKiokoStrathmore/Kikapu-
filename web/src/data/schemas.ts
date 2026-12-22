/** Runtime checks on the responses the offline engine depends on (brief 1: Zod for runtime validation). */
import * as z from 'zod/mini'

const errorBody = z.looseObject({
  code: z.string(),
  message: z.string(),
  details: z.optional(z.record(z.string(), z.unknown())),
})

export const signInResponse = z.looseObject({
  token: z.string(),
  expires_at: z.string(),
  staff: z.looseObject({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    role: z.enum(['desk', 'lorry', 'gate', 'admin', 'developer']),
    is_named_deacon: z.boolean(),
    own_household_id: z.nullable(z.string()),
  }),
  device: z.looseObject({ id: z.string(), label: z.string(), short_code: z.string() }),
  event: z.looseObject({
    id: z.string(),
    name: z.string(),
    status: z.string(),
    settings: z.looseObject({}),
    home_event_id: z.optional(z.string()),
  }),
  church_id_next: z.number(),
  key_secret: z.optional(z.nullable(z.string())),
})

export const syncPage = z.looseObject({
  cursor: z.number(),
  more: z.boolean(),
  reset: z.optional(z.boolean()),
  changes: z.array(
    z.looseObject({
      id: z.number(),
      entity: z.string(),
      entity_id: z.string(),
      op: z.string(),
      data: z.nullable(z.unknown()),
    }),
  ),
  board: z.optional(z.looseObject({})),
  min_app_version: z.optional(z.string()),
  event_id: z.optional(z.string()),
})

export const actionResults = z.looseObject({
  results: z.array(
    z.looseObject({
      id: z.nullable(z.string()),
      status: z.enum(['applied', 'rejected', 'conflict', 'error']),
      retry: z.optional(z.boolean()),
      error: z.optional(z.nullable(errorBody)),
    }),
  ),
  cursor: z.optional(z.number()),
})

export type SignInResponse = z.infer<typeof signInResponse>
export type SyncPage = z.infer<typeof syncPage>
export type SyncChange = SyncPage['changes'][number]
export type ActionResults = z.infer<typeof actionResults>
export type ActionResult = ActionResults['results'][number]
