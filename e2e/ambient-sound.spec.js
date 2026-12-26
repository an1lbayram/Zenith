import { test, expect } from './fixtures.js';

const openFocus = async (page) => {
    await page.locator('[data-nav-route="focus"]:visible').first().click();
    await expect(page.locator('#ambient-sound-select')).toBeVisible();
};

test.describe('Ambient sounds in the Focus view', () => {
    test('every sound starts and switches without an audio error', async ({ page }) => {
        const problems = [];
        page.on('console', (msg) => { if (msg.text().includes('Ambient sound error')) problems.push(msg.text()); });
        page.on('pageerror', (error) => problems.push(error.message));

        await page.goto('/');
        await openFocus(page);
        const select = page.locator('#ambient-sound-select');
        const sounds = await select.locator('option').evaluateAll((options) => options.map((o) => o.value).filter((v) => v !== 'none'));
        expect(sounds).toHaveLength(20);

        await page.locator('#timer-start-btn').click();
        for (const sound of sounds) await select.selectOption(sound);
        await page.locator('#timer-start-btn').click();
        await page.waitForTimeout(700); // let the fade-out finish

        expect(problems).toEqual([]);
    });

    test('the selector still names the chosen sound after leaving the view', async ({ page }) => {
        await page.goto('/');
        await openFocus(page);
        await page.locator('#ambient-sound-select').selectOption('campfire');
        await page.locator('[data-nav-route="habits"]:visible').first().click();
        await expect(page.locator('#ambient-sound-select')).toHaveCount(0);
        await openFocus(page);
        await expect(page.locator('#ambient-sound-select')).toHaveValue('campfire');
    });
});
