import { test } from '../../fixtures';

/**
 * docs/scenarios/oldUsers/loggedInUserManagesFilesAndLinks.md: вошедший
 * пользователь работает с файлами, импортом .tex и ссылками на файлы
 */

const CHAPTER_TEXT = 'Chapter paragraph from the project file.';
const INTRO_TEXT = 'Introduction from a second file.';
const FULL_TEX = String.raw`\documentclass{article}
\usepackage{graphicx}
\begin{document}
Whole document text.
\end{document}`;
// вставленная картинка получает в проекте своё имя (LabkeeperEditor#173), а в
// LaTeX-сегмент встаёт её адрес в хранилище
const PASTED_PICTURE =
    /\\includegraphics\{(?:https:\/\/[^}]*\/)?file_seg\d+_[a-z0-9]+\.png\}/;

test.describe('Logged-in user manages files and links', () => {
    test('a logged-in user manages files, a .tex import and links @authenticated @scenario', async ({
        app,
    }) => {
        test.setTimeout(15 * 60_000);
        let firstPicture = '';

        await test.step('creates a LaTeX project from My projects', async () => {
            await app.openAuthenticatedEditor();
            await app.projects.createManagedProject('files-links', 'LaTeX');
            await app.editor.hideInstructions();
        });

        await test.step('an archive is refused with a hint where projects come from', async () => {
            await app.files.open();
            await app.files.uploadArchiveExpectingRefusal('project.zip');
        });

        await test.step('a new chapter.tex is offered to be included, and Include adds \\input', async () => {
            await app.files.createFile();
            await app.files.renameFile('new.txt', 'chapter.tex');
            await app.files.openTextFile('chapter.tex');
            await app.files.editOpenTextFile(CHAPTER_TEXT);
            await app.files.waitForOpenTextFileSaved();
            await app.files.expectTexEntryNote('do not include this file');
            await app.files.includeOpenFileInSegments();
            await app.files.closeTextFile();
            await app.editor.expectSegmentContainsText(
                0,
                '\\input{chapter.tex}'
            );
            await app.editor.waitForSaved();
            await app.compilation.runSuccessfully();
            await app.results.expectPdfTextContains(CHAPTER_TEXT);
        });

        await test.step('renaming intro.tex updates \\input{intro}, but not a word that only looks alike', async () => {
            await app.files.open();
            await app.files.createFile();
            await app.files.renameFile('new.txt', 'intro.tex');
            await app.files.openTextFile('intro.tex');
            await app.files.editOpenTextFile(INTRO_TEXT);
            await app.files.waitForOpenTextFileSaved();
            await app.files.closeTextFile();
            await app.editor.appendToSegment(
                0,
                '\n\\input{intro}\nBackup: \\verb|intro_backup.tex|'
            );
            await app.editor.waitForSaved();
            await app.files.open();
            await app.files.renameFile('intro.tex', 'section1.tex');
            await app.editor.expectSegmentContainsText(0, '\\input{section1}');
            await app.editor.expectSegmentContainsText(0, 'intro_backup.tex');
            await app.editor.waitForSaved();
            await app.navigation.reload();
            await app.editor.expectSegmentContainsText(0, '\\input{section1}');
        });

        await test.step('a picture pasted into empty \\includegraphics{} goes in as a name only', async () => {
            await app.files.open();
            await app.files.uploadAsset('plot.png');
            await app.files.close();
            await app.editor.appendToSegment(0, '\n\\includegraphics{}');
            await app.editor.placeCursorBeforeSegmentEnd(0, 1);
            await app.editor.pasteImageAtCursor(0, 'plot.png');
            const text = await app.editor.readSegmentText(0);
            test.expect(text, `The segment after the paste:\n${text}`).toMatch(
                PASTED_PICTURE
            );
            test.expect(text).not.toContain('\\begin{center}');
            firstPicture = text.match(PASTED_PICTURE)?.[0] ?? '';
        });

        await test.step('a second picture pasted inside the first one goes on its own line', async () => {
            await app.editor.placeCursorBeforeSegmentEnd(0, 1);
            await app.editor.pasteImageAtCursor(0, 'scheme.png');
            const text = await app.editor.readSegmentText(0);
            const lines = text.split('\n');
            const first = lines.indexOf(firstPicture);
            // первая разметка цела, вторая со своей строки ниже неё и с другим файлом
            test.expect(first, `The segment after the second paste:\n${text}`).toBeGreaterThanOrEqual(0);
            test.expect(
                lines
                    .slice(first + 1)
                    .some(
                        (line) =>
                            PASTED_PICTURE.test(line) && line !== firstPicture
                    ),
                `The segment after the second paste:\n${text}`
            ).toBe(true);
            await app.editor.waitForSaved();
        });

        await test.step('renaming a folder updates the link to the picture inside it', async () => {
            // переноса файла между папками в редакторе нет: дерево не принимает
            // перетаскивание, а переименование не меняет папку. Ссылку на файл в
            // папке проверяем переименованием самой папки
            test.info().annotations.push({
                type: 'not available',
                description:
                    'Moving a file into a folder is not in the editor yet, steps 36-37 are checked through a file uploaded into the folder',
            });
            await app.files.open();
            await app.files.createFolder('images');
            // своё имя: в корне уже лежит plot.png, а до LabkeeperEditor#366
            // одноимённый файл в папке получал номер
            await app.files.uploadAsset('plot.png', 'diagram.png');
            await app.files.expectFileInFolder('images', 'diagram.png');
            await app.files.close();
            await app.editor.appendToSegment(
                0,
                '\n\\includegraphics[width=3cm]{images/diagram.png}'
            );
            await app.editor.waitForSaved();
            await app.files.open();
            await app.files.renameFolder('images', 'figures');
            await app.files.close();
            await app.editor.expectSegmentContainsText(0, '{figures/diagram.png}');
            await app.editor.waitForSaved();
            await app.compilation.runSuccessfully();
            await app.results.expectPdfPicture(1, 'red');
        });

        await test.step('a whole document in a .tex file becomes the main file', async () => {
            await app.projects.createManagedProject('files-full-tex', 'LaTeX');
            await app.editor.hideInstructions();
            await app.files.open();
            await app.files.uploadTextFile('full.tex', FULL_TEX);
            await app.files.openTextFile('full.tex');
            await app.files.expectTexEntryNote('whole document');
            await app.files.makeOpenFileMain();
            await app.compilation.runSuccessfully();
            await app.results.expectPdfTextContains('Whole document text.');
        });

        await test.step('a picture pasted above \\begin{document} goes right after it', async () => {
            await app.projects.createManagedProject('files-preamble', 'LaTeX');
            await app.editor.hideInstructions();
            await app.editor.addSegment('Latex', FULL_TEX);
            await app.editor.waitForSaved();
            await app.editor.placeCursorAtLineStart(0, 1);
            await app.editor.pasteImageAtCursor(0, 'plot.png');
            await app.results.expectToast('placed right after \\begin{document}');
            const preamble = await app.editor.readSegmentText(0);
            test.expect(preamble).toMatch(
                /\\begin\{document\}\n\\begin\{center\}\n\\includegraphics\{/
            );
            await app.editor.waitForSaved();
            await app.compilation.runSuccessfully();
            await app.results.expectPdfPicture(1, 'red');
            await app.hints.savePdfWithoutWarning();
        });
    });
});
