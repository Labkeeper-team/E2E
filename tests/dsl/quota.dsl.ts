import { expect, type Page } from '@playwright/test';
import {
    EditorLocators,
    FileManagerLocators,
    QuotaLocators,
} from './locators';
import { ProjectViewDsl } from './project-view.dsl';

/** UserQuotasSpec: квоты вошедшего пользователя, как их отдаёт сервер */
export interface UserQuotas {
    segments: number;
    symbols: number;
    maxFileSizeBytes: number;
    maxUserFiles: number;
    maxProjects: number;
}

/** Подписи квот в окне на английском, как в словаре редактора */
export const QUOTA_LABELS = {
    symbols: 'Characters in the document',
    fileSize: 'File size',
    filesCount: 'Files in the project',
} as const;

/**
 * Тело больше этого сервер отклоняет 413 до проверки квот
 * (spring.http.codecs.max-in-memory-size), и окна квоты не будет
 */
export const MAX_REQUEST_BODY_BYTES = 20 * 1024 * 1024;

/**
 * LabkeeperEditor#322: операции сверх квоты. Сервер отвечает 422 и ничего не
 * сохраняет, а редактор показывает окно с квотой и предлагает написать в
 * поддержку
 */
export class QuotaDsl {
    private readonly editor: EditorLocators;
    private readonly files: FileManagerLocators;
    private readonly quota: QuotaLocators;

    constructor(
        private readonly page: Page,
        private readonly projectView: ProjectViewDsl
    ) {
        this.editor = new EditorLocators(page);
        this.files = new FileManagerLocators(page);
        this.quota = new QuotaLocators(page);
    }

    /** Квоты читаются у сервера, чтобы сценарий не зависел от настроек прода */
    async read(): Promise<UserQuotas> {
        const response = await this.page.request.get(
            new URL('/api/v4/public/user/quotas', this.page.url()).toString(),
            { maxRetries: 2 }
        );
        expect(
            response.ok(),
            `User quotas returned HTTP ${response.status()}`
        ).toBeTruthy();
        return (await response.json()) as UserQuotas;
    }

    /** Текст сегмента больше квоты символов документа */
    async pasteIntoSegment(index: number, text: string): Promise<void> {
        const editor = this.editor.segmentEditor(index);
        await editor.click();
        await this.page.keyboard.insertText(text);
    }

    /** Загрузка файлов в корень проекта через поле выбора */
    async uploadFiles(
        files: { name: string; buffer: Buffer; mimeType: string }[]
    ): Promise<void> {
        await this.projectView.showFiles();
        await this.files.uploadInput.setInputFiles(files);
    }

    /** Текст в открытый текстовый файл: сохранение уходит само */
    async pasteIntoOpenTextFile(text: string): Promise<void> {
        const editor = this.files.textFileEditorContent;
        await expect(editor).toBeEditable({ timeout: 30_000 });
        await editor.focus();
        await this.page.keyboard.insertText(text);
    }

    /** timeout: окно ждёт отказа сервера, а до него идут все загрузки по одной */
    async expectWindow(label: string, timeout = 60_000): Promise<void> {
        await expect(this.quota.window).toBeVisible({ timeout });
        await expect(this.quota.window).toContainText(label);
        await expect(this.quota.window).toContainText(
            'The quota can be raised'
        );
    }

    /** Из окна в форму связи: письмо уже написано */
    async contactSupport(label: string): Promise<void> {
        await this.quota.contactSupportButton.click();
        await expect(this.quota.window).toHaveCount(0);
        await expect(this.quota.contactSubject).toHaveValue('Raise my quota');
        await expect(this.quota.contactMessage).toHaveValue(
            new RegExp(label)
        );
        await this.quota.contactCancelButton.click();
    }

    async closeWindow(): Promise<void> {
        await this.quota.closeButton.click();
        await expect(this.quota.window).toHaveCount(0);
    }

    async expectFileMissing(name: string): Promise<void> {
        await this.projectView.showFiles();
        await expect(this.files.userFile(name)).toHaveCount(0);
    }
}
