import { expect, test } from '@playwright/test';

async function seedSheet(page: import('@playwright/test').Page, lines: string[]) {
  await page.addInitScript((initialLines: string[]) => {
    window.localStorage.setItem(
      'onc-tabs-v1',
      JSON.stringify([
        {
          id: 'tab-sel-test',
          title: '#sel',
          shortCode: '#sel',
          isCustomTitle: false,
          nextAutoVarIndex: 1,
          rows: initialLines.map((text, idx) => ({ id: `r-${idx + 1}`, text })),
        },
      ])
    );
    window.localStorage.setItem('onc-active-tab-v1', 'tab-sel-test');
  }, lines);
  await page.goto('/app');
  await expect(page.locator('.calc-row')).toHaveCount(lines.length);
}

test('dragging across multiple rows highlights expressions + answers and copies Smart Hybrid formats', async ({
  page,
}) => {
  await seedSheet(page, ['40/35', '6974+2305', '150000+27027', '10 + 5']);

  const row1 = page.locator('.calc-row').nth(1).locator('.expr-input');
  const row3 = page.locator('.calc-row').nth(3).locator('.expr-input');
  const box1 = await row1.boundingBox();
  const box3 = await row3.boundingBox();
  if (!box1 || !box3) throw new Error('Expected row bounding boxes');

  // Drag downward from start of row 1 to end of row 3
  await page.mouse.move(box1.x + 2, box1.y + box1.height / 2);
  await page.mouse.down();
  await page.mouse.move(box3.x + box3.width - 4, box3.y + box3.height / 2, { steps: 10 });
  await page.mouse.up();

  await expect(page.locator('.sheet-pane')).toHaveClass(/has-multi-selection/);
  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(3);
  await expect(page.locator('.result-group.is-multi-selected')).toHaveCount(3);

  const expectedExternal = '6974+2305 = 9 279\n150000+27027 = 177 027\n10 + 5 = 15';
  const expectedInternal = '6974+2305\n150000+27027\n10 + 5';

  // Verify the hidden selection sink holds the formatted text with answers and is selected for native copy
  const sinkState = await page.evaluate(() => {
    const sink = document.querySelector<HTMLTextAreaElement>('.sheet-selection-sink');
    if (!sink) return null;
    return {
      isActive: document.activeElement === sink,
      value: sink.value,
      selStart: sink.selectionStart,
      selEnd: sink.selectionEnd,
    };
  });
  expect(sinkState).toEqual({
    isActive: true,
    value: expectedExternal,
    selStart: 0,
    selEnd: expectedExternal.length,
  });

  // Dispatching copy writes both external `expr = answer` and internal raw expressions
  const copied = await page.evaluate(() => {
    const sink = document.querySelector<HTMLTextAreaElement>('.sheet-selection-sink');
    if (!sink) throw new Error('Missing .sheet-selection-sink');
    const dt = new DataTransfer();
    const ev = new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true });
    sink.dispatchEvent(ev);
    return {
      plain: dt.getData('text/plain'),
      internal: dt.getData('application/x-onc-rows'),
    };
  });
  expect(copied.plain).toBe(expectedExternal);
  expect(copied.internal).toBe(expectedInternal);
  await expect(page.locator('.status-toast')).toHaveText('Copied 3 lines');
});

test('dragging upward from an existing single-row selection selects multiple rows without getting stuck', async ({
  page,
}) => {
  await seedSheet(page, ['6974+2305', '150000+27027', '25 EUR to sek']);

  const row0 = page.locator('.calc-row').nth(0).locator('.expr-input');
  const row2 = page.locator('.calc-row').nth(2).locator('.expr-input');
  const box0 = await row0.boundingBox();
  const box2 = await row2.boundingBox();
  if (!box0 || !box2) throw new Error('Expected row bounding boxes');

  // First select "EUR" inside the bottom row (matching the video repro)
  await row2.focus();
  await row2.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 6));

  // Now mousedown inside that existing selection and drag upward to row 0
  await page.mouse.move(box2.x + 36, box2.y + box2.height / 2);
  await page.mouse.down();
  await page.mouse.move(box0.x + 2, box0.y + box0.height / 2, { steps: 10 });
  await page.mouse.up();

  await expect(page.locator('.sheet-pane')).toHaveClass(/has-multi-selection/);
  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(3);

  const selectedValue = await page.evaluate(() => {
    const sink = document.querySelector<HTMLTextAreaElement>('.sheet-selection-sink');
    return sink?.value ?? '';
  });
  expect(selectedValue).toContain('6974+2305 = 9 279\n150000+27027 = 177 027\n25');
});

test('Cmd+A, Shift+Option+Arrow, and Backspace work across rows', async ({ page }) => {
  await seedSheet(page, ['10 + 1', '20 + 2', '30 + 3']);

  const row0 = page.locator('.calc-row').nth(0).locator('.expr-input');
  await row0.click();
  await page.keyboard.press('Meta+a');

  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(3);
  await expect(page.locator('.result-group.is-multi-selected')).toHaveCount(3);
  const allValue = await page.evaluate(
    () => document.querySelector<HTMLTextAreaElement>('.sheet-selection-sink')?.value ?? ''
  );
  expect(allValue).toBe('10 + 1 = 11\n20 + 2 = 22\n30 + 3 = 33');

  // Escape collapses selection cleanly
  await page.keyboard.press('Escape');
  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(0);

  // Shift+Option+ArrowDown from start of row 0 catches row 0, then row 1, then row 2
  await row0.click();
  await row0.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await page.keyboard.press('Shift+Alt+ArrowDown');
  await page.keyboard.press('Shift+Alt+ArrowDown');
  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(2);
  await expect(page.locator('.result-group.is-multi-selected')).toHaveCount(2);

  await page.keyboard.press('Shift+Alt+ArrowDown');
  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(3);

  // Shift+Control+ArrowDown on macOS should NOT select the entire sheet, while Shift+Cmd+ArrowDown should
  await page.keyboard.press('Escape');
  await row0.click();
  await row0.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await page.keyboard.press('Shift+Control+ArrowDown');
  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(0);

  await page.keyboard.press('Shift+Meta+ArrowDown');
  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(3);

  // Escape and test Shift+Option+ArrowUp from row 2 + Backspace
  await page.keyboard.press('Escape');
  const row2 = page.locator('.calc-row').nth(2).locator('.expr-input');
  await row2.click();
  await row2.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await page.keyboard.press('Shift+Alt+ArrowUp');
  await expect(page.locator('.calc-row.is-multi-selected')).toHaveCount(2);

  await page.keyboard.press('Backspace');
  await expect(page.locator('.calc-row')).toHaveCount(2);
  await expect(page.locator('.expr-input').nth(0)).toHaveValue('10 + 1');
  await expect(page.locator('.expr-input').nth(1)).toHaveValue('30 + 3');
});
