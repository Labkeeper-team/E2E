import { test } from '../../fixtures';
import { agentTestsEnabled } from '../../input';
import { assetBuffer } from '../../dsl/file-manager.dsl';

/**
 * docs/scenarios/oldUsers/loggedInUserReviewsAgentEditsAndParameters.md:
 * вошедший пользователь проверяет правку параметров проекта и правку текста
 * агентом, отметку правки в PDF и откат, а затем файл в чате агента
 */

const INTRO = 'Короткий вводный абзац для проверки агента.';
const PARAMETERS_PROMPT =
    'Переключи компилятор проекта на XeLaTeX и режим округления на две значащие цифры погрешности. Текст документа не меняй и документ не собирай.';
const CONTROL_PHRASE = 'Контрольная фраза от агента';
const PHRASE_PROMPT = `Допиши в конец документа строку «${CONTROL_PHRASE}» и собери документ. Больше ничего не меняй.`;
const ROUNDING = 'Two significant digits of the error';
const AGENT_FILE = 'agent-check.png';

test.describe('Logged-in user reviews agent edits and parameters', () => {
    // каждый запрос к агенту оплачивается токенами тестового аккаунта
    test.skip(
        () => !agentTestsEnabled,
        'Agent scenarios spend tokens and need ENABLE_AGENT_TESTS'
    );

    test('a logged-in user reviews the agent edits of parameters and text @authenticated @scenario @agent', async ({
        app,
    }) => {
        test.setTimeout(40 * 60_000);
        // на телефоне чат и PDF разные экраны, а токены каждый профиль тратил бы заново
        test.skip(
            test.info().project.use.isMobile === true,
            'The scenario describes the desktop layout'
        );

        await test.step('creates a LaTeX project with an introduction', async () => {
            await app.openAuthenticatedEditor();
            await app.projects.createManagedProject('agent-review', 'LaTeX');
            await app.editor.hideInstructions();
            await app.editor.addSegment('Latex', INTRO);
            await app.editor.waitForSaved();
        });

        let settingsBefore: string[] = [];

        await test.step('the agent changes the project parameters and shows them for review', async () => {
            settingsBefore = await app.agent.readProjectSettingsChosen();
            test.expect(settingsBefore).toContain('pdfLaTeX');
            await app.agent.openAgentTab();
            await app.agent.typePrompt(PARAMETERS_PROMPT);
            await app.agent.send();
            await app.agent.waitForAnswerInChat();
            // шаги прогона сворачиваются под кнопку его запроса
            await app.agent.expandSteps(0);
            await app.agent.expectSteps(['Changed the project parameters']);
            await app.agent.expectProjectParametersChange(['XeLaTeX', ROUNDING]);
            await app.agent.expectProjectSettingsChosen(['XeLaTeX', ROUNDING]);
        });

        await test.step('reverting the change brings the parameters back', async () => {
            await app.agent.revertProjectParametersChange();
            // компилятор снова pdfLaTeX, и режим округления прежний
            await app.agent.expectProjectSettingsChosen(settingsBefore);
        });

        await test.step('the agent adds a line, it is in the segment and marked in the PDF', async () => {
            await app.agent.showPdfMarks();
            await app.agent.typePrompt(PHRASE_PROMPT);
            await app.agent.send();
            await app.agent.waitForAnswerInChat();
            await app.editor.expectAnySegmentContainsText(CONTROL_PHRASE);
            await app.hotkeys.showFinalDocument();
            await app.results.expectPdfTextContains(CONTROL_PHRASE);
            await app.agent.expectPdfMark();
        });

        await test.step('the mark opens the edit in the editor', async () => {
            // кнопки «в редактор» нет: щелчок по отметке сам ставит курсор на правку
            await app.agent.clickPdfMark();
            await app.editor.expectCursorInSegmentWith(CONTROL_PHRASE);
        });

        await test.step('reverting the run removes the line and rebuilds the PDF without it', async () => {
            await app.agent.openAgentTab();
            await app.agent.revertCheckpoint();
            await app.editor.expectNoSegmentContainsText(CONTROL_PHRASE);
            await app.hotkeys.showFinalDocument();
            await test
                .expect(async () => {
                    const pdf = await app.results.readPdfText();
                    test.expect(pdf).not.toContain(CONTROL_PHRASE);
                })
                .toPass({ timeout: 120_000 });
            await app.agent.expectNoPdfMarks();
            await app.hints.savePdfWithoutWarning();
        });

        await test.step('a file in the agent chat asks before it is deleted from the project', async () => {
            await app.agent.openAgentTab();
            await app.agent.uploadFile(
                AGENT_FILE,
                'image/png',
                assetBuffer('plot.png')
            );
            await app.agent.pressDeleteOnAttachedFile(AGENT_FILE);
            await app.agent.answerDeleteFileDialog('Cancel');
            await app.agent.expectAttachedFile(AGENT_FILE, true);
            await app.agent.pressDeleteOnAttachedFile(AGENT_FILE);
            await app.agent.answerDeleteFileDialog('Delete');
            await app.agent.expectAttachedFile(AGENT_FILE, false);
            await app.files.open();
            await app.files.expectFileMissing(AGENT_FILE);
        });
    });
});
