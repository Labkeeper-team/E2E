import { expect, type Page } from '@playwright/test';
import { ResultLocators } from './locators';
import { ProjectViewDsl } from './project-view.dsl';
import type { ResponseRecorder } from './response-recorder';

// A production PDF is compiled, downloaded and rendered before anything can be read from it, so every wait on the viewer gets the same long budget
const PDF_RENDER_TIMEOUT_MS = 60_000;
// A reader's drag along a line ends in the empty page after it, where Firefox and WebKit used to move the selection to the start of the page
const PDF_LINE_OVERSHOOT_PX = 40;
const PDF_DRAG_STEPS = 40;
// Two framed boxes with an arrow darken thousands of pixels, a stray anti-aliased dot does not
const MIN_DRAWN_PIXELS = 500;

interface PdfPoint {
    x: number;
    y: number;
}

// Kept on window by the drag: what the last selectionchange showed and the selection lengths of the latest ones
interface PdfSelectionProbe {
    seen: string;
    lengths: number[];
}

type PdfSelectionWindow = { e2ePdfSelection?: PdfSelectionProbe };

export class ResultDsl {
    private readonly locators: ResultLocators;
    private lastPdfDrag?: PdfPoint & { line: string };

    constructor(
        private readonly page: Page,
        private readonly projectView: ProjectViewDsl,
        private readonly responses: ResponseRecorder
    ) {
        this.locators = new ResultLocators(page);
    }

    async expectPdf(): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.visibleCanvas.first()).toBeVisible({
            timeout: PDF_RENDER_TIMEOUT_MS,
        });
        await expect(this.locators.loadingPdf).toBeHidden({
            timeout: PDF_RENDER_TIMEOUT_MS,
        });
    }

    async expectPdfFrom(pdfUri: string): Promise<void> {
        await expect
            .poll(() => this.responses.hasLoaded(pdfUri), {
                message: `The viewer did not load ${pdfUri}`,
                timeout: 60_000,
            })
            .toBe(true);
        await expect
            .poll(() => this.readPdfText(), { timeout: 60_000 })
            .not.toBe('');
    }

    /** For a PDF without text, such as a page holding only a picture */
    async expectPdfLoadedFrom(pdfUri: string): Promise<void> {
        await expect
            .poll(() => this.responses.hasLoaded(pdfUri), {
                message: `The viewer did not load ${pdfUri}`,
                timeout: 60_000,
            })
            .toBe(true);
        await this.expectPdf();
    }

    /**
     * A diagram goes into the PDF as a picture, so its labels never reach the text layer.
     * The page is checked for drawn pixels instead: an empty page has none besides the white
     */
    async expectPdfPageDrawing(pageNumber: number): Promise<void> {
        await this.projectView.showPdf();
        const canvas = this.locators.pdfPageCanvas(pageNumber);
        await expect(canvas).toBeVisible({ timeout: PDF_RENDER_TIMEOUT_MS });
        await expect
            .poll(
                () =>
                    canvas.evaluate((element) => {
                        if (!(element instanceof HTMLCanvasElement)) {
                            return 0;
                        }
                        const context = element.getContext('2d');
                        // The viewer may be redrawing the page: its canvas has no size yet
                        if (!context || !element.width || !element.height) {
                            return 0;
                        }
                        const { data } = context.getImageData(
                            0,
                            0,
                            element.width,
                            element.height
                        );
                        let drawn = 0;
                        for (let index = 0; index < data.length; index += 4) {
                            if (
                                data[index] < 200 ||
                                data[index + 1] < 200 ||
                                data[index + 2] < 200
                            ) {
                                drawn += 1;
                            }
                        }
                        return drawn;
                    }),
                {
                    message: `PDF page ${pageNumber} has nothing drawn on it`,
                    timeout: PDF_RENDER_TIMEOUT_MS,
                }
            )
            .toBeGreaterThan(MIN_DRAWN_PIXELS);
    }

    /**
     * На странице PDF есть картинка этого цвета: текст чёрный, и пикселей
     * красного или синего на ней иначе не бывает
     */
    async expectPdfPicture(
        pageNumber: number,
        color: 'red' | 'blue'
    ): Promise<void> {
        await this.projectView.showPdf();
        const canvas = this.locators.pdfPageCanvas(pageNumber);
        await expect(canvas).toBeVisible({ timeout: PDF_RENDER_TIMEOUT_MS });
        await expect
            .poll(
                () =>
                    canvas.evaluate((element, wanted) => {
                        if (!(element instanceof HTMLCanvasElement)) {
                            return 0;
                        }
                        const context = element.getContext('2d');
                        // The viewer may be redrawing the page: its canvas has no size yet
                        if (!context || !element.width || !element.height) {
                            return 0;
                        }
                        const { data } = context.getImageData(
                            0,
                            0,
                            element.width,
                            element.height
                        );
                        let colored = 0;
                        for (let index = 0; index < data.length; index += 4) {
                            const [red, green, blue] = [
                                data[index],
                                data[index + 1],
                                data[index + 2],
                            ];
                            const match =
                                wanted === 'red'
                                    ? red > 180 && green < 80 && blue < 80
                                    : blue > 180 && red < 80 && green < 80;
                            if (match) {
                                colored += 1;
                            }
                        }
                        return colored;
                    }, color),
                {
                    message: `PDF page ${pageNumber} has no ${color} picture`,
                    timeout: PDF_RENDER_TIMEOUT_MS,
                }
            )
            .toBeGreaterThan(MIN_DRAWN_PIXELS);
    }

    async readPdfText(): Promise<string> {
        await this.expectPdf();
        // A repeated compilation clears the viewer and draws the canvas before the text layer, and expect.poll ends on a thrown error instead of polling again, so this wait may not be shorter than the poll around it
        await expect(this.locators.pdfTextLayers.first()).toBeAttached({
            timeout: PDF_RENDER_TIMEOUT_MS,
        });

        const fragments = await this.locators.pdfTextSpans.allTextContents();
        return fragments
            .map((fragment) => fragment.replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .join(' ')
            .trim();
    }

    async expectPdfText(expected: string): Promise<void> {
        await expect
            .poll(() => this.readPdfText(), { timeout: PDF_RENDER_TIMEOUT_MS })
            .toBe(expected);
    }

    async expectPdfTextContains(expected: string | RegExp): Promise<void> {
        await expect
            .poll(() => this.readPdfText(), { timeout: PDF_RENDER_TIMEOUT_MS })
            .toMatch(expected);
    }

    /** В собранном PDF этого текста нет. Сначала дождитесь текста, который там есть: пустой PDF тоже ничего не содержит */
    async expectPdfTextMissing(text: string): Promise<void> {
        expect(await this.readPdfText()).not.toContain(text);
    }

    async matchPdfTextSnapshot(name: string): Promise<void> {
        expect(await this.readPdfText()).toMatchSnapshot(name);
    }

    async matchPdfPageSnapshot(
        pageNumber: number,
        name: string
    ): Promise<void> {
        await this.projectView.showPdf();
        const canvas = this.locators.pdfPageCanvas(pageNumber);
        await expect(canvas).toBeVisible({ timeout: PDF_RENDER_TIMEOUT_MS });
        const encodedPng = await canvas.evaluate((element) => {
            if (!(element instanceof HTMLCanvasElement)) {
                throw new Error('PDF page canvas was not found');
            }

            return element.toDataURL('image/png').split(',')[1];
        });
        expect(Buffer.from(encodedPng, 'base64')).toMatchSnapshot(name);
    }

    async scrollPdfToTop(): Promise<void> {
        await this.expectPdf();
        await this.locators.pdfScrollContainer.evaluate((container) => {
            container.scrollTop = 0;
        });
        await expect
            .poll(() =>
                this.locators.pdfScrollContainer.evaluate(
                    (container) => container.scrollTop
                )
            )
            .toBe(0);
    }

    /**
     * LabkeeperEditor#381: a long PDF shows its first pages without waiting for the rest.
     * Every page has its place at once, a canvas only near the screen
     */
    async expectLongPdfDrawnNearScreen(
        pageCount: number,
        maxDrawnPages: number
    ): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.loadingPdf).toBeHidden({
            timeout: PDF_RENDER_TIMEOUT_MS,
        });
        await expect(this.locators.pdfPages).toHaveCount(pageCount);
        await expect(this.locators.pdfPageCanvas(1)).toBeVisible({
            timeout: PDF_RENDER_TIMEOUT_MS,
        });
        expect(await this.locators.pdfCanvases.count()).toBeLessThanOrEqual(
            maxDrawnPages
        );
    }

    async scrollPdfToEnd(): Promise<void> {
        await this.projectView.showPdf();
        await this.locators.pdfScrollContainer.evaluate((container) => {
            container.scrollTop = container.scrollHeight;
        });
    }

    async expectPdfPageDrawn(pageNumber: number): Promise<void> {
        await expect(this.locators.pdfPageCanvas(pageNumber)).toBeVisible({
            timeout: PDF_RENDER_TIMEOUT_MS,
        });
    }

    async expectPdfDrawnPagesAtMost(maxDrawnPages: number): Promise<void> {
        expect(await this.locators.pdfCanvases.count()).toBeLessThanOrEqual(
            maxDrawnPages
        );
    }

    async expectPdfScrolledToText(text: string): Promise<void> {
        await this.projectView.showPdf();
        const target = this.locators.pdfText(text);
        await expect(target).toBeVisible({ timeout: PDF_RENDER_TIMEOUT_MS });
        await expect
            .poll(async () => {
                const [scrollTop, containerBox, targetBox] = await Promise.all([
                    this.locators.pdfScrollContainer.evaluate(
                        (container) => container.scrollTop
                    ),
                    this.locators.pdfScrollContainer.boundingBox(),
                    target.boundingBox(),
                ]);

                return {
                    scrolled: scrollTop > 0,
                    targetVisible: Boolean(
                        containerBox &&
                            targetBox &&
                            targetBox.y + targetBox.height > containerBox.y &&
                            targetBox.y < containerBox.y + containerBox.height
                    ),
                };
            })
            .toEqual({ scrolled: true, targetVisible: true });
    }

    async selectPdfText(text: string): Promise<void> {
        await this.projectView.showPdf();
        const target = this.locators.pdfText(text);
        await expect(target).toBeVisible({ timeout: PDF_RENDER_TIMEOUT_MS });
        const box = await target.boundingBox();
        expect(box).not.toBeNull();
        await target.click({
            position: {
                x: Math.max(1, (box?.width ?? 2) / 2),
                y: Math.max(1, (box?.height ?? 2) / 2),
            },
        });
        await this.page.waitForTimeout(250);
    }

    async followPdfLink(text: string): Promise<void> {
        await this.pressPdfPoint(await this.pdfLinkPoint(text));
    }

    async expectPdfLinkOpensTab(text: string, url: string): Promise<void> {
        const editorUrl = this.page.url();
        // The link is found before the wait for the tab starts, so a PDF still rendering does not spend the tab's timeout
        const point = await this.pdfLinkPoint(text);
        const [tab] = await Promise.all([
            this.page.context().waitForEvent('page', { timeout: 30_000 }),
            this.pressPdfPoint(point),
        ]);
        try {
            await expect(tab).toHaveURL(url);
        } finally {
            await tab.close();
        }
        await expect(this.page).toHaveURL(editorUrl);
    }

    async dragAlongPdfLine(text: string): Promise<void> {
        await this.projectView.showPdf();
        const line = this.locators.pdfText(text);
        await expect(line).toBeVisible({ timeout: PDF_RENDER_TIMEOUT_MS });
        await line.scrollIntoViewIfNeeded();
        const lineBox = await line.boundingBox();
        const pageBox = await this.locators.pdfPageWithText(text).boundingBox();
        if (!lineBox || !pageBox) {
            throw new Error(`PDF line "${text}" is not rendered`);
        }

        const y = lineBox.y + lineBox.height / 2;
        const pageEndX = pageBox.x + pageBox.width - 3;
        const lineEndX = Math.min(lineBox.x + lineBox.width - 1, pageEndX);
        const endX = Math.min(lineEndX + PDF_LINE_OVERSHOOT_PX, pageEndX);
        await this.page.evaluate(() => {
            window.getSelection()?.removeAllRanges();
            const target = window as PdfSelectionWindow;
            // Added once per document. All listeners of one selectionchange run in the same task, so what this one saw the viewer's listener saw too
            if (!target.e2ePdfSelection) {
                const probe: PdfSelectionProbe = { seen: '', lengths: [] };
                target.e2ePdfSelection = probe;
                document.addEventListener('selectionchange', () => {
                    probe.seen = document.getSelection()?.toString() ?? '';
                    probe.lengths = [...probe.lengths, probe.seen.length].slice(
                        -20
                    );
                });
            }
            target.e2ePdfSelection.seen = '';
            target.e2ePdfSelection.lengths = [];
        });
        this.lastPdfDrag = { x: lineBox.x + 1, y, line: text };
        await this.page.mouse.move(lineBox.x + 1, y);
        await this.page.mouse.down();
        // Firefox keeps the last letter the pointer touched, and evenly spaced steps may jump over the last one where a real hand does not
        await this.page.mouse.move(lineEndX, y, { steps: PDF_DRAG_STEPS });
        // The viewer keeps a drag past the end of a line on that line only after its selectionchange listener has seen the selection
        // inside the line. If the listener runs after the pointer has left the line, the selection collapses to nothing, so the
        // drag pauses at the last letter, as a hand does, until the last dispatched selectionchange shows the current selection
        await this.reportPdfSelectionOnFailure(() =>
            expect
                .poll(
                    () =>
                        this.page.evaluate(() => {
                            const current =
                                document.getSelection()?.toString() ?? '';
                            const probe = (window as PdfSelectionWindow)
                                .e2ePdfSelection;
                            return current !== '' && probe?.seen === current;
                        }),
                    {
                        message: `The selection did not follow the pointer along "${text}"`,
                    }
                )
                .toBe(true)
        );
        await this.page.mouse.move(endX, y, { steps: 5 });
        await this.page.mouse.up();
    }

    async expectPdfSelection(text: string): Promise<void> {
        await this.reportPdfSelectionOnFailure(() =>
            expect
                .poll(async () => {
                    const selection = await this.page.evaluate(
                        () => window.getSelection()?.toString() ?? ''
                    );
                    return selection.replace(/\s+/g, ' ').trim();
                })
                .toBe(text)
        );
    }

    // The nightly run keeps only its log, so the state that tells a missed press, a late listener and a redrawn PDF apart goes there
    private async reportPdfSelectionOnFailure(
        check: () => Promise<void>
    ): Promise<void> {
        try {
            await check();
        } catch (error) {
            const state = await this.describePdfSelection().catch(
                (reason: unknown) =>
                    `unavailable: ${String(reason).split('\n')[0]}`
            );
            console.log(`[pdf-selection] ${state}`);
            throw error;
        }
    }

    private async describePdfSelection(): Promise<string> {
        return this.page.evaluate((drag) => {
            const describe = (node: Node | null | undefined) => {
                if (!node) {
                    return null;
                }
                const element =
                    node instanceof Element ? node : node.parentElement;
                const kind =
                    node.nodeType === Node.TEXT_NODE
                        ? '#text'
                        : `${node.nodeName.toLowerCase()}.${String(element?.className ?? '').split(' ')[0]}`;
                // Only PDF text is quoted: the rest of the page shows the account's e-mail in the header
                return element?.closest('.textLayer')
                    ? `${kind} "${(node.textContent ?? '').slice(0, 24)}"`
                    : kind;
            };
            const selection = document.getSelection();
            const line = drag
                ? [
                      ...document.querySelectorAll(
                          '.result-container .textLayer span'
                      ),
                  ].find((span) => span.textContent === drag.line)
                : undefined;
            const end = line
                ?.closest('.textLayer')
                ?.querySelector('.endOfContent');
            const box = line?.getBoundingClientRect();
            return JSON.stringify({
                selection: !selection?.rangeCount
                    ? 'no range'
                    : [selection.anchorNode, selection.focusNode].every(
                            (node) =>
                                (node instanceof Element
                                    ? node
                                    : node?.parentElement
                                )?.closest('.textLayer')
                        )
                      ? selection.toString().slice(0, 60)
                      : `${selection.toString().length} characters outside the PDF`,
                anchor: `${describe(selection?.anchorNode)}:${selection?.anchorOffset}`,
                focus: `${describe(selection?.focusNode)}:${selection?.focusOffset}`,
                drag,
                line: box
                    ? [box.x, box.y, box.width, box.height].map(Math.round)
                    : null,
                lineVisible: Boolean(line?.getClientRects().length),
                atPressPoint: drag
                    ? describe(document.elementFromPoint(drag.x, drag.y))
                    : null,
                endOfContent:
                    line && end
                        ? line.compareDocumentPosition(end) &
                          Node.DOCUMENT_POSITION_FOLLOWING
                            ? 'after the line'
                            : 'before the line'
                        : null,
                selectionchangeLengths: (window as PdfSelectionWindow)
                    .e2ePdfSelection?.lengths,
                selectingLayers: document.querySelectorAll(
                    '.textLayer.selecting'
                ).length,
                pdfPages: document.querySelectorAll(
                    '.result-container [data-pdf-page]'
                ).length,
                active: describe(document.activeElement),
            });
        }, this.lastPdfDrag);
    }

    // The link is found by its overlap with the text and clicked in its own middle, so a text layer out of scale does not fail the link check
    private async pdfLinkPoint(text: string): Promise<PdfPoint> {
        await this.projectView.showPdf();
        const target = this.locators.pdfText(text);
        await expect(target).toBeInViewport({
            timeout: PDF_RENDER_TIMEOUT_MS,
        });

        const found: { point?: PdfPoint } = {};
        await expect
            .poll(
                async () => {
                    // The text is measured together with the links, so a page redrawn in between does not leave a stale box
                    const textBox = await target.boundingBox();
                    if (!textBox) {
                        return false;
                    }

                    found.point = await this.locators.pdfLinks.evaluateAll(
                        (links, box) => {
                            let best: Element | undefined;
                            let bestArea = 0;
                            for (const link of links) {
                                const rect = link.getBoundingClientRect();
                                const width =
                                    Math.min(rect.right, box.x + box.width) -
                                    Math.max(rect.left, box.x);
                                const height =
                                    Math.min(rect.bottom, box.y + box.height) -
                                    Math.max(rect.top, box.y);
                                if (
                                    width > 0 &&
                                    height > 0 &&
                                    width * height > bestArea
                                ) {
                                    best = link;
                                    bestArea = width * height;
                                }
                            }
                            if (!best) {
                                return undefined;
                            }

                            const rect = best.getBoundingClientRect();
                            const x = rect.left + rect.width / 2;
                            const y = rect.top + rect.height / 2;
                            // A link under another layer is drawn but gets no clicks
                            return best.contains(
                                document.elementFromPoint(x, y)
                            )
                                ? { x, y }
                                : undefined;
                        },
                        textBox
                    );
                    return found.point !== undefined;
                },
                { message: `No clickable PDF link covers "${text}"` }
            )
            .toBe(true);
        return found.point as PdfPoint;
    }

    private async pressPdfPoint(point: PdfPoint): Promise<void> {
        if (this.projectView.isMobile()) {
            await this.page.touchscreen.tap(point.x, point.y);
        } else {
            await this.page.mouse.click(point.x, point.y);
        }
    }

    /** The preview the editor draws by itself for Markdown without computations */
    async expectMarkdownPreview(): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.markdown.first()).toHaveText(/\S/, {
            timeout: 30_000,
        });
    }

    async expectMarkdownText(text: string | RegExp): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.markdown.getByText(text)).toBeVisible({
            timeout: 30_000,
        });
    }

    /**
     * Mermaid draws an inline SVG, PlantUML and draw.io draw a picture whose SVG sits in a data URL,
     * so the text of the diagram is read from whichever of them the segment shows
     */
    async expectDiagramText(index: number, texts: string[]): Promise<void> {
        await this.projectView.showPdf();
        const picture = this.locators.diagramPicture(index);
        await expect(picture).toBeVisible({ timeout: 60_000 });
        const readText = () =>
            picture.evaluate((element) => {
                if (!(element instanceof HTMLImageElement)) {
                    return element.textContent ?? '';
                }
                const source = element.src;
                const comma = source.indexOf(',');
                const data = source.slice(comma + 1);
                if (!source.slice(0, comma).endsWith(';base64')) {
                    return decodeURIComponent(data);
                }
                const bytes = Uint8Array.from(atob(data), (char) =>
                    char.charCodeAt(0)
                );
                return new TextDecoder().decode(bytes);
            });
        await expect
            .poll(
                async () => {
                    const text = await readText();
                    return texts.filter((expected) => !text.includes(expected));
                },
                {
                    message: `Diagram ${index} misses some of its labels`,
                    timeout: 60_000,
                }
            )
            .toEqual([]);
        await expect(this.locators.diagramError(index)).toBeHidden();
    }

    async expectDiagramError(index: number, text?: string): Promise<void> {
        await this.projectView.showPdf();
        const error = this.locators.diagramError(index);
        await expect(error).toBeVisible({ timeout: 60_000 });
        await expect(error).toContainText('The diagram could not be drawn');
        if (text !== undefined) {
            await expect(error).toContainText(text);
        }
        await expect(this.locators.diagramPicture(index)).toBeHidden();
    }

    /** Text of the final document with the spaces dropped, so a MathJax formula reads as a=1 */
    async expectResultTextContains(text: string): Promise<void> {
        await this.projectView.showPdf();
        await expect
            .poll(
                async () =>
                    (await this.locators.resultText.allTextContents())
                        .join('')
                        .replace(/\s+/g, ''),
                { timeout: 60_000 }
            )
            .toContain(text.replace(/\s+/g, ''));
    }

    async expectPlot(title?: string | RegExp): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.plot).toBeVisible({ timeout: 30_000 });
        await expect(this.locators.plotGraphic).toBeVisible({
            timeout: 30_000,
        });

        if (title !== undefined) {
            const expectedTitle =
                typeof title === 'string'
                    ? new RegExp(
                          title
                              .split(/\s+/)
                              .map((part) =>
                                  part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                              )
                              .join('\\s*')
                      )
                    : title;
            await expect(this.locators.plotTitle).toContainText(expectedTitle);
        }
    }

    async matchPlotSnapshot(name: string): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.plot).toHaveScreenshot(name);
    }

    async expectPlotGrid(): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.plotGridLines.first()).toBeAttached();
    }

    async expectTable(): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.resultTables.first()).toBeVisible({
            timeout: 30_000,
        });
    }

    async expectPdfExportAvailable(): Promise<void> {
        await this.projectView.showPdf();
        await expect(this.locators.saveToPdfButton).toBeVisible();
        await expect(this.locators.saveToPdfButton).toBeEnabled();
    }

    async openProblems(): Promise<void> {
        await this.projectView.showEditor();
        const currentClass =
            (await this.locators.problemsList.getAttribute('class')) || '';

        if (!currentClass.includes('problem-list-container-expanded')) {
            await this.locators.problemsHeader.click();
        }

        await expect(this.locators.problemsList).toHaveClass(
            /problem-list-container-expanded/
        );
    }

    async expectProblemCount(count: number): Promise<void> {
        await this.projectView.showEditor();
        await expect(this.locators.problemsHeader).toContainText(`(${count})`);
    }

    async closeProblemsWithEscape(): Promise<void> {
        await this.projectView.showEditor();
        await this.page.keyboard.press('Escape');
        await expect(this.locators.problemsList).not.toHaveClass(
            /problem-list-container-expanded/
        );
    }

    async expectCompilationError(text: string | RegExp): Promise<void> {
        await this.openProblems();
        await expect(this.locators.errorText(text)).toBeVisible();
    }

    async expectAnyCompilationError(): Promise<void> {
        await this.openProblems();
        await expect(this.locators.errorGroups.first()).toBeVisible();
    }

    async expectToast(text?: string | RegExp): Promise<void> {
        // Other toasts may already be on the screen, such as the offer to make an uploaded document the main file
        const toast =
            text === undefined
                ? this.locators.toast
                : this.locators.toast.filter({ hasText: text });
        await expect(toast.first()).toBeVisible();
    }
}
