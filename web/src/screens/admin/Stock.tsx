import { useEffect, useState } from 'react'
import { copy } from '../../copy/en-GB'
import { api, ApiFailure } from '../../data/api'
import type { StockItem } from '../../data/types'
import { uuid7 } from '../../lib/uuid7'
import { TextField } from '../../ui/Field'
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
      setBanner({ kind: 'done', title: copy.stock.recipesSaved })
      setNeedReason(false)
      void query.refetch()
    } catch (error) {
      if (error instanceof ApiFailure && error.code === 'locked_after_handout') setNeedReason(true)
      else setBanner({ kind: 'warn', title: errorMessage(error) })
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
      setBanner({ kind: 'done', title: copy.stock.deliverySaved })
      setDelivery({})
      void query.refetch()
    } catch (error) {
      setBanner({ kind: 'warn', title: errorMessage(error) })
    }
  }

  const update = (index: number, patch: Partial<RecipeRow>) =>
    setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))

  return (
    <div className="stack">
      <h1>{copy.stock.title}</h1>
      <Banner message={banner} />
      <Loading query={query} />
      <section className="stack">
        <h2>{copy.stock.recipes}</h2>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>{copy.admin.item}</th>
                <th>{copy.stock.unit}</th>
                <th className="num">{copy.stock.standard}</th>
                <th className="num">{copy.stock.large}</th>
                <th className="num">{copy.stock.guest}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.id ?? `new-${index}`}>
                  <td>
                    <input
                      aria-label={copy.admin.item}
                      value={row.name}
                      onChange={(e) => update(index, { name: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={copy.stock.unit}
                      value={row.unit}
                      onChange={(e) => update(index, { unit: e.target.value })}
                    />
                  </td>
                  {(['standard', 'large', 'guest'] as const).map((size) => (
                    <td key={size}>
                      <input
                        aria-label={copy.stock[size]}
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
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() =>
              setRows([...rows, { name: '', unit: 'unit', standard: '0', large: '0', guest: '0' }])
            }
          >
            {copy.stock.addItem}
          </button>
          <button type="button" className="btn primary" onClick={() => void saveRecipes()}>
            {copy.stock.saveRecipes}
          </button>
        </div>
      </section>
      <section className="section stack">
        <h2>{copy.stock.delivery}</h2>
        <p className="muted">{copy.stock.deliveryHint}</p>
        {(query.data?.items ?? []).map((item) => (
          <TextField
            key={item.id}
            label={`${item.name} (${item.unit})`}
            inputMode="numeric"
            value={delivery[item.id] ?? ''}
            onChange={(e) => setDelivery({ ...delivery, [item.id]: e.target.value.replace(/\D/g, '') })}
          />
        ))}
        <TextField
          label={copy.stock.secondSigner}
          value={signer}
          onChange={(e) => setSigner(e.target.value)}
        />
        <TextField
          label={`${copy.stock.note} (${copy.common.optional})`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button
          type="button"
          className="btn primary"
          onClick={() => void saveDelivery()}
          disabled={!signer.trim()}
        >
          {copy.stock.saveDelivery}
        </button>
      </section>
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
