import { test } from '../../fixtures';

/**
 * docs/scenarios/oldUsers/loggedInUserFixesLatexErrorsWithHints.md:
 * вошедший пользователь исправляет ошибки LaTeX кнопками подсказок
 */

const PASTED_LATEX = String.raw`\begin{enumerate}\item Первый пункт\end{enumerate}`;
const WITHOUT_END = String.raw`\begin{enumerate}\item Первый пункт`;
const FONTSPEC = String.raw`\usepackage{fontspec}`;
const RUSSIAN_LINE = 'Русский текст после XeLaTeX';

test.describe('Logged-in user fixes LaTeX errors with hints', () => {
    test('a logged-in user fixes LaTeX errors with the hint buttons @authenticated @scenario', async ({
        app,
    }) => {
        test.setTimeout(12 * 60_000);
        // для Ctrl+Z и Ctrl+Y нужна клавиатура, а у телефона её нет
        test.skip(
            test.info().project.use.isMobile === true,
            'Keyboard shortcuts are a desktop scenario'
        );
        let body = 0;

        await test.step('creates a LaTeX project from My projects', async () => {
            await app.openAuthenticatedEditor();
            await app.projects.createManagedProject('latex-hints', 'LaTeX');
            await app.editor.hideInstructions();
        });

        await test.step('pastes LaTeX into a Markdown segment and makes it LaTeX', async () => {
            body = await app.editor.addSegment('Markdown');
            await app.hints.pasteIntoSegment(body, PASTED_LATEX);
            await app.hints.expectLatexCodeNotice();
            await app.hints.makeSegmentLatex();
            await app.editor.expectSegmentType(body, 'Latex');
        });

        await test.step('Ctrl+Z returns Markdown, Ctrl+Y makes LaTeX again', async () => {
            await app.hotkeys.undo();
            await app.editor.expectSegmentType(body, 'Markdown');
            await app.hotkeys.redo();
            await app.editor.expectSegmentType(body, 'Latex');
        });

        await test.step('an unclosed environment gets the hint, Save PDF warns first', async () => {
            await app.editor.fillSegment(body, WITHOUT_END);
            await app.editor.waitForSaved();
            await app.compilation.runProducingDocument();
            await app.hints.expectHint('unclosed_environment');
            await app.hints.expectHintFixButton(
                'unclosed_environment',
                'Add \\end{enumerate}'
            );
            // сборка с ошибками сама раскрывает панель: свернём её, чтобы в
            // пункте 26 было видно, что раскрывает «Показать ошибки»
            await app.hints.collapseProblems();
            await app.hints.savePdfExpectingWarning();
            await app.hints.showErrorsFromWarning();
        });

        await test.step('the hint button closes the environment and the PDF saves cleanly', async () => {
            await app.hints.applyHintFix('unclosed_environment');
            await app.editor.expectSegmentContainsText(
                body,
                '\\end{enumerate}'
            );
            await app.compilation.runSuccessfully();
            await app.hints.savePdfWithoutWarning();
        });

        await test.step('a wrong picture extension is replaced by the hint button', async () => {
            await app.files.open();
            await app.files.uploadAsset('fig.jpg');
            await app.files.close();
            await app.editor.appendToSegment(
                body,
                '\n\\includegraphics{fig.png}'
            );
            await app.editor.waitForSaved();
            await app.compilation.runProducingDocument();
            await app.hints.expectHint('file_not_found');
            await app.hints.expectHintFixButton(
                'file_not_found',
                'Replace with fig.jpg'
            );
            await app.hints.applyHintFix('file_not_found');
            await app.editor.expectSegmentContainsText(
                body,
                '\\includegraphics{fig.jpg}'
            );
            await app.compilation.runSuccessfully();
            await app.results.expectPdfPicture(1, 'red');
        });

        await test.step('fontspec asks for XeLaTeX, the strip stays when the errors are folded', async () => {
            await app.editor.insertLatexHeader();
            body += 1;
            await app.editor.addLineBeforeBeginDocument(0, FONTSPEC);
            await app.editor.appendToSegment(body, `\n\n${RUSSIAN_LINE}`);
            await app.editor.waitForSaved();
            // fontspec под pdfLaTeX обрывает сборку раньше PDF
            await app.compilation.runWithCompilationErrors();
            await app.hints.expectXelatexStrip();
            await app.hints.collapseProblems();
            await app.hints.expectXelatexStrip();
        });

        await test.step('switching to XeLaTeX rebuilds the document with Russian text', async () => {
            await app.hints.switchToXelatex();
            // в преамбуле карточки для pdfLaTeX шрифт без кириллицы: под XeLaTeX
            // её ставит подсказка о шрифтах, переключения одного мало
            await app.hints.expectHint('font_without_cyrillic');
            test.expect(
                await app.hints.applyHintFix('font_without_cyrillic')
            ).toBe(200);
            await app.results.expectPdfTextContains(RUSSIAN_LINE);
            await app.hints.savePdfWithoutWarning();
        });
    });
});
