import { useEffect, useState } from 'react'
import { copy } from '../../copy/en-GB'
import { api, ApiFailure } from '../../data/api'
import type { StockItem } from '../../data/types'
import { number } from '../../lib/format'
import { uuid7 } from '../../lib/uuid7'
import { Field, TextField } from '../../ui/Field'
import { Icon } from '../../ui/Icon'
import { Card, PageHeader, Stat } from '../../ui/Layout'
import { Banner, type BannerMessage } from '../../ui/Status'
import { errorMessage, Loading, ReasonSheet, useGet } from './common'

interface RecipeRow {
  id?: number
  name: string
  unit: string
  standard: string
  large: string
  guest: string
}

const toRows = (items: StockItem[]): RecipeRow[] =>
  items.map((item) => ({
    id: item.id,
    name: item.name,
    unit: item.unit,
    standard: String(item.recipe.standard ?? 0),
    large: String(item.recipe.large ?? 0),
    guest: String(item.recipe.guest ?? 0),
  }))

const SIZES = ['standard', 'large', 'guest'] as const

export function Stock() {
  const query = useGet<{ items: StockItem[]; packs_left: number }>('/stock')
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [rows, setRows] = useState<RecipeRow[]>([])
  const [needReason, setNeedReason] = useState(false)
  const [delivery, setDelivery] = useState<Record<number, string>>({})
  const [signer, setSigner] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    if (query.data) setRows(toRows(query.data.items))
  }, [query.data])

  const report = (message: BannerMessage) => {
    setBanner(message)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const saveRecipes = async (reason?: string) => {
    const items = rows
      .filter((row) => row.name.trim())
      .map((row) => ({
        ...(row.id ? { id: row.id } : {}),
        name: row.name.trim(),
        unit: row.unit.trim() || 'unit',
        recipe: {
          standard: Number(row.standard) || 0,
          large: Number(row.large) || 0,
          guest: Number(row.guest) || 0,
        },
      }))
    try {
      await api('/stock/recipes', { method: 'PUT', body: { items, ...(reason ? { reason } : {}) } })
      report({ kind: 'done', title: copy.stock.recipesSaved })
      setNeedReason(false)
      void query.refetch()
    } catch (error) {
      if (error instanceof ApiFailure && error.code === 'locked_after_handout') setNeedReason(true)
      else report({ kind: 'warn', title: errorMessage(error) })
    }
  }

  const saveDelivery = async () => {
    const items = query.data?.items ?? []
    const counts = items
      .filter((item) => /^\d+$/.test(delivery[item.id] ?? ''))
      .map((item) => ({ item_id: item.id, quantity: Number(delivery[item.id]) }))
    if (!counts.length) return
    try {
      await api('/stock/counts', {
        method: 'POST',
        body: {
          id: uuid7(),
          kind: 'delivery',
          counts,
          second_signer: signer.trim(),
          delivery_note_ref: note.trim(),
        },
      })
      report({ kind: 'done', title: copy.stock.deliverySaved })
      setDelivery({})
      void query.refetch()
    } catch (error) {
      report({ kind: 'warn', title: errorMessage(error) })
    }
  }

  const update = (index: number, patch: Partial<RecipeRow>) =>
    setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))

  const deliveryCount = Object.values(delivery).filter((value) => /^\d+$/.test(value)).length

  return (
    <div>
      <PageHeader title={copy.stock.title} sub={copy.stock.sub} />
      <div className="stack loose">
        <Banner message={banner} />
        <Loading query={query} height={160} count={2} />
        {query.data ? (
          <div className="stats three">
            <Stat label={copy.gate.packsLeft} icon="handout" value={number(query.data.packs_left)} />
            <Stat label={copy.stock.items} icon="boxes" value={number(query.data.items.length)} />
          </div>
        ) : null}
        <Card title={copy.stock.recipes} hint={copy.stock.recipesHint} flush>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>{copy.admin.item}</th>
                  <th>{copy.stock.unit}</th>
                  {SIZES.map((size) => (
                    <th key={size} className="num">
                      {copy.stock[size]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.id ?? `new-${index}`}>
                    <td style={{ minWidth: 180 }}>
                      <input
                        aria-label={copy.admin.item}
                        value={row.name}
                        onChange={(e) => update(index, { name: e.target.value })}
                      />
                    </td>
                    <td style={{ minWidth: 100 }}>
                      <input
                        aria-label={copy.stock.unit}
                        value={row.unit}
                        onChange={(e) => update(index, { unit: e.target.value })}
                      />
                    </td>
                    {SIZES.map((size) => (
                      <td key={size} className="num" style={{ width: 110 }}>
                        <input
                          aria-label={`${copy.stock[size]}: ${row.name}`}
                          inputMode="numeric"
                          value={row[size]}
                          onChange={(e) => update(index, { [size]: e.target.value.replace(/\D/g, '') })}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row" style={{ padding: 16, borderTop: '1px solid var(--line)' }}>
            <button
              type="button"
              className="btn dashed"
              onClick={() =>
                setRows([...rows, { name: '', unit: 'unit', standard: '0', large: '0', guest: '0' }])
              }
            >
              <Icon name="plus" />
              {copy.stock.addItem}
            </button>
            <span className="grow" />
            <button type="button" className="btn primary" onClick={() => void saveRecipes()}>
              <Icon name="tick" />
              {copy.stock.saveRecipes}
            </button>
          </div>
        </Card>
        <Card title={copy.stock.delivery} hint={copy.stock.deliveryHint}>
          <div className="stack">
            <div className="grid-auto">
              {(query.data?.items ?? []).map((item) => (
                <Field key={item.id} label={`${item.name} (${item.unit})`}>
                  <input
                    className="num"
                    inputMode="numeric"
                    value={delivery[item.id] ?? ''}
                    onChange={(e) =>
                      setDelivery({ ...delivery, [item.id]: e.target.value.replace(/\D/g, '') })
                    }
                  />
                </Field>
              ))}
            </div>
            <div className="grid-auto">
              <TextField
                label={copy.stock.secondSigner}
                value={signer}
                onChange={(e) => setSigner(e.target.value)}
              />
              <TextField
                label={copy.stock.note}
                optional
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div className="row">
              <span className="grow muted small">{copy.stock.deliveryReady(deliveryCount)}</span>
              <button
                type="button"
                className="btn primary"
                onClick={() => void saveDelivery()}
                disabled={!signer.trim() || deliveryCount === 0}
              >
                <Icon name="truck" />
                {copy.stock.saveDelivery}
              </button>
            </div>
          </div>
        </Card>
      </div>
      {needReason ? (
        <ReasonSheet
          title={copy.settings.reasonForLocked}
          onClose={() => setNeedReason(false)}
          onConfirm={(reason) => void saveRecipes(reason)}
        />
      ) : null}
    </div>
  )
}
