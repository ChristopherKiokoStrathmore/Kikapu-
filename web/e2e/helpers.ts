import { devices, expect, type Browser, type Page } from '@playwright/test'

/** seed_demo's PIN for every demo staff phone number. Demo data only. */
export const DEMO_PIN = '1234'
export const BASE_URL = process.env.KIKAPU_WEB_URL ?? 'http://localhost:4173'

/** A Kenyan mobile number that seed_demo never uses (it uses 0700 0xx xxx). */
export function freshPhone(): string {
  return `0799${String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')}`
}

const { defaultBrowserType: _browser, ...pixel } = devices['Pixel 7']

/** One phone: its own browser context, so its own IndexedDB, install id and outbox. */
export async function phone(browser: Browser, label: string, staffCode: string): Promise<Page> {
  const context = await browser.newContext({ ...pixel, baseURL: BASE_URL, serviceWorkers: 'block' })
  const page = await context.newPage()
  await page.goto('/login')
  await page.getByLabel('Phone label').fill(label)
  await page.getByRole('textbox', { name: /^Phone number/ }).fill(staffCode)
  const pad = page.getByRole('group', { name: 'PIN' })
  for (const digit of DEMO_PIN) await pad.getByRole('button', { name: digit, exact: true }).click()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  // The sync bar says Not synced yet until the first full copy has arrived, then shows nothing while fresh.
  await expect(page.getByText('Online', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Not synced yet')).toHaveCount(0, { timeout: 30_000 })
  return page
}

export async function register(desk: Page, phoneNumber: string, fullName: string): Promise<void> {
  await desk.getByLabel('Phone number').fill(phoneNumber)
  await desk.getByRole('button', { name: /^Register a new household on/ }).click()
  await desk.getByLabel('Full name').first().fill(fullName)
  await desk.getByRole('button', { name: 'Save household' }).click()
  await expect(desk.getByText(`Saved: ${fullName}.`)).toBeVisible()
}

/** Search at the lorry until this phone's copy has the house, then open its card. */
export async function openAtLorry(lorry: Page, phoneNumber: string, fullName: string): Promise<void> {
  await lorry.getByLabel('Name, phone or church ID').fill(phoneNumber)
  await lorry.getByRole('button', { name: new RegExp(fullName) }).click({ timeout: 20_000 })
  await expect(lorry.getByText('Ready to collect')).toBeVisible()
}

export function handOverButton(lorry: Page) {
  return lorry.getByRole('button', { name: /^Check ink, then hand over/ })
}
