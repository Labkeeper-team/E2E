import type { Locator, Page } from '@playwright/test';

/** LabkeeperEditor#322: окно о превышенной квоте и форма связи с готовым письмом */
export class QuotaLocators {
    constructor(private readonly page: Page) {}

    get window(): Locator {
        return this.page.locator('.quota-modal');
    }

    get contactSupportButton(): Locator {
        return this.window.getByRole('button', { name: 'Contact support' });
    }

    get closeButton(): Locator {
        return this.window.getByRole('button', { name: 'Got it' });
    }

    get contactSubject(): Locator {
        return this.page.getByPlaceholder('Briefly describe the subject');
    }

    get contactMessage(): Locator {
        return this.page.getByPlaceholder(
            'Describe your question or suggestion'
        );
    }

    get contactCancelButton(): Locator {
        return this.page.locator('.contact-modal').getByRole('button', {
            name: 'Cancel',
        });
    }
}
