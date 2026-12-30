// Keep UUID filters below URL length limits, and only acknowledge rows
// Supabase confirms were deleted under the current admin's RLS permissions.
export async function deleteInboxThreads(
  ids: string[],
  remove: (batch: string[]) => PromiseLike<{ data: { id: string }[] | null; error: unknown }>,
) {
  const deleted = new Set<string>()
  for (let i = 0; i < ids.length; i += 80) {
    const batch = ids.slice(i, i + 80)
    try {
      const { data, error } = await remove(batch)
      if (error || !data) break
      for (const row of data) deleted.add(row.id)
    } catch {
      break
    }
  }
  return deleted
}
