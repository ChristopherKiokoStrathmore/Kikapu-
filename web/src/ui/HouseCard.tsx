import type { ReactNode } from 'react'
import { copy } from '../copy/en-GB'
import type { StockItem, StoredHousehold } from '../data/types'
import { displayPhone } from '../lib/normalise'
import { Icon } from './Icon'
import { Initials } from './Layout'
import { StatusBand, StatusTag } from './Status'

export function recipeLines(items: StockItem[], size: 'standard' | 'large' | 'guest') {
  return items
    .map((item) => ({ name: item.name, unit: item.unit, qty: item.recipe?.[size] ?? 0 }))
    .filter((line) => line.qty > 0)
}

/** What goes in the basket, as large quantities a packer can read at arm's length. */
export function Recipe({ items, size }: { items: StockItem[]; size: 'standard' | 'large' | 'guest' }) {
  const lines = recipeLines(items, size)
  if (lines.length === 0) return null
  return (
    <ul className="recipe" aria-label={copy.lorry.recipe}>
      {lines.map((line) => (
        <li key={line.name}>
          <span className="qty">
            {line.qty}
            <small>×</small>
          </span>
          <span className="what">{line.name}</span>
        </li>
      ))}
    </ul>
  )
}

function keyText(house: StoredHousehold): string {
  return house.key_type === 'church_id' ? `${copy.card.churchId} ${house.key}` : displayPhone(house.key)
}

function basketText(house: StoredHousehold): string {
  return house.basket_size === 'large' ? copy.card.basketLarge : copy.card.basketStandard
}

function RowBody({ house }: { house: StoredHousehold }) {
  return (
    <>
      <Initials name={house.display_name || copy.common.unknown} />
      <span className="main">
        <span className="title-line">
          <span className="title">{house.display_name || copy.common.unknown}</span>
          <StatusTag status={house.status} />
        </span>
        <span className="meta">
          {keyText(house)} · {copy.card.people(house.size)} · {basketText(house)}
        </span>
      </span>
    </>
  )
}

/** One household in a list of search results: name, key, size and status. Tap to open it. */
export function HouseRow({ house, onSelect }: { house: StoredHousehold; onSelect: () => void }) {
  return (
    <button type="button" className="list-row" onClick={onSelect}>
      <RowBody house={house} />
      <span className="chev" aria-hidden="true">
        <Icon name="chevron" />
      </span>
    </button>
  )
}

/** The same summary without the tap: for confirm sheets. */
export function HouseSummary({ house }: { house: StoredHousehold }) {
  return (
    <div className="list">
      <div className="list-row">
        <RowBody house={house} />
      </div>
    </div>
  )
}

/** The open household: a status band across the top, then who they are, what they get and who is in it. */
export function HouseCard({
  house,
  stock,
  showRecipe = false,
  showPeople = true,
  children,
}: {
  house: StoredHousehold
  stock?: StockItem[]
  showRecipe?: boolean
  showPeople?: boolean
  children?: ReactNode
}) {
  return (
    <article className="house" aria-label={house.display_name || copy.common.unknown}>
      <StatusBand status={house.status} />
      <div className="house-body">
        <div>
          <div className="house-name">{house.display_name || copy.common.unknown}</div>
          <div className="chips" style={{ marginTop: 10 }}>
            <span className="chip">
              <Icon name={house.key_type === 'church_id' ? 'ticket' : 'phone'} />
              {keyText(house)}
            </span>
            <span className="chip">
              <Icon name="users" />
              {copy.card.people(house.size)}
            </span>
            <span className="chip">
              <Icon name="handout" />
              {basketText(house)}
            </span>
          </div>
        </div>
        {house.merged_into ? <p className="muted">{copy.card.merged}</p> : null}
        {house.status === 'red' && house.collected ? (
          <div className="callout red">
            {house.collected.waiting
              ? copy.card.waitingToSend
              : copy.card.collectedAt(house.collected.device, house.collected.at, house.collected.staff)}
          </div>
        ) : null}
        {house.status === 'orange' && house.open_flags.length ? (
          <div className="callout orange">
            {copy.card.needsDeaconBecause}
            <ul>
              {house.open_flags.map((flag) => (
                <li key={flag}>{copy.card.flags[flag]}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {showRecipe && stock && house.status !== 'red' && recipeLines(stock, house.basket_size).length ? (
          <div>
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              {copy.lorry.recipe}
            </div>
            <Recipe items={stock} size={house.basket_size} />
          </div>
        ) : null}
        {showPeople && house.people.length ? (
          <div>
            <div className="eyebrow">{copy.card.household(house.people.length)}</div>
            <ul className="people">
              {house.people.map((person) => (
                <li key={person.id}>
                  <span>{person.full_name}</span>
                  <span className="kind">{copy.card.kinds[person.kind]}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {children}
      </div>
    </article>
  )
}
