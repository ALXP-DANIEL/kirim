import { expect, type Page, test } from '@playwright/test'

const login = async (page: Page, email = 'aina@contoh.test') => {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'Valid this month' })).toBeVisible()
}
const shot = (page: Page, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true }) : undefined
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'page is wider than the screen').toBeLessThanOrEqual(page.viewportSize()!.width)

test('asks for a login, and says when it is wrong', async ({ page }) => {
  await page.goto('/invoices/new')
  await expect(page).toHaveURL(/login/)
  await page.getByLabel('Password').fill('wrong')
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByText('Email or password is wrong')).toBeVisible()
  await shot(page, 'login')
})

test('makes an invoice and watches LHDN accept it', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await login(page)
  await fits(page)
  await shot(page, 'list')
  await page.getByRole('link', { name: 'New invoice' }).click()

  // empty line first: it must say what is missing and not send
  await page.getByRole('button', { name: 'Send to LHDN' }).click()
  await expect(page.getByText('What did you sell?')).toBeVisible()

  const earlier = page.getByLabel('Earlier buyers')
  if (await earlier.isVisible()) await earlier.selectOption({ label: 'Somebody new' })
  await page.getByLabel('Name').fill('Taman Bunga Rekaan')
  await page.getByLabel('Tax number (TIN)').fill('c20000000030')
  await page.getByLabel('ID number').fill('202009876543')
  await page.getByLabel('Phone').fill('+60 3-8765 4321')
  await page.getByLabel('Address').fill('3 Jalan Rekaan')
  await page.getByLabel('Postcode').fill('43000')
  await page.getByLabel('City').fill('Kajang')
  await page.getByLabel('Description').fill('Kuih for a meeting')
  await page.getByLabel('Quantity').fill('30')
  await page.getByLabel('Price (RM)').fill('1.35')
  await page.getByRole('combobox', { name: /^Tax/ }).selectOption('02/6')
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByLabel('Description').nth(1).fill('Delivery')
  await page.getByLabel('Price (RM)').nth(1).fill('10')
  await expect(page.locator('[aria-invalid=true]')).toHaveCount(0)
  await expect(page.getByText('RM 52.93')).toBeVisible() // 40.50 + 2.43 + 10.00
  await fits(page)
  await shot(page, 'new')
  await page.getByRole('button', { name: 'Send to LHDN' }).click()

  await expect(page).toHaveURL(/invoices\/[\da-f-]{36}/)
  await expect(page.getByRole('status')).toHaveText('Valid', { timeout: 20_000 }) // without reloading
  await expect(page.getByText('Created by Aina')).toBeVisible()
  await expect(page.getByRole('cell', { name: '40.50' })).toBeInViewport({ ratio: 1 })
  await expect(page.getByText('RM 52.93')).toBeVisible()
  await fits(page)
  await page.waitForTimeout(500)
  await shot(page, 'invoice')

  await page.getByRole('button', { name: 'Cancel this invoice' }).click()
  await page.getByLabel(/^Why/).fill('Wrong amount')
  await page.getByRole('button', { name: 'Yes, cancel it' }).click()
  await expect(page.getByRole('status')).toHaveText('Cancelled', { timeout: 10_000 })
  await fits(page)
  await page.waitForTimeout(500)
  await shot(page, 'cancelled')
  expect(errors).toEqual([])
})

test('shows what is wrong with a refused invoice, and finds it by search', async ({ page }) => {
  await login(page)
  await page.getByLabel('Search', { exact: true }).fill('tersilap')
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByRole('link', { name: /Pembeli Tersilap/ }).click()
  await expect(page.getByRole('status')).toHaveText('Invalid', { timeout: 15_000 })
  await expect(page.getByText('Buyer TIN does not exist')).toBeVisible()
  await fits(page)
  await page.waitForTimeout(500)
  await shot(page, 'invalid')
})

test('the owner manages the company, staff cannot', async ({ page }) => {
  await login(page)
  await page.getByRole('link', { name: 'Company' }).click()
  const name = `Till ${test.info().project.name}`
  await page.getByLabel('What is it for?').fill(name)
  await page.getByRole('button', { name: 'Make a key' }).click()
  await expect(page.getByText(/^kirim_/)).toBeVisible()
  await fits(page)
  await shot(page, 'company')
  await page.getByRole('button', { name: `Remove ${name}` }).click()
  await page.getByRole('button', { name: `Yes, remove ${name}` }).click()
  await expect(page.getByText(name, { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Log out' }).click()

  await expect(page).toHaveURL(/login/)
  await login(page, 'badrul@contoh.test')
  await expect(page.getByRole('link', { name: 'Company' })).toHaveCount(0)
  await page.goto('/company')
  await expect(page).toHaveURL(/\/$/)
})

test('a visitor starts a demo and sees a lost reply being found', async ({ page }) => {
  await page.goto('/login')
  await shot(page, 'start')
  await page.getByRole('button', { name: 'Try the demo' }).click()
  await expect(page.getByText('Demo with a pretend LHDN')).toBeVisible()
  await expect(page.getByRole('link', { name: /INV/ })).toHaveCount(3)
  await page.getByRole('link', { name: 'New invoice' }).click()
  await page.getByLabel('Earlier buyers').selectOption({ label: 'Demo: LHDN loses the reply' })
  await page.getByLabel('Description').fill('Kuih')
  await page.getByLabel('Price (RM)').fill('5')
  await page.getByRole('button', { name: 'Send to LHDN' }).click()
  await expect(page.getByText('LHDN already had it, so not sent twice')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('status')).toHaveText('Valid', { timeout: 15_000 })
  await fits(page)
})

test('another company cannot open the invoice', async ({ page }) => {
  await login(page)
  await page.getByRole('link', { name: /Pembeli Tersilap/ }).click()
  await expect(page).toHaveURL(/invoices\//)
  const url = page.url()
  await page.context().clearCookies()
  await login(page, 'chong@rekaan.test')
  await page.goto(url)
  await expect(page.getByText('Not here')).toBeVisible()
})
