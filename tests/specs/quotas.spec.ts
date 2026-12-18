import { test } from '../fixtures';
import { MAX_REQUEST_BODY_BYTES, QUOTA_LABELS } from '../dsl/quota.dsl';

/**
 * LabkeeperEditor#322: операции сверх квоты. Сервер отвечает 422 и ничего не
 * сохраняет, а редактор показывает окно с квотой и предлагает написать в
 * поддержку. Квоты читаются у сервера: у тестового аккаунта они могут быть
 * подняты, и сценарий подстраивается под них. Сервер с 422 выкатывается вместе
 * с редактором v4.22, раньше сценарии упадут
 */
test.describe('Quotas', () => {
    test('a segment longer than the document quota is not saved @authenticated', async ({
        app,
        browserName,
    }) => {
        // миллион символов через ввод CDP в WebKit и Firefox идёт минутами
        test.skip(
            browserName !== 'chromium',
            'A million characters are typed only in Chromium'
        );
        test.slow();
        await app.openAuthenticatedEditor();
        await app.projects.createManagedProject('quota-symbols', 'Markdown');
        const quotas = await app.quotas.read();
        await app.editor.addSegment('Markdown');

        await app.quotas.pasteIntoSegment(0, 'a'.repeat(quotas.symbols + 1));

        await app.quotas.expectWindow(QUOTA_LABELS.symbols);
        await app.quotas.contactSupport(QUOTA_LABELS.symbols);
    });

    test('a file larger than the file quota is not uploaded @authenticated', async ({
        app,
    }) => {
        await app.openAuthenticatedEditor();
        await app.projects.createManagedProject('quota-file-size', 'Markdown');
        const quotas = await app.quotas.read();
        // тело больше 20 МБ сервер отклонит раньше квоты
        test.skip(
            quotas.maxFileSizeBytes + 1 > MAX_REQUEST_BODY_BYTES,
            'The file quota is above the request body limit'
        );
        // на десктопе загрузка идёт из открытого менеджера файлов
        await app.files.open();

        await app.quotas.uploadFiles([
            {
                name: 'quota-file.csv',
                mimeType: 'text/csv',
                buffer: Buffer.alloc(quotas.maxFileSizeBytes + 1, '0'),
            },
        ]);

        await app.quotas.expectWindow(QUOTA_LABELS.fileSize);
        await app.quotas.closeWindow();
        await app.quotas.expectFileMissing('quota-file.csv');
    });

    test('a text file grown past the file quota is not saved @authenticated', async ({
        app,
        browserName,
    }) => {
        test.skip(
            browserName !== 'chromium',
            'Megabytes of text are typed only in Chromium'
        );
        test.slow();
        await app.openAuthenticatedEditor();
        await app.projects.createManagedProject('quota-text-file', 'Markdown');
        const quotas = await app.quotas.read();
        test.skip(
            quotas.maxFileSizeBytes + 1 > MAX_REQUEST_BODY_BYTES,
            'The file quota is above the request body limit'
        );
        await app.files.open();
        await app.files.createFile();
        await app.files.openTextFile('new.txt');

        await app.quotas.pasteIntoOpenTextFile(
            'b'.repeat(quotas.maxFileSizeBytes + 1)
        );

        await app.quotas.expectWindow(QUOTA_LABELS.fileSize);
        await app.quotas.closeWindow();
    });

    test('uploading more files than the project may hold stops at the quota @authenticated', async ({
        app,
    }) => {
        test.slow();
        await app.openAuthenticatedEditor();
        await app.projects.createManagedProject('quota-file-count', 'Markdown');
        const quotas = await app.quotas.read();
        // каждый файл отдельный запрос: сотни файлов в ежедневном прогоне не нужны
        test.skip(
            quotas.maxUserFiles > 200,
            'The file count quota is too large to reach in a daily run'
        );
        // загрузки идут по одной: время теста растёт с квотой
        test.setTimeout(
            Math.max(
                test.info().timeout,
                180_000 + (quotas.maxUserFiles + 1) * 3_000
            )
        );
        await app.files.open();

        await app.quotas.uploadFiles(
            Array.from({ length: quotas.maxUserFiles + 1 }, (_, index) => ({
                name: `quota-${index + 1}.txt`,
                mimeType: 'text/plain',
                buffer: Buffer.from(`file ${index + 1}`),
            }))
        );

        // файлы уходят по одному запросу, и до отказа сервера идут все загрузки
        await app.quotas.expectWindow(
            QUOTA_LABELS.filesCount,
            60_000 + (quotas.maxUserFiles + 1) * 3_000
        );
        await app.quotas.contactSupport(QUOTA_LABELS.filesCount);
    });
});
