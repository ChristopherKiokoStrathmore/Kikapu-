import { describe, expect, it } from 'vitest'
import { editDistance, SearchIndex, type IndexHouse } from './search'

const house = (id: string, name: string, key: string, extra: Partial<IndexHouse> = {}): IndexHouse => ({
  id,
  display_name: name,
  key,
  key_type: key.startsWith('+') || key.startsWith('*') ? 'phone' : 'church_id',
  people: [{ id: `${id}-p`, full_name: name }],
  ...extra,
})

describe('local search index', () => {
  const index = new SearchIndex().build(
    [
      house('a', 'Mary Wanjiru', '+254712345678'),
      house('b', 'John Mutua', '+254722000111', {
        people: [
          { id: 'b1', full_name: 'John Mutua' },
          { id: 'b2', full_name: 'Kevin Mutua', phone: '+254733999888' },
        ],
      }),
      house('c', 'Esther Otieno', 'D1-017'),
      house('d', 'Chris Kamau', '+254700111222'),
      house('e', 'Old House', '+254700000001', { merged_into: 'a' }),
    ],
    [{ id: 'y', full_name: 'Brian Barasa', household_id: null }],
  )

  it('finds a household by phone typed from the start or by its last digits', () => {
    expect(index.search('0712 345')[0]?.id).toBe('a')
    expect(index.search('345678')[0]?.id).toBe('a')
    expect(index.search('+254712345678')[0]?.id).toBe('a')
  })
  it('finds a household through a member’s own phone', () => {
    expect(index.search('0733999888')[0]?.id).toBe('b')
  })
  it('finds a church ID exactly', () => {
    expect(index.search('d1-017')[0]).toMatchObject({ id: 'c', reason: 'church_id' })
  })
  it('matches name prefixes, every word', () => {
    expect(index.search('kev mut').map((h) => h.id)).toEqual(['b'])
    expect(index.search('mary')[0]?.id).toBe('a')
  })
  it('is fuzzy when nothing matches exactly: Kiris finds Chris', () => {
    const hits = index.search('Kiris')
    expect(hits[0]).toMatchObject({ id: 'd', reason: 'fuzzy' })
  })
  it('includes parked youths and leaves out merged houses', () => {
    expect(index.search('brian')[0]).toMatchObject({ kind: 'person', id: 'y' })
    expect(index.search('old house')).toEqual([])
  })
  it('matches a masked lorry key by its last three digits, or a whole number through key_hash', () => {
    const lorry = new SearchIndex().build([
      house('m', 'Mary Wanjiru', '*****678', { key_hash: 'abc' }),
      house('j', 'John Mutua', '*****111', { key_hash: 'def' }),
    ])
    expect(lorry.search('678').map((h) => h.id)).toEqual(['m'])
    expect(lorry.search('345678').map((h) => h.id)).toEqual(['m'])
    // With the event secret: only the exact number.
    expect(lorry.search('0712345678', { keyHashOfQuery: 'abc' }).map((h) => h.id)).toEqual(['m'])
    expect(lorry.search('0799000678', { keyHashOfQuery: 'zzz' })).toEqual([])
    // Without it (D25 fallback): every house ending in the same 3 digits, to confirm by name.
    expect(lorry.search('0712345678').map((h) => h.id)).toEqual(['m'])
    // Typing from the start is a prefix, not an ending.
    expect(lorry.search('0712')).toEqual([])
  })
  it('searches 2,000 people in well under 50 ms', () => {
    const first = ['Mary', 'John', 'Kevin', 'Grace', 'Faith', 'David', 'Esther', 'Brian', 'Ann', 'Peter']
    const last = [
      'Wanjiru',
      'Mutua',
      'Otieno',
      'Kamau',
      'Barasa',
      'Wekesa',
      'Akinyi',
      'Njoroge',
      'Kiprop',
      'Achieng',
    ]
    const houses: IndexHouse[] = []
    for (let i = 0; i < 500; i += 1) {
      const surname = `${last[i % 10]}${Math.floor(i / 10)}`
      houses.push(
        house(`h${i}`, `${first[i % 10]} ${surname}`, `+2547${String(10_000_000 + i).padStart(8, '0')}`, {
          people: [0, 1, 2, 3].map((j) => ({
            id: `h${i}-${j}`,
            full_name: `${first[(i + j) % 10]} ${surname}`,
          })),
        }),
      )
    }
    const big = new SearchIndex().build(houses)
    const started = performance.now()
    for (const query of ['grace wanj', 'kevin', '0710000123', 'Ottieno4', 'esther ach', '123'])
      big.search(query)
    expect((performance.now() - started) / 6).toBeLessThan(50)
  })
})

describe('edit distance', () => {
  it('counts swaps as one and gives up early', () => {
    expect(editDistance('kiris', 'chris', 2)).toBe(2)
    expect(editDistance('mary', 'mray', 1)).toBe(1)
    expect(editDistance('wanjiru', 'otieno', 2)).toBe(3)
  })
})
