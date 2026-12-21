import type { ReactNode } from 'react'
import { copy } from '../copy/en-GB'
import type { StockItem, StoredHousehold } from '../data/types'
import { displayPhone } from '../lib/normalise'
import { StatusTag } from './Status'

export function recipeLines(items: StockItem[], size: 'standard' | 'large' | 'guest') {
  return items
    .map((item) => ({ name: item.name, unit: item.unit, qty: item.recipe?.[size] ?? 0 }))
    .filter((line) => line.qty > 0)
}

export function Recipe({ items, size }: { items: StockItem[]; size: 'standard' | 'large' | 'guest' }) {
  const lines = recipeLines(items, size)
  if (lines.length === 0) return null
  return (
    <ul className="recipe" aria-label={copy.lorry.recipe}>
      {lines.map((line) => (
        <li key={line.name}>
          <span>{line.qty} ×</span> {line.name}
        </li>
      ))}
    </ul>
  )
}

export function HouseCard({
  house,
  stock,
  showRecipe = false,
  showPeople = true,
  children,
  onSelect,
  selected = false,
}: {
  house: StoredHousehold
  stock?: StockItem[]
  showRecipe?: boolean
  showPeople?: boolean
  children?: ReactNode
  onSelect?: () => void
  selected?: boolean
}) {
  const body = (
    <>
      <div className="row">
        <div className="grow">
          <div className="card-title">{house.display_name || copy.common.unknown}</div>
          <div className="muted small">
            {house.key_type === 'church_id' ? `${copy.card.churchId} ${house.key}` : displayPhone(house.key)}
            {' · '}
            {copy.card.people(house.size)}
            {' · '}
            {house.basket_size === 'large' ? copy.card.basketLarge : copy.card.basketStandard}
          </div>
        </div>
        <StatusTag status={house.status} large={showRecipe} />
      </div>
      {house.merged_into ? <p className="muted">{copy.card.merged}</p> : null}
      {house.status === 'red' && house.collected ? (
        <p>
          <strong>
            {house.collected.waiting
              ? copy.card.waitingToSend
              : copy.card.collectedAt(house.collected.device, house.collected.at, house.collected.staff)}
          </strong>
        </p>
      ) : null}
      {house.status === 'orange' && house.open_flags.length ? (
        <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 20 }}>
          {house.open_flags.map((flag) => (
            <li key={flag}>{copy.card.flags[flag]}</li>
          ))}
        </ul>
      ) : null}
      {showRecipe && stock && house.status !== 'red' ? (
        <Recipe items={stock} size={house.basket_size} />
      ) : null}
      {showPeople && house.people.length ? (
        <ul className="people">
          {house.people.map((person) => (
            <li key={person.id}>
              <span>{person.full_name}</span>
              <span className="muted small">{copy.card.kinds[person.kind]}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {children}
    </>
  )
  if (onSelect) {
    return (
      <button type="button" className={`card selectable${selected ? ' selected' : ''}`} onClick={onSelect}>
        {body}
      </button>
    )
  }
  return <div className={`card${selected ? ' selected' : ''}`}>{body}</div>
}
