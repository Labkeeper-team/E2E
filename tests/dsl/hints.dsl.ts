import { expect, type Page, type Response } from '@playwright/test';
import { EditorLocators, HintsLocators, ResultLocators } from './locators';
import { ProjectViewDsl } from './project-view.dsl';

const isCompilationResponse = (response: Response): boolean =>
    response.request().method() === 'POST' &&
    /\/api\/v\d+\/public\/(?:project\/[^/]+\/)?compile(?:\/pdf)?$/.test(
        new URL(response.url()).pathname
    );

/**
 * Подсказки к ошибкам LaTeX (LabkeeperEditor#316 и следующие), полоса
 * «Документ требует XeLaTeX», окно «PDF собран с ошибками» и плашка о коде
 * LaTeX в сегменте другого типа
 */
export class HintsDsl {
    private readonly locators: HintsLocators;
    private readonly editor: EditorLocators;
    private readonly result: ResultLocators;

    constructor(
        private readonly page: Page,
        private readonly projectView: ProjectViewDsl
    ) {
        this.locators = new HintsLocators(page);
        this.editor = new EditorLocators(page);
        this.result = new ResultLocators(page);
    }

    /**
     * Вставка текста из буфера, как Ctrl+V: плашку о коде LaTeX редактор
     * показывает только на вставку, а не на набор
     */
    async pasteIntoSegment(index: number, text: string): Promise<void> {
        await this.projectView.showEditor();
        const editor = this.editor.segmentEditor(index);
        await editor.click();
        await editor.evaluate((element, pasted) => {
            const data = new DataTransfer();
            data.setData('text/plain', pasted);
            // Firefox не берёт clipboardData из параметров синтетического
            // события, а CodeMirror читает именно его: ставим свойство сами
            const event = new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
            });
            Object.defineProperty(event, 'clipboardData', { value: data });
            element.dispatchEvent(event);
        }, text);
        await expect(editor).toContainText(text.slice(0, 20));
    }

    async expectLatexCodeNotice(): Promise<void> {
        await expect(this.locators.segmentTypeNotice).toBeVisible();
        await expect(this.locators.makeLatexButton).toBeVisible();
    }

    async makeSegmentLatex(): Promise<void> {
        await this.locators.makeLatexButton.click();
        await expect(this.locators.segmentTypeNotice).toHaveCount(0);
    }

    async expectHint(kind: string, text?: string | RegExp): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.hint(kind)).toBeVisible({
            timeout: 30_000,
        });
        if (text !== undefined) {
            await expect(this.locators.hint(kind)).toContainText(text);
        }
    }

    async expectHintFixButton(kind: string, label: string): Promise<void> {
        await expect(this.locators.hintFixButton(kind)).toHaveText(label);
    }

    /** Кнопка подсказки чинит код и сама собирает документ заново */
    async applyHintFix(kind: string): Promise<number> {
        await this.projectView.showEditor();
        const rebuilt = this.page.waitForResponse(isCompilationResponse, {
            timeout: 120_000,
        });
        await this.locators.hintFixButton(kind).click();
        return (await rebuilt).status();
    }

    async expectXelatexStrip(): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.xelatexStrip).toBeVisible({
            timeout: 30_000,
        });
        await expect(this.locators.switchToXelatexButton).toBeVisible();
    }

    /** «Переключить на XeLaTeX»: движок меняется, и документ собирается сам */
    async switchToXelatex(): Promise<number> {
        const rebuilt = this.page.waitForResponse(isCompilationResponse, {
            timeout: 120_000,
        });
        await this.locators.switchToXelatexButton.click();
        return (await rebuilt).status();
    }

    async collapseProblems(): Promise<void> {
        await this.projectView.showEditor();
        if ((await this.locators.expandedProblemsList.count()) > 0) {
            await this.locators.problemsHeader.click();
        }
        await expect(this.locators.expandedProblemsList).toHaveCount(0);
    }

    async expectProblemsExpanded(): Promise<void> {
        await expect(this.locators.expandedProblemsList).toBeVisible();
    }

    /** «Сохранить PDF» после сборки с ошибками: сначала окно с тремя кнопками */
    async savePdfExpectingWarning(): Promise<void> {
        await this.projectView.showPdf();
        await this.result.saveToPdfButton.click();
        await expect(this.locators.savePdfWarning).toBeVisible();
        for (const name of [
            'Show errors',
            'Fix with the agent',
            'Save anyway',
        ] as const) {
            await expect(
                this.locators.savePdfWarningButton(name)
            ).toBeVisible();
        }
    }

    async showErrorsFromWarning(): Promise<void> {
        await this.locators.savePdfWarningButton('Show errors').click();
        await expect(this.locators.savePdfWarning).toHaveCount(0);
        await this.projectView.showEditor();
        await this.expectProblemsExpanded();
    }

    /** После сборки без ошибок окна нет, и PDF сразу скачивается */
    async savePdfWithoutWarning(): Promise<void> {
        await this.projectView.showPdf();
        const download = this.page.waitForEvent('download', {
            timeout: 60_000,
        });
        await this.result.saveToPdfButton.click();
        const file = await download;
        await expect(this.locators.savePdfWarning).toHaveCount(0);
        expect(file.suggestedFilename()).toMatch(/\.pdf$/);
    }
}
