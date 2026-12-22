import { expect, test } from '@playwright/test'
import { freshPhone, handOverButton, openAtLorry, phone, register } from './helpers'

// Needs a freshly seeded API: see scripts/e2e-api.sh. Each phone label can be claimed once per seed.

test('a household registered at a desk collects once at the lorry', async ({ browser }) => {
  const number = freshPhone()
  const desk = await phone(browser, 'Desk 1', '0700000101')
  await register(desk, number, 'Zawadi Nduta')

  const lorry = await phone(browser, 'Lorry 1', '0700000201')
  await openAtLorry(lorry, number, 'Zawadi Nduta')
  await handOverButton(lorry).click()
  await expect(lorry.getByText('Handed over: Zawadi Nduta.')).toBeVisible()

  // The same house again: red, and no hand-over button.
  await lorry.getByLabel('Name, phone or church ID').fill(number)
  await expect(lorry.getByText('Collected').first()).toBeVisible()
  await expect(handOverButton(lorry)).toHaveCount(0)
})

test('two lorry phones offline hand over the same house: one wins, one is told and recorded', async ({
  browser,
}) => {
  const number = freshPhone()
  const desk = await phone(browser, 'Desk 2', '0700000102')
  await register(desk, number, 'Baraka Nduta')

  const first = await phone(browser, 'Lorry 2', '0700000202')
  const second = await phone(browser, 'Spare 1', '0700000201')
  await openAtLorry(first, number, 'Baraka Nduta')
  await openAtLorry(second, number, 'Baraka Nduta')

  await first.context().setOffline(true)
  await second.context().setOffline(true)
  await handOverButton(first).click()
  await expect(first.getByText('Saved on this phone. Hand over only after checking for ink.')).toBeVisible()
  await handOverButton(second).click()
  await expect(second.getByText('Saved on this phone. Hand over only after checking for ink.')).toBeVisible()

  await first.context().setOffline(false)
  await expect(first.getByText(/ waiting$/)).toHaveCount(0, { timeout: 30_000 })
  await second.context().setOffline(false)
  await expect(second.getByRole('button', { name: /action was not saved/ })).toBeVisible({ timeout: 30_000 })
  await expect(second.getByText('Collected').first()).toBeVisible()

  const admin = await phone(browser, 'Admin 1', '0700000401')
  await admin.goto('/admin/conflicts')
  await expect(admin.getByText(/Baraka Nduta/).first()).toBeVisible()
})
