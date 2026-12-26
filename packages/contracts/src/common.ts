import { z } from 'zod'
export const id = z.string().regex(/^[a-z0-9_-]{1,90}$/)
export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), next_cursor: z.string().nullable() })
