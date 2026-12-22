import { test } from '../fixtures';

// LabkeeperEditor#381: the viewer drew every page before it took the "Loading PDF…" screen away,
// and a guest with a 154-page thesis closed the tab before it was gone
const PAGES = 120;
// Close to the whole number of canvases the column holds with its margins around the screen
const MAX_DRAWN_PAGES = 20;

const DOCUMENT = String.raw`\documentclass{article}
\usepackage{pgffor}
\begin{document}
\foreach \n in {1,...,${PAGES}}{\noindent Page \n\newpage}
\end{document}`;

test.describe('Long PDF', () => {
    test('shows the first pages at once and draws the rest near the screen @authenticated', async ({
        app,
    }) => {
        await app.openAuthenticatedEditor();
        const project = await app.projects.createManagedProject(
            'long-pdf',
            'LaTeX'
        );
        await app.projects.replaceManagedProjectProgram(project.id, [
            { type: 'latex', text: DOCUMENT },
        ]);
        await app.navigation.reload();
        await app.editor.expectSegmentCount(1);
        await app.editor.waitForSaved();
        await app.compilation.runSuccessfully();

        await app.results.expectLongPdfDrawnNearScreen(PAGES, MAX_DRAWN_PAGES);
        // the text of all pages comes in the background, so browser search still finds it
        await app.results.expectPdfTextContains(`Page ${PAGES}`);

        await app.results.scrollPdfToEnd();
        await app.results.expectPdfPageDrawn(PAGES);
        await app.results.expectPdfDrawnPagesAtMost(MAX_DRAWN_PAGES);
    });
});
