import type { Locator, Page } from '@playwright/test';

/** Панель ошибок с подсказками LaTeX, полоса XeLaTeX и окно о PDF с ошибками */
export class HintsLocators {
    constructor(private readonly page: Page) {}

    get problemsPanel(): Locator {
        return this.page.locator('.labkeeper-problem-viewer-container');
    }

    get problemsHeader(): Locator {
        return this.problemsPanel.locator('.sector-header-container');
    }

    get expandedProblemsList(): Locator {
        return this.problemsPanel.locator('.problem-list-container-expanded');
    }

    hint(kind: string): Locator {
        return this.page.locator(`.problem-viewer-hint[data-hint="${kind}"]`);
    }

    hintFixButton(kind: string): Locator {
        return this.hint(kind).locator('.problem-viewer-hint__fix');
    }

    get xelatexStrip(): Locator {
        return this.page.locator('.problem-viewer-xelatex');
    }

    get switchToXelatexButton(): Locator {
        return this.xelatexStrip.getByRole('button', {
            name: 'Switch to XeLaTeX',
        });
    }

    get savePdfWarning(): Locator {
        return this.page.locator('.save-pdf-warning');
    }

    savePdfWarningButton(
        name: 'Show errors' | 'Fix with the agent' | 'Save anyway'
    ): Locator {
        return this.savePdfWarning.getByRole('button', { name, exact: true });
    }

    get segmentTypeNotice(): Locator {
        return this.page.locator('.segment-type-notice');
    }

    get makeLatexButton(): Locator {
        return this.segmentTypeNotice.getByRole('button', {
            name: 'Make it LaTeX',
        });
    }
}
