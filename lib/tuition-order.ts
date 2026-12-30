// Supabase builders are mutable. Rebuild the same filtered query on fallback
// so the failed order clause and column selection don't survive the retry.
type Query = PromiseLike<{ data: any[] | null; error: { code: string; message: string } | null }> & {
  order(column: string, options?: { ascending: boolean }): Query
}

export async function tuitionOrder(build: (ordered: boolean) => Query, oldestFirst = false) {
  const result = await build(true).order('order_index')
    .order('created_at', { ascending: oldestFirst }).order('id')
  const error = result.error
  if (error && ['42703', 'PGRST204'].includes(error.code) && /order_index/i.test(error.message)) {
    return await build(false).order('created_at', { ascending: false }).order('id')
  }
  return result
}
