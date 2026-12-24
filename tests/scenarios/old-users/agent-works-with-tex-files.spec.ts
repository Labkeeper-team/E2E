import { test } from '../../fixtures';
import { agentTestsEnabled } from '../../input';

/**
 * docs/scenarios/oldUsers/loggedInUserAsksAgentInProjectWithTexFiles.md:
 * агент в проекте с файлами .tex (LabkeeperEditor#296). Из чего собирается PDF,
 * говорит точка входа проекта (LabkeeperEditor#401), а не имя main.tex
 */

const MAIN_FILE = 'thesis.tex';
const MAIN_TEXT = 'Текст главного файла.';
const SEGMENT_TEXT = 'Текст сегмента.';
const MAIN_PHRASE = 'Эту фразу дописал агент.';
const MAIN_DOCUMENT = String.raw`\documentclass{article}
\usepackage[T2A]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage[russian]{babel}
\pagestyle{empty}
\begin{document}
${MAIN_TEXT}
\end{document}
`;

const CHAPTER_FILE = 'chapter.tex';
const CHAPTER_TEXT = 'Текст отдельной главы.';
const SECTION_TITLE = 'Выводы агента';

const addPhrase = (phrase: string) =>
    `Допиши в конец документа фразу «${phrase}» и собери документ. Больше ничего не меняй.`;
const INCLUDE_PROMPT = `Подключи файл ${CHAPTER_FILE} в конец документа и собери документ. Текст документа и самого файла не меняй.`;
const SECTION_PROMPT = `Допиши в конец документа раздел «${SECTION_TITLE}» из одного предложения и собери документ. Больше ничего не меняй.`;
const SHORT_PROMPT =
    'Ничего не меняй в проекте, просто ответь одним словом: готово.';

test.describe('Agent in a project with .tex files', () => {
    // каждый запрос к агенту оплачивается токенами тестового аккаунта
    test.skip(
        () => !agentTestsEnabled,
        'Agent scenarios spend tokens and need ENABLE_AGENT_TESTS'
    );

    test.beforeEach(({}, testInfo) => {
        testInfo.setTimeout(40 * 60_000);
        // на телефоне чат и PDF разные экраны, а токены каждый профиль тратил бы заново
        test.skip(
            testInfo.project.use.isMobile === true,
            'The scenario describes the desktop layout'
        );
    });

    test('the agent edits the main file, not the segments @authenticated @scenario @agent', async ({
        app,
    }) => {
        await test.step('creates a project whose PDF is built from a file', async () => {
            await app.openAuthenticatedEditor();
            await app.projects.createManagedProject('agent-main', 'LaTeX');
            await app.editor.hideInstructions();
            await app.editor.addSegment('Latex', SEGMENT_TEXT);
            await app.editor.waitForSaved();
            await app.files.open();
            await app.files.uploadTextFile(MAIN_FILE, MAIN_DOCUMENT);
            await app.files.makeMain(MAIN_FILE);
        });

        await test.step('asks the agent to add a phrase to the document', async () => {
            await app.agent.openAgentTab();
            await app.agent.typePrompt(addPhrase(MAIN_PHRASE));
            await app.agent.send();
            await app.agent.waitForAnswerInChat();
        });

        await test.step('sees the phrase and the text of the file in the PDF, but not the segment', async () => {
            await app.hotkeys.showFinalDocument();
            await app.results.expectPdfTextContains(MAIN_PHRASE);
            await app.results.expectPdfTextContains(MAIN_TEXT);
            await app.results.expectPdfTextMissing(SEGMENT_TEXT);
        });

        await test.step('finds the phrase in the main file and the segments as they were', async () => {
            await app.files.expectMainFile(MAIN_FILE);
            await app.files.openTextFile(MAIN_FILE);
            await app.files.expectOpenTextFileContainsText(MAIN_PHRASE);
            await app.files.openSegments();
            await app.editor.expectSegmentCount(1);
            await app.editor.expectSegmentContainsText(0, SEGMENT_TEXT);
            await app.editor.expectNoSegmentContainsText(MAIN_PHRASE);
        });

        await test.step('the next request keeps the accepted edit', async () => {
            await app.agent.openAgentTab();
            await app.agent.typePrompt(SHORT_PROMPT);
            await app.agent.send();
            await app.agent.waitForAnswerInChat();
            await app.files.openTextFile(MAIN_FILE);
            await app.files.expectOpenTextFileContainsText(MAIN_PHRASE);
            await app.files.expectOpenTextFileContainsText(MAIN_TEXT);
        });
    });

    test('the agent includes a chapter and keeps the segments the main document @authenticated @scenario @agent', async ({
        app,
    }) => {
        await test.step('creates a project of segments with a separate chapter', async () => {
            await app.openAuthenticatedEditor();
            await app.projects.createManagedProject('agent-chapter', 'LaTeX');
            await app.editor.hideInstructions();
            await app.editor.addSegment('Latex', SEGMENT_TEXT);
            await app.editor.waitForSaved();
            await app.files.open();
            await app.files.uploadTextFile(
                CHAPTER_FILE,
                `\\section{Глава}\n${CHAPTER_TEXT}\n`
            );
        });

        await test.step('asks the agent to include the chapter', async () => {
            await app.agent.openAgentTab();
            await app.agent.typePrompt(INCLUDE_PROMPT);
            await app.agent.send();
            await app.agent.waitForAnswerInChat();
            await app.editor.expectAnySegmentMatches(
                /\\(?:input|include)\s*\{(?:\.?\/)?chapter(?:\.tex)?\}/
            );
        });

        await test.step('sees both the segment and the chapter in the PDF', async () => {
            await app.hotkeys.showFinalDocument();
            await app.results.expectPdfTextContains(CHAPTER_TEXT);
            await app.results.expectPdfTextContains(SEGMENT_TEXT);
        });

        await test.step('asks for one more section in the same project', async () => {
            await app.agent.openAgentTab();
            await app.agent.typePrompt(SECTION_PROMPT);
            await app.agent.send();
            await app.agent.waitForAnswerInChat();
            await app.hotkeys.showFinalDocument();
            await app.results.expectPdfTextContains(SECTION_TITLE);
            // прежняя правка на месте
            await app.results.expectPdfTextContains(CHAPTER_TEXT);
        });

        await test.step('the PDF is still built from the segments and there is no new main file', async () => {
            await app.files.expectMainFile(null);
            await app.files.expectOnlyFiles([CHAPTER_FILE]);
        });
    });
});
