'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2, Plus, Pencil, Trash2, Check, X, BookOpen, Calendar } from 'lucide-react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { toast } from 'sonner'
import type { Grade } from '@/lib/types/database'

const schema = z.object({
  name: z.string().min(2, 'Name required'),
  slug: z.string().min(2, 'Slug required').regex(/^[a-z0-9-]+$/, 'Lowercase letters, numbers and hyphens only'),
  description: z.string().optional(),
  color: z.string().min(4, 'Color required'),
  image_url: z.string().url('Please enter a valid URL').optional().or(z.literal('')),
  order_index: z.coerce.number().min(0),
  is_active: z.boolean(),
  is_mauritius_only: z.boolean(),
  live_subscription_price: z.coerce.number().min(0),
  live_subscription_enabled: z.boolean(),
  // Weeks a purchased video package stays valid for this grade. Blank = unlimited.
  video_validity_weeks: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z.number().int().min(1, 'At least 1 week').nullable()
  ),
  notice_text: z.string().optional().or(z.literal('')),
  notice_video_url: z.string().url('Must be a valid URL').optional().or(z.literal('')),
})

type FormData = z.infer<typeof schema>

function toSlug(name: string) {
  return name.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
}

function GradeDialog({ grade, onDone }: { grade?: Grade; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [slugTouched, setSlugTouched] = useState(false)

  const { register, handleSubmit, setValue, watch, reset, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: grade?.name ?? '',
      slug: grade?.slug ?? '',
      description: grade?.description ?? '',
      color: grade?.color ?? '#FACC15',
      image_url: grade?.image_url ?? '',
      order_index: grade?.order_index ?? 0,
      is_active: grade?.is_active ?? true,
      is_mauritius_only: (grade as any)?.is_mauritius_only ?? true,
      live_subscription_price: (grade as any)?.live_subscription_price ?? 0,
      live_subscription_enabled: (grade as any)?.live_subscription_enabled ?? false,
      video_validity_weeks: (grade as any)?.video_validity_weeks ?? ('' as any),
      notice_text: (grade as any)?.notice_text ?? '',
      notice_video_url: (grade as any)?.notice_video_url ?? '',
    },
  })

  const watchedName = watch('name')
  // Keep the slug in sync with the name — on create AND on rename — unless the admin has
  // manually edited the slug this session. Renaming a grade should update its public URL.
  useEffect(() => {
    if (!slugTouched && watchedName) {
      setValue('slug', toSlug(watchedName))
    }
  }, [watchedName, slugTouched, setValue])

  async function onSubmit(data: FormData) {
    setLoading(true)
    const supabase = createClient()

    if (grade) {
      const { error } = await supabase.from('grades').update(data).eq('id', grade.id)
      if (error) { toast.error(error.message); setLoading(false); return }
      toast.success('Grade updated')
      // Recurring subscribers must be told before a changed monthly amount is ever charged.
      const oldPrice = Number((grade as any).live_subscription_price ?? 0)
      const newPrice = Number(data.live_subscription_price ?? 0)
      if (oldPrice !== newPrice) {
        const res = await fetch('/api/admin/notices/price-change', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gradeId: grade.id, oldPrice, newPrice }),
        })
        const r = await res.json().catch(() => ({}))
        if (res.ok) {
          if (r.requiresAuthorisation > 0) {
            toast.warning(`${r.requiresAuthorisation} subscriber(s) need fresh card authorisation before renewal.`)
          }
          if (r.notices > 0) toast.success(`Price-change notice sent to ${r.notices} subscriber${r.notices === 1 ? '' : 's'}.`)
        } else {
          toast.error(r.error ?? 'Price saved, but the subscriber notices could not be sent.')
        }
      }
    } else {
      const { error } = await supabase.from('grades').insert(data)
      if (error) { toast.error(error.message); setLoading(false); return }
      toast.success('Grade created')
    }

    setOpen(false)
    onDone()
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {grade ? (
          <Button variant="ghost" size="sm"><Pencil className="w-3.5 h-3.5 mr-1" /> Edit</Button>
        ) : (
          <Button size="sm" className="bg-primary text-primary-foreground hover:bg-accent">
            <Plus className="w-4 h-4 mr-1" /> Add Grade
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="flex flex-col max-h-[90vh] overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{grade ? 'Edit Grade' : 'Add Grade'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col flex-1 min-h-0 mt-2">
        <div className="overflow-y-auto flex-1 pr-1 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Name *</Label>
              <Input placeholder="Grade 7" {...register('name')} />
              {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
            </div>
            <div className="space-y-2">
              <Label>Slug *</Label>
              <Input
                placeholder="grade-7"
                {...register('slug')}
                onChange={(e) => { setSlugTouched(true); register('slug').onChange(e) }}
              />
              {errors.slug && <p className="text-xs text-destructive">{errors.slug.message}</p>}
            </div>
          </div>
          <div className="space-y-2">
            <Label>Description</Label>
            <Textarea placeholder="Short description..." rows={2} {...register('description')} />
          </div>
          <div className="space-y-2">
            <Label>Grade Card Image URL</Label>
            <Input placeholder="https://example.com/image.jpg" {...register('image_url')} />
            {errors.image_url && <p className="text-xs text-destructive">{errors.image_url.message}</p>}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Color</Label>
              <div className="flex gap-2 items-center">
                <input type="color" {...register('color')} className="w-10 h-10 rounded border border-border cursor-pointer bg-transparent" />
                <Input placeholder="#FACC15" {...register('color')} className="flex-1" />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Order</Label>
              <Input type="number" min="0" {...register('order_index')} />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <Label>Active</Label>
            <Switch checked={watch('is_active')} onCheckedChange={(v) => setValue('is_active', v)} />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label>Mauritius Only</Label>
              <p className="text-xs text-muted-foreground">Show as Mauritius-only on the homepage grade card</p>
            </div>
            <Switch checked={watch('is_mauritius_only')} onCheckedChange={(v) => setValue('is_mauritius_only', v)} />
          </div>

          <div className="pt-2">
            <p className="text-sm font-semibold mb-3">Live Class Subscription</p>
            <div className="space-y-3">
              <div className="space-y-2">
                <Label>Live Subscription Price (Rs)</Label>
                <Input type="number" min="0" step="0.01" placeholder="0" {...register('live_subscription_price')} />
              </div>
              <div className="flex items-center justify-between">
                <Label>Live Subscription Enabled</Label>
                <Switch
                  checked={watch('live_subscription_enabled')}
                  onCheckedChange={(v) => setValue('live_subscription_enabled', v)}
                />
              </div>
            </div>
          </div>

          <div className="pt-2">
            <p className="text-sm font-semibold mb-3">Video Packages</p>
            <div className="space-y-2">
              <Label>Video Access Validity (weeks)</Label>
              <Input type="number" min="1" step="1" placeholder="Leave blank for unlimited" {...register('video_validity_weeks')} />
              {errors.video_validity_weeks && <p className="text-xs text-destructive">{String(errors.video_validity_weeks.message)}</p>}
              <p className="text-xs text-muted-foreground">
                How long a purchased video package stays accessible for this grade. Blank = unlimited (never expires).
                Applies to new purchases only.
              </p>
            </div>
          </div>

          <div className="pt-2">
            <p className="text-sm font-semibold mb-3">Student Dashboard Notice</p>
            <div className="space-y-3">
              <div className="space-y-2">
                <Label>Notice Text</Label>
                <Textarea
                  placeholder="e.g. Monthly payment due by the 28th. Pay via bank transfer to …"
                  rows={3}
                  {...register('notice_text')}
                />
                <p className="text-xs text-muted-foreground">Shown permanently on every enrolled student&apos;s dashboard. Leave blank to hide.</p>
              </div>
              <div className="space-y-2">
                <Label>Notice Video URL (optional)</Label>
                <Input placeholder="https://…" {...register('notice_video_url')} />
                {errors.notice_video_url && <p className="text-xs text-destructive">{errors.notice_video_url.message}</p>}
                <p className="text-xs text-muted-foreground">If set, the video plays inline on the dashboard (no redirect). Works with YouTube, Vimeo, or any embeddable URL.</p>
              </div>
            </div>
          </div>

        </div>

          <div className="flex gap-2 pt-4 shrink-0 border-t border-border mt-2">
            <Button type="submit" disabled={loading} className="flex-1 bg-primary text-primary-foreground hover:bg-accent">
              {loading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              {grade ? 'Save' : 'Create'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default function AdminGradesPage() {
  const [grades, setGrades] = useState<Grade[]>([])
  const [loading, setLoading] = useState(true)

  async function load() {
    const supabase = createClient()
    const { data } = await supabase.from('grades').select('*').order('order_index')
    setGrades(data ?? [])
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  async function deleteGrade(id: string) {
    if (!confirm('Delete this grade? All associated videos and classes will be affected.')) return
    const supabase = createClient()
    const { error } = await supabase.from('grades').delete().eq('id', id)
    if (error) { toast.error(error.message); return }
    toast.success('Grade deleted')
    load()
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold">Grades</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Manage grade levels and their organisation.</p>
        </div>
        <GradeDialog onDone={load} />
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="rounded-xl border border-border/60 overflow-hidden">
          {grades.length > 0 ? (
           <>
            <table className="w-full text-sm hidden md:table">
              <thead className="bg-muted/30 border-b border-border/60">
                <tr>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Grade</th>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Slug</th>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Order</th>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Status</th>
                  <th className="text-right px-4 py-3 font-medium text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {grades.map((g) => (
                  <tr key={g.id} className="hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-full" style={{ backgroundColor: g.color }} />
                        <span className="font-medium">{g.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground font-mono text-xs">{g.slug}</td>
                    <td className="px-4 py-3 text-muted-foreground">{g.order_index}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${g.is_active ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground'}`}>
                        {g.is_active ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                        {g.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1 flex-wrap">
                        <Button variant="ghost" size="sm" asChild>
                          <Link href={`/admin/grades/${g.id}/chapters`}>
                            <BookOpen className="w-3.5 h-3.5 mr-1" /> Chapters
                          </Link>
                        </Button>
                        <Button variant="ghost" size="sm" asChild>
                          <Link href={`/admin/grades/${g.id}/timetable`}>
                            <Calendar className="w-3.5 h-3.5 mr-1" /> Timetable
                          </Link>
                        </Button>
                        <GradeDialog grade={g} onDone={load} />
                        <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => deleteGrade(g.id)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Mobile cards — the table's Actions column is unreachable on small screens */}
            <div className="md:hidden divide-y divide-border/40">
              {grades.map((g) => (
                <div key={g.id} className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                      <span className="font-medium truncate">{g.name}</span>
                    </div>
                    <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full shrink-0 ${g.is_active ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground'}`}>
                      {g.is_active ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                      {g.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="font-mono">{g.slug}</span>
                    <span>Order: {g.order_index}</span>
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/admin/grades/${g.id}/chapters`}>
                        <BookOpen className="w-3.5 h-3.5 mr-1" /> Chapters
                      </Link>
                    </Button>
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/admin/grades/${g.id}/timetable`}>
                        <Calendar className="w-3.5 h-3.5 mr-1" /> Timetable
                      </Link>
                    </Button>
                    <GradeDialog grade={g} onDone={load} />
                    <Button variant="outline" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => deleteGrade(g.id)}>
                      <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
           </>
          ) : (
            <div className="py-16 text-center">
              <p className="text-muted-foreground mb-4">No grades configured yet.</p>
              <GradeDialog onDone={load} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
