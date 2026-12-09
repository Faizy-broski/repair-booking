import { adminSupabase } from '@/backend/config/supabase'

export const TicketLabelService = {
  async list(businessId: string) {
    const { data, error } = await adminSupabase
      .from('ticket_labels')
      .select('*')
      .eq('business_id', businessId)
      .order('name')
    if (error) throw error
    return data
  },

  async create(businessId: string, name: string, color: string) {
    const { data, error } = await adminSupabase
      .from('ticket_labels')
      .insert({ business_id: businessId, name, color })
      .select()
      .single()
    if (error) throw error
    return data
  },

  async update(id: string, businessId: string, name: string, color: string) {
    const { data, error } = await adminSupabase
      .from('ticket_labels')
      .update({ name, color })
      .eq('id', id)
      .eq('business_id', businessId)
      .select()
      .single()
    if (error) throw error
    return data
  },

  async delete(id: string, businessId: string) {
    const { error } = await adminSupabase
      .from('ticket_labels')
      .delete()
      .eq('id', id)
      .eq('business_id', businessId)
    if (error) throw error
  },

  async setRepairLabels(repairId: string, labelIds: string[], userId?: string | null) {
    const run = (body: Record<string, unknown>) => (adminSupabase as any)
      .from('repairs')
      .update(body)
      .eq('id', repairId)
      .select('id, label_ids')
      .single()
    const stamp = userId ? { last_edited_by: userId, last_edited_at: new Date().toISOString() } : {}
    let { data, error } = await run({ label_ids: labelIds, ...stamp })
    // Stamp columns arrive with migration 215; save labels regardless.
    if (error && userId && /last_edited/.test(error.message ?? '')) {
      ;({ data, error } = await run({ label_ids: labelIds }))
    }
    if (error) throw error
    return data
  },
}
