import { expect, type Locator, type Page, test } from '@playwright/test';

/** Fails if an overlay renders collapsed (the WebKit flex bugs we hit in the desktop app). */
async function expectFullSize(overlay: Locator) {
  await expect(overlay).toBeVisible();
  const box = await overlay.boundingBox();
  expect(box, 'overlay has a layout box').not.toBeNull();
  expect(box!.height, 'overlay is not collapsed').toBeGreaterThan(300);
  expect(box!.width).toBeGreaterThan(300);
}

async function expectInsideViewport(page: Page, overlay: Locator) {
  const box = (await overlay.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByRole('button', { name: /^\/help/ })).toBeVisible();
});

test('/help opens full size, centered, without dimmed backdrop', async ({ page }) => {
  await page.getByRole('button', { name: /^\/help/ }).click();
  const dialog = page.locator('dialog.help-dialog[open]');
  await expectFullSize(dialog);
  await expectInsideViewport(page, dialog);
  const backdrop = await dialog.evaluate(
    (el) => getComputedStyle(el, '::backdrop').backgroundColor
  );
  expect(backdrop).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  // results list actually renders rows
  expect(await dialog.locator('.help-results *').count()).toBeGreaterThan(5);
});

test('/char and /units open as dual side wings on wide viewports without covering input or closing on use', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.getByRole('button', { name: 'New sheet tab' }).click();
  const firstInput = page.locator('.expr-input').first();
  await expect(firstInput).toBeFocused();
  await firstInput.fill('sin 30');

  const card = page.locator('.calc-face-front');
  const cardBox = (await card.boundingBox())!;

  // Open /char -> detached left side wing
  await page.getByRole('button', { name: /^\/char/ }).click();
  const charPanel = page.locator('.calc-side-wing.char-panel');
  await expect(charPanel).toBeVisible();
  await expectInsideViewport(page, charPanel);
  const charBox = (await charPanel.boundingBox())!;
  expect(charBox.x + charBox.width).toBeLessThanOrEqual(cardBox.x - 6);
  expect((await charPanel.locator('.symbol-list').boundingBox())!.height).toBeGreaterThan(250);

  // Open /units while /char stays open -> detached right side wing
  await page.getByRole('button', { name: /^\/units/ }).click();
  const unitsPanel = page.locator('.calc-side-wing.units-panel');
  await expect(unitsPanel).toBeVisible();
  await expect(charPanel).toBeVisible();
  await expectInsideViewport(page, unitsPanel);
  const unitsBox = (await unitsPanel.boundingBox())!;
  expect(unitsBox.x).toBeGreaterThanOrEqual(cardBox.x + cardBox.width + 6);
  expect((await unitsPanel.locator('.symbol-list').boundingBox())!.height).toBeGreaterThan(250);

  // Clicking a symbol inserts at cursor and keeps both wings open
  await charPanel.locator('[data-tour-target="char-item-deg"]').click();
  await expect(firstInput).toHaveValue('sin 30°');
  await expect(page.locator('.result-chip').first()).toHaveText('0.5');
  await expect(charPanel).toBeVisible();
  await expect(unitsPanel).toBeVisible();

  // Typing in sheet keeps wings open; clicking a unit inserts with automatic spacing
  await firstInput.press('Enter');
  const secondInput = page.locator('.expr-input').nth(1);
  await secondInput.fill('200');
  await unitsPanel.getByRole('textbox', { name: 'Search units' }).fill('SEK');
  await unitsPanel.locator('.unit-insert-btn').first().click();
  await expect(secondInput).toHaveValue('200 SEK');
  await expect(unitsPanel).toBeVisible();

  // Escape inside /char closes /char and restores focus to the sheet
  await charPanel.getByRole('textbox', { name: 'Search symbols and operators' }).focus();
  await page.keyboard.press('Escape');
  await expect(charPanel).toBeHidden();
  await expect(unitsPanel).toBeVisible();

  // Close button on /units closes it cleanly
  await unitsPanel.getByRole('button', { name: 'Close units' }).click();
  await expect(unitsPanel).toBeHidden();
});

for (const [label, selector, closeLabel] of [
  ['/char', '.calc-bottom-tray.char-panel', 'Close symbols'],
  ['/units', '.calc-bottom-tray.units-panel', 'Close units'],
] as const) {
  test(`${label} docks as a non-covering bottom tray on narrow viewports`, async ({ page }) => {
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
    const tray = page.locator(selector);
    await expect(tray).toBeVisible();
    await expectInsideViewport(page, tray);
    const list = tray.locator('.symbol-list');
    expect((await list.boundingBox())!.height, 'list is not collapsed').toBeGreaterThan(130);
    await expect(tray.locator('.symbol-list-item').first()).toBeVisible();

    // Sheet remains visible and uncovered above the tray
    const sheetBox = (await page.locator('.sheet-scroller').boundingBox())!;
    const trayBox = (await tray.boundingBox())!;
    expect(sheetBox.height).toBeGreaterThan(150);
    expect(sheetBox.y + sheetBox.height).toBeLessThanOrEqual(trayBox.y + 1);

    // Typing in sheet keeps tray open
    const lastInput = page.locator('.expr-input').last();
    await lastInput.click();
    await lastInput.fill('42 + 8');
    await expect(tray).toBeVisible();

    const closeBtn = tray.getByRole('button', { name: closeLabel });
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();
    await expect(tray).toBeHidden();
  });
}

test('Tauri desktop runtime syncs side wing dimensions via set_side_wings_layout', async ({
  page,
}) => {
  const tauriPage = await page.context().newPage();
  await tauriPage.addInitScript(() => {
    const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
    (window as unknown as Record<string, unknown>).__WING_CALLS__ = calls;
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        calls.push({ cmd, args });
        if (cmd === 'set_side_wings_layout') {
          await new Promise((r) => setTimeout(r, 35));
          return { fits: true };
        }
        return null;
      },
    };
  });
  await tauriPage.setViewportSize({ width: 1100, height: 640 });
  await tauriPage.goto('/app');

  await tauriPage.getByRole('button', { name: /^\/char/ }).click();
  // Never flashes a bottom tray while set_side_wings_layout is in flight
  await expect(tauriPage.locator('.calc-bottom-tray-host.is-open')).toHaveCount(0);
  await expect(tauriPage.locator('.calc-wing-host-left.is-open')).toBeVisible();

  await tauriPage.getByRole('button', { name: /^\/units/ }).click();
  // Opening /units keeps the already-open /char wing mounted without hiding it
  await expect(tauriPage.locator('.calc-wing-host-left.is-open')).toBeVisible();
  await expect(tauriPage.locator('.calc-bottom-tray-host.is-open')).toHaveCount(0);
  await expect(tauriPage.locator('.calc-wing-host-right.is-open')).toBeVisible();

  // Flipping to Settings tucks wings back to 0/0
  await tauriPage.locator('[data-tour-target="settings-btn"]').click();

  await expect
    .poll(async () =>
      tauriPage.evaluate(() =>
        (
          (
            window as unknown as Record<
              string,
              Array<{ cmd: string; args: Record<string, unknown> }>
            >
          ).__WING_CALLS__ ?? []
        )
          .filter((c) => c.cmd === 'set_side_wings_layout')
          .map((c) => c.args)
      )
    )
    .toEqual([
      { leftWidth: 250, rightWidth: 0 },
      { leftWidth: 250, rightWidth: 278 },
      { leftWidth: 0, rightWidth: 0 },
    ]);

  await tauriPage.close();
});

test('macOS Tauri fixed-canvas keeps main sheet completely stationary across wing toggles', async ({
  page,
}) => {
  const fixedPage = await page.context().newPage();
  await fixedPage.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__ONC_MACOS_FIXED_CANVAS__ = true;
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      invoke: async (cmd: string) => {
        if (cmd === 'set_side_wings_layout') {
          return { fits: true };
        }
        return null;
      },
    };
  });
  await fixedPage.setViewportSize({ width: 1018, height: 640 });
  await fixedPage.goto('/app');

  const measureMain = () =>
    fixedPage.locator('.calc-perspective').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), width: Math.round(r.width) };
    });

  expect(await measureMain()).toEqual({ x: 250, width: 490 });

  await fixedPage.getByRole('button', { name: /^\/char/ }).click();
  await expect(fixedPage.locator('.char-panel')).toBeVisible();
  expect(await measureMain()).toEqual({ x: 250, width: 490 });

  await fixedPage.getByRole('button', { name: /^\/units/ }).click();
  await expect(fixedPage.locator('.units-panel')).toBeVisible();
  expect(await measureMain()).toEqual({ x: 250, width: 490 });

  await fixedPage.getByRole('button', { name: /^\/char/ }).click();
  await expect(fixedPage.locator('.char-panel')).toBeHidden();
  expect(await measureMain()).toEqual({ x: 250, width: 490 });

  await fixedPage.close();
});

test('tab close × is rendered inside the tab pill and closes the tab', async ({ page }) => {
  await page.getByRole('button', { name: 'New sheet tab' }).click();
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveCount(2);

  const selectedTab = page.locator('.tab-btn[aria-selected="true"]');
  const closeBtn = page.locator('.tab-pill:has(> .tab-btn[aria-selected="true"]) > .tab-close-btn');
  await expect(closeBtn).toBeVisible();

  const tabBox = (await selectedTab.boundingBox())!;
  const closeBox = (await closeBtn.boundingBox())!;
  // Close button sits inside the tab pill bounds rather than outside it
  expect(closeBox.x).toBeGreaterThanOrEqual(tabBox.x);
  expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(tabBox.x + tabBox.width);
  expect(closeBox.y).toBeGreaterThanOrEqual(tabBox.y);
  expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(tabBox.y + tabBox.height);

  await closeBtn.click();
  await expect(tabs).toHaveCount(1);
});

test('settings currency picker changes default currency and auto-converts bare currencies', async ({
  page,
}) => {
  // Type 30EUR in a fresh tab (factory default currency is USD); auto-spaces to "30 EUR"
  await page.getByRole('button', { name: 'New sheet tab' }).click();
  const firstInput = page.locator('.expr-input').first();
  await expect(firstInput).toBeFocused();
  await firstInput.fill('30EUR');
  await expect(firstInput).toHaveValue('30 EUR');
  const firstResult = page.locator('.result-chip').first();
  await expect(firstResult).toContainText('$');

  // Switch default currency to SEK via Settings currency picker
  await page.locator('[data-tour-target="settings-btn"]').click();
  await page.locator('#currency-browser').click();
  const pop = page.locator('.currency-browser-popover:popover-open');
  await expect(pop).toBeVisible();
  expect((await pop.locator('.symbol-list').boundingBox())!.height).toBeGreaterThan(100);
  await expect(pop.locator('.symbol-list-item').first()).toContainText('USD');

  await pop.getByRole('button', { name: /Swedish Krona/i }).click();
  await expect(pop).toBeHidden();
  await expect(page.locator('#currency-browser')).toContainText('SEK');

  await page.locator('[data-tour-target="settings-back"]').click();
  await expect(firstResult).toContainText('SEK');
});

test('uses IBM Plex Mono medium, shows pixel size tooltips on S/M/L hover, and toggles weight & depth', async ({
  page,
}) => {
  const exprInput = page.locator('.calc-row:not(.is-heading-row) .expr-input').first();
  const exprHighlight = page
    .locator('.calc-row:not(.is-heading-row) .expr-highlight-layer')
    .first();
  const exprFont = await exprInput.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { family: cs.fontFamily, weight: cs.fontWeight };
  });
  expect(exprFont.family).toContain('IBM Plex Mono');
  expect(Number(exprFont.weight)).toBe(500);

  await page.locator('[data-tour-target="settings-btn"]').click();
  const sizeGroup = page.getByRole('radiogroup', { name: 'Editor text size' });
  const smBtn = sizeGroup.getByRole('radio', { name: /S \(12\.5px\)/ });
  const mdBtn = sizeGroup.getByRole('radio', { name: /M \(14px\)/ });
  const lgBtn = sizeGroup.getByRole('radio', { name: /L \(16px\)/ });

  await expect(smBtn).toHaveAttribute('data-px-tip', '12.5px');
  await expect(mdBtn).toHaveAttribute('data-px-tip', '14px');
  await expect(lgBtn).toHaveAttribute('data-px-tip', '16px');

  await mdBtn.hover();
  await expect
    .poll(async () => mdBtn.evaluate((el) => Number(getComputedStyle(el, '::after').opacity)))
    .toBeGreaterThan(0.9);

  // Default is thick (500) + smooth/depth on, so single-option Thin & Flat toggles start unpressed
  const thinBtn = page.getByRole('button', { name: /Thin font weight/i });
  const flatBtn = page.getByRole('button', { name: /Flat font rendering/i });
  await expect(thinBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(flatBtn).toHaveAttribute('aria-pressed', 'false');

  // Verify S/M/L, Thin, and Flat all sit on one horizontal row
  const sizeBox = (await sizeGroup.boundingBox())!;
  const thinBox = (await thinBtn.boundingBox())!;
  const flatBox = (await flatBtn.boundingBox())!;
  expect(Math.abs(sizeBox.y - thinBox.y)).toBeLessThan(2);
  expect(Math.abs(thinBox.y - flatBox.y)).toBeLessThan(2);

  await thinBtn.click();
  await flatBtn.click();
  await expect(thinBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(flatBtn).toHaveAttribute('aria-pressed', 'true');

  await page.locator('[data-tour-target="settings-back"]').click();
  expect(Number(await exprInput.evaluate((el) => getComputedStyle(el).fontWeight))).toBe(400);
  expect(await exprHighlight.evaluate((el) => getComputedStyle(el).textShadow)).toBe('none');
});

test('row answer copy icon appears only on answer hover without shifting the answer', async ({
  page,
}) => {
  const row = page.locator('.calc-row:has(.result-chip)').first();
  const expr = row.locator('.expr-input');
  const chip = row.locator('.result-chip');
  const copyBtn = row.locator('.copy-mini-btn');

  await expect(chip).toBeVisible();
  const initialBox = (await chip.boundingBox())!;

  // Hovering the expression input on the left should not reveal copy icon or move the answer
  await expr.hover();
  expect(await copyBtn.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(0);
  const afterExprHoverBox = (await chip.boundingBox())!;
  expect(Math.abs(afterExprHoverBox.x - initialBox.x)).toBeLessThan(0.5);

  // Hovering the answer reveals the copy icon without shifting the answer position
  await chip.hover();
  await expect
    .poll(async () => copyBtn.evaluate((el) => Number(getComputedStyle(el).opacity)))
    .toBeGreaterThan(0.9);
  const afterAnswerHoverBox = (await chip.boundingBox())!;
  expect(Math.abs(afterAnswerHoverBox.x - initialBox.x)).toBeLessThan(0.5);
});

test('long input wraps to new lines left of answers and header/footer stay seamless with scroll fade', async ({
  page,
}) => {
  const header = page.locator('.calc-header');
  const tabPill = page.locator('.tab-pill').first();
  const sheet = page.locator('.sheet-scroller');
  const footer = page.locator('.calc-face-front .calc-footer');

  const headerBox = (await header.boundingBox())!;
  const tabBox = (await tabPill.boundingBox())!;
  const sheetBox = (await sheet.boundingBox())!;
  const footerBox = (await footer.boundingBox())!;

  // Tab pill keeps vertical clearance above the sheet, with borderless seamless header/footer
  expect(tabBox.y + tabBox.height).toBeLessThanOrEqual(headerBox.y + headerBox.height - 5);
  expect(sheetBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);
  expect(footerBox.y).toBeGreaterThanOrEqual(sheetBox.y + sheetBox.height - 1);

  expect(parseFloat(await header.evaluate((el) => getComputedStyle(el).borderBottomWidth))).toBe(0);
  expect(parseFloat(await footer.evaluate((el) => getComputedStyle(el).borderTopWidth))).toBe(0);

  // Fill a long string into the last row and verify it wraps vertically without entering the answer column
  const lastRow = page.locator('.calc-row').last();
  const lastInput = lastRow.locator('.expr-input');
  const highlightLayer = lastRow.locator('.expr-highlight-layer');
  await lastInput.fill('aasf asjasdjf kasdjf sakjdlkfjasl kdjflaskdj ksjsak extra text');

  const exprCell = lastRow.locator('.expr-cell');
  const exprBox = (await exprCell.boundingBox())!;
  const inputBox = (await lastInput.boundingBox())!;
  const highlightBox = (await highlightLayer.boundingBox())!;
  const resultColBox = (await page
    .locator('.calc-row:has(.result-chip) .result-cell')
    .first()
    .boundingBox())!;

  const firstChip = page.locator('.result-chip').first();
  await expect(firstChip).toHaveText('255');
  const firstChipOverflow = await firstChip
    .locator('.result-value-text')
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(firstChipOverflow).toBeLessThanOrEqual(1);

  expect(inputBox.x + inputBox.width).toBeLessThan(resultColBox.x);
  expect(exprBox.x + exprBox.width).toBeLessThanOrEqual(resultColBox.x + 0.5);
  expect(exprBox.height).toBeGreaterThan(40);
  expect(Math.abs(inputBox.height - highlightBox.height)).toBeLessThan(1.5);
});

test('shows ans badge only when an answer is clicked and referenced, and holds ref across row inserts/deletes', async ({
  page,
}) => {
  // Starter sheet shows no automatic unreferenced ans badge
  await expect(page.locator('.var-badge')).toHaveCount(0);

  // Open a fresh tab and add two rows
  await page.getByRole('button', { name: 'New sheet tab' }).click();
  const row0Input = page.locator('.expr-input').nth(0);
  await expect(row0Input).toBeFocused();
  await row0Input.fill('100');
  await row0Input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
  await row0Input.press('Enter');

  // Click Row 1's answer (`100`) while cursor is on Row 2 -> binds `ans1` and shows badge
  await expect(page.locator('.var-badge')).toHaveCount(0);
  await page.locator('.calc-row').nth(0).locator('.result-chip').click();
  await expect(page.locator('.expr-input').nth(1)).toHaveValue('ans1');
  await expect(page.locator('.calc-row').nth(0).locator('.var-badge')).toHaveText('ans1');
  await expect(page.locator('.calc-row').nth(1).locator('.result-chip')).toHaveText('100');

  // Insert a row BEFORE `100` (Enter at position 0 of Row 1) and add a number there
  const refSourceInput = page.locator('.expr-input').nth(0);
  await refSourceInput.focus();
  await refSourceInput.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await refSourceInput.press('Enter');
  await page.locator('.expr-input').nth(0).fill('999');

  // Insert a row BETWEEN `100` (now index 1) and `ans1` (now index 2)
  const movedSourceInput = page.locator('.expr-input').nth(1);
  await movedSourceInput.focus();
  await movedSourceInput.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
  await movedSourceInput.press('Enter');
  await page.locator('.expr-input').nth(2).fill('555');

  // Reference (`ans1` now at index 3) MUST still evaluate to `100` (not 555 or 999) and badge stays on `100`
  await expect(page.locator('.calc-row').nth(1).locator('.var-badge')).toHaveText('ans1');
  await expect(page.locator('.calc-row').nth(3).locator('.result-chip')).toHaveText('100');

  // Clicking a second answer right after `ans1` auto-inserts ` + ans2` and evaluates the sum (`100 + 555 = 655`)
  await page.locator('.calc-row').nth(3).locator('.expr-input').click();
  await page.locator('.calc-row').nth(2).locator('.result-chip').click();
  await expect(page.locator('.expr-input').nth(3)).toHaveValue('ans1 + ans2');
  await expect(page.locator('.calc-row').nth(3).locator('.result-chip')).toHaveText('655');

  // Removing the references clears the badges cleanly
  await page.locator('.expr-input').nth(3).fill('');
  await expect(page.locator('.var-badge')).toHaveCount(0);
});

test('draggable hairline resizes answer column and compacts huge answers while copying exact value', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'New sheet tab' }).click();
  const firstInput = page.locator('.expr-input').first();
  await expect(firstInput).toBeFocused();
  await firstInput.fill('200000000000 * 1.124 + 0.93');

  const divider = page.locator('.sheet-col-divider');
  await expect(divider).toBeVisible();

  // Hairline is proximity hover-only: stays hidden over the left expression area, appears near the vertical line
  const initDivBox = (await divider.boundingBox())!;
  const divCenterX = initDivBox.x + initDivBox.width / 2;
  const divMidY = initDivBox.y + 80;
  await page.mouse.move(40, divMidY);
  await expect
    .poll(async () => divider.evaluate((el) => Number(getComputedStyle(el, '::after').opacity)))
    .toBeLessThan(0.05);
  await page.mouse.move(divCenterX - 16, divMidY);
  await expect
    .poll(async () => divider.evaluate((el) => Number(getComputedStyle(el, '::after').opacity)))
    .toBeGreaterThan(0.9);
  await page.mouse.move(40, divMidY);
  await expect
    .poll(async () => divider.evaluate((el) => Number(getComputedStyle(el, '::after').opacity)))
    .toBeLessThan(0.05);

  const chip = page.locator('.result-chip').first();
  const copyBtn = page.locator('.copy-mini-btn').first();

  // Hovering directly over the answer chip keeps the vertical hairline hidden
  await chip.hover();
  await expect
    .poll(async () => divider.evaluate((el) => Number(getComputedStyle(el, '::after').opacity)))
    .toBeLessThan(0.05);

  // Huge number visually compacts (`224.8B`) while exact value stays in tooltip and copy aria-label
  await expect(chip).toContainText('224.8B');
  await expect(chip).toHaveAttribute('data-exact-tip', '224 800 000 000.93');
  await expect(copyBtn).toHaveAttribute('aria-label', 'Copy 224 800 000 000.93');

  // Drag the hairline left to widen the answer column -> full unrounded number expands automatically
  const divBox = (await divider.boundingBox())!;
  const beforeResultWidth = (await page.locator('.result-cell').first().boundingBox())!.width;
  await page.mouse.move(divBox.x + divBox.width / 2, divBox.y + 80);
  await page.mouse.down();
  await page.mouse.move(divBox.x - 100, divBox.y + 80, { steps: 6 });
  await page.mouse.up();

  const afterResultWidth = (await page.locator('.result-cell').first().boundingBox())!.width;
  expect(afterResultWidth).toBeGreaterThan(beforeResultWidth + 40);
  await expect(chip).toHaveText('224 800 000 000.93');

  // Verify exact 0px alignment between vertical divider and result column + zero overlap when dragged to min width
  await firstInput.press('Enter');
  await chip.click();
  const wideDivBox = (await divider.boundingBox())!;
  await page.mouse.move(wideDivBox.x + wideDivBox.width / 2, wideDivBox.y + 80);
  await page.mouse.down();
  await page.mouse.move(wideDivBox.x + 260, wideDivBox.y + 80, { steps: 8 });
  await page.mouse.up();

  const narrowMetrics = await page.evaluate(() => {
    const d = document.querySelector('.sheet-col-divider')!.getBoundingClientRect();
    const r = document.querySelector('.result-cell')!.getBoundingClientRect();
    const g = document.querySelector('.result-group')!.getBoundingClientRect();
    const divCenterX = d.x + d.width / 2;
    return { alignErr: Math.abs(r.left - divCenterX), gapFromDiv: g.left - divCenterX };
  });
  expect(narrowMetrics.alignErr).toBeLessThan(1);
  expect(narrowMetrics.gapFromDiv).toBeGreaterThanOrEqual(11);

  // Double-click hairline resets it back to default ratio
  const movedDivBox = (await divider.boundingBox())!;
  await page.mouse.dblclick(movedDivBox.x + movedDivBox.width / 2, movedDivBox.y + 80);
  const resetResultWidth = (await page.locator('.result-cell').first().boundingBox())!.width;
  expect(Math.abs(resetResultWidth - beforeResultWidth)).toBeLessThan(6);
});

test('menu bar icon toggle is desktop-only, defaults On, and syncs visibility to Tauri', async ({
  page,
}) => {
  // Hidden on web settings
  await page.locator('[data-tour-target="settings-btn"]').click();
  await expect(page.getByRole('radiogroup', { name: 'Show menu bar icon' })).toHaveCount(0);

  // Visible in Tauri desktop runtime, defaults On, and calls set_menu_bar_icon_visible
  const tauriPage = await page.context().newPage();
  await tauriPage.addInitScript(() => {
    const calls: Array<{ cmd: string; args: unknown }> = [];
    (window as unknown as Record<string, unknown>).__MENU_BAR_CALLS__ = calls;
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      invoke: async (cmd: string, args: unknown) => {
        calls.push({ cmd, args });
        return null;
      },
    };
  });
  await tauriPage.goto('/app');
  await tauriPage.locator('[data-tour-target="settings-btn"]').click();

  const group = tauriPage.getByRole('radiogroup', { name: 'Show menu bar icon' });
  const onBtn = group.getByRole('radio', { name: 'On' });
  const offBtn = group.getByRole('radio', { name: 'Off' });
  await expect(onBtn).toHaveAttribute('aria-checked', 'true');
  await expect(offBtn).toHaveAttribute('aria-checked', 'false');

  await offBtn.click();
  await expect(offBtn).toHaveAttribute('aria-checked', 'true');
  await expect
    .poll(async () =>
      tauriPage.evaluate(() =>
        (
          (window as unknown as Record<string, Array<{ cmd: string; args: { visible?: boolean } }>>)
            .__MENU_BAR_CALLS__ ?? []
        )
          .filter((c) => c.cmd === 'set_menu_bar_icon_visible')
          .map((c) => c.args.visible)
      )
    )
    .toEqual([true, false]);

  await onBtn.click();
  await expect(onBtn).toHaveAttribute('aria-checked', 'true');
  await expect
    .poll(async () =>
      tauriPage.evaluate(() =>
        (
          (window as unknown as Record<string, Array<{ cmd: string; args: { visible?: boolean } }>>)
            .__MENU_BAR_CALLS__ ?? []
        )
          .filter((c) => c.cmd === 'set_menu_bar_icon_visible')
          .map((c) => c.args.visible)
      )
    )
    .toEqual([true, false, true]);

  await tauriPage.close();
});

test('/help and /units category strips never fade prematurely on left and keep full unclipped pill height', async ({
  page,
}) => {
  // 1. /help topics bar
  await page.getByRole('button', { name: /^\/help/ }).click();
  const helpBar = page.locator('dialog.help-dialog[open] .help-topics-bar');
  await expect(helpBar).toBeVisible();
  await expect(helpBar).not.toHaveClass(/more-start/);
  await expect(helpBar).toHaveClass(/more-end/);
  expect(
    await helpBar.evaluate((el) => getComputedStyle(el).getPropertyValue('--fade-start').trim())
  ).toBe('0px');

  await helpBar.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(helpBar).toHaveClass(/more-start/);
  await expect(helpBar).not.toHaveClass(/more-end/);
  await page.keyboard.press('Escape');

  // 2. /units topics bar (first "All" chip and last "Currencies" chip unclipped + directional fades)
  await page.getByRole('button', { name: /^\/units/ }).click();
  const unitsBar = page.locator('.units-panel .units-topics-bar');
  await expect(unitsBar).toBeVisible();
  await expect(unitsBar).not.toHaveClass(/more-start/);
  await expect(unitsBar).toHaveClass(/more-end/);
  expect(
    await unitsBar.evaluate((el) => getComputedStyle(el).getPropertyValue('--fade-start').trim())
  ).toBe('0px');

  const barBox = (await unitsBar.boundingBox())!;
  const allChip = unitsBar.locator('.topic-chip', { hasText: 'All' });
  const allBox = (await allChip.boundingBox())!;
  expect(allBox.height).toBeGreaterThanOrEqual(24);
  expect(barBox.height).toBeGreaterThanOrEqual(allBox.height + 10);
  expect(allBox.y).toBeGreaterThanOrEqual(barBox.y + 4);
  expect(allBox.y + allBox.height).toBeLessThanOrEqual(barBox.y + barBox.height - 4);

  const currenciesChip = unitsBar.locator('.topic-chip', { hasText: 'Currencies' });
  await currenciesChip.click();
  await unitsBar.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(unitsBar).toHaveClass(/more-start/);
  await expect(unitsBar).not.toHaveClass(/more-end/);

  const currBox = (await currenciesChip.boundingBox())!;
  expect(currBox.height).toBeGreaterThanOrEqual(24);
  expect(currBox.y).toBeGreaterThanOrEqual(barBox.y + 4);
  expect(currBox.y + currBox.height).toBeLessThanOrEqual(barBox.y + barBox.height - 4);
  await page.getByRole('button', { name: 'Close units' }).click();
});

test('Escape closes Settings currency picker popover without flipping out of Settings', async ({
  page,
}) => {
  await page.locator('[data-tour-target="settings-btn"]').click();
  await page.locator('#currency-browser').click();
  const pop = page.locator('.currency-browser-popover:popover-open');
  await expect(pop).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  // Settings back face remains open until Escape is pressed a second time
  await expect(page.locator('.calc-flipper.is-flipped')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.calc-flipper.is-flipped')).toHaveCount(0);
});

test('desktop updater checks on Settings open, swaps version pill on hover, and opens release link before updating', async ({
  context,
}) => {
  const tauriPage = await context.newPage();
  await tauriPage.addInitScript(() => {
    const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
    let checkCount = 0;
    (window as unknown as Record<string, unknown>).__UPDATER_CALLS__ = calls;
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        calls.push({ cmd, args });
        if (cmd === 'plugin:app|version') return '1.3.1';
        if (cmd === 'plugin:updater|check') {
          checkCount += 1;
          // 1st check (startup) & 2nd check (opening Settings): up to date
          // 3rd check (manual click): returns update v1.3.2
          if (checkCount >= 3) {
            return {
              rid: 42,
              currentVersion: '1.3.1',
              version: '1.3.2',
              date: '2026-12-10T09:00:00Z',
              body: 'Fixes',
              rawJson: {},
            };
          }
          return null;
        }
        return null;
      },
      transformCallback: () => 0,
    };
  });

  await tauriPage.goto('/app');
  await tauriPage.waitForTimeout(1_850); // wait for startup check

  // Opening Settings triggers an automatic check and renders "Latest version · checked just now"
  await tauriPage.locator('[data-tour-target="settings-btn"]').click();
  await expect(tauriPage.locator('.version-setting-desc')).toContainText(
    'Latest version · checked just now'
  );

  // Single-pill hover swaps v1.3.1 -> Check for update in place
  const pill = tauriPage.locator('.version-pill-btn');
  await expect(pill.locator('.version-pill-ver')).toBeVisible();
  await expect(pill.locator('.version-pill-ver')).toHaveText('v1.3.1');
  await expect(pill.locator('.version-pill-action')).toBeHidden();

  await pill.hover();
  await expect(pill.locator('.version-pill-ver')).toBeHidden();
  await expect(pill.locator('.version-pill-action')).toBeVisible();
  await expect(pill.locator('.version-pill-action')).toHaveText('Check for update');

  // Manual click finds v1.3.2 -> shows "v1.3.2 available · on v1.3.1 · View release ↗" + single Update button
  await pill.click();
  await expect(tauriPage.locator('.version-setting-desc')).toContainText('v1.3.2 available');
  await expect(tauriPage.locator('.version-setting-desc')).toContainText('on v1.3.1');
  const releaseBtn = tauriPage.getByRole('button', { name: /View release/i });
  await expect(releaseBtn).toBeVisible();
  await expect(tauriPage.locator('.version-update-btn')).toBeVisible();

  await releaseBtn.click();
  await expect
    .poll(async () =>
      tauriPage.evaluate(() =>
        (
          (
            window as unknown as Record<
              string,
              Array<{ cmd: string; args: Record<string, unknown> }>
            >
          ).__UPDATER_CALLS__ ?? []
        ).filter((c) => c.cmd === 'open_release_page')
      )
    )
    .toEqual([{ cmd: 'open_release_page', args: { version: '1.3.2' } }]);

  // Flipping back shows pulsing titlebar icon, which flips to Settings (does NOT immediately install)
  await tauriPage.locator('.flip-back-btn').click();
  const titlebarUpdateBtn = tauriPage.locator('.update-alert-btn');
  await expect(titlebarUpdateBtn).toBeVisible();
  await titlebarUpdateBtn.click();
  await expect(tauriPage.locator('.calc-flipper.is-flipped')).toBeVisible();

  await tauriPage.close();
});

test('opens scrolled to bottom on long sheets and keeps multi-line hyphenated rows non-overlapping', async ({
  context,
}) => {
  const longPage = await context.newPage();
  await longPage.setViewportSize({ width: 490, height: 640 });

  const seededRows = [
    { id: 'r-1', text: '# Long Sheet' },
    ...Array.from({ length: 24 }, (_, idx) => ({
      id: `r-fill-${idx}`,
      text: `${idx + 1} * 10`,
    })),
    {
      id: 'r-hyphen-3line',
      text: '123456789012345678901234-12345678901234567890-1234567890123',
    },
    {
      id: 'r-video-expr',
      text: 'ans + ans3 +ans2 23 +234+5445+2456+3456+3456-3422+48467 602.93',
    },
    { id: 'r-last', text: '999 + 1' },
  ];

  await longPage.addInitScript((rows) => {
    localStorage.setItem(
      'onc-tabs-v1',
      JSON.stringify([
        {
          id: 'tab-long',
          shortCode: '#k4m',
          isCustomTitle: false,
          title: 'Long Sheet',
          nextAutoVarIndex: 4,
          rows,
        },
      ])
    );
    localStorage.setItem('onc-active-tab-v1', 'tab-long');
  }, seededRows);

  await longPage.goto('/app');
  await expect(longPage.locator('.calc-row')).toHaveCount(seededRows.length);

  // 1) Automatically scrolled to the bottom of the sheet on open
  await expect
    .poll(async () =>
      longPage.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>('.sheet-scroller');
        if (!scroller) return { ok: false, scrollTop: 0, gap: 999 };
        const gap = scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight);
        return { ok: scroller.scrollTop > 0 && gap <= 4, scrollTop: scroller.scrollTop, gap };
      })
    )
    .toMatchObject({ ok: true });

  // 2) Multi-line hyphenated rows expand cleanly with zero overlap and zero internal textarea scroll
  const geometry = await longPage.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('.calc-row')];
    const overlaps: Array<{ index: number; prevBottom: number; nextTop: number }> = [];
    for (let i = 0; i < rows.length - 1; i++) {
      const a = rows[i].getBoundingClientRect();
      const b = rows[i + 1].getBoundingClientRect();
      if (a.bottom > b.top + 0.5) {
        overlaps.push({ index: i, prevBottom: a.bottom, nextTop: b.top });
      }
    }
    const checkRow = (idx: number) => {
      const row = rows[idx];
      const cell = row.querySelector<HTMLElement>('.expr-cell')!;
      const ta = row.querySelector<HTMLTextAreaElement>('.expr-input')!;
      return {
        rowH: Math.round(row.getBoundingClientRect().height),
        cellH: Math.round(cell.getBoundingClientRect().height),
        taScrollH: ta.scrollHeight,
        taScrollTop: ta.scrollTop,
      };
    };
    return {
      overlaps,
      hyphenRow: checkRow(rows.length - 3),
      videoRow: checkRow(rows.length - 2),
    };
  });

  expect(geometry.overlaps).toEqual([]);
  expect(geometry.hyphenRow.rowH).toBeGreaterThan(45);
  expect(geometry.hyphenRow.cellH).toBeGreaterThanOrEqual(geometry.hyphenRow.taScrollH - 1);
  expect(geometry.hyphenRow.taScrollTop).toBe(0);
  expect(geometry.videoRow.rowH).toBeGreaterThan(45);
  expect(geometry.videoRow.cellH).toBeGreaterThanOrEqual(geometry.videoRow.taScrollH - 1);
  expect(geometry.videoRow.taScrollTop).toBe(0);

  // 3) Shortening a multi-line row back to a single line shrinks its height cleanly
  const hyphenInput = longPage
    .locator('.calc-row')
    .nth(seededRows.length - 3)
    .locator('.expr-input');
  await hyphenInput.fill('42');
  await expect
    .poll(async () => {
      const box = await longPage
        .locator('.calc-row')
        .nth(seededRows.length - 3)
        .boundingBox();
      return box?.height ?? 999;
    })
    .toBeLessThan(36);

  await longPage.close();
});

test('landing page always resets to default dark theme and only /app persists localStorage', async ({
  browser,
}) => {
  const freshContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const landingPage = await freshContext.newPage();

  // 1) Clean visit to `/` opens in default dark calculator theme (light page) and writes zero localStorage keys
  await landingPage.goto('/');
  await expect(landingPage.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'dark');
  await expect(landingPage.locator('.landing-page')).toHaveAttribute('data-page-theme', 'light');
  expect(await landingPage.evaluate(() => localStorage.length)).toBe(0);

  // Under-calculator controls: quiet icon + hover tooltip while playing, inline label when paused, and "Use in app mode" link
  await expect(landingPage.getByRole('link', { name: 'Use in app mode' })).toBeVisible();
  const pauseBtn = landingPage.getByRole('button', { name: 'Pause tutorial' });
  await expect(pauseBtn).toHaveClass(/is-icon-only/);
  await expect(pauseBtn.locator('.calc-under-tooltip')).toHaveText('Pause tutorial');
  await pauseBtn.click();
  await expect(
    landingPage.getByRole('button', { name: 'Play tutorial' }).locator('.calc-under-label')
  ).toHaveText('Play tutorial');

  // Toggling theme on `/` switches live UI without saving to localStorage; reloading resets to default dark
  await landingPage.locator('.page-theme-toggle').click();
  await expect(landingPage.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'light');
  await expect(landingPage.locator('.landing-page')).toHaveAttribute('data-page-theme', 'dark');
  expect(await landingPage.evaluate(() => localStorage.length)).toBe(0);

  await landingPage.reload();
  await expect(landingPage.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'dark');
  await expect(landingPage.locator('.landing-page')).toHaveAttribute('data-page-theme', 'light');
  expect(await landingPage.evaluate(() => localStorage.length)).toBe(0);

  // 2) `/app` persists tabs and theme across reloads, while `/` stays isolated in default dark theme
  await landingPage.goto('/app');
  await expect(landingPage.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'dark');
  await landingPage.getByRole('button', { name: 'New sheet tab' }).click();
  await landingPage.locator('.expr-input').first().fill('# Saved App Sheet');
  await landingPage.locator('[data-tour-target="settings-btn"]').click();
  await landingPage.locator('[data-tour-target="settings-theme-light"]').click();
  await landingPage.locator('[data-tour-target="settings-back"]').click();

  await landingPage.reload();
  await expect(landingPage.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'light');
  await expect(landingPage.locator('.tab-pill', { hasText: 'Saved App Sheet' })).toBeVisible();

  // Visiting `/` ignores `/app`'s saved theme & tabs and does NOT overwrite them
  await landingPage.goto('/');
  await expect(landingPage.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'dark');
  await expect(landingPage.locator('.landing-page')).toHaveAttribute('data-page-theme', 'light');
  await expect(landingPage.locator('.tab-pill', { hasText: 'Saved App Sheet' })).toHaveCount(0);

  // Returning to `/app` still restores the saved session & light theme
  await landingPage.goto('/app');
  await expect(landingPage.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'light');
  await expect(landingPage.locator('.tab-pill', { hasText: 'Saved App Sheet' })).toBeVisible();

  await freshContext.close();
});

test('Accessibility Mode (AA) works across Light & Dark, persists on /app, and enlarges targets to >= 24px', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();

  await page.goto('/app');
  await expect(page.locator('.app-stage')).toHaveAttribute('data-a11y', 'off');

  // Flip to Settings and enable AA mode in Dark theme
  await page.locator('[data-tour-target="settings-btn"]').click();
  await expect(page.locator('[data-tour-target="settings-back"]')).toBeFocused();

  // Currency Sync button gives tactile .is-checking feedback ("Syncing…") and updates status
  const syncBtn = page.locator('.fx-sync-btn');
  await expect(syncBtn).toHaveText('Sync');
  await syncBtn.click();
  await expect(syncBtn).toHaveClass(/is-checking/);
  await expect(syncBtn).toHaveText('Syncing…');
  await expect(page.locator('.fx-setting-desc')).toContainText('Syncing FX rates…');
  await expect(syncBtn).toHaveText('Sync');
  await expect(page.locator('.fx-setting-desc')).toContainText('checked just now');

  const aaToggle = page.locator('[data-tour-target="settings-a11y-toggle"]');
  await expect(aaToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(aaToggle.locator('svg[aria-hidden="true"]')).toBeVisible();
  await expect(aaToggle).toHaveText('AA');
  await aaToggle.hover();
  const aaTipPlacement = await aaToggle.evaluate((el) => {
    const cs = getComputedStyle(el, '::after');
    const bodyRect = el.closest('.settings-body')!.getBoundingClientRect();
    const btnRect = el.getBoundingClientRect();
    return {
      top: parseFloat(cs.top),
      bottom: cs.bottom,
      btnBottomInBody: btnRect.bottom - bodyRect.top,
      bodyHeight: bodyRect.height,
    };
  });
  expect(aaTipPlacement.top).toBeGreaterThan(0);
  expect(aaTipPlacement.btnBottomInBody + 28).toBeLessThan(aaTipPlacement.bodyHeight);
  await aaToggle.click();
  await expect(aaToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.app-stage')).toHaveAttribute('data-a11y', 'on');
  await expect(page.locator('.landing-page')).toHaveAttribute('data-a11y', 'on');

  // Switch to Light theme while AA remains on
  await page.locator('[data-tour-target="settings-theme-light"]').click();
  await expect(page.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'light');
  await expect(page.locator('.app-stage')).toHaveAttribute('data-a11y', 'on');

  // Flip back restores focus to settings button
  await page.locator('[data-tour-target="settings-back"]').click();
  await expect(page.locator('[data-tour-target="settings-btn"]')).toBeFocused();

  // Reload /app and verify AA mode persisted
  await page.reload();
  await expect(page.locator('.app-stage')).toHaveAttribute('data-a11y', 'on');
  await expect(page.locator('.app-stage')).toHaveAttribute('data-calc-resolved', 'light');

  // Verify >= 24x24px targets in AA mode
  const tabPillBox = await page.locator('.tab-pill.is-selected').boundingBox();
  expect(tabPillBox!.height).toBeGreaterThanOrEqual(24);
  const copyBtnBox = await page.locator('.copy-mini-btn').first().boundingBox();
  expect(copyBtnBox!.width).toBeGreaterThanOrEqual(24);
  expect(copyBtnBox!.height).toBeGreaterThanOrEqual(24);

  // Exiting /app returns focus to "Use in app mode" and resets landing page data-a11y to off
  await page.getByRole('link', { name: 'Exit app mode' }).click();
  await expect(page.locator('.landing-page')).toHaveAttribute('data-a11y', 'off');
  await expect(page.getByRole('link', { name: 'Use in app mode' })).toBeFocused();

  await ctx.close();

  // First-start OS `prefers-contrast: more` auto-enables AA once, then respects manual off on reload
  const hcCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const hcPage = await hcCtx.newPage();
  await hcPage.addInitScript(() => {
    const orig = window.matchMedia.bind(window);
    window.matchMedia = ((q: string) => {
      if (q === '(prefers-contrast: more)') {
        return {
          matches: true,
          media: q,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as MediaQueryList;
      }
      return orig(q);
    }) as typeof window.matchMedia;
  });
  await hcPage.goto('/app');
  await expect(hcPage.locator('.app-stage')).toHaveAttribute('data-a11y', 'on');
  await hcPage.locator('[data-tour-target="settings-btn"]').click();
  await hcPage.locator('[data-tour-target="settings-a11y-toggle"]').click();
  await expect(hcPage.locator('.app-stage')).toHaveAttribute('data-a11y', 'off');
  await hcPage.reload();
  await expect(hcPage.locator('.app-stage')).toHaveAttribute('data-a11y', 'off');
  await hcCtx.close();
});

test('Keyboard accessibility: TabBar Home/End/F2/Delete, Shift+Tab ans insertion, and Privacy drawer Escape', async ({
  page,
}) => {
  await page.goto('/app');

  // 1) TabBar keyboard shortcuts (Home, End, F2, Delete)
  await page.getByRole('button', { name: 'New sheet tab' }).click();
  await expect(page.locator('.expr-input').first()).toBeFocused();
  const tabs = page.locator('[role="tab"]');
  await expect(tabs).toHaveCount(2);
  await tabs.nth(1).focus();
  await expect(tabs.nth(1)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(0)).toBeFocused();
  await page.keyboard.press('End');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('F2');
  await expect(page.locator('.tab-rename-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await tabs.nth(1).focus();
  await page.keyboard.press('Delete');
  await expect(tabs).toHaveCount(1);

  // 2) Shift+Tab from a lower row to an earlier result-chip preserves insertion target
  await page.getByRole('button', { name: 'New sheet tab' }).click();
  const row0 = page.locator('.expr-input').nth(0);
  await row0.fill('10 + 5');
  await row0.press('Enter');
  const row1 = page.locator('.expr-input').nth(1);
  await row1.fill('2 * ');
  // Shift+Tab backward from row1 across row0 preserves row1 as the insertion target for row0's result-chip
  await page.keyboard.press('Shift+Tab');
  const firstChip = page.locator('.result-chip').first();
  await firstChip.focus();
  await expect(firstChip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.expr-input').nth(1)).toHaveValue(/2 \* ans1/);

  // 3) Privacy drawer Escape closes and restores focus to Privacy button
  await page.goto('/');
  const privacyBtn = page.getByRole('button', { name: 'Privacy' });
  await privacyBtn.click();
  const closePrivacy = page.getByRole('button', { name: 'Close privacy details' });
  await expect(closePrivacy).toBeVisible();
  await closePrivacy.focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#footer-privacy-drawer')).toBeHidden();
  await expect(privacyBtn).toBeFocused();
});
