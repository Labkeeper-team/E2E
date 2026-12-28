import {
    expect,
    type Locator,
    type Page,
    type Response,
} from '@playwright/test';
import { assetBuffer, assetMimeType } from './file-manager.dsl';
import { EditorLocators, type SegmentType } from './locators';
import { ProjectViewDsl } from './project-view.dsl';

const SEGMENT_INPUT_ATTEMPTS = 3;
const VISIBILITY_ATTEMPTS = 3;
// The server may answer a change of a project with HTTP 423 while another change of the same project holds its lock
const PROJECT_LOCKED = 423;
// Segments container in the editor starts its scroll to the end with setTimeout(1000), plus a frame of margin
const ADDED_SEGMENT_SCROLL_DELAY_MS = 1_100;

export class EditorDsl {
    private readonly locators: EditorLocators;

    constructor(
        private readonly page: Page,
        private readonly projectView: ProjectViewDsl
    ) {
        this.locators = new EditorLocators(page);
    }

    async hideInstructions(): Promise<void> {
        await this.projectView.showEditor();
        if (await this.locators.instructionsHeader.isVisible()) {
            await this.locators.instructionsHeader.click();
        }
    }

    async setProjectType(type: 'markdown' | 'latex'): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.settingsButton.click();
        await this.locators.projectTypeOption(type).click();
        await this.page.keyboard.press('Escape');
    }

    async addSegment(type: SegmentType, text?: string): Promise<number> {
        await this.projectView.showEditor();
        const index = await this.locators.segmentEditors.count();

        if (index === 0 && type === 'Latex') {
            await this.locators.addLatexToEmptyProjectButton.click();
        } else {
            const select =
                index === 0
                    ? this.locators.emptyProjectAddSegmentSelect
                    : this.locators.addSegmentSelect;
            await select.click();
            await this.locators.segmentOption(type).click();
        }
        const addedAt = Date.now();

        await expect(this.locators.segmentEditors).toHaveCount(index + 1);

        if (text !== undefined) {
            await this.fillSegment(index, text);
        }
        await this.waitForScrollToAddedSegment(addedAt);

        return index;
    }

    async expectAddSegmentOptions(types: SegmentType[]): Promise<void> {
        await this.projectView.showEditor();
        const select =
            (await this.locators.segmentEditors.count()) === 0
                ? this.locators.emptyProjectAddSegmentSelect
                : this.locators.addSegmentSelect;
        await select.click();
        for (const type of types) {
            await expect(this.locators.segmentOption(type)).toBeVisible();
        }
        await select.click();
        await expect(this.locators.segmentOption(types[0])).toBeHidden();
    }

    async addSegmentBetween(
        dividerIndex: number,
        type: SegmentType,
        text?: string
    ): Promise<number> {
        await this.projectView.showEditor();
        const previousCount = await this.locators.segmentEditors.count();
        await this.locators.dividerButton(dividerIndex).click();
        await this.locators.dividerOption(dividerIndex, type).click();
        await expect(this.locators.segmentEditors).toHaveCount(
            previousCount + 1
        );

        const insertedIndex = dividerIndex + 1;
        if (text !== undefined) {
            await this.fillSegment(insertedIndex, text);
        }

        return insertedIndex;
    }

    async fillSegment(index: number, text: string): Promise<void> {
        let lastError: unknown;

        for (let attempt = 0; attempt < SEGMENT_INPUT_ATTEMPTS; attempt += 1) {
            try {
                const editor = this.locators.segmentEditor(index);
                await this.focusSegment(index, editor);
                if (attempt === 1) {
                    await editor.fill(text);
                } else {
                    const currentText = await this.segmentText(index);
                    if (currentText !== '') {
                        await editor.press('Control+a');
                        await editor.press('Backspace');
                        await this.expectStableSegmentText(index, '');
                    }

                    if (text) {
                        await this.focusSegment(index, editor);
                        await this.page.keyboard.insertText(text);
                    }
                }

                await this.expectSegmentText(
                    index,
                    text,
                    attempt < SEGMENT_INPUT_ATTEMPTS - 1 ? 5_000 : 15_000
                );
                return;
            } catch (error) {
                lastError = error;
                if (attempt < SEGMENT_INPUT_ATTEMPTS - 1) {
                    await this.page.waitForTimeout(250);
                }
            }
        }

        throw lastError;
    }

    async appendToSegment(index: number, text: string): Promise<void> {
        const editor = this.locators.segmentEditor(index);
        await this.focusSegment(index, editor);
        await editor.press('ControlOrMeta+End');
        await this.page.keyboard.insertText(text);
    }

    async placeCursorAtSegmentEnd(index: number): Promise<void> {
        const editor = this.locators.segmentEditor(index);
        await this.focusSegment(index, editor);
        await editor.press('ControlOrMeta+End');
    }

    async typeInFocusedSegment(text: string): Promise<void> {
        await this.page.keyboard.insertText(text);
    }

    async deleteCharactersFromEnd(
        index: number,
        characterCount: number
    ): Promise<void> {
        const editor = this.locators.segmentEditor(index);
        await this.focusSegment(index, editor);
        await editor.press('ControlOrMeta+End');

        for (let count = 0; count < characterCount; count += 1) {
            await editor.press('Backspace');
        }
    }

    async selectAllAndDelete(index: number): Promise<void> {
        const editor = this.locators.segmentEditor(index);
        await this.focusSegment(index, editor);
        await editor.selectText();
        await this.page.keyboard.press('Backspace');
        await this.expectSegmentText(index, '');
    }

    async selectPreviousCharactersAndDelete(
        index: number,
        characterCount: number
    ): Promise<void> {
        const editor = this.locators.segmentEditor(index);
        await this.focusSegment(index, editor);
        await editor.press('ControlOrMeta+End');
        await this.page.keyboard.down('Shift');

        for (let count = 0; count < characterCount; count += 1) {
            await this.page.keyboard.press('ArrowLeft');
        }

        await this.page.keyboard.up('Shift');
        await editor.press('Backspace');
    }

    async deleteSegment(index: number): Promise<void> {
        await this.projectView.showEditor();
        const previousCount = await this.locators.segmentEditors.count();
        const deleteOption = this.locators.segmentDeleteOption();

        await this.page.keyboard.press('Escape');
        await this.locators.segmentMenu(index).click();
        await expect(deleteOption).toBeVisible();
        await deleteOption.click({ force: true });
        await expect(this.locators.segmentEditors).toHaveCount(
            previousCount - 1
        );
    }

    async moveSegmentUp(index: number): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.moveSegmentUpButton(index).click();
    }

    async moveSegmentDown(index: number): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.moveSegmentDownButton(index).click();
    }

    async undo(): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.undoButton.click();
    }

    async redo(): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.redoButton.click();
    }

    async expectSegmentCount(count: number): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.segmentEditors).toHaveCount(count);
    }

    async expectErrorDecorations(): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.errorDecorations.first()).toBeVisible();
    }

    async expectNoErrorDecorations(): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.errorDecorations).toHaveCount(0);
    }

    async expectSegmentTexts(texts: string[]): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.segmentEditors).toHaveCount(texts.length);

        for (const [index, text] of texts.entries()) {
            await this.expectSegmentText(index, text);
        }
    }

    async expectSegmentContainsText(
        index: number,
        text: string
    ): Promise<void> {
        await this.projectView.showEditor();
        await expect
            .poll(async () => {
                const lines = await this.locators
                    .segmentLines(index)
                    .allTextContents();
                return lines.join('\n');
            })
            .toContain(text);
    }

    async expectAnySegmentMatches(pattern: RegExp): Promise<void> {
        await this.projectView.showEditor();
        await expect
            .poll(async () =>
                (await this.locators.segmentEditors.allTextContents()).join('\n')
            )
            .toMatch(pattern);
    }

    async expectAnySegmentContainsText(text: string): Promise<void> {
        await this.projectView.showEditor();
        await expect
            .poll(async () =>
                (await this.locators.segmentEditors.allTextContents()).join('\n')
            )
            .toContain(text);
    }

    /**
     * Курсор стоит в сегменте с этим текстом. Так видно, что щелчок по отметке
     * правки агента в PDF открыл правку в редакторе: до щелчка фокус вне сегментов
     */
    async expectCursorInSegmentWith(text: string): Promise<void> {
        await expect
            .poll(
                () =>
                    this.page.evaluate(
                        () =>
                            document.activeElement?.closest('.cm-content')
                                ?.textContent ?? ''
                    ),
                { message: `The cursor is not in a segment with "${text}"` }
            )
            .toContain(text);
    }

    async expectSegmentType(index: number, label: string): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.segmentTypeLabel(index)).toHaveText(label);
    }

    /** Курсор в конец сегмента и на столько знаков левее: внутрь скобок \includegraphics{} */
    async placeCursorBeforeSegmentEnd(
        index: number,
        charactersBack: number
    ): Promise<void> {
        await this.placeCursorAtSegmentEnd(index);
        for (let step = 0; step < charactersBack; step += 1) {
            await this.page.keyboard.press('ArrowLeft');
        }
    }

    /** Курсор в начало строки сегмента, строки с единицы */
    async placeCursorAtLineStart(
        index: number,
        lineNumber: number
    ): Promise<void> {
        const editor = this.locators.segmentEditor(index);
        await this.focusSegment(index, editor);
        await this.locators.segmentLine(index, lineNumber).click();
        await this.page.keyboard.press('Home');
    }

    /**
     * Ctrl+V с картинкой в буфере в позицию курсора. Редактор грузит её в
     * проект под своим именем и вставляет разметку: ждём загрузку и правку
     */
    async pasteImageAtCursor(index: number, asset: string): Promise<void> {
        const before = await this.segmentText(index);
        const uploaded = this.page.waitForResponse(
            (response) =>
                response.request().method() === 'PUT' &&
                new URL(response.url()).pathname.endsWith('/file/upload'),
            { timeout: 60_000 }
        );
        await this.locators.segmentEditor(index).evaluate(
            (element, file) => {
                const bytes = Uint8Array.from(atob(file.base64), (char) =>
                    char.charCodeAt(0)
                );
                const data = new DataTransfer();
                data.items.add(
                    new File([bytes], file.name, { type: file.type })
                );
                // как в HintsDsl.pasteIntoSegment: Firefox не берёт clipboardData
                // из параметров синтетического события
                const event = new ClipboardEvent('paste', {
                    bubbles: true,
                    cancelable: true,
                });
                Object.defineProperty(event, 'clipboardData', { value: data });
                element.dispatchEvent(event);
            },
            {
                base64: assetBuffer(asset).toString('base64'),
                name: asset,
                type: assetMimeType(asset),
            }
        );
        expect((await uploaded).ok()).toBeTruthy();
        // ждём саму разметку: до LabkeeperEditor#351 на время загрузки редактор
        // подменялся спиннером, и «текст изменился» срабатывало на пустом
        const pasted = (text: string) =>
            text.match(/file_seg\d+_[a-z0-9]+\.\w+/g)?.length ?? 0;
        await expect
            .poll(async () => pasted(await this.segmentText(index)), {
                timeout: 30_000,
            })
            .toBeGreaterThan(pasted(before));
    }

    /** Строка в свою преамбулу сегмента прямо перед \begin{document} */
    async addLineBeforeBeginDocument(
        index: number,
        line: string
    ): Promise<void> {
        const text = await this.readSegmentText(index);
        expect(text).toContain('\\begin{document}');
        await this.fillSegment(
            index,
            text.replace('\\begin{document}', `${line}\n\\begin{document}`)
        );
    }

    async expectNoSegmentContainsText(
        text: string,
        timeout = 60_000
    ): Promise<void> {
        await this.projectView.showEditor();
        await expect
            .poll(
                async () =>
                    (await this.locators.segmentEditors.allTextContents()).some(
                        (content) => content.includes(text)
                    ),
                { timeout }
            )
            .toBe(false);
    }

    async readSegmentText(index: number): Promise<string> {
        await this.projectView.showEditor();
        return this.segmentText(index);
    }

    async expectLatexBoundaryCards(): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.latexHeaderBoundary).toBeVisible();
        await expect(this.locators.latexFooterBoundary).toBeVisible();
    }

    /** The segments bring a preamble of their own, so only the closing card is offered */
    async expectOnlyLatexFooterCard(): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.latexFooterBoundary).toBeVisible();
        await expect(this.locators.latexHeaderBoundary).toHaveCount(0);
    }

    async insertLatexHeader(): Promise<void> {
        await this.projectView.showEditor();
        const previousCount = await this.locators.segmentEditors.count();
        await expect(this.locators.latexHeaderBoundary).toBeVisible();
        await this.locators.latexHeaderBoundary.click();
        await expect(this.locators.segmentEditors).toHaveCount(
            previousCount + 1
        );
        await expect(this.locators.latexHeaderBoundary).toBeHidden();
        await this.expectSegmentContainsText(0, '\\begin{document}');
    }

    async insertLatexFooter(): Promise<void> {
        await this.projectView.showEditor();
        const previousCount = await this.locators.segmentEditors.count();
        await expect(this.locators.latexFooterBoundary).toBeVisible();
        await this.locators.latexFooterBoundary.click();
        await expect(this.locators.segmentEditors).toHaveCount(
            previousCount + 1
        );
        await expect(this.locators.latexFooterBoundary).toBeHidden();
        await this.expectSegmentContainsText(previousCount, '\\end{document}');
    }

    async selectSegmentLine(index: number, lineNumber: number): Promise<void> {
        await this.projectView.showEditor();
        const line = this.locators.segmentLine(index, lineNumber);
        await expect(line).toBeVisible();
        await line.click({ position: { x: 4, y: 4 } });
        await this.page.keyboard.press('Home');
        await this.page.keyboard.down('Shift');
        await this.page.keyboard.press('End');
        await this.page.keyboard.up('Shift');
    }

    async navigateSelectionToPdf(): Promise<void> {
        await this.projectView.showEditor();
        const responsePromise = this.page.waitForResponse(
            (response) =>
                response.request().method() === 'POST' &&
                /\/api\/v\d+\/public\/project\/[^/]+\/navigation\/pdf$/.test(
                    new URL(response.url()).pathname
                ),
            { timeout: 30_000 }
        );

        await expect(this.locators.syncToPdfButton).toBeEnabled();
        await this.locators.syncToPdfButton.click();
        expect((await responsePromise).ok()).toBeTruthy();
    }

    async navigatePdfSelectionToSource(expected?: {
        segmentIndex: number;
        line: number;
    }): Promise<void> {
        await this.projectView.showPdf();
        const responsePromise = this.page.waitForResponse(
            (response) =>
                response.request().method() === 'POST' &&
                /\/api\/v\d+\/public\/project\/[^/]+\/navigation\/doc$/.test(
                    new URL(response.url()).pathname
                ),
            { timeout: 30_000 }
        );

        await expect(this.locators.syncToEditorButton).toBeEnabled();
        await this.locators.syncToEditorButton.click();
        const response = await responsePromise;
        expect(response.ok()).toBeTruthy();

        if (expected) {
            const result = (await response.json()) as {
                segmentId?: number;
                line?: number;
            };
            expect(result.segmentId).toBe(expected.segmentIndex + 1);
            expect(
                Math.abs((result.line ?? Number.NEGATIVE_INFINITY) - expected.line)
            ).toBeLessThanOrEqual(1);
        }
    }

    async expectCursorNearSegmentLine(
        index: number,
        lineNumber: number,
        tolerance = 1
    ): Promise<void> {
        await this.projectView.showEditor();
        if (this.projectView.isMobile()) {
            await expect(this.locators.segmentContainer(index)).toHaveClass(
                /is-active/
            );
        } else {
            await expect(this.locators.segmentCodeMirror(index)).toHaveClass(
                /cm-focused/
            );
            await expect
                .poll(async () => {
                    const actualLine = await this.locators
                        .segmentLines(index)
                        .evaluateAll((lines) => {
                            const anchor =
                                document.getSelection()?.anchorNode;
                            if (!anchor) {
                                return 0;
                            }

                            return (
                                lines.findIndex(
                                    (line) =>
                                        line === anchor ||
                                        line.contains(anchor)
                                ) + 1
                            );
                        });
                    return Math.abs(actualLine - lineNumber);
                })
                .toBeLessThanOrEqual(tolerance);
        }

        await expect
            .poll(async () => {
                const containerBox =
                    await this.locators.segmentsScrollContainer.boundingBox();
                const lineBox = await this.locators
                    .segmentLine(index, lineNumber)
                    .boundingBox();

                if (!containerBox || !lineBox) {
                    return false;
                }

                return (
                    lineBox.y >= containerBox.y &&
                    lineBox.y + lineBox.height <=
                        containerBox.y + containerBox.height
                );
            })
            .toBe(true);
    }

    async openSearch(text?: string): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.searchButton.click();
        await expect(this.locators.searchInput).toBeVisible();

        if (text !== undefined) {
            await this.locators.searchInput.fill(text);
        }
    }

    async closeSearchWithEscape(): Promise<void> {
        await this.projectView.showEditor();
        await this.page.keyboard.press('Escape');
        await expect(this.locators.searchInput).toBeHidden();
    }

    async closeSearchWithButton(): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.clearSearchButton.click();
        await expect(this.locators.searchInput).toBeHidden();
    }

    async pressEscape(): Promise<void> {
        await this.projectView.showEditor();
        await this.page.keyboard.press('Escape');
    }

    async renameProjectWithEnter(title: string): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.editProjectTitleButton.click();
        await this.locators.projectTitleInput.fill(title);
        const renameResponse = this.waitForTitleChangeResponse();
        await this.locators.projectTitleInput.press('Enter');
        expect((await renameResponse).ok()).toBeTruthy();
        await expect(this.locators.projectTitleInput).toBeDisabled();
    }

    async renameProjectWithBlur(title: string): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.editProjectTitleButton.click();
        await this.locators.projectTitleInput.fill(title);
        const renameResponse = this.waitForTitleChangeResponse();
        await this.locators.editorRoot.click({ position: { x: 5, y: 5 } });
        expect((await renameResponse).ok()).toBeTruthy();
        await expect(this.locators.projectTitleInput).toBeDisabled();
    }

    async expectProjectTitle(title: string): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.projectTitleInput).toHaveValue(title);
    }

    private waitForTitleChangeResponse() {
        return this.page.waitForResponse(
            (response) =>
                response.request().method() === 'POST' &&
                /\/api\/v\d+\/public\/project\/[^/]+\/title$/.test(
                    new URL(response.url()).pathname
                ),
            { timeout: 30_000 }
        );
    }

    async waitForSaved(): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.saveStatus).toBeVisible();
        await this.page.waitForTimeout(1_100);
        await expect(this.locators.saveSpinner).toBeHidden({ timeout: 30_000 });
    }

    async expectReadOnlyPublicProject(): Promise<void> {
        await this.projectView.showEditor();
        // A template with files and a compiled PDF loads them before the editor shows its state
        if (this.projectView.isMobile()) {
            await expect(this.locators.cloneProjectButton).toBeVisible({
                timeout: 60_000,
            });
        } else {
            await expect(this.locators.readOnlyBadge).toBeVisible({
                timeout: 60_000,
            });
        }
        await expect(this.locators.addSegmentSelect).toBeHidden();

        const editorCount = await this.locators.segmentEditors.count();
        for (let index = 0; index < editorCount; index += 1) {
            await expect(this.locators.segmentEditor(index)).toHaveAttribute(
                'aria-readonly',
                'true'
            );
        }
    }

    async requestCloneAsGuest(): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.cloneProjectButton.click();
    }

    /** What a guest is offered on a public project: a copy without login when it has no files, a login to clone otherwise */
    async guestCopyOffer(): Promise<'edit_copy' | 'clone'> {
        await this.projectView.showEditor();
        await expect(this.locators.cloneProjectButton).toBeVisible();
        return (await this.locators.guestCopyButton.count()) > 0
            ? 'edit_copy'
            : 'clone';
    }

    /** The guest copy opens in the guest's own project, editable and without a login */
    async openGuestCopy(): Promise<void> {
        await this.projectView.showEditor();
        await this.locators.guestCopyButton.click();
        await expect(this.page).toHaveURL(/\/project\/default(\/|$|\?)/);
        await this.projectView.showEditor();
        await expect(this.locators.cloneProjectButton).toBeHidden();
        await expect(this.locators.readOnlyBadge).toBeHidden();
        const editorCount = await this.locators.segmentEditors.count();
        expect(editorCount).toBeGreaterThan(0);
        for (let index = 0; index < editorCount; index += 1) {
            await expect(
                this.locators.segmentEditor(index)
            ).not.toHaveAttribute('aria-readonly', 'true');
        }
    }

    async expectOwnEditableProject(): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.cloneProjectButton).toBeHidden();
        await expect(this.locators.readOnlyBadge).toBeHidden();
        await expect(this.locators.undoButton).toBeVisible();

        const editorCount = await this.locators.segmentEditors.count();
        expect(editorCount).toBeGreaterThan(0);
        for (let index = 0; index < editorCount; index += 1) {
            await expect(
                this.locators.segmentEditor(index)
            ).not.toHaveAttribute('aria-readonly', 'true');
        }
    }

    async setPublicAccess(isPublic: boolean): Promise<void> {
        // The editor saves the program about a second after its segments mount, and a visibility change overlapping that save may get HTTP 423
        await this.waitForSaved();
        if (await this.locators.shareButton.isVisible()) {
            await this.locators.shareButton.click();
        } else {
            await this.locators.headerMenu.click();
            await this.locators.shareMenuOption.click();
        }
        const option = isPublic
            ? this.locators.publicAccessOption
            : this.locators.privateAccessOption;

        for (
            let attempt = 1;
            !(await option.getAttribute('class'))?.includes('checked');
            attempt += 1
        ) {
            const response = await this.clickVisibilityOption(option);
            if (response.ok()) {
                break;
            }

            const body = await response.text().catch(() => '');
            expect(
                response.status() === PROJECT_LOCKED &&
                    attempt < VISIBILITY_ATTEMPTS,
                `Visibility change returned HTTP ${response.status()}: ${body.slice(0, 200)}`
            ).toBe(true);
            // The run log keeps every retry, so nightly runs show how often the lock is hit
            console.log(
                `[visibility-retry] ${new Date().toISOString()} HTTP ${response.status()} on attempt ${attempt} of ${VISIBILITY_ATTEMPTS}`
            );
            // 423 means another write holds the project lock, so wait for the editor's save and pause for writes the spinner does not show before clicking the still unchecked option again
            await expect(this.locators.saveSpinner).toBeHidden({
                timeout: 30_000,
            });
            await this.page.waitForTimeout(500);
        }

        await expect(option).toHaveClass(/checked/);
        await this.page.keyboard.press('Escape');
    }

    private async clickVisibilityOption(option: Locator): Promise<Response> {
        const visibilityResponse = this.page.waitForResponse(
            (response) =>
                response.request().method() === 'POST' &&
                /\/api\/v\d+\/public\/project\/[^/]+\/visibility$/.test(
                    new URL(response.url()).pathname
                ),
            { timeout: 30_000 }
        );
        await option.click();
        return visibilityResponse;
    }

    private async expectSegmentText(
        index: number,
        text: string,
        timeout = 15_000
    ): Promise<void> {
        await expect
            .poll(async () => this.segmentText(index), { timeout })
            .toBe(text);
    }

    private async segmentText(index: number): Promise<string> {
        const lines = await this.locators
            .segmentLines(index)
            .allTextContents();
        return lines.join('\n');
    }

    private async expectStableSegmentText(
        index: number,
        text: string
    ): Promise<void> {
        await this.expectSegmentText(index, text, 5_000);
        await this.page.waitForTimeout(100);
        await this.expectSegmentText(index, text, 5_000);
    }

    private async waitForScrollToAddedSegment(addedAt: number): Promise<void> {
        const list = this.locators.segmentsScrollContainer;
        if (
            !(await list.evaluate(
                (element) => element.scrollHeight > element.clientHeight + 1
            ))
        ) {
            return;
        }

        // The editor smoothly scrolls the list to the end a second after adding a segment, and a click during that scroll misses its target
        const untilScroll =
            ADDED_SEGMENT_SCROLL_DELAY_MS - (Date.now() - addedAt);
        if (untilScroll > 0) {
            await this.page.waitForTimeout(untilScroll);
        }
        let previousTop = -1;
        await expect
            .poll(
                async () => {
                    const top = await list.evaluate(
                        (element) => element.scrollTop
                    );
                    const stopped = top === previousTop;
                    previousTop = top;
                    return stopped;
                },
                { intervals: [250], timeout: 10_000 }
            )
            .toBe(true);
    }

    private async focusSegment(index: number, editor: Locator): Promise<void> {
        await this.projectView.showEditor();
        await expect(editor).toBeEditable({ timeout: 30_000 });
        await editor.scrollIntoViewIfNeeded();
        await editor.focus();
        await expect(this.locators.segmentCodeMirror(index)).toHaveClass(
            /cm-focused/
        );
        await expect(this.locators.segmentContainer(index)).toHaveClass(
            /is-active/
        );
    }
}
