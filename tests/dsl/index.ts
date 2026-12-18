import type { Page, TestInfo } from '@playwright/test';
import { AccessDsl } from './access.dsl';
import { AgentDsl } from './agent.dsl';
import { AuthDsl } from './auth.dsl';
import { CompilationDsl } from './compilation.dsl';
import { EditorPerformanceDsl } from './editor-performance.dsl';
import { EditorDsl } from './editor.dsl';
import { FileManagerDsl } from './file-manager.dsl';
import { HintsDsl } from './hints.dsl';
import { HotkeysDsl } from './hotkeys.dsl';
import { LandingDsl } from './landing.dsl';
import { NavigationDsl } from './navigation.dsl';
import { ProjectViewDsl } from './project-view.dsl';
import {
    ProjectListUnauthorizedError,
    ProjectsDsl,
} from './projects.dsl';
import { QuotaDsl } from './quota.dsl';
import { ResponseRecorder } from './response-recorder';
import { ResultDsl } from './result.dsl';
import { StaticFilesDsl } from './static-files.dsl';

export class LabkeeperDsl {
    readonly access: AccessDsl;
    readonly agent: AgentDsl;
    readonly auth: AuthDsl;
    readonly compilation: CompilationDsl;
    readonly editor: EditorDsl;
    readonly files: FileManagerDsl;
    readonly hints: HintsDsl;
    readonly hotkeys: HotkeysDsl;
    readonly landing: LandingDsl;
    readonly navigation: NavigationDsl;
    readonly performance: EditorPerformanceDsl;
    readonly projects: ProjectsDsl;
    readonly quotas: QuotaDsl;
    readonly results: ResultDsl;
    readonly staticFiles: StaticFilesDsl;

    constructor(
        private readonly page: Page,
        testInfo: TestInfo
    ) {
        const projectView = new ProjectViewDsl(page);
        const responses = new ResponseRecorder(page);

        this.access = new AccessDsl(page);
        this.agent = new AgentDsl(page);
        this.auth = new AuthDsl(page);
        this.compilation = new CompilationDsl(page, projectView, responses);
        this.editor = new EditorDsl(page, projectView);
        this.files = new FileManagerDsl(page, projectView);
        this.hints = new HintsDsl(page, projectView);
        this.hotkeys = new HotkeysDsl(page);
        this.landing = new LandingDsl(page);
        this.navigation = new NavigationDsl(page);
        this.projects = new ProjectsDsl(page, testInfo);
        this.performance = new EditorPerformanceDsl(
            page,
            testInfo,
            projectView,
            this.editor,
            this.files,
            this.navigation,
            this.projects
        );
        this.results = new ResultDsl(page, projectView, responses);
        this.quotas = new QuotaDsl(page, projectView);
        this.staticFiles = new StaticFilesDsl(page);
    }

    async openAnonymousEditor(): Promise<void> {
        await this.navigation.openEditor();
    }

    async openAuthenticatedEditor(): Promise<void> {
        await this.navigation.openEditor();
        await this.auth.login();
    }

    async cleanup(): Promise<void> {
        try {
            await this.deleteManagedProjects();
        } finally {
            await this.projects.deleteClonedProjects();
        }
    }

    private async deleteManagedProjects(): Promise<void> {
        const projects = this.projects.managedProjects();
        if (projects.length === 0) {
            return;
        }

        await this.navigation.openEditor();
        await this.auth.login();
        // /project/default opens the last changed project of the account, possibly the test project itself, so lock reports show whether the editor had opened one before cleanup left
        const editorPath = this.navigation.currentProjectPath();

        for (const project of projects.reverse()) {
            try {
                await this.projects.deleteManagedProject(
                    project.id,
                    project.names,
                    editorPath
                );
            } catch (error) {
                if (!(error instanceof ProjectListUnauthorizedError)) {
                    throw error;
                }

                await this.auth.login();
                await this.projects.deleteManagedProject(
                    project.id,
                    project.names,
                    editorPath
                );
            }
        }
    }
}

export type { SegmentType } from './locators';
