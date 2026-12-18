import { test } from '../../fixtures';
import { landingTestsEnabled } from '../../input';

/**
 * docs/scenarios/newUsers/guestFixesLatexWithHintsAndUsesHotkeys.md: гость
 * с главной исправляет ошибки LaTeX по подсказкам и пользуется сочетаниями
 */

const PASTED_LATEX = String.raw`\begin{itemize}\item Поиск слова\item Ещё раз поиск\end{itemize}`;
const FONTSPEC = String.raw`\usepackage{fontspec}`;
const LATEX_ERROR = '\n\\test';

test.describe('Guest fixes LaTeX with hints and uses hotkeys', () => {
    // Главная есть только на проде, у стенда редактор отдаётся на /
    test.skip(
        () => !landingTestsEnabled,
        'Landing scenarios need ENABLE_LANDING_TESTS'
    );

    test('a guest fixes LaTeX by the hints and uses the hotkeys @anonymous @scenario', async ({
        app,
    }) => {
        test.setTimeout(10 * 60_000);
        // гостевые сборки тратят дневной лимит адреса, который access.spec тратит во
        // всех профилях, а шагам нужна клавиатура: идём в последнем настольном профиле
        const guestProfile = test
            .info()
            .config.projects.filter((project) => project.use.isMobile !== true)
            .map((project) => project.name)
            .at(-1);
        test.skip(
            test.info().project.name !== guestProfile,
            `Guest builds with keyboard shortcuts run only in ${guestProfile}`
        );
        let body = 0;
        // гостевые сборки тратят общий дневной лимит адреса: на 425 редактор
        // просит войти, и сценарий кончается, как в пункте 18, на любой из сборок
        let loginRequired = false;
        const stopOnLogin = async (outcome: unknown) => {
            if (outcome === 'loginRequired' || outcome === 425) {
                loginRequired = true;
                await app.auth.expectLoginRequired();
                test.info().annotations.push({
                    type: 'guest limit',
                    description:
                        'The editor asked to sign in: the scenario ends as in step 18',
                });
            }
            return loginRequired;
        };

        await test.step('opens the LaTeX editor from the landing', async () => {
            await app.landing.open();
            await app.landing.declineCookies();
            // шаги ниже читают английские подписи редактора
            await app.landing.chooseLanguage('en');
            await app.landing.openEditorFromHero();
            await app.editor.hideInstructions();
        });

        await test.step('pastes LaTeX into a Markdown segment and makes it LaTeX', async () => {
            body = await app.editor.addSegment('Markdown');
            await app.hints.pasteIntoSegment(body, PASTED_LATEX);
            await app.hints.expectLatexCodeNotice();
            await app.hints.makeSegmentLatex();
            await app.editor.expectSegmentType(body, 'Latex');
        });

        await test.step('searches the project with Ctrl+F, F3 and Esc', async () => {
            await app.hotkeys.openSearch();
            await app.hotkeys.typeSearch('поиск');
            await app.hotkeys.stepToNextMatch();
            await app.hotkeys.closeSearchWithEscape();
        });

        await test.step('adds fontspec to the LaTeX header and builds with Ctrl+Enter', async () => {
            await app.editor.insertLatexHeader();
            body += 1;
            await app.editor.addLineBeforeBeginDocument(0, FONTSPEC);
            const outcome = await app.compilation.runWithKeysAsGuest(
                await app.hotkeys.withMod('Enter')
            );
            await stopOnLogin(outcome);
        });
        if (loginRequired) {
            return;
        }

        await test.step('switches to XeLaTeX from the problems panel', async () => {
            await app.hints.expectXelatexStrip();
            if (await stopOnLogin(await app.hints.switchToXelatex())) {
                return;
            }
            // в преамбуле карточки для pdfLaTeX шрифт без кириллицы: под XeLaTeX
            // её ставит подсказка о шрифтах, переключения одного мало
            await app.hints.expectHint('font_without_cyrillic');
            const fixed = await app.hints.applyHintFix('font_without_cyrillic');
            if (await stopOnLogin(fixed)) {
                return;
            }
            // пункт 23: эта сборка уже без ошибок
            test.expect(fixed).toBe(200);
            await app.results.expectPdfTextContains('Поиск слова');
        });
        if (loginRequired) {
            return;
        }

        await test.step('an error keeps the PDF, Save PDF warns and shows the errors', async () => {
            await app.editor.appendToSegment(body, LATEX_ERROR);
            const outcome = await app.compilation.runAsGuest();
            if (await stopOnLogin(outcome)) {
                return;
            }
            await app.results.expectPdf();
            await app.hints.collapseProblems();
            await app.hints.savePdfExpectingWarning();
            await app.hints.showErrorsFromWarning();
            await app.results.expectCompilationError(
                /Undefined control sequence|\\test/
            );
        });
        if (loginRequired) {
            return;
        }

        await test.step('without the error the PDF is saved without a warning', async () => {
            await app.editor.deleteCharactersFromEnd(body, LATEX_ERROR.length);
            const outcome = await app.compilation.runAsGuest();
            if (await stopOnLogin(outcome)) {
                return;
            }
            await app.hints.savePdfWithoutWarning();
        });
    });
});
